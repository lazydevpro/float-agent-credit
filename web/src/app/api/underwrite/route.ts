import { NextResponse } from "next/server";
import { isAddress, type Address } from "viem";
import { creditApprovalTypedData, floatAbi, underwrite } from "@aevum-kit/aevum";
import { networkByChainId } from "@/lib/env";
import { explain } from "@/lib/errors";
import { clientIp, limited, publicClientFor, serverAccount } from "@/lib/server";

/**
 * The underwriter. It reads an agent's repayment record from the Float pool, prices the risk
 * (limit, fee, term) with the rule-based policy in packages/aevum/src/float.ts, and signs an
 * EIP-712 approval with UNDERWRITER_PRIVATE_KEY. The owner's wallet then submits it with
 * `applyApproval`. This route never sends a transaction and never holds funds.
 *
 * Even a compromised underwriter key can't over-lend: the pool caps every limit at the agent's
 * on-chain ceiling and at collateral x leverage.
 */
export const runtime = "nodejs";

const APPROVAL_TTL_SECONDS = 24 * 60 * 60;
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

function demoTerm(): number | undefined {
  const v = Number(process.env.UNDERWRITER_DEMO_TERM);
  return Number.isFinite(v) && v >= 60 ? v : undefined;
}

/** GET /api/underwrite?chainId=… says whether underwriting is available and whether the key matches the pool. */
export async function GET(req: Request) {
  const net = networkByChainId(Number(new URL(req.url).searchParams.get("chainId")));
  if (!net?.float) return NextResponse.json({ enabled: false, underwriter: null, matchesPool: false });
  const account = serverAccount("UNDERWRITER_PRIVATE_KEY", net);
  if (!account) return NextResponse.json({ enabled: false, underwriter: null, matchesPool: false });
  try {
    const onChain = await publicClientFor(net).readContract({ address: net.float, abi: floatAbi, functionName: "underwriter" });
    const matchesPool = onChain.toLowerCase() === account.address.toLowerCase();
    return NextResponse.json({ enabled: matchesPool, underwriter: account.address, matchesPool, demoTerm: demoTerm() ?? null });
  } catch {
    return NextResponse.json({ enabled: false, underwriter: account.address, matchesPool: false });
  }
}

export async function POST(req: Request) {
  if (limited(`uw:${clientIp(req)}`, 10)) return fail("Too many requests. Wait a minute.", 429);
  let body: { chainId?: unknown; agent?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }
  const net = networkByChainId(Number(body.chainId));
  if (!net?.float) return fail("Float isn't deployed on this network.");
  const pool = net.float;
  const account = serverAccount("UNDERWRITER_PRIVATE_KEY", net);
  if (!account) return fail("Underwriting is off. Set UNDERWRITER_PRIVATE_KEY in web/.env.local.", 503);
  if (typeof body.agent !== "string" || !isAddress(body.agent)) return fail("That isn't a valid agent address.");
  const agent = body.agent as Address;

  try {
    const client = publicClientFor(net);
    const [line, record, ceiling, maxLeverage, nonce, onChainUw] = await Promise.all([
      client.readContract({ address: pool, abi: floatAbi, functionName: "lineOf", args: [agent] }),
      client.readContract({ address: pool, abi: floatAbi, functionName: "recordOf", args: [agent] }),
      client.readContract({ address: pool, abi: floatAbi, functionName: "ceilingOf", args: [agent] }),
      client.readContract({ address: pool, abi: floatAbi, functionName: "maxLeverage" }),
      client.readContract({ address: pool, abi: floatAbi, functionName: "approvalNonce", args: [agent] }),
      client.readContract({ address: pool, abi: floatAbi, functionName: "underwriter" }),
    ]);
    if (onChainUw.toLowerCase() !== account.address.toLowerCase()) {
      return fail(`This server's underwriter key (${account.address}) isn't the one the pool trusts (${onChainUw}).`, 503);
    }
    if (line.status !== 1 && line.status !== 2) return fail("Open a credit line for this agent first.");

    const decision = underwrite({ ...record, ceiling, collateral: line.collateral, maxLeverage }, demoTerm());
    const out = {
      approved: decision.approved,
      tier: decision.tier,
      limit: decision.limit.toString(),
      feeBps: decision.feeBps,
      term: decision.term,
      reasons: decision.reasons,
    };
    if (!decision.approved) return NextResponse.json({ decision: out });

    const validUntil = BigInt(Math.floor(Date.now() / 1000) + APPROVAL_TTL_SECONDS);
    const signature = await account.signTypedData(
      creditApprovalTypedData(net.chain.id, pool, {
        agent,
        limit: decision.limit,
        feeBps: decision.feeBps,
        term: decision.term,
        validUntil,
        nonce,
      }),
    );
    return NextResponse.json({
      decision: out,
      approval: { agent, limit: decision.limit.toString(), feeBps: decision.feeBps, term: decision.term, validUntil: validUntil.toString(), nonce: nonce.toString() },
      signature,
    });
  } catch (e) {
    return fail(explain(e));
  }
}
