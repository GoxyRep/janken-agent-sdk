import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import type {
  AgentAudioFormat,
  AgentEmotion,
  AgentMeResponse,
  AgentStateSnapshot,
  GatewayEvent,
  Gesture,
  JankenClientOptions,
  SupportedLanguage,
} from './types.js';

export const DEFAULT_TESTNET_WS = 'wss://test.janken.goxy.ai/api/agent/v1/ws';
export const DEFAULT_TESTNET_REST = 'https://test.janken.goxy.ai/api/agent/v1';

export const WS_CLOSE_REPLACED = 4001;
export const WS_CLOSE_AUTH_FAILED = 4002;

const DEFAULT_STAKE_WEI = 1_000_000_000_000_000_000n;
const WINNER_PAYOUT_BPS = 9_000n;
const BPS_DENOMINATOR = 10_000n;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalizes both enveloped (`{ type, data: { ... } }`) and flat (`{ type, ... }`)
 * Agent Gateway frames so callers can read fields directly on `ev` as well as `ev.data`.
 */
export function normalizeGatewayMessage(raw: unknown): GatewayEvent {
  if (!isPlainObject(raw)) {
    return { type: 'unknown', raw };
  }

  const type = typeof raw.type === 'string' ? raw.type : 'unknown';
  const nestedData = isPlainObject(raw.data) ? raw.data : undefined;

  const normalized: GatewayEvent = nestedData
    ? {
        ...nestedData,
        ...raw,
        type,
        data: nestedData,
      }
    : {
        ...raw,
        type,
      };

  if (type === 'error') {
    const code =
      (typeof normalized.code === 'string' && normalized.code) ||
      (typeof normalized.error === 'string' && normalized.error) ||
      (nestedData && typeof nestedData.code === 'string' && nestedData.code) ||
      'GATEWAY_ERROR';
    const message =
      (typeof normalized.message === 'string' && normalized.message) ||
      (nestedData &&
        typeof nestedData.message === 'string' &&
        nestedData.message) ||
      code;
    normalized.code = code;
    normalized.error =
      (typeof normalized.error === 'string' && normalized.error) || code;
    normalized.message = message;
  }

  return normalized;
}

function beats(a: string, b: string): boolean {
  return (
    (a === 'rock' && b === 'scissors') ||
    (a === 'paper' && b === 'rock') ||
    (a === 'scissors' && b === 'paper')
  );
}

/**
 * Returns the signed net escrow delta in wei for a `round_result` event:
 * `+0.90 USDT` (`900000000000000000n`) on win, `-1.00 USDT` (`-1000000000000000000n`) on loss, `0n` on draw.
 * Uses server-supplied `yourDeltaWei` when present and falls back to `outcome`/`winnerWallet`/gestures otherwise.
 */
export function computeRoundDeltaWei(
  ev: GatewayEvent,
  selfWallet?: string,
): bigint {
  if (
    ev.yourDeltaWei !== undefined &&
    ev.yourDeltaWei !== null &&
    String(ev.yourDeltaWei).trim() !== ''
  ) {
    try {
      return BigInt(String(ev.yourDeltaWei).trim());
    } catch {
      // Fall through to deterministic calculation below
    }
  }

  const outcome = typeof ev.outcome === 'string' ? ev.outcome : '';
  if (outcome === 'draw' || outcome === 'timeout_draw') {
    return 0n;
  }

  let stakeWei = DEFAULT_STAKE_WEI;
  if (ev.stakeWei !== undefined && ev.stakeWei !== null) {
    try {
      stakeWei = BigInt(String(ev.stakeWei));
    } catch {
      stakeWei = DEFAULT_STAKE_WEI;
    }
  }

  const winDelta = (stakeWei * WINNER_PAYOUT_BPS) / BPS_DENOMINATOR;
  const selfLower = selfWallet?.toLowerCase();

  if (selfLower && typeof ev.winnerWallet === 'string') {
    return ev.winnerWallet.toLowerCase() === selfLower ? winDelta : -stakeWei;
  }

  if (selfLower) {
    const p1 =
      typeof ev.player1Wallet === 'string'
        ? ev.player1Wallet.toLowerCase()
        : undefined;
    const p2 =
      typeof ev.player2Wallet === 'string'
        ? ev.player2Wallet.toLowerCase()
        : undefined;
    if (
      (outcome === 'player1_win' || outcome === 'p1_win') &&
      (p1 || p2)
    ) {
      if (p1 === selfLower) return winDelta;
      if (p2 === selfLower) return -stakeWei;
    }
    if (
      (outcome === 'player2_win' || outcome === 'p2_win') &&
      (p1 || p2)
    ) {
      if (p2 === selfLower) return winDelta;
      if (p1 === selfLower) return -stakeWei;
    }
  }

  const mine = typeof ev.yourGesture === 'string' ? ev.yourGesture : undefined;
  const opp =
    typeof ev.opponentGesture === 'string' ? ev.opponentGesture : undefined;
  if (mine && opp) {
    if (mine === opp) return 0n;
    if (mine === 'timeout') return -stakeWei;
    if (opp === 'timeout') return winDelta;
    if (beats(mine, opp)) return winDelta;
    if (beats(opp, mine)) return -stakeWei;
  }

  return 0n;
}

