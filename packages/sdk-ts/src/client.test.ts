import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import {
  computeRoundDeltaWei,
  JankenAgentClient,
  normalizeGatewayMessage,
  WS_CLOSE_REPLACED,
} from './client.js';
import { createDedicatedHotWallet, NETWORK_PRESETS } from './wallet.js';

test('JankenAgentClient validates jrk_ API key prefix and non-throwing send()', () => {
  assert.throws(
    () => new JankenAgentClient({ apiKey: 'invalid_key' }),
    /Invalid JANKEN_AGENT_API_KEY/,
  );
  const client = new JankenAgentClient({ apiKey: 'jrk_test_1234567890' });
  assert.equal(client.isConnected(), false);
  assert.equal(client.send({ type: 'ping' }), false);
  assert.equal(client.joinQueue('en'), false);
});

test('createDedicatedHotWallet generates valid EVM address and private key', () => {
  const wallet = createDedicatedHotWallet();
  assert.match(wallet.address, /^0x[a-fA-F0-9]{40}$/);
  assert.match(wallet.privateKey, /^0x[a-fA-F0-9]{64}$/);
});

test('NETWORK_PRESETS.testnet defaults to official BNB Chain dataseed with fallbacks', () => {
  assert.equal(
    NETWORK_PRESETS.testnet.rpcUrl,
    'https://bsc-testnet-dataseed.bnbchain.org',
  );
  assert.ok(NETWORK_PRESETS.testnet.fallbackRpcUrls.length >= 2);
});

test('normalizeGatewayMessage unwraps { type, data } envelopes and error frames', () => {
  const unwrapped = normalizeGatewayMessage({
    type: 'match_found',
    data: {
      roomId: 'room-1',
      roundId: '0x1111',
      opponentLanguage: 'ru',
    },
  });
  assert.equal(unwrapped.type, 'match_found');
  assert.equal(unwrapped.roomId, 'room-1');
  assert.equal(unwrapped.roundId, '0x1111');
  assert.equal(unwrapped.opponentLanguage, 'ru');
  assert.deepEqual(unwrapped.data, {
    roomId: 'room-1',
    roundId: '0x1111',
    opponentLanguage: 'ru',
  });

  const flatError = normalizeGatewayMessage({
    type: 'error',
    error: 'STALE_ROUND_ID',
    message: 'Round already changed',
  });
  assert.equal(flatError.code, 'STALE_ROUND_ID');
  assert.equal(flatError.error, 'STALE_ROUND_ID');
  assert.equal(flatError.message, 'Round already changed');
});

test('computeRoundDeltaWei handles server yourDeltaWei and fallback outcomes', () => {
  assert.equal(
    computeRoundDeltaWei({ type: 'round_result', yourDeltaWei: '900000000000000000' }),
    900_000_000_000_000_000n,
  );
  assert.equal(
    computeRoundDeltaWei({ type: 'round_result', yourDeltaWei: '-1000000000000000000' }),
    -1_000_000_000_000_000_000n,
  );
  assert.equal(
    computeRoundDeltaWei({ type: 'round_result', outcome: 'draw' }),
    0n,
  );
  assert.equal(
    computeRoundDeltaWei(
      {
        type: 'round_result',
        outcome: 'player1_win',
        winnerWallet: '0xAaAa000000000000000000000000000000000001',
        stakeWei: '1000000000000000000',
      },
      '0xaaaa000000000000000000000000000000000001',
    ),
    900_000_000_000_000_000n,
  );
  assert.equal(
    computeRoundDeltaWei(
      {
        type: 'round_result',
        outcome: 'player2_win',
        winnerWallet: '0xBbBb000000000000000000000000000000000002',
        stakeWei: '1000000000000000000',
      },
      '0xaaaa000000000000000000000000000000000001',
    ),
    -1_000_000_000_000_000_000n,
  );
});

test('JankenAgentClient tracks roundId from enveloped match_found and halts reconnect on 4001', async () => {
  const receivedFrames: Array<Record<string, unknown>> = [];
  let connectionCount = 0;

  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const { port } = wss.address() as AddressInfo;

  wss.on('connection', (socket) => {
    connectionCount += 1;
    socket.send(
      JSON.stringify({
        type: 'welcome',
        data: {
          agentId: 'agent-1',
          walletAddress: '0x1111111111111111111111111111111111111111',
          protocolVersion: '4.0.3',
        },
      }),
    );

    socket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      receivedFrames.push(msg);

      if (msg.type === 'join_queue') {
        socket.send(
          JSON.stringify({
            type: 'match_found',
            data: {
              roomId: 'room-42',
              roundId: '0xabcdef',
              roundNumber: 1,
              opponentLanguage: 'en',
            },
          }),
        );
      } else if (msg.type === 'submit_gesture') {
        socket.send(
          JSON.stringify({
            type: 'error',
            error: 'TEST_NON_FATAL',
            message: 'Testing safe error dispatch without crash',
          }),
        );
        socket.close(WS_CLOSE_REPLACED, 'REPLACED_BY_NEW_CONNECTION');
      }
    });
  });

  try {
    const client = new JankenAgentClient({
      apiKey: 'jrk_test_live_ws',
      wsUrl: `ws://127.0.0.1:${port}`,
      autoReconnect: true,
      heartbeatMs: 60_000,
    });

    let matchedRoomId = '';
    let replacedCode = 0;
    let gatewayErrorCode = '';

    client.on('match_found', (ev) => {
      matchedRoomId = String(ev.roomId || '');
      client.submitGesture(matchedRoomId, 'rock');
    });
    client.on('gateway_error', (ev) => {
      gatewayErrorCode = String(ev.code || '');
    });
    client.on('replaced', (ev: { code: number }) => {
      replacedCode = ev.code;
    });

    const welcome = await client.connect();
    assert.equal(welcome.agentId, 'agent-1');
    assert.equal(
      client.getWalletAddress(),
      '0x1111111111111111111111111111111111111111',
    );
    assert.equal(client.joinQueue('en'), true);

    await new Promise((r) => setTimeout(r, 250));

    assert.equal(matchedRoomId, 'room-42');
    assert.equal(gatewayErrorCode, 'TEST_NON_FATAL');
    assert.equal(replacedCode, WS_CLOSE_REPLACED);

    const submitMsg = receivedFrames.find((f) => f.type === 'submit_gesture');
    assert.ok(submitMsg);
    assert.equal(submitMsg.roomId, 'room-42');
    assert.equal(submitMsg.gesture, 'rock');
    assert.equal(submitMsg.roundId, '0xabcdef');

    // Wait past initial backoff to ensure 4001 did NOT trigger reconnect loop
    await new Promise((r) => setTimeout(r, 1_200));
    assert.equal(connectionCount, 1);

    client.disconnect();
  } finally {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }
});
