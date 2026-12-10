# Float: credit lines for AI agents, on QDay Aevum

**Give your agent credit, not your wallet.**

Float gives an AI agent a **revolving tUSD8 credit line** it can only spend with suppliers you approved.
Lenders fund it, and the agent's on-chain repayment record sets how much credit it gets next. Built for
the [Aevum Builder Challenge #1](https://dorahacks.io/hackathon/qday) on QDay Aevum testnet (`44005`).

## Demo

| | |
|---|---|
| Live demo | [float-agent-credit.vercel.app](https://float-agent-credit.vercel.app) (QDay Aevum testnet; or [run it locally](#run-it-locally-no-funds-needed)) |
| Video | [youtu.be/G7s0Kaq01cY](https://youtu.be/G7s0Kaq01cY) (2:42, every click a real Aevum transaction) |
| Float pool (Aevum) | [`0xE2029E43BF8C0cD5aAfc69586c9835193Ef9F29a`](https://explorer-test.qday.info/address/0xE2029E43BF8C0cD5aAfc69586c9835193Ef9F29a) (block 5346920) |
| Source at deploy | [`d759baf`](https://github.com/lazydevpro/float-agent-credit/tree/d759bafa81ab90fc5de09325addd224e12412fb3) |
| DoraHacks BUIDL | [dorahacks.io/build/53996](https://dorahacks.io/build/53996) (Aevum Builder Challenge #1, Native AI Assistants track) |

---

## What it does

1. **A lender deposits tUSD8** into the Float pool, an ERC-4626 vault, and gets `fUSD8` shares that earn
   the fees agents pay.
2. **The owner opens a line for their agent.** They post a little first-loss collateral, allowlist
   suppliers, and set a per-purchase cap and an expiry date.
3. **The underwriter prices the risk.** It reads the agent's repayment record from the chain and signs
   an EIP-712 approval: limit, fee and term. The owner submits it.
4. **The agent buys on credit.** Its key can only call `draw(merchant, amount, ref)`. The pool pays the
   supplier directly and a billing cycle with a due date starts.
5. **The bill gets paid**, normally or gaslessly with an EIP-3009 signature. The on-time repayment is
   recorded on-chain and the agent's credit ceiling grows.
6. **If the bill isn't paid** by the due date plus a grace period, anyone can mark the line defaulted.
   The collateral goes to lenders, the rest is written off, and that agent can never borrow from the pool
   again.

The web app at `/credit` shows all of this on one page: the pool, the line with its three limits and
which one binds, a demo AI agent with a "Restock" shop, and buttons that try a **prompt-injected payment**
and a **payment over the cap** so you can watch the chain refuse them.

## Why credit, and not another allowance

| | Allowance / spend-limit vault | Float credit line |
|---|---|---|
| Owner's cash | Locked up front | Only a small first-loss deposit |
| Who funds purchases | The owner | Lenders, who earn a fee |
| Limit | Fixed by the owner | Grows with on-time repayment, shrinks with late ones |
| Agent key compromised | Can drain the allowance | Can only pay approved suppliers, within the cap, until frozen |
| History | None | An on-chain credit record per agent |

## Architecture

```mermaid
flowchart LR
  LP[Lender] -- deposit / withdraw idle cash --> POOL[(Float pool<br/>ERC-4626, tUSD8)]
  OWNER[Agent owner] -- open line, collateral,<br/>allowlist, freeze --> POOL
  UW[Underwriter API<br/>/api/underwrite] -- reads record --> POOL
  UW -- EIP-712 approval<br/>limit · fee · term --> OWNER
  OWNER -- applyApproval --> POOL
  AGENT[AI agent<br/>draw-only key] -- draw merchant, amount --> POOL
  POOL -- pays at once --> M[Approved supplier]
  OWNER -- repay or EIP-3009<br/>signature --> POOL
  KEEPER[Anyone] -- markDefault after due + grace --> POOL
```

| Part | Where |
|---|---|
| Pool, lines, approvals, draw, repay, default | [contracts/src/Float.sol](contracts/src/Float.sol) |
| 30 unit tests, plus a fork test against the real tUSD8 | [contracts/test/Float.t.sol](contracts/test/Float.t.sol), [contracts/test/fork/FloatFork.t.sol](contracts/test/fork/FloatFork.t.sol) |
| Underwriting policy, ABI and EIP-712 types | [packages/aevum/src/float.ts](packages/aevum/src/float.ts) |
| Underwriter API (signs approvals, never sends a transaction) | [web/src/app/api/underwrite/route.ts](web/src/app/api/underwrite/route.ts) |
| Demo AI agent (draw-only key, gasless repay relay) | [web/src/app/api/agent/route.ts](web/src/app/api/agent/route.ts) |
| Web app | [web/src/app/credit/page.tsx](web/src/app/credit/page.tsx) |
| End-to-end script that prints tx hashes | [examples/src/float-demo.ts](examples/src/float-demo.ts) |
| Spec | [docs/SPEC.md](docs/SPEC.md) |

### How the limit is set

```
effective limit = min( underwriter approval,
                       on-chain ceiling,
                       collateral × maxLeverage )

on-chain ceiling = min( (base + growthBps × repaid on time) / (1 + late cycles), maxCeiling )
                   → 0 after any default
```

The underwriter is a rule-based policy with a written rationale for every decision:

| Tier | When | Fee | Term |
|---|---|---|---|
| new | no history | 1.5% per draw | 7 days |
| building | 1+ on-time cycles | 1% | 14 days |
| proven | 3+ on-time cycles | 0.5% | 30 days |
| watch | any late cycle | 3%, half the ceiling | 3 days |
| declined | any default, or no collateral | none | none |

## Safety model

Everything below is enforced by the contract, not the UI.

- **The agent key can only draw.** It can't withdraw collateral, change its limits, add suppliers or
  touch pool cash. A leaked agent key, or an agent talked into paying a stranger, gets
  `MerchantNotAllowed`.
- **Four caps on every draw:** per-purchase cap, effective limit, line expiry and approval expiry. No
  draws while a bill is overdue.
- **The underwriter can't over-lend.** Its approval is capped by the on-chain ceiling and by
  collateral × leverage. Each approval has a per-agent nonce (no replay) and an expiry.
- **One-click freeze.** The owner can freeze the line at any time and close it once it's repaid.
- **Lenders only withdraw idle cash.** Money that is lent out or posted as collateral stays put, and
  fees count toward pool assets only once they're paid.
- **Defaults are final and bounded.** Collateral covers what's owed, any extra goes back to the owner,
  and the agent's line is closed for good.
- **Gasless repayments can't be redirected.** The EIP-3009 nonce is bound to the pool and the agent,
  and the relay accepts signatures valid for at most one hour.
- **Aevum-safe:** solc 0.8.24 with `evm_version = "shanghai"`, checked by `make build`. Legacy
  transactions. Event reads in chunks of 1,000 blocks.

## How it maps to the judging criteria

| Criterion | In Float |
|---|---|
| Innovation | Credit instead of allowances: lender-funded, priced from on-chain repayment history. Most agent-payment builds are prepaid spend-limit vaults; Float is the credit side. |
| Real-world utility | Working capital for small businesses whose agents restock, pay API bills or book couriers. Lenders earn a yield in stablecoins. |
| Safety | A draw-only agent key, four caps, an underwriter bounded on-chain, freeze, and default handling. See above. |
| Technical quality | ERC-4626, EIP-712, EIP-3009, 30 unit tests and a fork test against the real tUSD8, Shanghai opcode check. |
| User experience | One page, plain language, every revert explained in words, and a "binding" tag on whichever limit applies. |
| Demo clarity | A demo agent you can click: buy stock, try a prompt injection, try going over the cap. |
| Documentation | This README, [docs/SPEC.md](docs/SPEC.md), and NatSpec comments in the contract. |
| Ecosystem contribution | `@aevum-kit/aevum` exports the Float ABI, typed data and underwriting policy for other Aevum builders. |

## On-chain activity (Aevum testnet)

Run of `pnpm example float-demo` on 2026-12-10. Result: the agent's record shows 1 on-time repayment and its on-chain
ceiling rose from 2 to 2.5 tUSD8; the pool ended with 1.515 tUSD8 (the 0.015 fee went to lenders).

| Step | Tx |
|---|---|
| Deploy Float | [0x6cf9bc00…](https://explorer-test.qday.info/tx/0x6cf9bc00ba2332e8781de35d5d18dcbc501e16a0eefb66f2cb9d25a70b9ede27) |
| Lender deposits 1.5 tUSD8 | [0x53a746e9…](https://explorer-test.qday.info/tx/0x53a746e982cf3e1822b93e540ad4fd8a54e93c199f5e4f2874b1aa9bf158e758) |
| Owner opens line: 0.5 tUSD8 collateral, per-draw cap 2 tUSD8, 1 supplier | [0x1a6c3957…](https://explorer-test.qday.info/tx/0x1a6c3957db20c7b69afb4d22632f5abfb32b820f3d88fa1d0f690a5928d5d805) |
| Underwriter approval applied: tier new, limit 2 tUSD8, fee 1.5%, 7-day term | [0x5d150113…](https://explorer-test.qday.info/tx/0x5d150113a39c382d1387ae76d37bfe223b481c9040f0ab10ce161008459b5b41) |
| Agent draws: pool pays the supplier 1 tUSD8 | [0xfc85a615…](https://explorer-test.qday.info/tx/0xfc85a615e5eaee2e2933ab900dd7842ab1ca1603b9585b03ba3620c9369d64dc) |
| Gasless repay of 1.015 tUSD8 (EIP-3009; owner paid no gas) | [0xe5ebf246…](https://explorer-test.qday.info/tx/0xe5ebf246a54e976130d399dda29118b780616f6efc7c3e5b12ae67fbb7f3cb0e) |

---

## Run it locally (no funds needed)

You need Node 22+, pnpm and Foundry.

```bash
make install
make check                 # build, Shanghai check, unit tests, fork tests
```

```bash
# terminal 1: local copy of Aevum on 127.0.0.1:8555 (chain 440050)
make fork
```

```bash
# terminal 2
make deploy-float-fork UNDERWRITER=<underwriter address>     # prints the Float address and deploy block
make deal TO=<your wallet address>                           # 100 tUSD8 + 10 tQDAY, fork only
cp web/.env.example web/.env.local
```

In `web/.env.local`, set:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_NETWORKS` | `fork,aevum` |
| `NEXT_PUBLIC_FLOAT_FORK` | Float address from `deploy-float-fork` |
| `NEXT_PUBLIC_FLOAT_DEPLOY_BLOCK_FORK` | Its deploy block |
| `UNDERWRITER_PRIVATE_KEY` | Key for the `UNDERWRITER` address. On the fork an anvil key is fine. |
| `AGENT_PRIVATE_KEY` | The demo agent's key. Must not be your wallet. Fund it with `make deal`. |
| `UNDERWRITER_DEMO_TERM` | Optional. Seconds, for example `120`, so a bill falls due during a demo. |

```bash
make dev                   # http://localhost:3000/credit
```

Or run the whole flow from the command line, which prints a table of transaction hashes:

```bash
cp examples/.env.example examples/.env    # set FLOAT_ADDRESS, MERCHANT, OWNER_KEY, AGENT_KEY, UNDERWRITER_KEY
pnpm example float-demo
```

The server refuses anvil's public keys on any chain except the local ones.

## Deploy to Aevum testnet

1. **Get test funds.** Join the [QDay Discord](https://discord.gg/bYPhjmrSfK), react ✅ in `#verify`,
   run `/faucet <address>` (1 tQDAY + 5 tUSD8), or use https://faucet.qday.info.
2. **Make three fresh test wallets:** deployer/owner, underwriter and agent. Never reuse a wallet that
   holds anything else.
3. **Deploy:**

   ```bash
   cast wallet import aevum-deployer --interactive
   make deploy-float-aevum ACCOUNT=aevum-deployer UNDERWRITER=<underwriter address>
   ```

4. **Configure the web app:** `NEXT_PUBLIC_NETWORKS=aevum`, `NEXT_PUBLIC_FLOAT_AEVUM`,
   `NEXT_PUBLIC_FLOAT_DEPLOY_BLOCK_AEVUM`, the underwriter and agent keys, and
   `TRUSTED_IP_HEADER=x-vercel-forwarded-for` on Vercel. Send the agent a little tQDAY for gas.
5. **Run `pnpm example float-demo`** against Aevum and paste the hashes above.

Explorer contract verification isn't working on Aevum yet, so link the exact commit above instead. More
detail on Vercel, the faucet and Aevum's differences from Ethereum is in
[docs/STARTER_KIT.md](docs/STARTER_KIT.md).

## Roadmap

- Post-quantum (ML-DSA) underwriter signatures through QDay's precompile once it ships.
- ERC-8004 identity and reputation export once the registry opens.
- LLM-assisted underwriting on top of the rule-based policy.
- Senior and junior tranches, and interest that accrues over time.

## Credits and license

Based on [Aevum Starter Kit](docs/STARTER_KIT.md) (MIT, PQA Labs). MIT licensed, see [LICENSE](LICENSE).
Third-party libraries and their licenses are listed in [NOTICE.md](NOTICE.md).
