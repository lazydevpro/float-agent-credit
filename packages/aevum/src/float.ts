import { parseAbi, type Address, type Hex } from "viem";

/** ABI of contracts/src/Float.sol (the parts apps use). */
export const floatAbi = parseAbi([
  "struct Line { address owner; uint8 status; uint64 expiresAt; uint64 dueAt; uint64 approvalValidUntil; uint16 feeBps; uint32 term; uint128 perDrawCap; uint128 approvedLimit; uint128 collateral; uint128 principal; uint128 fees; uint128 cycleDrawn; }",
  "struct Record { uint64 cyclesOnTime; uint64 cyclesLate; uint64 defaults; uint128 repaidOnTime; }",
  "struct Authorization { address from; uint256 validAfter; uint256 validBefore; bytes32 salt; uint8 v; bytes32 r; bytes32 s; }",
  // pool (ERC-4626)
  "function asset() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256 shares) view returns (uint256)",
  "function maxWithdraw(address) view returns (uint256)",
  "function idleLiquidity() view returns (uint256)",
  "function totalOutstanding() view returns (uint256)",
  "function totalCollateral() view returns (uint256)",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function withdraw(uint256 assets, address receiver, address owner) returns (uint256)",
  // config
  "function underwriter() view returns (address)",
  "function baseCeiling() view returns (uint128)",
  "function maxLeverage() view returns (uint8)",
  "function gracePeriod() view returns (uint32)",
  // lines
  "function openLine(address agent, uint256 collateral, uint128 perDrawCap, uint64 expiresAt, address[] merchants)",
  "function updateLine(address agent, uint128 perDrawCap, uint64 expiresAt)",
  "function setMerchant(address agent, address merchant, bool allowed)",
  "function addCollateral(address agent, uint256 amount)",
  "function withdrawCollateral(address agent, uint256 amount)",
  "function freeze(address agent)",
  "function unfreeze(address agent)",
  "function closeLine(address agent)",
  "function isMerchantAllowed(address agent, address merchant) view returns (bool)",
  // approvals
  "function approvalNonce(address agent) view returns (uint256)",
  "function applyApproval(address agent, uint128 limit, uint16 feeBps, uint32 term, uint64 validUntil, bytes signature)",
  // agent
  "function draw(address merchant, uint256 amount, bytes32 ref)",
  // repay
  "function repay(address agent, uint256 amount)",
  "function repayWithAuthorization(address agent, uint256 amount, Authorization auth)",
  "function repayNonce(address agent, bytes32 salt) view returns (bytes32)",
  "function markDefault(address agent)",
  // views
  "function lineOf(address agent) view returns (Line)",
  "function recordOf(address agent) view returns (Record)",
  "function ceilingOf(address agent) view returns (uint256)",
  "function creditLimit(address agent) view returns (uint256)",
  "function availableCredit(address agent) view returns (uint256)",
  "function owedBy(address agent) view returns (uint256)",
  // events
  "event LineOpened(address indexed agent, address indexed owner, uint256 collateral, uint256 perDrawCap, uint64 expiresAt)",
  "event MerchantSet(address indexed agent, address indexed merchant, bool allowed)",
  "event ApprovalApplied(address indexed agent, uint256 limit, uint16 feeBps, uint32 term, uint64 validUntil, uint256 nonce)",
  "event Drawn(address indexed agent, address indexed merchant, uint256 amount, uint256 fee, bytes32 indexed ref, uint64 dueAt)",
  "event Repaid(address indexed agent, address indexed payer, uint256 amount, uint256 principalLeft, uint256 feesLeft)",
  "event CycleClosed(address indexed agent, bool onTime, uint256 drawn, uint256 newCeiling)",
  "event Frozen(address indexed agent)",
  "event Unfrozen(address indexed agent)",
  "event Defaulted(address indexed agent, uint256 collateralSeized, uint256 principalWrittenOff)",
  "event LineClosed(address indexed agent, uint256 collateralReturned)",
  // errors (so viem can name reverts)
  "error ZeroAddress()",
  "error ZeroAmount()",
  "error NotLineOwner()",
  "error AgentIsOwner()",
  "error LineNotOpenable(uint8 status)",
  "error LineNotActive(uint8 status)",
  "error LineExpired()",
  "error ApprovalExpired()",
  "error MerchantNotAllowed(address merchant)",
  "error OverPerDrawCap(uint256 amount, uint256 cap)",
  "error OverLimit(uint256 wanted, uint256 limit)",
  "error CycleOverdue(uint64 dueAt)",
  "error InsufficientLiquidity(uint256 wanted, uint256 available)",
  "error BadSignature()",
  "error BadTerms()",
  "error NothingOwed()",
  "error Overpay(uint256 amount, uint256 owed)",
  "error HasDebt()",
  "error NotDefaultable()",
  "error UndercollateralizedAfter()",
]);

