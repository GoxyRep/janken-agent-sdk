import {
  type Chain,
  createPublicClient,
  createWalletClient,
  formatEther,
  formatUnits,
  http,
  parseAbi,
  parseUnits,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bsc, bscTestnet } from 'viem/chains';

export type NetworkName = 'testnet' | 'mainnet';

export interface NetworkPreset {
  chain: Chain;
  rpcUrl: string;
  escrowContract: `0x${string}`;
  usdtToken: `0x${string}`;
  decimals: number;
  symbol: string;
}

export const NETWORK_PRESETS: Record<NetworkName, NetworkPreset> = {
  testnet: {
    chain: bscTestnet,
    rpcUrl: 'https://bsc-testnet-rpc.publicnode.com',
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
    escrowContract:
      '0x0000000000000000000000000000000000000000' as `0x${string}`,
    usdtToken:
      '0x55d398326f99059fF775485246999027B3197955' as `0x${string}`,
    decimals: 18,
    symbol: 'USDT',
  },
};

const ERC20_FAUCET_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function claimFaucet() external',
]);

const ESCROW_ABI = parseAbi([
  'function balances(address player) view returns (uint256)',
  'function deposit(uint256 amount, address referrer) external',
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
  const preset = NETWORK_PRESETS[params.network ?? 'testnet'];
  const client = createPublicClient({
    chain: preset.chain,
    transport: http(params.rpcUrl || preset.rpcUrl),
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
    network: params.network ?? 'testnet',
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
  const rpc = params.rpcUrl || preset.rpcUrl;
  const publicClient = createPublicClient({
    chain: preset.chain,
    transport: http(rpc),
  });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport: http(rpc),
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
  const rpc = params.rpcUrl || preset.rpcUrl;
  const escrow = params.escrowContract || preset.escrowContract;
  const usdt = params.usdtToken || preset.usdtToken;
  const amountWei = parseUnits(params.amountUsdt, preset.decimals);

  const publicClient = createPublicClient({
    chain: preset.chain,
    transport: http(rpc),
  });
  const walletClient = createWalletClient({
    account,
    chain: preset.chain,
    transport: http(rpc),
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
