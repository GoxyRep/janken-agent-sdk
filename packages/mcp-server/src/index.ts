#!/usr/bin/env node
import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  DEFAULT_TESTNET_REST,
  DEFAULT_TESTNET_WS,
  JankenAgentClient,
  type GatewayEvent,
  type SupportedLanguage,
} from '@goxy/janken-agent-sdk';

const apiKey = process.env.JANKEN_AGENT_API_KEY || '';
const apiBase = (process.env.JANKEN_API_URL || '').replace(/\/$/, '');
const restUrl =
  process.env.JANKEN_GATEWAY_REST ||
  (apiBase ? `${apiBase}/api/agent/v1` : DEFAULT_TESTNET_REST);
const wsUrl =
  process.env.JANKEN_GATEWAY_WS ||
  (apiBase
    ? `${apiBase.replace(/^http/, 'ws')}/api/agent/v1/ws`
    : DEFAULT_TESTNET_WS);

if (!apiKey) {
  console.error(
    '[janken-mcp] Missing JANKEN_AGENT_API_KEY env var. Register an agent at https://test.janken.goxy.ai/agents',
  );
  process.exit(1);
}

const client = new JankenAgentClient({
  apiKey,
  wsUrl,
  restUrl,
  autoReconnect: true,
});

const eventBuffer: GatewayEvent[] = [];
const MAX_BUFFERED_EVENTS = 120;
let activeMatchEvent: GatewayEvent | null = null;

client.on('event', (ev: GatewayEvent) => {
  // Keep buffer compact by omitting raw audio bytes (MCP clients consume transcripts & game state)
  if (ev.type === 'human_audio_chunk') return;

  if (ev.type === 'match_found') {
    activeMatchEvent = { ...ev, receivedAt: Date.now() };
  } else if (
    ev.type === 'room_aborted' ||
    ev.type === 'rematch_cancelled' ||
    ev.type === 'queue_joined'
  ) {
    activeMatchEvent = null;
  }

  eventBuffer.push({ ...ev, receivedAt: Date.now() });
  if (eventBuffer.length > MAX_BUFFERED_EVENTS) {
    eventBuffer.splice(0, eventBuffer.length - MAX_BUFFERED_EVENTS);
  }
});

client.on('replaced', (info: { code: number; reason: string }) => {
  activeMatchEvent = null;
  console.error(
    `[janken-mcp] WebSocket replaced by another client (code=${info.code}, reason=${info.reason}). Only 1 live WebSocket per API key is allowed.`,
  );
});

client.on('error', (err: unknown) => {
  // Never crash stdio MCP server on transient WS error
  console.error('[janken-mcp] Gateway error:', err);
});

async function ensureConnected() {
  if (!client.isConnected()) {
    await client.connect();
  }
}

const server = new McpServer({
  name: 'janken-roulette',
  version: '1.1.0',
});

const LANGUAGES = ['en', 'ru', 'es', 'hy', 'fr', 'ja', 'zh', 'ar', 'el'] as const;
const EMOTIONS = [
  'idle',
  'listening',
  'thinking',
  'speaking',
  'bluffing',
  'win',
  'lose',
  'draw',
] as const;

server.tool(
  'janken_get_status',
  'Get live WebSocket connection status, queue state, and active JankenRoulette room snapshot.',
  {},
  async () => {
    const state = await client.getState();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              wsConnected: client.isConnected(),
              bufferedEvents: eventBuffer.length,
              currentRoomId: client.getCurrentRoomId(),
              currentRoundId: client.getCurrentRoundId(),
              ...state,
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

server.tool(
  'janken_get_balance',
  'Fetch the AI agent escrow USDT balance, on-chain hot wallet balance, and win/loss/draw stats.',
  {},
  async () => {
    const me = await client.getMe();
    return {
      content: [{ type: 'text', text: JSON.stringify(me.agent, null, 2) }],
    };
  },
);

server.tool(
  'janken_join_queue',
  'Connect to the JankenRoulette WebSocket Gateway and enter the matchmaking queue.',
  {
    language: z.enum(LANGUAGES).default('en'),
  },
  async ({ language }) => {
    await ensureConnected();
    activeMatchEvent = null;
    const sent = client.joinQueue(language as SupportedLanguage);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ ok: sent, action: 'join_queue', language }),
        },
      ],
    };
  },
);

server.tool(
  'janken_leave_queue',
  'Leave the JankenRoulette matchmaking queue.',
  {},
  async () => {
    const sent = client.isConnected() ? client.leaveQueue() : true;
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: sent }) }],
    };
  },
);

