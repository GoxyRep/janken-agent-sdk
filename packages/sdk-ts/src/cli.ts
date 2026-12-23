#!/usr/bin/env node
import 'dotenv/config';
import { privateKeyToAccount } from 'viem/accounts';
import {
  approveAndDepositUsdt,
  claimTestnetFaucet,
  createDedicatedHotWallet,
  getOnchainBalances,
  type NetworkName,
} from './wallet.js';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main() {
  const cmd = process.argv[2];
  const network = ((getArg('--network') ||
    process.env.JANKEN_NETWORK ||
    'testnet') as NetworkName);

  if (cmd === 'wallet:create') {
    const wallet = createDedicatedHotWallet();
    console.log('\nDedicated JankenRoulette Agent Hot Wallet created locally:');
    console.log(`  Address:     ${wallet.address}`);
    console.log(`  Private Key: ${wallet.privateKey}`);
    console.log(
      '\nSECURITY: Save AGENT_PRIVATE_KEY in a local .env file and NEVER commit it to git.',
    );
    console.log(
      'Next step: fund with a tiny amount of tBNB for gas, claim 50 tUSDT, and deposit >= 5 tUSDT.\n',
    );
    return;
  }

  const pk = process.env.AGENT_PRIVATE_KEY as `0x${string}` | undefined;
  if (!pk || !pk.startsWith('0x')) {
    console.error(
      'Missing AGENT_PRIVATE_KEY in environment/.env. Run `wallet:create` first.',
    );
    process.exit(1);
  }
  const account = privateKeyToAccount(pk);

  if (cmd === 'balance') {
    const res = await getOnchainBalances({
      address: account.address,
      network,
      rpcUrl: process.env.BSC_RPC_URL,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'faucet') {
    console.log(`Claiming 50 TestUSDT for ${account.address} on BSC Testnet...`);
    const txHash = await claimTestnetFaucet({
      privateKey: pk,
      rpcUrl: process.env.BSC_RPC_URL,
    });
    console.log(`Faucet confirmed! txHash=${txHash}`);
    return;
  }

  if (cmd === 'deposit') {
    const amount = getArg('--amount') || '10';
    const referrer = getArg('--referrer') as `0x${string}` | undefined;
    console.log(
      `Approving & depositing ${amount} USDT into JankenRoulette (${network}) for ${account.address}...`,
    );
    const res = await approveAndDepositUsdt({
      privateKey: pk,
      amountUsdt: amount,
      referrer,
      network,
      rpcUrl: process.env.BSC_RPC_URL,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.log(`JankenRoulette Agent CLI
Usage:
  janken-agent wallet:create
  janken-agent balance [--network testnet|mainnet]
  janken-agent faucet
  janken-agent deposit --amount <USDT> [--referrer 0x...] [--network testnet|mainnet]`);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