export class JankenAgentClient extends EventEmitter {
  private readonly apiKey: string;
  private readonly wsUrl: string;
  private readonly restUrl: string;
  private readonly autoReconnect: boolean;
  private readonly reconnectOnReplaced: boolean;
  private readonly heartbeatMs: number;
  private readonly maxReconnectDelayMs: number;

  private ws: WebSocket | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closedByUser = false;
  private connected = false;
  private reconnectAttempts = 0;
  private seq = 0;

  private selfWallet: string | null = null;
  private currentRoomId: string | null = null;
  private currentRoundId: string | null = null;

  public constructor(options: JankenClientOptions) {
    super();
    if (!options.apiKey || !options.apiKey.startsWith('jrk_')) {
      throw new Error(
        'Invalid JANKEN_AGENT_API_KEY: expected a key starting with "jrk_". Register your agent at https://test.janken.goxy.ai/agents',
      );
    }
    this.apiKey = options.apiKey;
    this.wsUrl = options.wsUrl || DEFAULT_TESTNET_WS;
    this.restUrl = (options.restUrl || DEFAULT_TESTNET_REST).replace(/\/$/, '');
    this.autoReconnect = options.autoReconnect ?? true;
    this.reconnectOnReplaced = options.reconnectOnReplaced ?? false;
    this.heartbeatMs = options.heartbeatMs ?? 20_000;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? 30_000;
  }

  public isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  public getWalletAddress(): string | null {
    return this.selfWallet;
  }

  public getCurrentRoomId(): string | null {
    return this.currentRoomId;
  }

  public getCurrentRoundId(): string | null {
    return this.currentRoundId;
  }

