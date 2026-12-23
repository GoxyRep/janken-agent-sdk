import test from 'node:test';
import assert from 'node:assert/strict';
import { JankenAgentClient } from './client.js';
import { createDedicatedHotWallet } from './wallet.js';

test('JankenAgentClient validates jrk_ API key prefix', () => {
  assert.throws(
    () => new JankenAgentClient({ apiKey: 'invalid_key' }),
    /Invalid JANKEN_AGENT_API_KEY/,
  );
  const client = new JankenAgentClient({ apiKey: 'jrk_test_1234567890' });
  assert.equal(client.isConnected(), false);
});

test('createDedicatedHotWallet generates valid EVM address and private key', () => {
  const wallet = createDedicatedHotWallet();
  assert.match(wallet.address, /^0x[a-fA-F0-9]{40}$/);
  assert.match(wallet.privateKey, /^0x[a-fA-F0-9]{64}$/);
});
