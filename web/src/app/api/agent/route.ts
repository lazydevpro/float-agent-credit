import { NextResponse } from "next/server";
import { BaseError, createWalletClient, formatUnits, http, isAddress, isHex, keccak256, parseSignature, toHex, type Address, type Hex } from "viem";
import { floatAbi, LINE_STATUS } from "@aevum-kit/aevum";
import { networkByChainId } from "@/lib/env";
import { explain } from "@/lib/errors";
import { clientIp, limited, publicClientFor, serverAccount } from "@/lib/server";

/**
 * A demo AI purchasing agent. It holds AGENT_PRIVATE_KEY, which in Float is a draw-only key: it can
 * pay allowlisted merchants from its credit line, within the per-draw cap, limit, expiry and due
 * date, and nothing else. It can't withdraw collateral, change its own rules or touch pool cash.
 * That's why exposing it to the browser is safe: the worst a caller can do is make it buy stock the
 * owner already allowed, which the owner can stop with one Freeze.
 *
 * Actions:
 *   draw         pay `merchant` `amount` for `item`; the agent checks its credit first and explains a refusal
 *   relayRepay   submit an owner-signed EIP-3009 repayment for this agent's line (the agent pays gas)
 */
export const runtime = "nodejs";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isUint = (v: unknown): v is string => typeof v === "string" && /^\d{1,78}$/.test(v);

export async function GET(req: Request) {
  const net = networkByChainId(Number(new URL(req.url).searchParams.get("chainId")));
  const account = net ? serverAccount("AGENT_PRIVATE_KEY", net) : undefined;
  if (!net?.float || !account) return NextResponse.json({ enabled: false, agent: null });
  // Aevum's public RPC can be slow: don't let the gas lookup hold up the page (null = unknown).
  const gas = await Promise.race([
    publicClientFor(net).getBalance({ address: account.address }).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 2500)),
  ]);
  return NextResponse.json({ enabled: true, agent: account.address, gas: gas?.toString() });
}

export async function POST(req: Request) {
  if (limited(`agent:${clientIp(req)}`, 6)) return fail("Too many requests. Wait a minute.", 429);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }
  const net = networkByChainId(Number(body.chainId));
  if (!net?.float) return fail("Float isn't deployed on this network.");
  const pool = net.float;
  const account = serverAccount("AGENT_PRIVATE_KEY", net);
  if (!account) return fail("The demo agent is off. Set AGENT_PRIVATE_KEY in web/.env.local.", 503);

  const client = publicClientFor(net);
  const wallet = createWalletClient({ account, chain: net.chain, transport: http() });

  try {
    if (body.action === "draw") {
      const { merchant, amount, item } = body;
      if (typeof merchant !== "string" || !isAddress(merchant)) return fail("Merchant address is invalid.");
      if (!isUint(amount) || BigInt(amount) === 0n) return fail("Amount must be a positive whole number of base units.");
      const label = typeof item === "string" && item.trim() ? item.trim().slice(0, 80) : "stock";
      const value = BigInt(amount);

      // The agent's own pre-flight, in plain words. The contract enforces all of this anyway.
      const [line, available, allowed, idle] = await Promise.all([
        client.readContract({ address: pool, abi: floatAbi, functionName: "lineOf", args: [account.address] }),
        client.readContract({ address: pool, abi: floatAbi, functionName: "availableCredit", args: [account.address] }),
        client.readContract({ address: pool, abi: floatAbi, functionName: "isMerchantAllowed", args: [account.address, merchant as Address] }),
        client.readContract({ address: pool, abi: floatAbi, functionName: "idleLiquidity" }),
      ]);
      const fmt = (v: bigint) => `${formatUnits(v, 6)} tUSD8`;
      const now = BigInt(Math.floor(Date.now() / 1000));
      const refusal =
        LINE_STATUS[line.status] !== "Active"
          ? `My credit line is ${LINE_STATUS[line.status]}, so I can't buy anything.`
          : !allowed
            ? "That supplier isn't on my owner's allowlist. I won't pay it."
            : BigInt(line.approvalValidUntil) < now
              ? "My credit approval has expired. Ask the underwriter for a new one."
              : line.dueAt !== 0n && BigInt(line.dueAt) < now
                ? "My bill is overdue. I can't draw until it's repaid."
                : value > line.perDrawCap
                  ? `That's ${fmt(value)}, over my per-purchase cap of ${fmt(line.perDrawCap)}.`
                  : value > available
                    ? `I'd need ${fmt(value)} but only ${fmt(available)} of credit is available.`
                    : value > idle
                      ? `The pool only has ${fmt(idle)} to lend right now.`
                      : null;
      // `force` skips the agent's own judgement (the "prompt-injected agent" demo) so the contract has to say no.
      if (refusal && body.force !== true) return NextResponse.json({ refused: true, reason: refusal });

      const ref = keccak256(toHex(`${label}|${Date.now()}`));
      const call = { account, address: pool, abi: floatAbi, functionName: "draw", args: [merchant as Address, value, ref] } as const;
      await client.simulateContract(call);
      const hash = await wallet.writeContract({ ...call, type: "legacy" });
      return NextResponse.json({ hash, ref, note: `Bought ${label} for ${fmt(value)} on credit. The pool paid the supplier directly.` });
    }

    if (body.action === "relayRepay") {
      const { amount, from, validAfter, validBefore, salt, signature } = body;
      if (
        !isUint(amount) ||
        typeof from !== "string" || !isAddress(from) ||
        !isUint(validAfter) || !isUint(validBefore) ||
        !(typeof salt === "string" && isHex(salt) && salt.length === 66) ||
        !(typeof signature === "string" && isHex(signature))
      ) {
        return fail("Malformed repayment.");
      }
      if (BigInt(validBefore) > BigInt(Math.floor(Date.now() / 1000)) + 3600n) return fail("Signature window is too long (max 1 hour).");
      const { v, r, s, yParity } = parseSignature(signature as Hex);
      const auth = {
        from: from as Address,
        validAfter: BigInt(validAfter),
        validBefore: BigInt(validBefore),
        salt: salt as Hex,
        v: v !== undefined ? Number(v) : 27 + (yParity ?? 0),
        r,
        s,
      };
      // Only this agent's own line: the agent pays gas, so it won't relay for strangers.
      const call = { account, address: pool, abi: floatAbi, functionName: "repayWithAuthorization", args: [account.address, BigInt(amount), auth] } as const;
      await client.simulateContract(call);
      const hash = await wallet.writeContract({ ...call, type: "legacy" });
      return NextResponse.json({ hash });
    }

    return fail("Unknown action.");
  } catch (e) {
    if (e instanceof BaseError && /insufficient funds/i.test(e.message)) {
      return fail("The agent is out of tQDAY for gas. Send it a little from the faucet.", 503);
    }
    return fail(explain(e));
  }
}