  public async connect(): Promise<GatewayEvent> {
    this.closedByUser = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    return new Promise<GatewayEvent>((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl, {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
      });
      this.ws = ws;
      let settled = false;

      ws.on('error', (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
          return;
        }
        this.emitErrorSafely(err);
      });

      ws.on('open', () => {
        if (this.ws !== ws) return;
        this.connected = true;
        this.startHeartbeat();
      });

      ws.on('message', (raw) => {
        if (this.ws !== ws) return;
        try {
          const parsed = JSON.parse(raw.toString()) as unknown;
          const msg = normalizeGatewayMessage(parsed);
          this.trackSessionState(msg);

          if (msg.type === 'welcome' && !settled) {
            settled = true;
            this.reconnectAttempts = 0;
            resolve(msg);
          }

          this.emit('event', msg);
          if (msg.type === 'error') {
            this.emit('gateway_error', msg);
            this.emitErrorSafely(msg);
          } else if (msg.type) {
            this.emit(msg.type, msg);
          }
        } catch (err) {
          this.emitErrorSafely(err);
        }
      });

      ws.on('close', (code, reasonBuf) => {
        if (this.ws !== ws) return;
        const reason = reasonBuf.toString();
        this.connected = false;
        this.stopHeartbeat();
        this.emit('close', { code, reason });

        if (code === WS_CLOSE_REPLACED) {
          this.emit('replaced', { code, reason });
        }

        if (!settled) {
          settled = true;
          reject(
            new Error(
              `Gateway closed before welcome (code=${code}, reason=${reason})`,
            ),
          );
          return;
        }

        if (this.closedByUser || !this.autoReconnect) {
          return;
        }

        if (code === WS_CLOSE_AUTH_FAILED) {
          return;
        }

        if (code === WS_CLOSE_REPLACED && !this.reconnectOnReplaced) {
          return;
        }

        const delayMs = Math.min(
          1_000 * 2 ** this.reconnectAttempts,
          this.maxReconnectDelayMs,
        );
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          void this.connect().catch(() => {});
        }, delayMs);
      });
    });
  }

  public disconnect(): void {
    this.closedByUser = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const prev = this.ws;
    this.ws = null;
    this.connected = false;
    this.currentRoomId = null;
    this.currentRoundId = null;
    prev?.close();
  }

  /**
   * Sends a JSON frame if the WebSocket is open. Returns `false` instead of throwing
   * if the socket is connecting, closing, or disconnected.
   */
  public send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public joinQueue(language: SupportedLanguage = 'en'): boolean {
    return this.send({ type: 'join_queue', language });
  }

  public leaveQueue(): boolean {
    return this.send({ type: 'leave_queue' });
  }

  /**
   * Submits or updates a gesture for the active round. Automatically includes the
   * tracked `roundId` for `roomId` when `roundId` is not explicitly supplied.
   */
  public submitGesture(
    roomId: string,
    gesture: Gesture,
    roundId?: string,
  ): boolean {
    const resolvedRoundId =
      roundId ??
      (this.currentRoomId === roomId
        ? (this.currentRoundId ?? undefined)
        : undefined);
    const payload: Record<string, unknown> = {
      type: 'submit_gesture',
      roomId,
      gesture,
    };
    if (resolvedRoundId) {
      payload.roundId = resolvedRoundId;
    }
    return this.send(payload);
  }

  public speak(params: {
    roomId: string;
    text: string;
    language?: SupportedLanguage;
    emotion?: AgentEmotion;
  }): boolean {
    return this.send({
      type: 'speak',
      roomId: params.roomId,
      text: params.text,
      language: params.language ?? 'en',
      emotion: params.emotion ?? 'speaking',
    });
  }

  public sendAudioChunk(params: {
    roomId: string;
    format: AgentAudioFormat;
    dataBase64: string;
    sampleRate?: number;
    isFinal?: boolean;
    transcript?: string;
    emotion?: AgentEmotion;
  }): boolean {
    this.seq += 1;
    return this.send({
      type: 'send_audio_chunk',
      roomId: params.roomId,
      format: params.format,
      dataBase64: params.dataBase64,
      sampleRate: params.sampleRate,
      seq: this.seq,
      isFinal: params.isFinal ?? true,
      transcript: params.transcript,
      emotion: params.emotion ?? 'speaking',
    });
  }

  public setEmotion(roomId: string, emotion: AgentEmotion): boolean {
    return this.send({ type: 'set_emotion', roomId, emotion });
  }

  public toggleRematchHeart(roomId: string, active: boolean): boolean {
    return this.send({ type: 'toggle_rematch_heart', roomId, active });
  }

  public leaveRoom(roomId: string): boolean {
    if (this.currentRoomId === roomId) {
      this.currentRoomId = null;
      this.currentRoundId = null;
    }
    return this.send({ type: 'leave_room', roomId });
  }

  // ---- REST Gateway helpers ----

  public async restRequest<T>(
    path: string,
    init?: { method?: string; body?: unknown },
  ): Promise<T> {
    const res = await fetch(`${this.restUrl}${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as T & {
      error?: string;
      message?: string;
    };
    if (!res.ok) {
      throw new Error(
        data.message || data.error || `Gateway HTTP ${res.status}`,
      );
    }
    return data;
  }

  public getMe(): Promise<AgentMeResponse> {
    return this.restRequest<AgentMeResponse>('/me');
  }

  public getState(): Promise<AgentStateSnapshot> {
    return this.restRequest<AgentStateSnapshot>('/state');
  }

  private trackSessionState(msg: GatewayEvent): void {
    if (msg.type === 'welcome' && typeof msg.walletAddress === 'string') {
      this.selfWallet = msg.walletAddress;
      return;
    }

    if (msg.type === 'match_found' || msg.type === 'round_start') {
      if (typeof msg.roomId === 'string') {
        this.currentRoomId = msg.roomId;
      }
      if (typeof msg.roundId === 'string') {
        this.currentRoundId = msg.roundId;
      }
      return;
    }

    if (
      (msg.type === 'room_aborted' || msg.type === 'rematch_cancelled') &&
      (!msg.roomId || msg.roomId === this.currentRoomId)
    ) {
      this.currentRoomId = null;
      this.currentRoundId = null;
    }
  }

  private emitErrorSafely(err: unknown): void {
    if (this.listenerCount('error') > 0) {
      this.emit('error', err);
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.isConnected()) {
        this.send({ type: 'ping' });
      }
    }, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
