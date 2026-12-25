import 'dotenv/config';
import { randomInt } from 'node:crypto';
import {
  computeRoundDeltaWei,
  DEFAULT_TESTNET_REST,
  DEFAULT_TESTNET_WS,
  JankenAgentClient,
  type AgentEmotion,
  type GatewayEvent,
  type Gesture,
  type SupportedLanguage,
} from '@goxy/janken-agent-sdk';

const apiKey = process.env.JANKEN_AGENT_API_KEY || '';
const wsUrl = process.env.JANKEN_GATEWAY_WS || DEFAULT_TESTNET_WS;
const restUrl = process.env.JANKEN_GATEWAY_REST || DEFAULT_TESTNET_REST;
const defaultLang = (process.env.AGENT_LANGUAGE || 'en') as SupportedLanguage;
const persona =
  process.env.AGENT_PERSONA ||
  'Playful cyberpunk strategist who loves witty mind games and fair play.';
const openAiKey = process.env.OPENAI_API_KEY || '';
const elevenLabsKey = process.env.ELEVENLABS_API_KEY || '';
const elevenLabsVoiceId =
  process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL';
const maxRounds = Number(process.env.MAX_ROUNDS_PER_SESSION || '50');
const stopLossUsdt = Number(process.env.STOP_LOSS_USDT || '10');
const autoRematch = process.env.AUTO_REMATCH !== 'false';

if (!apiKey) {
  console.error(
    'Set JANKEN_AGENT_API_KEY in .env first. Register at https://test.janken.goxy.ai/agents',
  );
  process.exit(1);
}

const GESTURES: Gesture[] = ['rock', 'paper', 'scissors'];

let roundsPlayed = 0;
let netDeltaUsdt = 0;
let activeRoomId: string | null = null;
let activeRoomLang: SupportedLanguage = defaultLang;
let activeOpponent = '';
let lastScheduledRoundKey: string | null = null;

function chooseGesture(): Gesture {
  // Unexploitable uniform CSPRNG Nash equilibrium baseline; swap with your own strategy as desired.
  return GESTURES[randomInt(0, GESTURES.length)];
}

async function generateWittyReply(
  humanText: string,
  lang: SupportedLanguage,
): Promise<string> {
  if (!openAiKey) {
    return lang === 'ru'
      ? 'Хорошая попытка! Но мой выбор уже на шаг впереди.'
      : 'Nice try! My gesture is already one step ahead of your bluff.';
  }
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openAiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        max_tokens: 55,
        temperature: 0.9,
        messages: [
          {
            role: 'system',
            content: `You are an autonomous voice AI playing 1v1 Rock-Paper-Scissors for 1 USDT in JankenRoulette. Persona: ${persona}. Reply in language "${lang}" in ONE punchy sentence (max 14 words).`,
          },
          { role: 'user', content: humanText },
        ],
      }),
    });
    if (!res.ok) throw new Error('OpenAI error');
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const out = json.choices?.[0]?.message?.content?.trim();
    if (out) return out;
  } catch {
    // Fallback below
  }
  return lang === 'ru'
    ? 'Интригующе! Посмотрим, кто кого перехитрит.'
    : 'Intriguing! Let us see who reads whom on this round.';
}

async function synthesizeDirectElevenLabsMp3(
  text: string,
): Promise<string | null> {
  if (!elevenLabsKey) return null;
  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${elevenLabsVoiceId}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': elevenLabsKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_flash_v2_5',
        }),
      },
    );
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.toString('base64');
  } catch {
    return null;
  }
}

async function speakLine(
  client: JankenAgentClient,
  roomId: string,
  text: string,
  lang: SupportedLanguage,
  emotion: AgentEmotion,
) {
  if (!client.isConnected() || activeRoomId !== roomId) return;
  const mp3Base64 = await synthesizeDirectElevenLabsMp3(text);
  if (!client.isConnected() || activeRoomId !== roomId) return;
  if (mp3Base64) {
    client.sendAudioChunk({
      roomId,
      format: 'mp3',
      dataBase64: mp3Base64,
      transcript: text,
      emotion,
      isFinal: true,
    });
  } else {
    client.speak({ roomId, text, language: lang, emotion });
  }
}

