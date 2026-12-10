# TODO: Float (Aevum Builder Challenge #1)

Deadline: **2026-12-11 08:00 UTC (13:30 IST)**. Spec: [docs/SPEC.md](docs/SPEC.md)

## Now
- [x] Get faucet funds into OWNER `0xE9bE4c4e7a326DcB78109fD80214948070d792eF` (1 tQDAY + 5 tUSD8) #deploy
  - [x] Test wallets made 2026-12-10: OWNER/deployer above (keystore `aevum-deployer`), UNDERWRITER
    `0x8Dea72bd3eaBCBe0cB49896fa7CeCf14F3De6b99`, AGENT `0xE020b92F429a488b1d7ABDB9CaEBC1a2B9FdB21e`, MERCHANT
    `0x46bc6b2bb3C7cF18Ca31E1089FDadC9248746F44`. Keys: `~/.float-aevum-wallets.env` + `examples/.env` (both git-ignored / outside repo)
- [x] Deployed Float to Aevum: `0xE2029E43BF8C0cD5aAfc69586c9835193Ef9F29a` (block 5346920); README filled #deploy
- [x] `float-demo` run on Aevum 2026-12-10 (deposit → line → underwrite → draw → gasless repay; ceiling 2 → 2.5); hashes in README #deploy
- [x] /activity rebuilt as a pool-wide Float event feed (draws, repayments, on-time cycles, tx links) #web
- [x] Inner pages (/credit, /activity, /setup, /docs) in the landing's light palette #web
- [x] Demo video v2 (~2:42): male AI Studio voice (Arlo), problem / under-the-hood / roadmap cards, real owner clicks through an injected test wallet (lend, underwrite, freeze, gasless repay), rounded-pill captions. Output `../demo-video/out/float-demo.mp4`; script [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md). On YouTube (unlisted): https://youtu.be/G7s0Kaq01cY, linked in the README #submit
- [x] Deployed the web app: https://float-agent-credit.vercel.app (Vercel project `float-agent-credit`, root `web`, `NEXT_PUBLIC_NETWORKS=aevum`; `vercel deploy --prod` from repo root, `.vercelignore` keeps keys and contracts out) #deploy
- [ ] Click through the wallet-signed buttons once with a real wallet (deposit, open line, underwrite, repay, freeze) #web
- [x] DoraHacks submission: [build/53996](https://dorahacks.io/build/53996), Native AI Assistants track, submitted 2026-12-10 (editable until judging) #submit
- [ ] /docs is still the starter kit's guide (Checkout, challenge rules); rewrite for Float or drop it from the nav #web

## Next
- [ ] Upgrade Next.js 16.4.3 (security advisory) #web
- [x] Public repo github.com/lazydevpro/float-agent-credit; deploy commit linked in the README #submit

## Done
- [x] `Float.sol`: pool (ERC-4626), lines, underwriter approvals, draw, repay, freeze, default #contracts
- [x] Unit tests (30) + fork test against real tUSD8 #contracts
- [x] Deploy scripts (`deploy-float-fork`, `deploy-float-aevum`) and `float-demo` script #scripts
- [x] Web: /credit page, /api/underwrite, /api/agent (demo agent) #web
- [x] Verified on fork: underwrite → applyApproval, agent draw, injection and over-cap refusals #web
- [x] README: pitch, architecture diagram, safety model, setup #docs
- [x] Landing art v2: Gemini concept refs, jade-glass arch + robot + fuzzy-moss islands, nine rendered dioramas for loop and tiles ([docs/DESIGN.md](docs/DESIGN.md)) #web
- [x] Landing art v3: Poly Haven CC0 moss/grass/rock on the islands, separate coins that fly one by one, concept-style robot, dioramas re-rendered #web
- [x] Landing art v4: the nine static scenes are Nano Banana 3 transparent stills (AI Studio); hero stays three.js #web
- [x] Landing redesign: 3D floating credit island, five stones, contract-says-no tiles, coin garden, live band, jar vs Float ([docs/DESIGN.md](docs/DESIGN.md)) #web

## Later
- [ ] ML-DSA underwriter signature (off-chain now, precompile later)
- [ ] ERC-8004 reputation export
