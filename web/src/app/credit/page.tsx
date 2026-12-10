"use client";

import {
  authorizationWindow,
  checkoutTypedData,
  erc20Abi,
  floatAbi,
  LINE_STATUS,
  MAX_LOG_RANGE,
  randomSalt,
  txUrl,
  type LineStatus,
} from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { isAddress, parseUnits, type Address, type Hash } from "viem";
import { useAccount, useConfig, usePublicClient } from "wagmi";
import { readContract, signTypedData, simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { explain } from "@/lib/errors";
import { useNetwork } from "@/lib/network";
import { DECIMALS, describe, duration, floatEvents, fmt } from "@/lib/float";
import { short } from "@/lib/order";

const units = (v: string) => {
  try {
    return parseUnits(v.trim() || "0", DECIMALS);
  } catch {
    return 0n;
  }
};
/** A shop's restock list. The demo agent buys these on credit from the allowlisted supplier. */
const SHOP = [
  { item: "Coffee beans, 5 kg", price: "1.00" },
  { item: "Oat milk, 12 cartons", price: "0.40" },
  { item: "Paper cups, 500", price: "0.25" },
];

type Activity = { name: string; detail: string; hash: Hash; block: bigint };

export default function CreditPage() {
  const { net } = useNetwork();
  const chainId = net.chain.id;
  const pool = net.float;
  const config = useConfig();
  const client = usePublicClient({ chainId });
  const { address: me, isConnected, chainId: walletChain } = useAccount();
  const onChain = isConnected && walletChain === chainId;

  const [agentInput, setAgentInput] = useState("");
  const agent = isAddress(agentInput.trim()) ? (agentInput.trim() as Address) : undefined;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<{ label: string; hash: Hash } | null>(null);
  const [agentSays, setAgentSays] = useState<{ text: string; refused: boolean; hash?: Hash } | null>(null);
  const [uw, setUw] = useState<{ tier: string; reasons: string[]; approved: boolean } | null>(null);

  // form state
  const [deposit, setDeposit] = useState("1.5");
  const [withdraw, setWithdraw] = useState("");
  const [collateral, setCollateral] = useState("0.5");
  const [cap, setCap] = useState("2");
  const [days, setDays] = useState("30");
  const [merchantsText, setMerchantsText] = useState("");
  const [newMerchant, setNewMerchant] = useState("");
  const [addColl, setAddColl] = useState("0.5");
  const [shopMerchant, setShopMerchant] = useState("");

  // ---------------------------------------------------------------- server helpers (demo agent + underwriter)
  const agentApi = useQuery({
    queryKey: ["agent-api", chainId],
    queryFn: async () => (await fetch(`/api/agent?chainId=${chainId}`)).json() as Promise<{ enabled: boolean; agent: Address | null; gas?: string }>,
  });
  const uwApi = useQuery({
    queryKey: ["uw-api", chainId],
    queryFn: async () =>
      (await fetch(`/api/underwrite?chainId=${chainId}`)).json() as Promise<{ enabled: boolean; underwriter: Address | null; matchesPool: boolean; demoTerm?: number | null }>,
  });
  useEffect(() => {
    if (!agentInput && agentApi.data?.agent) setAgentInput(agentApi.data.agent);
  }, [agentApi.data, agentInput]);
  const isDemoAgent = Boolean(agent && agentApi.data?.agent && agent.toLowerCase() === agentApi.data.agent.toLowerCase());

  // ---------------------------------------------------------------- chain state
  const state = useQuery({
    queryKey: ["float", chainId, pool, agent, me],
    enabled: Boolean(client && pool),
    refetchInterval: 6000,
    queryFn: async () => {
      const c = client!;
      const p = pool!;
      const read = <T,>(functionName: string, args: readonly unknown[] = []) =>
        c.readContract({ address: p, abi: floatAbi, functionName, args } as never) as Promise<T>;
      const [asset, totalAssets, idle, outstanding, collateralHeld, supply, grace, leverage, base] = await Promise.all([
        read<Address>("asset"),
        read<bigint>("totalAssets"),
        read<bigint>("idleLiquidity"),
        read<bigint>("totalOutstanding"),
        read<bigint>("totalCollateral"),
        read<bigint>("totalSupply"),
        read<number>("gracePeriod"),
        read<number>("maxLeverage"),
        read<bigint>("baseCeiling"),
      ]);
      const mine = me
        ? await Promise.all([
            read<bigint>("balanceOf", [me]),
            read<bigint>("maxWithdraw", [me]),
            c.readContract({ address: asset, abi: erc20Abi, functionName: "balanceOf", args: [me] }),
          ])
        : undefined;
      const line = agent
        ? await Promise.all([
            c.readContract({ address: p, abi: floatAbi, functionName: "lineOf", args: [agent] }),
            c.readContract({ address: p, abi: floatAbi, functionName: "recordOf", args: [agent] }),
            read<bigint>("ceilingOf", [agent]),
            read<bigint>("creditLimit", [agent]),
            read<bigint>("availableCredit", [agent]),
            read<bigint>("owedBy", [agent]),
          ])
        : undefined;
      return {
        asset,
        totalAssets,
        idle,
        outstanding,
        collateralHeld,
        supply,
        grace: Number(grace),
        leverage: Number(leverage),
        base,
        shares: mine?.[0] ?? 0n,
        maxWithdraw: mine?.[1] ?? 0n,
        walletBalance: mine?.[2],
        line: line?.[0],
        record: line?.[1],
        ceiling: line?.[2],
        limit: line?.[3],
        available: line?.[4],
        owed: line?.[5],
      };
    },
  });
  const s = state.data;
  const status: LineStatus = s?.line ? LINE_STATUS[s.line.status] ?? "None" : "None";
  const myValue = s && s.supply > 0n ? (s.shares * s.totalAssets) / s.supply : 0n;
  const isOwner = Boolean(me && s?.line && s.line.owner.toLowerCase() === me.toLowerCase());

  // ---------------------------------------------------------------- activity (Float events for this agent)
  const activity = useQuery({
    queryKey: ["float-logs", chainId, pool, agent, lastTx?.hash, agentSays?.hash],
    enabled: Boolean(client && pool && agent),
    refetchInterval: 12000,
    queryFn: async () => {
      const c = client!;
      const latest = await c.getBlockNumber();
      const from = net.floatDeployBlock ?? (latest > 5000n ? latest - 5000n : 0n);
      const out: Activity[] = [];
      for (let start = from; start <= latest; start += MAX_LOG_RANGE) {
        const end = start + MAX_LOG_RANGE - 1n > latest ? latest : start + MAX_LOG_RANGE - 1n;
        const logs = await c.getLogs({ address: pool!, events: floatEvents, fromBlock: start, toBlock: end });
        for (const l of logs) {
          const a = (l as unknown as { args: Record<string, unknown>; eventName: string }).args;
          const name = (l as unknown as { eventName: string }).eventName;
          if (!a || String(a.agent ?? "").toLowerCase() !== agent!.toLowerCase()) continue;
          out.push({ name, detail: describe(name, a), hash: l.transactionHash!, block: l.blockNumber! });
        }
      }
      return out.reverse();
    },
  });
  const merchants = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const a of [...(activity.data ?? [])].reverse()) {
      if (a.name === "MerchantSet") {
        const [addr, on] = a.detail.split("|");
        m.set(addr!, on === "true");
      }
    }
    return [...m].filter(([, on]) => on).map(([addr]) => addr as Address);
  }, [activity.data]);
  useEffect(() => {
    if (!shopMerchant && merchants[0]) setShopMerchant(merchants[0]);
  }, [merchants, shopMerchant]);

  // ---------------------------------------------------------------- actions
  async function run(label: string, fn: () => Promise<Hash | void>) {
    setBusy(label);
    setError(null);
    try {
      const hash = await fn();
      if (hash) setLastTx({ label, hash });
      await state.refetch();
      await activity.refetch();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  }

  async function tx(params: { address: Address; abi: typeof floatAbi | typeof erc20Abi; functionName: string; args: readonly unknown[] }) {
    const { request } = await simulateContract(config, { account: me!, chainId, ...params } as never);
    const hash = await writeContract(config, request as never);
    const receipt = await waitForTransactionReceipt(config, { hash, chainId });
    if (receipt.status !== "success") throw new Error("The transaction reverted on chain.");
    return hash;
  }

  async function approveIfNeeded(amount: bigint) {
    const allowance = await readContract(config, { address: s!.asset, abi: erc20Abi, functionName: "allowance", args: [me!, pool!], chainId });
    if (allowance < amount) await tx({ address: s!.asset, abi: erc20Abi, functionName: "approve", args: [pool!, amount] });
  }

  const doDeposit = () =>
    run("Deposit", async () => {
      const amount = units(deposit);
      await approveIfNeeded(amount);
      return tx({ address: pool!, abi: floatAbi, functionName: "deposit", args: [amount, me!] });
    });
  const doWithdraw = () =>
    run("Withdraw", () => tx({ address: pool!, abi: floatAbi, functionName: "withdraw", args: [units(withdraw), me!, me!] }));

  const doOpen = () =>
    run("Open credit line", async () => {
      const list = merchantsText.split(/[\s,]+/).filter(Boolean);
      const bad = list.find((m) => !isAddress(m));
      if (bad) throw new Error(`Not an address: ${bad}`);
      if (!list.length) throw new Error("Allowlist at least one merchant (supplier) the agent may pay.");
      const c = units(collateral);
      if (c > 0n) await approveIfNeeded(c);
      const expiresAt = BigInt(Math.floor(Date.now() / 1000) + Number(days || "30") * 86_400);
      return tx({ address: pool!, abi: floatAbi, functionName: "openLine", args: [agent!, c, units(cap), expiresAt, list as Address[]] });
    });

  const doUnderwrite = () =>
    run("Apply underwriter approval", async () => {
      setUw(null);
      const res = await fetch("/api/underwrite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId, agent }) });
      const data = (await res.json()) as {
        error?: string;
        decision?: { approved: boolean; tier: string; reasons: string[] };
        approval?: { limit: string; feeBps: number; term: number; validUntil: string };
        signature?: `0x${string}`;
      };
      if (!res.ok || !data.decision) throw new Error(data.error ?? "The underwriter didn't answer.");
      setUw(data.decision);
      if (!data.approval || !data.signature) return;
      const a = data.approval;
      return tx({
        address: pool!,
        abi: floatAbi,
        functionName: "applyApproval",
        args: [agent!, BigInt(a.limit), a.feeBps, a.term, BigInt(a.validUntil), data.signature],
      });
    });

  const askAgent = (item: string, price: string, merchant: string, force = false) =>
    run(`Agent buys ${item}`, async () => {
      setAgentSays(null);
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId, action: "draw", merchant, amount: units(price).toString(), item, force }),
      });
      const data = (await res.json()) as { hash?: Hash; note?: string; refused?: boolean; reason?: string; error?: string };
      if (data.refused) {
        setAgentSays({ text: data.reason ?? "I won't do that.", refused: true });
        return;
      }
      if (!res.ok || !data.hash) {
        setAgentSays({ text: `The chain said no: ${data.error ?? "rejected"}`, refused: true });
        return;
      }
      await waitForTransactionReceipt(config, { hash: data.hash, chainId });
      setAgentSays({ text: data.note ?? "Done.", refused: false, hash: data.hash });
      return data.hash;
    });

  const doRepay = () =>
    run("Repay", async () => {
      const owed = s!.owed!;
      await approveIfNeeded(owed);
      return tx({ address: pool!, abi: floatAbi, functionName: "repay", args: [agent!, owed] });
    });

  const doRepayGasless = () =>
    run("Repay gaslessly", async () => {
      const owed = s!.owed!;
      const salt = randomSalt();
      const nonce = await readContract(config, { address: pool!, abi: floatAbi, functionName: "repayNonce", args: [agent!, salt], chainId });
      const { validAfter, validBefore } = authorizationWindow(600);
      const signature = await signTypedData(config, {
        account: me!,
        ...checkoutTypedData(chainId, s!.asset, { from: me!, to: pool!, value: owed, validAfter, validBefore, nonce }),
      });
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chainId,
          action: "relayRepay",
          amount: owed.toString(),
          from: me,
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          salt,
          signature,
        }),
      });
      const data = (await res.json()) as { hash?: Hash; error?: string };
      if (!res.ok || !data.hash) throw new Error(data.error ?? "The relay failed.");
      await waitForTransactionReceipt(config, { hash: data.hash, chainId });
      return data.hash;
    });

  const ownerCall = (label: string, functionName: string, args: readonly unknown[]) =>
    run(label, () => tx({ address: pool!, abi: floatAbi, functionName, args }));

  // ---------------------------------------------------------------- derived view
  const line = s?.line;
  const dueIn = line && line.dueAt > 0n ? Number(line.dueAt) - now : undefined;
  const defaultable = Boolean(line && line.dueAt > 0n && now > Number(line.dueAt) + (s?.grace ?? 0) && (status === "Active" || status === "Frozen"));
  const limits = line
    ? [
        { label: "Underwriter approval", value: line.approvedLimit },
        { label: "Earned on-chain ceiling", value: s!.ceiling! },
        { label: `Collateral × ${s!.leverage}`, value: line.collateral * BigInt(s!.leverage) },
      ]
    : [];
  const maxLimit = limits.reduce((m, l) => (l.value > m ? l.value : m), 1n);
  const binding = limits.length ? limits.reduce((a, b) => (b.value < a.value ? b : a)) : undefined;
  const utilization = s && s.totalAssets > 0n ? Number((s.outstanding * 10_000n) / s.totalAssets) / 100 : 0;
  const statusClass = status === "Active" ? "good" : status === "Frozen" ? "warn" : status === "Defaulted" ? "bad" : "idle";

  if (!pool) {
    return (
      <main className="shell">
        <div className="notice warn">
          <strong>Float isn&apos;t deployed on {net.label}</strong>
          <span>
            Run <code>make deploy-float-fork UNDERWRITER=…</code> (or <code>deploy-float-aevum</code>) and set{" "}
            <code>NEXT_PUBLIC_FLOAT_{net.key.toUpperCase()}</code> in <code>web/.env.local</code>.
          </span>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Float · credit lines for AI agents on QDay Aevum</p>
          <h1>Give your agent credit, not your wallet.</h1>
          <p className="lede">
            Your AI agent buys from suppliers you approved, paid straight from a lending pool. You repay later. Pay on time and the agent
            earns a bigger line. Miss the date and your collateral covers the lenders. Every limit is enforced on-chain.
          </p>
        </div>
      </div>

      <div className="hero-steps">
        {[
          ["01", "Lenders fund the pool", "Deposit tUSD8, earn the fee on every draw."],
          ["02", "You open a line", "Post first-loss collateral, allowlist suppliers, cap each purchase."],
          ["03", "Underwriter prices risk", "Signs a limit, fee and term. Never above what the agent has earned on-chain."],
          ["04", "Agent buys on credit", "Draw-only key. The pool pays the supplier. The agent never holds the money."],
        ].map(([n, t, d]) => (
          <div className="hero-step" key={n}>
            <span className="n">{n}</span>
            <b>{t}</b>
            {d}
          </div>
        ))}
      </div>

      {error && (
        <div className="notice bad" role="alert">
          <strong>That didn&apos;t go through</strong>
          <span>{error}</span>
        </div>
      )}
      {lastTx && !error && (
        <div className="notice good" role="status">
          <div className="row-between">
            <strong>{lastTx.label}: confirmed</strong>
            {net.hasExplorer ? (
              <a href={txUrl(lastTx.hash)} target="_blank" rel="noreferrer">
                View on explorer
              </a>
            ) : (
              <span className="mono">{short(lastTx.hash)}</span>
            )}
          </div>
        </div>
      )}
      {!onChain && (
        <div className="notice warn">
          <strong>Connect a wallet on {net.chain.name}</strong>
          <span>You can read everything without one. Lending, opening a line and repaying need a wallet.</span>
        </div>
      )}

      {/* ------------------------------------------------------------ pool */}
      <section className="card stack" aria-label="Lending pool">
        <div className="check-top">
          <h2>Lending pool</h2>
          <span className="pill">
            <span className="dot" /> ERC-4626 · {short(pool)}
          </span>
        </div>
        <div className="stats">
          <Stat label="Total assets" value={fmt(s?.totalAssets)} />
          <Stat label="Idle cash" value={fmt(s?.idle)} />
          <Stat label="Lent to agents" value={fmt(s?.outstanding)} />
          <Stat label="Collateral held" value={fmt(s?.collateralHeld)} />
          <Stat label="Your position" value={fmt(myValue)} />
        </div>
        <div className="limit-row">
          <span className="fine">Utilization {utilization.toFixed(1)}%</span>
          <span />
          <div className="progress">
            <span style={{ width: `${Math.min(utilization, 100)}%` }} />
          </div>
        </div>
        <div className="grid-2">
          <label className="field-label">
            Deposit tUSD8 {s?.walletBalance !== undefined && <span>wallet: {fmt(s.walletBalance)}</span>}
            <div className="field-row">
              <input className="field" inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
              <button className="btn" disabled={!onChain || Boolean(busy)} onClick={doDeposit}>
                {busy === "Deposit" ? "Depositing…" : "Lend"}
              </button>
            </div>
          </label>
          <label className="field-label">
            Withdraw (max {fmt(s?.maxWithdraw)}: idle cash only)
            <div className="field-row">
              <input className="field" inputMode="decimal" value={withdraw} placeholder={fmt(s?.maxWithdraw)} onChange={(e) => setWithdraw(e.target.value)} />
              <button className="btn secondary" disabled={!onChain || Boolean(busy) || !withdraw} onClick={doWithdraw}>
                {busy === "Withdraw" ? "Withdrawing…" : "Withdraw"}
              </button>
            </div>
          </label>
        </div>
      </section>

      <div className="grid-2">
        {/* ------------------------------------------------------------ line */}
        <section className="card stack" aria-label="Credit line">
          <div className="check-top">
            <h2>Agent credit line</h2>
            <span className={`status-pill ${statusClass}`}>{status === "None" ? "No line yet" : status}</span>
          </div>
          <label className="field-label">
            Agent address (its key can only draw)
            <input className="field" value={agentInput} placeholder="0x…" onChange={(e) => setAgentInput(e.target.value)} />
          </label>

          {agent && (status === "None" || status === "Closed") && (
            <div className="stack" style={{ gap: 12 }}>
              <div className="grid-2" style={{ gap: 12 }}>
                <label className="field-label">
                  Collateral (first loss)
                  <input className="field" inputMode="decimal" value={collateral} onChange={(e) => setCollateral(e.target.value)} />
                </label>
                <label className="field-label">
                  Max per purchase
                  <input className="field" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
                </label>
                <label className="field-label">
                  Line expires in (days)
                  <input className="field" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
                </label>
              </div>
              <label className="field-label">
                Approved suppliers (addresses, comma or newline)
                <textarea className="field" value={merchantsText} onChange={(e) => setMerchantsText(e.target.value)} placeholder="0x…" />
              </label>
              <button className="btn block" disabled={!onChain || Boolean(busy)} onClick={doOpen}>
                {busy === "Open credit line" ? "Opening…" : `Open line with ${collateral || "0"} tUSD8 collateral`}
              </button>
              <p className="fine">Limit = min(underwriter approval, the agent&apos;s earned ceiling, collateral × {s?.leverage ?? 5}).</p>
            </div>
          )}

          {agent && line && status !== "None" && status !== "Closed" && (
            <>
              <div className="stats">
                <Stat label="Owed" value={fmt(s?.owed)} />
                <Stat label="Available" value={fmt(s?.available)} />
                <Stat
                  label={dueIn === undefined ? "Due" : dueIn >= 0 ? "Due in" : "Overdue by"}
                  value={dueIn === undefined ? "—" : duration(dueIn)}
                />
              </div>
              <div className="limits">
                {limits.map((l) => (
                  <div key={l.label} className={`limit-row ${binding === l ? "binding" : ""}`}>
                    <span>
                      {l.label}
                      {binding === l && <span className="tag-binding">binding</span>}
                    </span>
                    <span className="num mono">{fmt(l.value)}</span>
                    <div className="progress">
                      <span style={{ width: `${Number((l.value * 100n) / maxLimit)}%` }} />
                    </div>
                  </div>
                ))}
                <div className="limit-row">
                  <strong>Effective limit</strong>
                  <strong className="num mono">{fmt(s?.limit)} tUSD8</strong>
                </div>
              </div>
              <dl className="kv">
                <dt>Record</dt>
                <dd>
                  {String(s?.record?.cyclesOnTime ?? 0)} on time · {String(s?.record?.cyclesLate ?? 0)} late · {String(s?.record?.defaults ?? 0)} defaults
                </dd>
                <dt>Terms</dt>
                <dd>
                  {line.feeBps / 100}% fee · {duration(line.term)} to repay · approval{" "}
                  {Number(line.approvalValidUntil) > now ? `valid ${duration(Number(line.approvalValidUntil) - now)}` : "expired"}
                </dd>
                <dt>Collateral</dt>
                <dd>{fmt(line.collateral)} tUSD8</dd>
                <dt>Per purchase</dt>
                <dd>{fmt(line.perDrawCap)} tUSD8</dd>
                <dt>Owner</dt>
                <dd>{short(line.owner)}</dd>
              </dl>

              {uw && (
                <div className={`agent-say ${uw.approved ? "" : "refused"}`}>
                  <strong>Underwriter: {uw.tier}</strong>
                  <ul>
                    {uw.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="actions">
                <button className="btn small" disabled={!onChain || !isOwner || Boolean(busy) || !uwApi.data?.enabled} onClick={doUnderwrite}>
                  {busy === "Apply underwriter approval" ? "Underwriting…" : "Get underwriting"}
                </button>
                <button className="btn small" disabled={!onChain || Boolean(busy) || !s?.owed} onClick={doRepay}>
                  Repay {fmt(s?.owed)}
                </button>
                {isDemoAgent && (
                  <button className="btn small secondary" disabled={!onChain || Boolean(busy) || !s?.owed} onClick={doRepayGasless}>
                    Repay gaslessly
                  </button>
                )}
                {status === "Active" ? (
                  <button className="btn small warn" disabled={!onChain || !isOwner || Boolean(busy)} onClick={() => ownerCall("Freeze", "freeze", [agent])}>
                    Freeze agent
                  </button>
                ) : status === "Frozen" ? (
                  <button className="btn small secondary" disabled={!onChain || !isOwner || Boolean(busy)} onClick={() => ownerCall("Unfreeze", "unfreeze", [agent])}>
                    Unfreeze
                  </button>
                ) : null}
                <button
                  className="btn small ghost"
                  disabled={!onChain || !isOwner || Boolean(busy) || Boolean(s?.owed)}
                  onClick={() => ownerCall("Close line", "closeLine", [agent])}
                >
                  Close line
                </button>
                {defaultable && (
                  <button className="btn small warn" disabled={!onChain || Boolean(busy)} onClick={() => ownerCall("Mark default", "markDefault", [agent])}>
                    Mark default
                  </button>
                )}
              </div>
              {isOwner && (status === "Active" || status === "Frozen") && (
                <div className="grid-2" style={{ gap: 12 }}>
                  <label className="field-label">
                    Allowlist a supplier
                    <div className="field-row">
                      <input className="field" value={newMerchant} placeholder="0x…" onChange={(e) => setNewMerchant(e.target.value)} />
                      <button
                        className="btn small secondary"
                        disabled={!isAddress(newMerchant) || Boolean(busy)}
                        onClick={() => ownerCall("Allowlist supplier", "setMerchant", [agent, newMerchant, true])}
                      >
                        Add
                      </button>
                    </div>
                  </label>
                  <label className="field-label">
                    Add collateral
                    <div className="field-row">
                      <input className="field" inputMode="decimal" value={addColl} onChange={(e) => setAddColl(e.target.value)} />
                      <button
                        className="btn small secondary"
                        disabled={Boolean(busy)}
                        onClick={() =>
                          run("Add collateral", async () => {
                            await approveIfNeeded(units(addColl));
                            return tx({ address: pool, abi: floatAbi, functionName: "addCollateral", args: [agent, units(addColl)] });
                          })
                        }
                      >
                        Add
                      </button>
                    </div>
                  </label>
                </div>
              )}
              {!isOwner && onChain && <p className="fine">Only the line&apos;s owner ({short(line.owner)}) can underwrite, freeze or change it. Anyone can repay.</p>}
            </>
          )}
        </section>

        {/* ------------------------------------------------------------ agent */}
        <section className="card stack" aria-label="Demo agent">
          <div className="check-top">
            <h2>The agent</h2>
            <span className="pill">
              <span className={`dot ${agentApi.data?.enabled ? "" : "bad"}`} />
              {agentApi.data?.enabled ? `demo agent ${short(agentApi.data.agent!)}` : "demo agent off"}
            </span>
          </div>
          <p className="sub" style={{ margin: 0 }}>
            A purchasing agent for a small café. It restocks on credit from an approved supplier. Its key can call <code>draw</code> and nothing else.
          </p>
          {!isDemoAgent ? (
            <p className="fine">Set the agent address above to the demo agent ({agentApi.data?.agent ? short(agentApi.data.agent) : "AGENT_PRIVATE_KEY not set"}) to drive it from here.</p>
          ) : (
            <>
              <label className="field-label">
                Supplier
                <input className="field" value={shopMerchant} placeholder="0x…" onChange={(e) => setShopMerchant(e.target.value)} />
              </label>
              <div className="shop">
                {SHOP.map((x) => (
                  <div className="shop-item" key={x.item}>
                    <span>{x.item}</span>
                    <span className="num">{x.price} tUSD8</span>
                    <button className="btn small" disabled={Boolean(busy) || !isAddress(shopMerchant)} onClick={() => askAgent(x.item, x.price, shopMerchant)}>
                      Restock
                    </button>
                  </div>
                ))}
              </div>
              <div className="actions">
                <button
                  className="btn small ghost"
                  disabled={Boolean(busy)}
                  title="Simulates a prompt-injected agent trying to pay an attacker. The agent's checks are skipped so the contract has to stop it."
                  onClick={() => askAgent("“urgent invoice” from an attacker", "1.00", "0x000000000000000000000000000000000000dEaD", true)}
                >
                  Try a prompt-injected payment
                </button>
                <button
                  className="btn small ghost"
                  disabled={Boolean(busy) || !isAddress(shopMerchant)}
                  title="Skips the agent's own checks so the contract has to enforce the cap."
                  onClick={() => askAgent("a pallet of espresso machines", fmt((line?.perDrawCap ?? 0n) + 1_000_000n), shopMerchant, true)}
                >
                  Try going over the cap
                </button>
              </div>
              {agentSays && (
                <div className={`agent-say ${agentSays.refused ? "refused" : ""}`}>
                  {agentSays.text}
                  {agentSays.hash && net.hasExplorer && (
                    <>
                      {" "}
                      <a href={txUrl(agentSays.hash)} target="_blank" rel="noreferrer">
                        tx
                      </a>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* ------------------------------------------------------------ activity */}
      {agent && (
        <section className="card flush" aria-label="Activity">
          <div style={{ padding: "18px 22px 6px" }}>
            <h2>On-chain history for this agent</h2>
            <p className="sub">Every Float event for {short(agent)}. This is the record the underwriter reads.</p>
          </div>
          {activity.data?.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Details</th>
                    <th className="right">Block</th>
                    <th className="right">Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.data.map((a) => (
                    <tr key={`${a.hash}-${a.name}-${a.detail}`}>
                      <td>{a.name}</td>
                      <td className="mono" style={{ whiteSpace: "normal" }}>
                        {a.name === "MerchantSet" ? `${short(a.detail.split("|")[0]!)} ${a.detail.endsWith("true") ? "allowed" : "removed"}` : a.detail}
                      </td>
                      <td className="right num">{a.block.toString()}</td>
                      <td className="right">
                        {net.hasExplorer ? (
                          <a href={txUrl(a.hash)} target="_blank" rel="noreferrer">
                            {short(a.hash)}
                          </a>
                        ) : (
                          <span className="mono">{short(a.hash)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">{activity.isLoading ? "Reading the chain…" : "No activity yet."}</p>
          )}
        </section>
      )}
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}