export const LINE_STATUS = ["None", "Active", "Frozen", "Closed", "Defaulted"] as const;
export type LineStatus = (typeof LINE_STATUS)[number];

// ------------------------------------------------------------------ underwriter approvals (EIP-712)

export const creditApprovalTypes = {
  CreditApproval: [
    { name: "agent", type: "address" },
    { name: "limit", type: "uint256" },
    { name: "feeBps", type: "uint16" },
    { name: "term", type: "uint32" },
    { name: "validUntil", type: "uint64" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export interface CreditApproval {
  agent: Address;
  limit: bigint;
  feeBps: number;
  term: number;
  validUntil: bigint;
  nonce: bigint;
}

/** Typed data the underwriter signs. Domain matches `EIP712("Float", "1")` in the contract. */
export function creditApprovalTypedData(chainId: number, pool: Address, message: CreditApproval) {
  return {
    domain: { name: "Float", version: "1", chainId, verifyingContract: pool },
    types: creditApprovalTypes,
    primaryType: "CreditApproval" as const,
    message,
  };
}

// ------------------------------------------------------------------ underwriting policy

export interface AgentHistory {
  cyclesOnTime: bigint;
  cyclesLate: bigint;
  defaults: bigint;
  repaidOnTime: bigint;
  /** On-chain ceiling from `ceilingOf(agent)`. The pool never lends past it, whatever we sign. */
  ceiling: bigint;
  collateral: bigint;
  maxLeverage: number;
}

export interface Decision {
  approved: boolean;
  tier: "declined" | "new" | "building" | "proven" | "watch";
  limit: bigint;
  feeBps: number;
  term: number;
  /** Plain-language reasons, shown to the owner and stored in the demo log. */
  reasons: string[];
}

const DAY = 86_400;

/**
 * Rule-based risk pricing from the agent's on-chain record. It decides the limit, the fee and how
 * long the agent has to repay. The contract still caps the limit at the on-chain ceiling and at
 * collateral x leverage, so a bug or a compromised key here can't over-lend.
 *
 * `demoTermSeconds` shortens the repayment term so a demo can show the overdue and default paths.
 */
export function underwrite(h: AgentHistory, demoTermSeconds?: number): Decision {
  const reasons: string[] = [];
  const collateralCap = h.collateral * BigInt(h.maxLeverage);
  const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(2);

  if (h.defaults > 0n) {
    return { approved: false, tier: "declined", limit: 0n, feeBps: 0, term: 0, reasons: ["This agent has defaulted before. Float doesn't lend to it again."] };
  }
  if (h.ceiling === 0n || collateralCap === 0n) {
    return { approved: false, tier: "declined", limit: 0n, feeBps: 0, term: 0, reasons: ["No collateral posted yet. Add collateral, then ask again."] };
  }

  let tier: Decision["tier"];
  let feeBps: number;
  let term: number;
  let limit = h.ceiling;

  if (h.cyclesLate > 0n) {
    tier = "watch";
    feeBps = 300;
    term = 3 * DAY;
    limit = h.ceiling / 2n;
    reasons.push(`${h.cyclesLate} late repayment(s) on record: half the ceiling, 3% fee, 3-day term.`);
  } else if (h.cyclesOnTime >= 3n) {
    tier = "proven";
    feeBps = 50;
    term = 30 * DAY;
    reasons.push(`${h.cyclesOnTime} cycles repaid on time: lowest fee (0.5%) and a 30-day term.`);
  } else if (h.cyclesOnTime > 0n) {
    tier = "building";
    feeBps = 100;
    term = 14 * DAY;
    reasons.push(`${h.cyclesOnTime} cycle(s) repaid on time (${fmt(h.repaidOnTime)} tUSD8): 1% fee, 14-day term.`);
  } else {
    tier = "new";
    feeBps = 150;
    term = 7 * DAY;
    reasons.push("No history yet: starter limit, 1.5% fee, 7-day term. Repaying on time raises the ceiling.");
  }

  if (limit > collateralCap) {
    reasons.push(`Collateral caps the limit at ${fmt(collateralCap)} tUSD8 (${h.maxLeverage}x). Post more to unlock the full ${fmt(limit)}.`);
  }
  reasons.push(`On-chain ceiling for this agent: ${fmt(h.ceiling)} tUSD8.`);

  if (demoTermSeconds && demoTermSeconds >= 60) {
    term = demoTermSeconds;
    reasons.push(`Demo mode: repayment term shortened to ${demoTermSeconds}s.`);
  }
  return { approved: true, tier, limit, feeBps, term, reasons };
}

/** Random 32-byte salt for `repayNonce(agent, salt)`. */
export function randomSalt(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
}