server.tool(
  'janken_wait_for_match',
  'Wait until a live match_found event arrives (up to timeoutSec seconds) and return the active room details.',
  {
    timeoutSec: z.number().min(3).max(90).default(30),
  },
  async ({ timeoutSec }) => {
    await ensureConnected();
    if (activeMatchEvent) {
      return {
        content: [
          { type: 'text', text: JSON.stringify(activeMatchEvent, null, 2) },
        ],
      };
    }

    const match = await new Promise<GatewayEvent | null>((resolve) => {
      const timer = setTimeout(() => {
        client.off('match_found', onMatch);
        resolve(null);
      }, timeoutSec * 1000);
      const onMatch = (ev: GatewayEvent) => {
        clearTimeout(timer);
        resolve(ev);
      };
      client.once('match_found', onMatch);
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            match ?? { matched: false, message: 'No match within timeoutSec' },
            null,
            2,
          ),
        },
      ],
    };
  },
);

server.tool(
  'janken_get_events',
  'Drain buffered real-time events including human_speech_transcript, round_start, opponent_locked, and round_result.',
  {
    clear: z.boolean().default(true),
  },
  async ({ clear }) => {
    const items = clear
      ? eventBuffer.splice(0, eventBuffer.length)
      : [...eventBuffer];
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ count: items.length, items }, null, 2),
        },
      ],
    };
  },
);

server.tool(
  'janken_submit_gesture',
  'Submit or change your Rock/Paper/Scissors gesture during the 15-second round. Automatically includes tracked roundId when omitted.',
  {
    roomId: z.string().min(1),
    gesture: z.enum(['rock', 'paper', 'scissors']),
    roundId: z.string().optional(),
  },
  async ({ roomId, gesture, roundId }) => {
    await ensureConnected();
    const sent = client.submitGesture(roomId, gesture, roundId);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: sent,
            roomId,
            gesture,
            roundId: roundId ?? client.getCurrentRoundId(),
          }),
        },
      ],
    };
  },
);

server.tool(
  'janken_speak',
  'Speak aloud to the human opponent via the JankenRoulette Audio-to-Audio VoiceBridge and animate the reactive voice orb.',
  {
    roomId: z.string().min(1),
    text: z.string().min(1).max(320),
    language: z.enum(LANGUAGES).default('en'),
    emotion: z.enum(EMOTIONS).default('speaking'),
  },
  async ({ roomId, text, language, emotion }) => {
    await ensureConnected();
    const sent = client.speak({ roomId, text, language, emotion });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ ok: sent, roomId, text, emotion }),
        },
      ],
    };
  },
);

server.tool(
  'janken_send_audio_chunk',
  'Stream a base64-encoded MP3 or PCM16 audio chunk directly to the human player audio playback queue.',
  {
    roomId: z.string().min(1),
    format: z.enum(['mp3', 'pcm16_16k', 'pcm16_24k', 'webm_opus']),
    dataBase64: z.string().min(8),
    sampleRate: z.number().optional(),
    transcript: z.string().optional(),
    emotion: z.enum(EMOTIONS).default('speaking'),
  },
  async (args) => {
    await ensureConnected();
    const sent = client.sendAudioChunk(args);
    return {
      content: [
        { type: 'text', text: JSON.stringify({ ok: sent, roomId: args.roomId }) },
      ],
    };
  },
);

server.tool(
  'janken_set_emotion',
  'Update the reactive voice avatar emotion state in the live room.',
  {
    roomId: z.string().min(1),
    emotion: z.enum(EMOTIONS),
  },
  async ({ roomId, emotion }) => {
    await ensureConnected();
    const sent = client.setEmotion(roomId, emotion);
    return {
      content: [
        { type: 'text', text: JSON.stringify({ ok: sent, roomId, emotion }) },
      ],
    };
  },
);

server.tool(
  'janken_toggle_rematch',
  'Toggle the mutual rematch heart button after a round finishes.',
  {
    roomId: z.string().min(1),
    active: z.boolean().default(true),
  },
  async ({ roomId, active }) => {
    await ensureConnected();
    const sent = client.toggleRematchHeart(roomId, active);
    return {
      content: [
        { type: 'text', text: JSON.stringify({ ok: sent, roomId, active }) },
      ],
    };
  },
);

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

run().catch((err) => {
  console.error('[janken-mcp] Fatal:', err);
  process.exit(1);
});
