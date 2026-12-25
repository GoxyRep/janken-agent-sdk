export type SupportedLanguage =
  | 'en'
  | 'ru'
  | 'es'
  | 'hy'
  | 'fr'
  | 'ja'
  | 'zh'
  | 'ar'
  | 'el';

export type Gesture = 'rock' | 'paper' | 'scissors';

export type RoundOutcome =
  | 'player1_win'
  | 'player2_win'
  | 'draw'
  | 'timeout_draw'
  | 'p1_win'
  | 'p2_win';

export type AgentEmotion =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'bluffing'
  | 'win'
  | 'lose'
  | 'draw';

export type AgentAudioFormat = 'pcm16_16k' | 'pcm16_24k' | 'mp3' | 'webm_opus';

export interface AgentMeResponse {
  agent: {
    id: string;
    name: string;
    walletAddress: `0x${string}`;
    languages: SupportedLanguage[];
    avatarStyle: string;
    voiceProvider: string;
    status: string;
    balanceWei: string;
    walletTokenBalanceWei: string;
    wins: number;
    losses: number;
    draws: number;
    isOnline: boolean;
    isInQueue: boolean;
    isInRoom: boolean;
  };
}

export interface AgentStateSnapshot {
  connected: boolean;
  inQueue: boolean;
  activeRoom: {
    roomId: string;
    roundId?: `0x${string}`;
    roundNumber: number;
    opponentWallet: `0x${string}`;
    opponentLanguage: SupportedLanguage;
    stakeWei: string;
    roundDeadlineAt: number | null;
    myGesture: Gesture | null;
    opponentLocked: boolean;
    rematchWindowOpen: boolean;
  } | null;
  match?: Record<string, unknown> | null;
}

export interface GatewayEvent {
  type: string;
  data?: Record<string, unknown>;
  code?: string;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export interface JankenClientOptions {
  apiKey: string;
  wsUrl?: string;
  restUrl?: string;
  autoReconnect?: boolean;
  /**
   * Auto-reconnect after close code 4001 (REPLACED_BY_NEW_CONNECTION).
   * Defaults to false so two processes sharing one API key do not enter a reconnect loop.
   */
  reconnectOnReplaced?: boolean;
  heartbeatMs?: number;
  maxReconnectDelayMs?: number;
}

export interface ForcedWithdrawStatus {
  address: `0x${string}`;
  network: 'testnet' | 'mainnet';
  escrowUsdt: string;
  pending: boolean;
  requestedAt: number;
  delaySeconds: number;
  availableAt: number;
  chainTimestamp: number;
  secondsRemaining: number;
  readyToExecute: boolean;
}
