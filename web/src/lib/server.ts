import { createPublicClient, http, isHex, type Hex } from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumFork, isAnvilAccount, localAnvil } from "@aevum-kit/aevum";
import type { Network } from "./env";

const LOCAL_CHAINS = new Set<number>([localAnvil.id, aevumFork.id]);

const cache = new Map<string, PrivateKeyAccount | null>();

/**
 * A server-side key from env, or undefined if unset or malformed. anvil's default keys are public,
 * so they're only accepted on `make fork` / `make anvil`.
 */
export function serverAccount(envName: string, net: Network): PrivateKeyAccount | undefined {
  if (!cache.has(envName)) {
    const raw = process.env[envName]?.trim();
    const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    cache.set(envName, raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null);
  }
  const account = cache.get(envName) ?? undefined;
  if (!account) return undefined;
  if (isAnvilAccount(account.address) && !LOCAL_CHAINS.has(net.chain.id)) return undefined;
  return account;
}

export function publicClientFor(net: Network) {
  return createPublicClient({ chain: net.chain, transport: http() });
}

// ---- in-memory rate limit (per process; see the note in api/relay/route.ts) ----
const hits = new Map<string, number[]>();
export function limited(bucket: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const recent = (hits.get(bucket) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(bucket, recent);
  return recent.length > maxPerMinute;
}

export function clientIp(req: Request): string {
  const trusted = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (trusted) return req.headers.get(trusted)?.split(",")[0]?.trim() || "unknown";
  const xff = req.headers.get("x-forwarded-for");
  return xff?.split(",").at(-1)?.trim() || "local";
}
