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

export class JankenAgentClient extends EventEmitter {
  private readonly apiKey: string;
  private readonly wsUrl: string;
  private readonly restUrl: string;
  private readonly autoReconnect: boolean;
  private readonly heartbeatMs: number;

  private ws: WebSocket | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closedByUser = false;
  private connected = false;
  private seq = 0;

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
    this.heartbeatMs = options.heartbeatMs ?? 20_000;
  }

  public isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  public async connect(): Promise<GatewayEvent> {
    this.closedByUser = false;
    return new Promise<GatewayEvent>((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl, {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
      });
      this.ws = ws;
      let settled = false;

      const onError = (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.emit('error', err);
      };

      ws.once('error', onError);

      ws.on('open', () => {
        this.connected = true;
        this.startHeartbeat();
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as GatewayEvent;
          if (msg.type === 'welcome' && !settled) {
            settled = true;
            ws.off('error', onError);
            resolve(msg);
          }
          this.emit('event', msg);
          if (msg.type) {
            this.emit(msg.type, msg);
          }
        } catch (err) {
          this.emit('error', err);
        }
      });

      ws.on('close', (code, reason) => {
        this.connected = false;
        this.stopHeartbeat();
        this.emit('close', { code, reason: reason.toString() });
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `Gateway closed before welcome (code=${code}, reason=${reason.toString()})`,
            ),
          );
        } else if (this.autoReconnect && !this.closedByUser) {
          this.reconnectTimer = setTimeout(() => {
            void this.connect().catch(() => {});
          }, 3_000);
        }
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
    this.ws?.close();
    this.ws = null;
    this.connected = false;
  }

  public send(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket is not open; call connect() first.');
    }
    this.ws.send(JSON.stringify(payload));
  }

  public joinQueue(language: SupportedLanguage = 'en'): void {
    this.send({ type: 'join_queue', language });
  }

  public leaveQueue(): void {
    this.send({ type: 'leave_queue' });
  }

  public submitGesture(roomId: string, gesture: Gesture): void {
    this.send({ type: 'submit_gesture', roomId, gesture });
  }

  public speak(params: {
    roomId: string;
    text: string;
    language?: SupportedLanguage;
    emotion?: AgentEmotion;
  }): void {
    this.send({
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
  }): void {
    this.seq += 1;
    this.send({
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

  public setEmotion(roomId: string, emotion: AgentEmotion): void {
    this.send({ type: 'set_emotion', roomId, emotion });
  }

  public toggleRematchHeart(roomId: string, active: boolean): void {
    this.send({ type: 'toggle_rematch_heart', roomId, active });
  }

  public leaveRoom(roomId: string): void {
    this.send({ type: 'leave_room', roomId });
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
