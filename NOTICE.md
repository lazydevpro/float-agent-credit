# Third-party notices

Aevum Starter Kit is MIT licensed (see [LICENSE](LICENSE)). It builds on the open-source projects below.
None of their code is copied into this repository: the Solidity libraries are git submodules that keep
their own LICENSE files, and the JavaScript packages are installed from npm.

## Solidity libraries (`contracts/lib`, git submodules)

| Project | Version | License | Source |
|---|---|---|---|
| forge-std | v1.9.6 | MIT or Apache-2.0 | https://github.com/foundry-rs/forge-std |
| OpenZeppelin Contracts | v5.1.0 | MIT | https://github.com/OpenZeppelin/openzeppelin-contracts |

## JavaScript packages (direct dependencies)

| Package | Version | License | Used in |
|---|---|---|---|
| next | 16.4.3 | MIT | web |
| react, react-dom | 19.2.0 | MIT | web |
| @rainbow-me/rainbowkit | 2.2.11 | MIT | web |
| wagmi | 2.19.5 | MIT | web |
| @tanstack/react-query | 5.90.2 | MIT | web |
| viem | 2.57.12 | MIT | web, examples, packages/aevum |
| three | 0.187.0 | MIT | web (landing 3D scene) |
| @react-three/fiber | 9.8.2 | MIT | web |
| @react-three/drei | 10.7.9 | MIT | web |
| tsx | 4.23.15 | MIT | examples (dev) |
| typescript | 5.9.3 | Apache-2.0 | all (dev) |

## Assets

| Asset | License | Source | Where |
|---|---|---|---|
| Fluent Emoji 3D icons (26 PNGs) | MIT, © Microsoft Corporation | https://github.com/microsoft/fluentui-emoji | `web/public/3d/` (license copied to `web/public/3d/LICENSE.txt`) |

Their own dependencies carry their own licenses. To list them all, run `pnpm licenses list` in the repo root.
