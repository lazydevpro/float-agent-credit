"use client";

import { MAX_LOG_RANGE, txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { Hash } from "viem";
import { usePublicClient } from "wagmi";
import { describe, floatEvents, fmt } from "@/lib/float";
import { useNetwork } from "@/lib/network";
import { short } from "@/lib/order";

type Row = { name: string; agent: string; detail: string; hash: Hash; block: bigint; key: string };
type Totals = { drawn: bigint; repaid: bigint; draws: number; onTime: number; late: number; agents: number };

/** Plain labels and a tone for each Float event. */
const LABEL: Record<string, { text: string; tone: "good" | "warn" | "bad" | "idle" }> = {
  LineOpened: { text: "Line opened", tone: "idle" },
  MerchantSet: { text: "Supplier", tone: "idle" },
  ApprovalApplied: { text: "Underwritten", tone: "idle" },
  Drawn: { text: "Drawn", tone: "good" },
  Repaid: { text: "Repaid", tone: "good" },
  CycleClosed: { text: "Cycle closed", tone: "good" },
  Frozen: { text: "Frozen", tone: "warn" },
  Unfrozen: { text: "Unfrozen", tone: "idle" },
  Defaulted: { text: "Defaulted", tone: "bad" },
  LineClosed: { text: "Line closed", tone: "idle" },
};

export default function ActivityPage() {
  const { net } = useNetwork();
  const pool = net.float;
  const client = usePublicClient({ chainId: net.chain.id });
  const [progress, setProgress] = useState(0);

  const logs = useQuery({
    queryKey: ["pool-activity", net.chain.id, pool],
    enabled: Boolean(client && pool),
    refetchInterval: 15000,
    queryFn: async () => {
      const c = client!;
      const head = await c.getBlockNumber();
      const from = net.floatDeployBlock ?? (head > 20_000n ? head - 20_000n : 0n);
      const rows: Row[] = [];
      const t: Totals = { drawn: 0n, repaid: 0n, draws: 0, onTime: 0, late: 0, agents: 0 };
      const agents = new Set<string>();
      const span = head - from + 1n;
      for (let start = from; start <= head; start += MAX_LOG_RANGE) {
        const end = start + MAX_LOG_RANGE - 1n > head ? head : start + MAX_LOG_RANGE - 1n;
        const found = await c.getLogs({ address: pool!, events: floatEvents, fromBlock: start, toBlock: end });
        for (const l of found) {
          const { eventName: name, args } = l as unknown as { eventName: string; args: Record<string, unknown> };
          const agent = String(args.agent ?? "");
          agents.add(agent.toLowerCase());
          if (name === "Drawn") {
            t.draws++;
            t.drawn += args.amount as bigint;
          }
          if (name === "Repaid") t.repaid += args.amount as bigint;
          if (name === "CycleClosed") args.onTime ? t.onTime++ : t.late++;
          rows.push({ name, agent, detail: describe(name, args), hash: l.transactionHash!, block: l.blockNumber!, key: `${l.transactionHash}-${l.logIndex}` });
        }
        setProgress(Number(((end - from + 1n) * 100n) / span));
      }
      t.agents = agents.size;
      return { from, head, rows: rows.reverse(), totals: t };
    },
  });

  const t = logs.data?.totals;

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Pool activity · {net.label}</p>
          <h1>Every draw, every repayment.</h1>
          <p className="lede">
            Read straight from the Float pool&apos;s events. Agents draw to pay suppliers, owners repay, and each on-time cycle raises the
            agent&apos;s ceiling.
          </p>
        </div>
      </div>

      {!pool ? (
        <div className="card empty">
          No Float pool configured for {net.label}. Set <code>NEXT_PUBLIC_FLOAT_{net.key.toUpperCase()}</code> in <code>web/.env.local</code>.
        </div>
      ) : (
        <>
          <section className="stats" aria-label="Totals">
            <Stat label="Draws" value={t ? String(t.draws) : "—"} />
            <Stat label="Paid to suppliers" value={t ? `${fmt(t.drawn)} tUSD8` : "—"} />
            <Stat label="Repaid" value={t ? `${fmt(t.repaid)} tUSD8` : "—"} />
            <Stat label="On-time cycles" value={t ? `${t.onTime} / ${t.onTime + t.late}` : "—"} />
            <Stat label="Agents" value={t ? String(t.agents) : "—"} />
          </section>

          <section className="card flush">
            {logs.isFetching && !logs.data && (
              <div style={{ padding: "16px 20px" }} aria-live="polite">
                <div className="progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${progress}%` }} />
                </div>
                <p className="fine" style={{ marginTop: 8 }}>
                  Reading pool events, 1,000 blocks at a time… {progress}%
                </p>
              </div>
            )}

            {logs.error && <p className="empty">Couldn&apos;t read events: {(logs.error as Error).message}</p>}

            {logs.data && logs.data.rows.length === 0 && (
              <p className="empty">
                No activity yet in blocks {logs.data.from.toString()}–{logs.data.head.toString()}. <Link href="/credit">Open a line</Link>.
              </p>
            )}

            {logs.data && logs.data.rows.length > 0 && (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Agent</th>
                      <th>What happened</th>
                      <th className="right">Block</th>
                      <th>Tx</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.data.rows.map((r) => {
                      const label = LABEL[r.name] ?? { text: r.name, tone: "idle" as const };
                      return (
                        <tr key={r.key}>
                          <td>
                            <span className={`status-pill ${label.tone}`}>{label.text}</span>
                          </td>
                          <td className="mono">{short(r.agent)}</td>
                          <td>{r.name === "MerchantSet" ? merchantText(r.detail) : r.detail}</td>
                          <td className="right num">{r.block.toString()}</td>
                          <td>
                            {net.hasExplorer ? (
                              <a href={txUrl(r.hash)} target="_blank" rel="noreferrer" className="mono">
                                {r.hash.slice(0, 10)}…
                              </a>
                            ) : (
                              <span className="mono">{r.hash.slice(0, 10)}…</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function merchantText(detail: string) {
  const [addr, on] = detail.split("|");
  return `${on === "true" ? "allowlisted" : "removed"} ${short(addr ?? "")}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}
