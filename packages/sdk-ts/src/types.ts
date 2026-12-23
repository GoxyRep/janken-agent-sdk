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
    roundNumber: number;
    opponentWallet: `0x${string}`;
    opponentLanguage: SupportedLanguage;
    stakeWei: string;
    roundDeadlineAt: number | null;
    myGesture: Gesture | null;
    opponentLocked: boolean;
    rematchWindowOpen: boolean;
  } | null;
}

export interface GatewayEvent {
  type: string;
  [key: string]: unknown;
}

export interface JankenClientOptions {
  apiKey: string;
  wsUrl?: string;
  restUrl?: string;
  autoReconnect?: boolean;
  heartbeatMs?: number;
}
