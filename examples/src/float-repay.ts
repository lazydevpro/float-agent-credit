/**
 * Repay an agent's open Float cycle gaslessly: the owner signs an EIP-3009 authorization and the agent relays it.
 * Use after a draw made from the web app (for example during a demo recording).
 *
 *   pnpm example float-repay
 */
import { createWalletClient, formatUnits, http, parseSignature } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { authorizationWindow, checkoutTypedData, erc20Abi, floatAbi, randomSalt, txUrl } from "@aevum-kit/aevum";
import { connect, requiredAddress, requiredKey } from "./env";

const { client, chain, rpcUrl } = await connect();
const pool = requiredAddress("FLOAT_ADDRESS");
const owner = privateKeyToAccount(requiredKey("OWNER_KEY"));
const agent = privateKeyToAccount(requiredKey("AGENT_KEY"));
const agentWallet = createWalletClient({ account: agent, chain, transport: http(rpcUrl) });

const token = await client.readContract({ address: pool, abi: floatAbi, functionName: "asset" });
const decimals = await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" });
const fmt = (v: bigint) => `${formatUnits(v, decimals)} tUSD8`;

const owed = await client.readContract({ address: pool, abi: floatAbi, functionName: "owedBy", args: [agent.address] });
if (owed === 0n) {
  console.log(`Nothing owed by ${agent.address}.`);
  process.exit(0);
}
const before = await client.readContract({ address: pool, abi: floatAbi, functionName: "ceilingOf", args: [agent.address] });

const salt = randomSalt();
const nonce = await client.readContract({ address: pool, abi: floatAbi, functionName: "repayNonce", args: [agent.address, salt] });
const { validAfter, validBefore } = authorizationWindow(600);
const sig = await owner.signTypedData(checkoutTypedData(chain.id, token, { from: owner.address, to: pool, value: owed, validAfter, validBefore, nonce }));
const { v, r, s, yParity } = parseSignature(sig);
const hash = await agentWallet.writeContract({
  address: pool,
  abi: floatAbi,
  functionName: "repayWithAuthorization",
  args: [agent.address, owed, { from: owner.address, validAfter, validBefore, salt, v: v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s }],
});
const receipt = await client.waitForTransactionReceipt({ hash });
if (receipt.status !== "success") throw new Error(`repay reverted: ${hash}`);

const after = await client.readContract({ address: pool, abi: floatAbi, functionName: "ceilingOf", args: [agent.address] });
console.log(`Repaid ${fmt(owed)} gaslessly (owner signed, agent relayed): ${txUrl(hash)}`);
console.log(`Agent ceiling: ${fmt(before)} → ${fmt(after)}`);
