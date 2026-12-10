/**
 * Float, end to end: a shop's AI purchasing agent buys stock on credit and the owner repays.
 *
 *   1. Lender deposits tUSD8 into the pool (skipped if the pool already has enough idle cash).
 *   2. Owner opens a credit line for the agent: collateral, merchant allowlist, per-draw cap.
 *   3. Underwriter reads the agent's on-chain record, prices the risk and signs an approval.
 *   4. Agent draws: the pool pays the supplier directly. The agent never touches the money.
 *   5. Owner repays gaslessly (signs EIP-3009, the agent relays). On-time repayment grows the ceiling.
 *
 * One funded TEST wallet is enough: OWNER_KEY is lender and owner. AGENT_KEY and UNDERWRITER_KEY
 * need no tUSD8 (the script sends the agent a little tQDAY for gas).
 *
 *   pnpm example float-demo
 *   DRAW=1 COLLATERAL=0.5 DEPOSIT=1.5 pnpm example float-demo
 *   REPAY=skip pnpm example float-demo     # leave the cycle open (to demo overdue / default)
 */
import {
  createWalletClient,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseEther,
  parseSignature,
  parseUnits,
  toHex,
  type Address,
  type Hash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  aevumTestnet,
  authorizationWindow,
  checkoutTypedData,
  creditApprovalTypedData,
  erc20Abi,
  floatAbi,
  LINE_STATUS,
  randomSalt,
  txUrl,
  underwrite,
} from "@aevum-kit/aevum";
import { connect, requiredAddress, requiredKey } from "./env";

const { client, chain, rpcUrl } = await connect();
const pool = requiredAddress("FLOAT_ADDRESS");
const merchant = requiredAddress("MERCHANT");
const owner = privateKeyToAccount(requiredKey("OWNER_KEY"));
const agent = privateKeyToAccount(requiredKey("AGENT_KEY"));
const underwriter = privateKeyToAccount(requiredKey("UNDERWRITER_KEY"));
const ownerWallet = createWalletClient({ account: owner, chain, transport: http(rpcUrl) });
const agentWallet = createWalletClient({ account: agent, chain, transport: http(rpcUrl) });

const token = await client.readContract({ address: pool, abi: floatAbi, functionName: "asset" });
const decimals = await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" });
const units = (v: string) => parseUnits(v, decimals);
const fmt = (v: bigint) => `${formatUnits(v, decimals)} tUSD8`;
const DEPOSIT = units(process.env.DEPOSIT ?? "1.5");
const COLLATERAL = units(process.env.COLLATERAL ?? "0.5");
const DRAW = units(process.env.DRAW ?? "1");
const demoTerm = process.env.DEMO_TERM ? Number(process.env.DEMO_TERM) : undefined;

const log: { step: string; hash: Hash }[] = [];
const link = (h: Hash) => (chain.id === aevumTestnet.id ? txUrl(h) : h);

