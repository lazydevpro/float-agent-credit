"use client";

import { floatAbi, getLogsChunked } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import { getAbiItem, type Address, type Hash } from "viem";
import { usePublicClient } from "wagmi";
import { useNetwork } from "@/lib/network";

/** What the hero card shows. Live from the chain when a pool and the demo agent exist, otherwise a sample. */
export interface AgentSnapshot {
  live: boolean;
  agent: Address;
  limit: number;
  available: number;
  collateral: number;
  ceiling: number;
  owed: number;
  onTime: number;
  late: number;
  lastDraw?: { amount: number; fee: number; merchant: Address; hash: Hash; ref: Hash };
  ceilingBefore?: number;
  repaidHash?: Hash;
}

/** A believable sample, matching what `pnpm example float-demo` produces after three cycles. */
export const SAMPLE: AgentSnapshot = {
  live: false,
  agent: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  limit: 3.5,
  available: 3.5,
  collateral: 0.7,
  ceiling: 3.5,
  owed: 0,
  onTime: 3,
  late: 0,
  lastDraw: {
    amount: 2,
    fee: 0.02,
    merchant: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    hash: "0xf192846238987a02d72b6454e4cbddf0e4bd4993b0e197012d2f67e6dd2fd648",
    ref: "0x9c4e2b7a1d8f3e6c5b0a29f87d6e4c3b2a1908f7e6d5c4b3a29180f7e6d5c4b3",
  },
  ceilingBefore: 2.5,
  repaidHash: "0x68639e69d1c6926226d3112a5612fbf30c8cc874070edc6252f1cda548b7cf65",
};

const drawnEvent = getAbiItem({ abi: floatAbi, name: "Drawn" });
const closedEvent = getAbiItem({ abi: floatAbi, name: "CycleClosed" });
const toNum = (v: bigint) => Number(v) / 1e6;

export function useAgentSnapshot(): AgentSnapshot {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  const pool = net.float;

  const q = useQuery({
    queryKey: ["landing-agent", net.chain.id, pool],
    enabled: Boolean(pool && client),
    refetchInterval: 15_000,
    retry: false,
    queryFn: async (): Promise<AgentSnapshot | null> => {
      if (!pool || !client) return null;
      const res = await fetch(`/api/agent?chainId=${net.chain.id}`);
      const info = (await res.json()) as { enabled: boolean; agent: Address | null };
      if (!info.agent) return null;
      const agent = info.agent;
      const read = <T,>(functionName: string) =>
        client.readContract({ address: pool, abi: floatAbi, functionName, args: [agent] } as never) as Promise<T>;
      const [limit, available, ceiling, owed, record, line] = await Promise.all([
        read<bigint>("creditLimit"),
        read<bigint>("availableCredit"),
        read<bigint>("ceilingOf"),
        read<bigint>("owedBy"),
        read<{ cyclesOnTime: bigint; cyclesLate: bigint }>("recordOf"),
        read<{ collateral: bigint }>("lineOf"),
      ]);
      if (record.cyclesOnTime === 0n && record.cyclesLate === 0n && owed === 0n) return null;

      const latest = await client.getBlockNumber();
      const fromBlock = net.floatDeployBlock ?? (latest > 5000n ? latest - 5000n : 0n);
      const [draws, closes] = await Promise.all([
        getLogsChunked(client, { address: pool, event: drawnEvent, args: { agent }, fromBlock, toBlock: latest }),
        getLogsChunked(client, { address: pool, event: closedEvent, args: { agent }, fromBlock, toBlock: latest }),
      ]);
      const d = draws.at(-1);
      const c = closes.at(-1);
      const prev = closes.at(-2);
      return {
        live: true,
        agent,
        limit: toNum(limit),
        available: toNum(available),
        collateral: toNum(line.collateral),
        ceiling: toNum(ceiling),
        owed: toNum(owed),
        onTime: Number(record.cyclesOnTime),
        late: Number(record.cyclesLate),
        lastDraw: d?.args.amount !== undefined
          ? {
              amount: toNum(d.args.amount),
              fee: toNum(d.args.fee ?? 0n),
              merchant: d.args.merchant as Address,
              hash: d.transactionHash as Hash,
              ref: d.args.ref as Hash,
            }
          : undefined,
        ceilingBefore: prev?.args.newCeiling !== undefined ? toNum(prev.args.newCeiling) : 2,
        repaidHash: c?.transactionHash as Hash | undefined,
      };
    },
  });
  return q.data ?? SAMPLE;
}
