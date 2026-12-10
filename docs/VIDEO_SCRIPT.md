# Demo video script (v2, about 2:50)

Built from what good product and hackathon demos share:
- a hook and the problem in the first 20 seconds, with no logo intro;
- one workflow end to end on the live app, with real clicks and real transactions;
- proof (attacks refused on-chain, the explorer);
- a short "under the hood" and "what's next";
- one call to action.
Captions are on screen the whole time so it works on mute.

Voiceover: Google AI Studio (Gemini TTS), male voice. Screens: the live app on QDay Aevum testnet, recorded with
Playwright and an injected test wallet (the pool owner's key) so every click is a real transaction.

| # | On screen | Voiceover |
|---|---|---|
| 1 | Hook card: **"Your AI agent now has a credit line."** | Your AI agent now has a credit line. I'm lazydevpro, and in the next three minutes I'll show you how Float works, live on-chain. |
| 2 | Problem card: wallet vs approve-everything | Agents are starting to pay for things: APIs, compute, inventory. Today you have two bad options. Give your agent a funded wallet, and one prompt injection can drain it. Or approve every purchase by hand, and it's not really autonomous. |
| 3 | Landing hero: coins flying from the pool to the supplier | Float is the third option: a credit line for your agent. Lenders fund a pool. Your agent gets a draw-only key with hard limits, and it can only pay suppliers you've approved. |
| 4 | "One loop. Five calls." | Here's the loop. Lenders supply the cash. You open a line with a small deposit. An underwriter signs a limit. The agent draws, and the pool pays the supplier directly, so the agent never holds the money. You repay on time, and its credit grows. |
| 5 | /credit: connect the wallet, lend 0.25 tUSD8 | Let's do it for real, on QDay Aevum testnet. I'm the owner. I connect my wallet and lend into the pool. It's an ERC-4626 vault, so lenders hold shares and earn the fees agents pay. |
| 6 | /credit: the agent's line, three limits | This is my agent's credit line. Three limits stack up: the underwriter's approval, a ceiling the agent earned on-chain, and five times its collateral. It can only spend the smallest one, and every purchase has a cap. |
| 7 | Get underwriting | I ask for underwriting. The underwriter reads the agent's repayment record and signs an approval, and the contract checks that signature itself. |
| 8 | The agent restocks coffee beans | Now the agent does its job. It runs a café, and it's low on coffee beans. One call, and the pool pays the supplier, on-chain. |
| 9 | Prompt-injected payment and over-the-cap, both refused | Now let's attack it. A prompt-injected invoice tells it to pay an attacker. The contract refuses: that address isn't on the allowlist. Going over the per-purchase cap? Refused again. These rules live in the contract, not in the prompt. |
| 10 | Freeze, the agent refuses, unfreeze | And if something looks wrong, I freeze the line. The agent can't buy anything until I unfreeze it. |
| 11 | Repay gaslessly, the ceiling grows | Time to pay it back. I just sign a message, no gas needed, and the agent relays it. Paid on time, so the agent's ceiling grows. Good behaviour earns more credit. |
| 12 | /activity | Every draw and every repayment is public. Here's the pool's history, and each one links to the explorer. |
| 13 | Under-the-hood card | Under the hood: an ERC-4626 pool, EIP-712 underwriter approvals, and EIP-3009 gasless repayments. Thirty unit tests, and a fork test against the real tUSD8. |
| 14 | What's-next card | Next: post-quantum underwriter signatures with QDay's ML-DSA precompile, and agent reputation through ERC-8004. |
| 15 | End card: **"Give your agent credit, not your wallet."** | Float. Give your agent credit, not your wallet. |