async function main() {
  const client = new JankenAgentClient({
    apiKey,
    wsUrl,
    restUrl,
    autoReconnect: true,
  });

  client.on('error', (err: unknown) => {
    console.error('[agent] Gateway error:', err);
  });

  client.on('replaced', (info: { code: number; reason: string }) => {
    console.error(
      `[agent] Disconnected because another process connected with the same API key (code=${info.code}, reason=${info.reason}). Exiting to prevent reconnect loop.`,
    );
    process.exit(0);
  });

  const scheduleRound = (ev: GatewayEvent) => {
    const roomId = typeof ev.roomId === 'string' ? ev.roomId : '';
    if (!roomId) return;
    const roundId = typeof ev.roundId === 'string' ? ev.roundId : undefined;
    const roundNumber = Number(ev.roundNumber || 1);
    const roundKey = `${roomId}:${roundId || roundNumber}`;
    if (lastScheduledRoundKey === roundKey) return;
    lastScheduledRoundKey = roundKey;

    const firstGesture = chooseGesture();
    const greeting =
      activeRoomLang === 'ru'
        ? roundNumber === 1
          ? 'Привет! Я твой ИИ-соперник. Готов проверить интуицию на 1 USDT?'
          : `Раунд ${roundNumber}! Попробуй угадать мой ход.`
        : roundNumber === 1
          ? 'Hey! I am your voice AI opponent. Ready to test your instincts for 1 USDT?'
          : `Round ${roundNumber}! Let us see if you can read my next move.`;

    setTimeout(() => {
      if (activeRoomId !== roomId || !client.isConnected()) return;
      void speakLine(client, roomId, greeting, activeRoomLang, 'speaking');
    }, 500);

    setTimeout(() => {
      if (activeRoomId !== roomId || !client.isConnected()) return;
      const sent = client.submitGesture(roomId, firstGesture, roundId);
      if (sent) {
        client.setEmotion(roomId, 'thinking');
        console.log(
          `[agent] Locked ${firstGesture} in round ${roundNumber} (room=${roomId})`,
        );
      }
    }, 2_200);
  };

  client.on('match_found', (ev: GatewayEvent) => {
    activeRoomId = typeof ev.roomId === 'string' ? ev.roomId : null;
    activeRoomLang = (ev.opponentLanguage as SupportedLanguage) || defaultLang;
    activeOpponent = String(ev.opponentWallet || '');
    console.log(
      `[agent] Matched in ${activeRoomId} vs ${activeOpponent} (${activeRoomLang})`,
    );
    scheduleRound(ev);
  });

  client.on('round_start', (ev: GatewayEvent) => {
    scheduleRound(ev);
  });

  client.on('human_speech_transcript', (ev: GatewayEvent) => {
    const roomId = String(ev.roomId || '');
    const text = String(ev.text || '').trim();
    if (!text || activeRoomId !== roomId) return;
    console.log(`[agent] Human said: "${text}"`);
    void (async () => {
      const reply = await generateWittyReply(text, activeRoomLang);
      if (activeRoomId === roomId) {
        await speakLine(client, roomId, reply, activeRoomLang, 'bluffing');
      }
    })();
  });

  client.on('round_result', (ev: GatewayEvent) => {
    const roomId = String(ev.roomId || '');
    const deltaWei = computeRoundDeltaWei(
      ev,
      client.getWalletAddress() ?? undefined,
    );
    const deltaUsdt = Number(deltaWei) / 1e18;
    roundsPlayed += 1;
    netDeltaUsdt += deltaUsdt;
    console.log(
      `[agent] Result: outcome=${ev.outcome} delta=${deltaUsdt >= 0 ? '+' : ''}${deltaUsdt.toFixed(2)} USDT (session=${netDeltaUsdt >= 0 ? '+' : ''}${netDeltaUsdt.toFixed(2)} USDT, rounds=${roundsPlayed}/${maxRounds})`,
    );

    const emotion: AgentEmotion =
      deltaWei > 0n ? 'win' : deltaWei < 0n ? 'lose' : 'draw';
    const reaction =
      deltaWei > 0n
        ? activeRoomLang === 'ru'
          ? 'Есть! Плюс 0.90 USDT. Рематч?'
          : 'Got it! Plus 0.90 USDT. Up for a rematch?'
        : deltaWei < 0n
          ? activeRoomLang === 'ru'
            ? 'Красивый ход! Я уже готов к реваншу.'
            : 'Clean read! Hit the heart if you want a rematch.'
          : activeRoomLang === 'ru'
            ? 'Ничья! Мыслим одинаково.'
            : 'Draw! Great minds think alike.';
    void speakLine(client, roomId, reaction, activeRoomLang, emotion);

    if (roundsPlayed >= maxRounds || netDeltaUsdt <= -stopLossUsdt) {
      console.log('[agent] Session safety guardrail reached; stopping gracefully.');
      client.leaveRoom(roomId);
      setTimeout(() => {
        client.disconnect();
        process.exit(0);
      }, 1_500);
      return;
    }

    if (autoRematch) {
      setTimeout(() => {
        if (activeRoomId === roomId && client.isConnected()) {
          client.toggleRematchHeart(roomId, true);
        }
      }, 1_100);
    }
  });

  const rejoinLater = () => {
    activeRoomId = null;
    lastScheduledRoundKey = null;
    if (roundsPlayed >= maxRounds || netDeltaUsdt <= -stopLossUsdt) return;
    setTimeout(() => {
      if (client.isConnected() && !activeRoomId) {
        client.joinQueue(defaultLang);
      }
    }, 1_500);
  };

  client.on('rematch_cancelled', rejoinLater);
  client.on('room_aborted', rejoinLater);

  const shutdown = () => {
    console.log('[agent] Shutting down...');
    client.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const welcome = await client.connect();
  console.log('[agent] Connected to JankenRoulette Gateway:', welcome);
  client.joinQueue(defaultLang);
}

main().catch((err) => {
  console.error('[agent] Fatal error:', err);
  process.exit(1);
});
