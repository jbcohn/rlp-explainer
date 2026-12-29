# Real vs Classic Leading Points — 3D XCTrack Visualizer

An interactive 3D explainer comparing **PWCA 2026 Classic Leading Points** against **Real Leading Points (RLP)** (Daniel Dimov, Feb 2018) on both synthetic scenarios and real imported **XCTrack** competition tasks.

**Live demo (GitHub Pages):** https://jbcohn.github.io/rlp-explainer/

## Features

- **Upgraded 3D WebGL stage** (true `1:1` vertical scale so cone angles are geometrically exact):
  - Ridged-FBM Alpine terrain anchored to real turnpoint elevations with contour bands (Alpine Daylight & Tactical Dark themes).
  - Sky dome shader, atmospheric fog, cumulus clouds above thermals, and toggleable rising lift rings.
  - Arched double-surface 3D paraglider canopies with pod harnesses and thermal banking.
  - Fresnel-shaded dual-zone **Black / Grey RLP cones** with spherical front caps, smooth thermalling pause fade, and 3D threat sightlines.
  - Translucent turnpoint cylinders (`TO`, `SSS`, `TP`, `ESS`, `GOAL` or goal line gate), optimized WGS-84 course line, and collision-avoiding pilot labels.
  - Camera modes: **Overview**, **Follow**, **Chase**, and **Top**.
- **6 interactive tactical scenarios**:
  1. One leader all day
  2. The lead rotates
  3. Follow, then pass at the end
  4. Two different lines
  5. Side by side
  6. **Split route (early vs late)** — classic **Chelan → Okanogan** geometry with a **60° perpendicular crossing leg** across the carved Columbia River gorge vs staying on left-side mountain terrain.
- **Full XCTrack task import**:
  - `.xctsk` / `.json` files (Format 1)
  - `XCTSK:` QR strings (Format 2 Google Polyline)
  - QR code screenshot images (`.png`, `.jpg`, `.webp`) decoded client-side via `jsQR`
  - Optional XContest Tools 4-character task code lookup
  - Built-in presets: **50 km Alpine Valley**, **Chelan → Okanogan**, **St. André-les-Alpes**, **Chelan Butte**, and **Piedrahita**.
- **Live analytics & sandbox**:
  - Interactive click/hover Classic Leading Points chart (distance vs time)
  - Real-time **2D top-down Cone Radar**
  - Add up to 5 extra pilots relative to Lea, Finn, or Sol
  - Adjust RLP black/grey zone radii, angles, minimum multiplier `K`, and multi-pilot aggregation rule live

## Keyboard Shortcuts

- `Space` — Play / Pause
- `←` / `→` — Step ±15 s (`Shift` for ±60 s)
- `1`–`6` — Switch scenario
- `C` — Cycle camera mode
- `R` — Reset camera to Overview

## Local Development

```bash
npm install
npm run dev       # start local dev server
npm test          # run Vitest unit tests
npm run build     # type-check and build production bundle to dist/
```

## Publishing to GitHub Pages

This repository includes `.github/workflows/deploy-pages.yml`, which runs `npm test`, builds `dist/` with relative asset paths (`base: './'`), and deploys automatically on every push to `main`. In GitHub repository settings, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