async function send(
  wallet: typeof ownerWallet,
  step: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  call: { address: Address; abi: any; functionName: string; args?: readonly unknown[] },
) {
  await client.simulateContract({ ...call, account: wallet.account } as never);
  const hash = await wallet.writeContract({ ...call, type: "legacy" } as never);
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${step} reverted: ${hash}`);
  log.push({ step, hash });
  console.log(`  ✓ ${step}\n    ${link(hash)}`);
  return hash;
}

async function approveIfNeeded(amount: bigint) {
  const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner.address, pool] });
  if (allowance < amount) {
    await send(ownerWallet, `Owner approves ${fmt(amount)} to Float`, { address: token, abi: erc20Abi, functionName: "approve", args: [pool, amount] });
  }
}

console.log(`Float demo on ${chain.name} (${chain.id})`);
console.log(`  pool ${pool}\n  owner/lender ${owner.address}\n  agent ${agent.address}\n  merchant ${merchant}\n  underwriter ${underwriter.address}`);
const onChainUw = await client.readContract({ address: pool, abi: floatAbi, functionName: "underwriter" });
if (onChainUw.toLowerCase() !== underwriter.address.toLowerCase()) {
  throw new Error(`UNDERWRITER_KEY is ${underwriter.address}, but the pool trusts ${onChainUw}.`);
}

// 1. Liquidity
console.log("\n1. Lender liquidity");
const idle = await client.readContract({ address: pool, abi: floatAbi, functionName: "idleLiquidity" });
if (idle < DRAW) {
  await approveIfNeeded(DEPOSIT);
  await send(ownerWallet, `Lender deposits ${fmt(DEPOSIT)}`, { address: pool, abi: floatAbi, functionName: "deposit", args: [DEPOSIT, owner.address] });
} else {
  console.log(`  pool already has ${fmt(idle)} idle`);
}

// 2. Credit line
console.log("\n2. Credit line");
let line = await client.readContract({ address: pool, abi: floatAbi, functionName: "lineOf", args: [agent.address] });
const status = LINE_STATUS[line.status];
if (status === "None" || status === "Closed") {
  await approveIfNeeded(COLLATERAL);
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400);
  await send(ownerWallet, `Owner opens line: ${fmt(COLLATERAL)} collateral, per-draw cap ${fmt(DRAW * 2n)}, 1 supplier`, {
    address: pool,
    abi: floatAbi,
    functionName: "openLine",
    args: [agent.address, COLLATERAL, DRAW * 2n, expiresAt, [merchant]],
  });
} else if (status === "Defaulted") {
  throw new Error("This agent defaulted before. Use a new AGENT_KEY.");
} else {
  console.log(`  line is ${status}`);
  const allowed = await client.readContract({ address: pool, abi: floatAbi, functionName: "isMerchantAllowed", args: [agent.address, merchant] });
  if (!allowed) await send(ownerWallet, "Owner allowlists the supplier", { address: pool, abi: floatAbi, functionName: "setMerchant", args: [agent.address, merchant, true] });
}

// Gas for the agent key (it only ever calls draw and relays repayments).
const agentGas = await client.getBalance({ address: agent.address });
if (agentGas < parseEther("0.01")) {
  const hash = await ownerWallet.sendTransaction({ to: agent.address, value: parseEther("0.02"), type: "legacy" });
  await client.waitForTransactionReceipt({ hash });
  log.push({ step: "Owner sends agent 0.02 tQDAY for gas", hash });
  console.log(`  ✓ agent gas topped up (${formatEther(agentGas)} → +0.02 tQDAY)`);
}

// 3. Underwriting
console.log("\n3. Underwriting");
line = await client.readContract({ address: pool, abi: floatAbi, functionName: "lineOf", args: [agent.address] });
const [record, ceiling, maxLeverage, nonce] = await Promise.all([
  client.readContract({ address: pool, abi: floatAbi, functionName: "recordOf", args: [agent.address] }),
  client.readContract({ address: pool, abi: floatAbi, functionName: "ceilingOf", args: [agent.address] }),
  client.readContract({ address: pool, abi: floatAbi, functionName: "maxLeverage" }),
  client.readContract({ address: pool, abi: floatAbi, functionName: "approvalNonce", args: [agent.address] }),
]);
const decision = underwrite(
  { ...record, ceiling, collateral: line.collateral, maxLeverage },
  demoTerm,
);
decision.reasons.forEach((r) => console.log(`  · ${r}`));
if (!decision.approved) throw new Error("Underwriter declined.");
const validUntil = BigInt(Math.floor(Date.now() / 1000) + 86_400);
const approvalSig = await underwriter.signTypedData(
  creditApprovalTypedData(chain.id, pool, {
    agent: agent.address,
    limit: decision.limit,
    feeBps: decision.feeBps,
    term: decision.term,
    validUntil,
    nonce,
  }),
);
await send(ownerWallet, `Approval applied: tier ${decision.tier}, limit ${fmt(decision.limit)}, fee ${decision.feeBps / 100}%, term ${decision.term}s`, {
  address: pool,
  abi: floatAbi,
  functionName: "applyApproval",
  args: [agent.address, decision.limit, decision.feeBps, decision.term, validUntil, approvalSig],
});
const limit = await client.readContract({ address: pool, abi: floatAbi, functionName: "creditLimit", args: [agent.address] });
console.log(`  effective limit (min of approval, ceiling, collateral x${maxLeverage}): ${fmt(limit)}`);

// 4. Agent buys stock on credit
console.log("\n4. Agent draws credit to pay the supplier");
const po = `PO-${new Date().toISOString().slice(0, 19)}-coffee-beans`;
const merchantBefore = await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [merchant] });
await send(agentWallet, `Agent pays supplier ${fmt(DRAW)} on credit (${po})`, {
  address: pool,
  abi: floatAbi,
  functionName: "draw",
  args: [merchant, DRAW, keccak256(toHex(po))],
});
const merchantAfter = await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [merchant] });
const owed = await client.readContract({ address: pool, abi: floatAbi, functionName: "owedBy", args: [agent.address] });
line = await client.readContract({ address: pool, abi: floatAbi, functionName: "lineOf", args: [agent.address] });
console.log(`  supplier received ${fmt(merchantAfter - merchantBefore)}; owed ${fmt(owed)} by ${new Date(Number(line.dueAt) * 1000).toISOString()}`);

// 5. Repay
if ((process.env.REPAY ?? "gasless") === "skip") {
  console.log("\n5. Repayment skipped (REPAY=skip). The cycle stays open.");
} else if (process.env.REPAY === "standard") {
  console.log("\n5. Owner repays (approve + repay)");
  await approveIfNeeded(owed);
  await send(ownerWallet, `Owner repays ${fmt(owed)}`, { address: pool, abi: floatAbi, functionName: "repay", args: [agent.address, owed] });
} else {
  console.log("\n5. Owner repays gaslessly (signs EIP-3009; the agent relays)");
  const salt = randomSalt();
  const repayNonce = await client.readContract({ address: pool, abi: floatAbi, functionName: "repayNonce", args: [agent.address, salt] });
  const { validAfter, validBefore } = authorizationWindow(600);
  const sig = await owner.signTypedData(
    checkoutTypedData(chain.id, token, { from: owner.address, to: pool, value: owed, validAfter, validBefore, nonce: repayNonce }),
  );
  const { v, r, s, yParity } = parseSignature(sig);
  await send(agentWallet, `Repayment of ${fmt(owed)} relayed (owner paid no gas)`, {
    address: pool,
    abi: floatAbi,
    functionName: "repayWithAuthorization",
    args: [agent.address, owed, { from: owner.address, validAfter, validBefore, salt, v: v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s }],
  });
}

// Summary
const [rec, ceil, assets, outstanding] = await Promise.all([
  client.readContract({ address: pool, abi: floatAbi, functionName: "recordOf", args: [agent.address] }),
  client.readContract({ address: pool, abi: floatAbi, functionName: "ceilingOf", args: [agent.address] }),
  client.readContract({ address: pool, abi: floatAbi, functionName: "totalAssets" }),
  client.readContract({ address: pool, abi: floatAbi, functionName: "totalOutstanding" }),
]);
console.log("\nResult");
console.log(`  agent record: ${rec.cyclesOnTime} on time, ${rec.cyclesLate} late, ${rec.defaults} defaults`);
console.log(`  agent ceiling: ${fmt(ceiling)} → ${fmt(ceil)}`);
console.log(`  pool: ${fmt(assets)} total assets, ${fmt(outstanding)} lent out`);
console.log("\nTransactions (paste into the README):");
log.forEach(({ step, hash }) => console.log(`| ${step} | [${hash.slice(0, 10)}…](${link(hash)}) |`));
