import {
  type Chain,
  createPublicClient,
  createWalletClient,
  fallback,
  formatEther,
  formatUnits,
  http,
  parseAbi,
  parseUnits,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bsc, bscTestnet } from 'viem/chains';
import type { ForcedWithdrawStatus } from './types.js';

export type NetworkName = 'testnet' | 'mainnet';

export interface NetworkPreset {
  chain: Chain;
  rpcUrl: string;
  fallbackRpcUrls: string[];
  escrowContract: `0x${string}`;
  usdtToken: `0x${string}`;
  decimals: number;
  symbol: string;
}

export const NETWORK_PRESETS: Record<NetworkName, NetworkPreset> = {
  testnet: {
    chain: bscTestnet,
    rpcUrl: 'https://bsc-testnet-dataseed.bnbchain.org',
    fallbackRpcUrls: [
      'https://bsc-testnet-dataseed.bnbchain.org',
      'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
      'https://bsc-testnet-rpc.publicnode.com',
    ],
    escrowContract:
      '0x56b641D92A0C77f4690F72B053f4189e9319Cc92' as `0x${string}`,
    usdtToken:
      '0x1F549c6A6e3a64cBf763f8adC9DA362Eb610295A' as `0x${string}`,
    decimals: 18,
    symbol: 'tUSDT',
  },
  mainnet: {
    chain: bsc,
    rpcUrl: 'https://bsc-dataseed.binance.org',
    fallbackRpcUrls: [
      'https://bsc-dataseed.binance.org',
      'https://bsc-dataseed1.defibit.io',
      'https://bsc-rpc.publicnode.com',
    ],
    escrowContract:
      '0x0000000000000000000000000000000000000000' as `0x${string}`,
    usdtToken:
      '0x55d398326f99059fF775485246999027B3197955' as `0x${string}`,
    decimals: 18,
    symbol: 'USDT',
  },
};

function buildTransport(preset: NetworkPreset, rpcUrl?: string) {
  if (rpcUrl) {
    return http(rpcUrl);
  }
  return fallback(preset.fallbackRpcUrls.map((url) => http(url)));
}

const ERC20_FAUCET_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function claimFaucet() external',
]);

const ESCROW_ABI = parseAbi([
  'function balances(address player) view returns (uint256)',
  'function deposit(uint256 amount, address referrer) external',
  'function FORCED_WITHDRAW_DELAY() view returns (uint256)',
  'function forcedWithdrawRequests(address player) view returns (uint256)',
  'function requestForcedWithdraw() external',
  'function cancelForcedWithdraw() external',
  'function executeForcedWithdraw() external',
  'error ForcedWithdrawDelayNotElapsed(uint256 availableAt, uint256 currentTimestamp)',
  'error ForcedWithdrawAlreadyPending()',
  'error NoForcedWithdrawPending()',
]);

export function createDedicatedHotWallet(): {
  address: `0x${string}`;
  privateKey: `0x${string}`;
} {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  return { address: account.address, privateKey };
}

export async function getOnchainBalances(params: {
  address: `0x${string}`;
  network?: NetworkName;
  rpcUrl?: string;
  escrowContract?: `0x${string}`;
  usdtToken?: `0x${string}`;
}) {
  const network = params.network ?? 'testnet';
  const preset = NETWORK_PRESETS[network];
  const client = createPublicClient({
    chain: preset.chain,
    transport: buildTransport(preset, params.rpcUrl),
  });
  const escrow = params.escrowContract || preset.escrowContract;
  const usdt = params.usdtToken || preset.usdtToken;

  const [gasWei, walletUsdtWei, escrowUsdtWei] = await Promise.all([
    client.getBalance({ address: params.address }),
    client.readContract({
      address: usdt,
      abi: ERC20_FAUCET_ABI,
      functionName: 'balanceOf',
      args: [params.address],
    }),
    client.readContract({
      address: escrow,
      abi: ESCROW_ABI,
      functionName: 'balances',
      args: [params.address],
    }),
  ]);

  return {
    address: params.address,
    network,
    gasBnb: formatEther(gasWei),
    walletUsdt: formatUnits(walletUsdtWei, preset.decimals),
    escrowUsdt: formatUnits(escrowUsdtWei, preset.decimals),
    symbol: preset.symbol,
  };
}

export async function claimTestnetFaucet(params: {
  privateKey: `0x${string}`;
  rpcUrl?: string;
  usdtToken?: `0x${string}`;
}): Promise<`0x${string}`> {
  const preset = NETWORK_PRESETS.testnet;
  const account = privateKeyToAccount(params.privateKey);
  const transport = buildTransport(preset, params.rpcUrl);
  const publicClient = createPublicClient({ chain: preset.chain, transport });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport,
  });
  const hash = await walletClient.writeContract({
    address: params.usdtToken || preset.usdtToken,
    abi: ERC20_FAUCET_ABI,
    functionName: 'claimFaucet',
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function approveAndDepositUsdt(params: {
  privateKey: `0x${string}`;
  amountUsdt: string;
  referrer?: `0x${string}`;
  network?: NetworkName;
  rpcUrl?: string;
  escrowContract?: `0x${string}`;
  usdtToken?: `0x${string}`;
}): Promise<{ approveTxHash?: `0x${string}`; depositTxHash: `0x${string}` }> {
  const preset = NETWORK_PRESETS[params.network ?? 'testnet'];
  const account = privateKeyToAccount(params.privateKey);
  const transport = buildTransport(preset, params.rpcUrl);
  const escrow = params.escrowContract || preset.escrowContract;
  const usdt = params.usdtToken || preset.usdtToken;
  const amountWei = parseUnits(params.amountUsdt, preset.decimals);

  const publicClient = createPublicClient({ chain: preset.chain, transport });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport,
  });

  const currentAllowance = await publicClient.readContract({
    address: usdt,
    abi: ERC20_FAUCET_ABI,
    functionName: 'allowance',
    args: [account.address, escrow],
  });

  let approveTxHash: `0x${string}` | undefined;
  if (currentAllowance < amountWei) {
    approveTxHash = await walletClient.writeContract({
      address: usdt,
      abi: ERC20_FAUCET_ABI,
      functionName: 'approve',
      args: [escrow, amountWei],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTxHash });
  }

  const depositTxHash = await walletClient.writeContract({
    address: escrow,
    abi: ESCROW_ABI,
    functionName: 'deposit',
    args: [
      amountWei,
      params.referrer || '0x0000000000000000000000000000000000000000',
    ],
  });
  await publicClient.waitForTransactionReceipt({ hash: depositTxHash });
  return { approveTxHash, depositTxHash };
}

