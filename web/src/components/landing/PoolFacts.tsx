"use client";

import { addressUrl, floatAbi } from "@aevum-kit/aevum";
import { useReadContracts } from "wagmi";
import { useNetwork } from "@/lib/network";
import { Icon3D } from "./Icon3D";

const f2 = (v: unknown) => (typeof v === "bigint" ? (Number(v) / 1e6).toFixed(2) : "—");

/** Live pool numbers for the "Built on Aevum" section. */
export function PoolFacts() {
  const { net } = useNetwork();
  const pool = net.float;
  const r = useReadContracts({
    contracts: pool
      ? (["totalAssets", "totalOutstanding", "idleLiquidity"] as const).map((functionName) => ({
          address: pool,
          abi: floatAbi,
          functionName,
          chainId: net.chain.id,
        }))
      : [],
    query: { enabled: Boolean(pool), refetchInterval: 15_000 },
  });
  if (!pool) return <p className="fine">Deploy the pool and set NEXT_PUBLIC_FLOAT_* to see live numbers.</p>;
  const [assets, out, idle] = (r.data ?? []).map((x) => x.result);
  return (
    <dl className="facts">
      <div>
        <Icon3D name="bank" size={64} />
        <dt>Pool assets</dt>
        <dd>{f2(assets)}</dd>
      </div>
      <div>
        <Icon3D name="robot" size={64} />
        <dt>Lent to agents</dt>
        <dd>{f2(out)}</dd>
      </div>
      <div>
        <Icon3D name="moneybag" size={64} />
        <dt>Idle for lenders</dt>
        <dd>{f2(idle)}</dd>
      </div>
      <div>
        <Icon3D name="shield" size={64} />
        <dt>Contract</dt>
        <dd className="mono">
          {net.hasExplorer ? (
            <a href={addressUrl(pool)} target="_blank" rel="noreferrer">
              {pool.slice(0, 6)}…{pool.slice(-4)}
            </a>
          ) : (
            `${pool.slice(0, 6)}…${pool.slice(-4)}`
          )}
        </dd>
      </div>
    </dl>
  );
}
