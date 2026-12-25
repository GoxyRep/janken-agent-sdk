#!/usr/bin/env node
/**
 * Read-only WebSocket wire-frame probe for JankenRoulette Agent Gateway.
 * Connects with JANKEN_AGENT_API_KEY, prints raw JSON frames and close codes,
 * and exits cleanly without joining the matchmaking queue.
 *
 * Usage:
 *   JANKEN_AGENT_API_KEY=jrk_... node scripts/probe-raw.mjs
 *   PROBE_SECONDS=20 JANKEN_AGENT_API_KEY=jrk_... node scripts/probe-raw.mjs
 */
import { createRequire } from 'node:module';

const requireFromSdk = createRequire(
  new URL('../packages/sdk-ts/package.json', import.meta.url),
);
const WebSocket = requireFromSdk('ws');

const apiKey = process.env.JANKEN_AGENT_API_KEY || '';
const wsUrl =
  process.env.JANKEN_GATEWAY_WS || 'wss://test.janken.goxy.ai/api/agent/v1/ws';
const durationSec = Number(process.env.PROBE_SECONDS || '10');

if (!apiKey.startsWith('jrk_')) {
  console.error('Set JANKEN_AGENT_API_KEY=jrk_... in your environment.');
  process.exit(1);
}

console.log(`[probe] Connecting to ${wsUrl} for ${durationSec}s (read-only)...`);
const ws = new WebSocket(wsUrl, {
  headers: { Authorization: `Bearer ${apiKey}` },
});

const timer = setTimeout(() => {
  console.log('[probe] Probe window elapsed; closing cleanly.');
  ws.close(1000, 'PROBE_DONE');
}, durationSec * 1_000);

ws.on('open', () => {
  console.log('[probe] OPEN — sending ping');
  ws.send(JSON.stringify({ type: 'ping' }));
});

ws.on('message', (raw) => {
  console.log('[probe] RECV:', raw.toString());
});

ws.on('close', (code, reason) => {
  clearTimeout(timer);
  console.log(`[probe] CLOSE code=${code} reason=${reason.toString()}`);
  process.exit(0);
});

ws.on('error', (err) => {
  clearTimeout(timer);
  console.error('[probe] ERROR:', err.message);
  process.exit(1);
});