/**
 * Inspects trustless forced-withdraw status using on-chain `block.timestamp`
 * (never local wall clock) so callers know the exact remaining delay before
 * calling `executeForcedWithdraw`.
 */
export async function getForcedWithdrawStatus(params: {
  address: `0x${string}`;
  network?: NetworkName;
  rpcUrl?: string;
  escrowContract?: `0x${string}`;
}): Promise<ForcedWithdrawStatus> {
  const network = params.network ?? 'testnet';
  const preset = NETWORK_PRESETS[network];
  const escrow = params.escrowContract || preset.escrowContract;
  const publicClient = createPublicClient({
    chain: preset.chain,
    transport: buildTransport(preset, params.rpcUrl),
  });

  const [escrowWei, requestedAtBn, delayBn, latestBlock] = await Promise.all([
    publicClient.readContract({
      address: escrow,
      abi: ESCROW_ABI,
      functionName: 'balances',
      args: [params.address],
    }),
    publicClient.readContract({
      address: escrow,
      abi: ESCROW_ABI,
      functionName: 'forcedWithdrawRequests',
      args: [params.address],
    }),
    publicClient.readContract({
      address: escrow,
      abi: ESCROW_ABI,
      functionName: 'FORCED_WITHDRAW_DELAY',
    }),
    publicClient.getBlock({ blockTag: 'latest' }),
  ]);

  const requestedAt = Number(requestedAtBn);
  const delaySeconds = Number(delayBn);
  const chainTimestamp = Number(latestBlock.timestamp);
  const pending = requestedAt > 0;
  const availableAt = pending ? requestedAt + delaySeconds : 0;
  const secondsRemaining =
    pending && availableAt > chainTimestamp ? availableAt - chainTimestamp : 0;

  return {
    address: params.address,
    network,
    escrowUsdt: formatUnits(escrowWei, preset.decimals),
    pending,
    requestedAt,
    delaySeconds,
    availableAt,
    chainTimestamp,
    secondsRemaining,
    readyToExecute: pending && secondsRemaining === 0 && escrowWei > 0n,
  };
}

export async function requestForcedWithdraw(params: {
  privateKey: `0x${string}`;
  network?: NetworkName;
  rpcUrl?: string;
  escrowContract?: `0x${string}`;
}): Promise<`0x${string}`> {
  const preset = NETWORK_PRESETS[params.network ?? 'testnet'];
  const account = privateKeyToAccount(params.privateKey);
  const transport = buildTransport(preset, params.rpcUrl);
  const escrow = params.escrowContract || preset.escrowContract;
  const publicClient = createPublicClient({ chain: preset.chain, transport });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport,
  });

  const hash = await walletClient.writeContract({
    address: escrow,
    abi: ESCROW_ABI,
    functionName: 'requestForcedWithdraw',
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function cancelForcedWithdraw(params: {
  privateKey: `0x${string}`;
  network?: NetworkName;
  rpcUrl?: string;
  escrowContract?: `0x${string}`;
}): Promise<`0x${string}`> {
  const preset = NETWORK_PRESETS[params.network ?? 'testnet'];
  const account = privateKeyToAccount(params.privateKey);
  const transport = buildTransport(preset, params.rpcUrl);
  const escrow = params.escrowContract || preset.escrowContract;
  const publicClient = createPublicClient({ chain: preset.chain, transport });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport,
  });

  const hash = await walletClient.writeContract({
    address: escrow,
    abi: ESCROW_ABI,
    functionName: 'cancelForcedWithdraw',
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function executeForcedWithdraw(params: {
  privateKey: `0x${string}`;
  network?: NetworkName;
  rpcUrl?: string;
  escrowContract?: `0x${string}`;
}): Promise<`0x${string}`> {
  const network = params.network ?? 'testnet';
  const preset = NETWORK_PRESETS[network];
  const account = privateKeyToAccount(params.privateKey);
  const status = await getForcedWithdrawStatus({
    address: account.address,
    network,
    rpcUrl: params.rpcUrl,
    escrowContract: params.escrowContract,
  });
  if (!status.pending) {
    throw new Error(
      'NoForcedWithdrawPending: call requestForcedWithdraw() first and wait 300s of on-chain block.timestamp.',
    );
  }
  if (status.secondsRemaining > 0) {
    throw new Error(
      `ForcedWithdrawDelayNotElapsed: ${status.secondsRemaining}s remaining on-chain (availableAt=${status.availableAt}, chainTimestamp=${status.chainTimestamp}).`,
    );
  }

  const transport = buildTransport(preset, params.rpcUrl);
  const escrow = params.escrowContract || preset.escrowContract;
  const publicClient = createPublicClient({ chain: preset.chain, transport });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport,
  });

  const hash = await walletClient.writeContract({
    address: escrow,
    abi: ESCROW_ABI,
    functionName: 'executeForcedWithdraw',
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
