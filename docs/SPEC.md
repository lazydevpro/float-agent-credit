# Float: credit lines for AI agents on QDay Aevum

## Problem
Every agent-payment product today hands an agent a **prepaid allowance**: the owner locks money up front
and the agent spends it down. Real businesses don't run that way. They buy stock on credit and pay when
their own customers pay. An agent that orders supplies, pays an API bill or books a courier for a small
business needs **working capital it can't misuse**, and lenders need a way to price that risk.

## Users
- **Agent owner** (a small business or developer): wants their AI agent to buy from approved suppliers
  on credit, with hard limits and an instant off switch.
- **AI agent**: holds a key that can only *draw* credit to approved merchants. It can never withdraw cash.
- **Lender (LP)**: deposits tUSD8 into the pool and earns the fees agents pay.
- **Underwriter**: an off-chain service that prices risk (limit, fee, term) and signs an approval.
- **Merchant**: gets paid in full and right away by the pool.

## Core flow (one end-to-end demo)
1. A lender deposits tUSD8 into the Float pool (an ERC-4626 vault).
2. The owner opens a line for their agent: posts first-loss collateral, allowlists merchants, and sets a
   per-draw cap and an expiry.
3. The underwriter reads the agent's on-chain repayment record and signs an approval (limit, fee, term).
4. The agent draws: the pool pays the merchant directly and a billing cycle with a due date starts.
5. The owner or agent repays principal plus fee (standard or gasless EIP-3009). The cycle closes, the
   on-time repayment is recorded, and the agent's on-chain ceiling grows.
6. If a cycle is unpaid past due date plus grace, anyone can mark it defaulted: the collateral goes to
   lenders, the rest is written off, and the line is closed for good.

## Safety rules (enforced on-chain)
- The agent key can only `draw`, only to allowlisted merchants, and only within the per-draw cap,
  credit limit, line expiry and current due date.
- Effective limit = min(underwriter approval, on-chain reputation ceiling, collateral × max leverage).
  An underwriter, even a compromised one, can never exceed the on-chain ceiling.
- The owner can freeze a line instantly. No draws are allowed while a cycle is overdue.
- Lenders can withdraw only idle liquidity, never funds that are lent out or posted as collateral.

## Acceptance criteria
- [ ] Unit tests cover deposit, open, approve, draw, repay (both modes), freeze, overdue, default and
      every revert rule.
- [ ] Fork test passes against the real tUSD8.
- [ ] `make build` passes the Shanghai opcode check.
- [ ] Scripts run the full flow on the fork, and then on Aevum with real tx hashes.
- [ ] Web page lets an owner open, fund, freeze and repay a line, and a lender deposit and withdraw.
- [ ] README has addresses, tx hashes, an architecture diagram and setup steps.

## Out of scope (roadmap)
- Post-quantum (ML-DSA) underwriter signatures verified through QDay's precompile once it ships.
- ERC-8004 identity and reputation export, once the registry opens.
- LLM-based underwriting (the current underwriter is rule-based with a written rationale).
- Tranches (senior/junior) and interest that accrues over time.
