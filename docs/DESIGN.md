# Landing page design: references and plan

Direction: **biophilic and glossy, object-heavy, very little text.** Every section is built around one
3D object or animation that *shows* a Float feature, so a judge understands it without reading.

## References studied (Dec 2026)

| Reference | What it does well | What we take |
|---|---|---|
| Orvia banking site (Alamin Hossen, Dribbble) | One glossy 3D object carries the hero; light studio canvas; card picker; live widget | A single hero object that *animates the product*; studio lighting and gloss |
| family.co | Hero framed by clusters of 3D characters/objects; bento cards each with a live mini UI; almost no copy | Bento tiles where each tile is a tiny animated scene |
| skyfire.xyz (agent payments) | Animated "trust stack" diagram with glowing nodes; logo wall | Flow diagrams that move; tech marquee |
| maple.finance (onchain credit) | Glossy 3D coin/ring stacks; giant APY numbers; dark stats band | Giant live numbers band with coin objects |
| mercury.com | Nature photography hero (desk on a misty mountain); product panels | Nature as the brand mood |
| paymanai.com (agents that move money) | Layered sage mountain silhouettes on cream; marker underline | Nature palette, layered hills footer |
| phantom.com | 3D mascot *inside* the headline | Inline 3D objects in headlines |
| ramp.com | Live ticker of stats; interactive product canvas; logo grid with a case tile | Live numbers ticker |
| Linear "Human, meet Agent" | Heavy objects move slowly | Motion weight rule |
| Dribbble: biophilic / floating rock sites ("Nature, Suspended in Time", "Rock Solid", "Vivid Visuals for Global Commerce") | Levitating moss-covered stones, balanced rocks, glass + moss | **Float = floating stones.** The brand world |
| Dribbble: 3D fintech grids (coins on ribbons, vault/ATM objects, icons on pedestals) | One object per idea, pedestals, glow | Steps as objects on floating stone pedestals |
| Dribbble: how-it-works (Resadex chrome spheres, IPO coin podiums, coins rolling down ramps) | Steps shown as a physical path | A coin that travels the five steps |
| Stock: coin stacks with sprouts | Universal "money grows" metaphor | Credit ceiling = coin stacks that sprout as cycles are repaid on time |

## Palette and material

Cream `#f4f1ea`, sage `#cfd8c8`, moss `#1e9a55`, deep forest `#12301f`, warm stone `#8e8778`, clay
`#c4774a`, gold `#d9a441`. Glossy clearcoat on moss and gold, frosted glass for "not yet earned",
soft studio light from panels (no HDR download), contact shadows.

3D icons: Microsoft Fluent Emoji 3D (MIT), vendored in `web/public/3d/`.

## Sections (each unique)

1. **Hero — the floating credit island.** A levitating moss stone carries Float's mark as a machine: a
   glossy arc (the credit line: moss = earned ceiling, glass = still to earn), gold coins (available
   credit), a ceramic agent pebble whose needle points at what's free. A pond island (lenders' pool)
   and a clay-crate island (supplier). Coins fly pool → arc → supplier and back; on-time cycles grow the
   arc. Live data chips float beside it. Hills silhouette below.
2. **Marquee** — the stack, as icon chips.
3. **How it works — five stones.** Five floating stone pedestals with a 3D icon each; a coin travels
   the path between them. One word + one function name per stone.
4. **The contract says no — four tiles.** Each tile is a tiny animated scene with a 3D icon: a phishing
   invoice bounces off glass (`MerchantNotAllowed`), a purchase overflows the limit line
   (`OverLimit`), a freeze (`Frozen()`), and a clean draw (`Drawn`).
5. **Credit that grows — coin garden.** Coin stacks per cycle, each topped with a sprout that grows;
   a slider sets cycles, a toggle makes one late cycle wilt the rest.
6. **Live numbers band** — pool assets, lent out, idle, fee — huge numerals with coin objects.
7. **Allowance vs Float** — two objects (a locked jar vs a sprouting coin) and five icon rows.
8. **CTA** — inline 3D icons in the headline, layered hills footer.

## Art direction v2: AI concepts as the quality bar (2026-12-10)

The first 3D pass read as low-fidelity. We generated concept renders with Gemini (in
`docs/design-refs/`, reference only, not shipped) and rebuilt our own procedural 3D to match them:

- **Hero** (`gemini-hero.png`, `gemini-gauge-closeup.png`): a thick extruded jade-glass arch
  (tinted = earned ceiling, clear = still to earn) with a gold coin roll inside; a ceramic robot with a
  dark visor, glowing eyes and antenna sits under the arch and turns its head to follow the coins;
  islands with layered-noise rock, **shell-textured fuzzy moss**, grass blades, clover, pebbles and
  hanging roots; a stone-ringed pond with coins; an open terracotta crate that fills as draws land.
- **Loop + tiles** (`gemini-loop-icons.png`, `gemini-trust-*.png`): nine small dioramas in the same
  style (`web/src/components/landing/Dioramas.tsx`), rendered once to transparent PNGs by
  `web/scripts/render-dioramas.sh` (dev server + headless Chrome) into `web/public/3d/scene-*.png`.
  The page ships images, not extra WebGL contexts.

### v3 (2026-12-10): real grass, separate coins
- **Ground:** photoscanned CC0 assets from Poly Haven (`moss_01`, `grass_medium_01`, `rock_face_03`), packed by
  `web/scripts/build-nature-assets.py` into `web/public/nature/` (~820 KB: only the light grass tufts, diffuse +
  alpha merged to webp). Moss sprigs sit in little domed clumps, sunk so their bare stems hide; grass tufts are
  mostly at the rim. Each island's plants are baked into one geometry (one draw call), with foliage normals bent
  toward the sky so the cards light as one soft carpet. The rock gets cylindrical UVs and the rock texture.
- **Coins:** two separate coins per 0.50 slot, faces turned to the viewer. Each flies on its own, tumbling, so a
  draw reads as a stream of coins arcing into the crate (as in the concept), not a sliding stack.
- **Robot:** big ceramic head, large glossy black eyes with catch-lights, amber ear discs, legs out; no visor.
- **Layout:** three separate islands with gaps (pond back-left and higher, crate front-right), deeper rock.

### v4 (2026-12-10): Nano Banana 3 stills for the static scenes
- The nine static scenes (`web/public/3d/scene-*.png`: the five loop islands and the four contract tiles) are now
  images from **Nano Banana 3** in Google AI Studio, not three.js renders. Settings: Images only, 1:1, 2K,
  Background **Transparent** (true alpha). The jade safe (`lend`) was made first and attached as the style
  reference for the other eight, so all share one island, lighting and camera.
- Post-processing: one shared 2000 px crop box for all nine (islands span x 260..1778 in every output), so scale and
  baseline match across the row; resized to 768 px PNG. The faint Gemini sparkle watermark in the bottom-right
  corner is left in.
- The animated hero stays three.js (coins move with live numbers). `Dioramas.tsx`, the `/render` page and
  `scripts/render-dioramas.sh` are kept only as a fallback way to regenerate the scenes from the 3D models.
- Cost: AI Studio bills Nano Banana 3 output per image (a few cents each at 2K).
