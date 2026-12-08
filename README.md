<div align="center">

<img src="docs/assets/hero-banner.svg" alt="osu!next — Unofficial osu!lazer browser port" width="100%" />

<br />
<br />

**English** · [简体中文](README.zh-CN.md)

[![CI](https://github.com/LingXuanYin/osu-next/actions/workflows/ci.yml/badge.svg)](https://github.com/LingXuanYin/osu-next/actions/workflows/ci.yml)
[![License: Custom](https://img.shields.io/badge/License-Custom-ff66ab.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/Play%20Online-osu--next.anti--entropy.link-36cbe2?logo=googlechrome&logoColor=white)](https://osu-next.anti-entropy.link)
[![GitHub Pages](https://img.shields.io/badge/Mirror-GitHub%20Pages-6e5494?logo=github&logoColor=white)](https://lingxuanyin.github.io/osu-next/)
[![X](https://img.shields.io/badge/X-@YGNC232031-000000?logo=x&logoColor=white)](https://x.com/YGNC232031/status/2127267299203960899)
[![Node](https://img.shields.io/badge/Node.js-24+-339933?logo=nodedotjs&logoColor=white)](package.json)

<br />

### **[▶ Play Online (osu-next.anti-entropy.link)](https://osu-next.anti-entropy.link)** &nbsp;·&nbsp; **[GitHub Pages Mirror](https://lingxuanyin.github.io/osu-next/)** &nbsp;·&nbsp; **[X (@YGNC232031)](https://x.com/YGNC232031/status/2127267299203960899)**

*An unofficial, pure client-side browser port of [osu!lazer](https://github.com/ppy/osu) ([osu.ppy.sh](https://osu.ppy.sh/), `ppy/osu`, MIT) — all four rulesets, upstream-verified algorithms, zero backend. Formerly su!webo. Repository: [LingXuanYin/osu-next](https://github.com/LingXuanYin/osu-next).*

<sub>Pre-release preview (changes waiting to be published, may be unstable): [osu-next-preview.anti-entropy.link](https://osu-next-preview.anti-entropy.link). For normal play use the main site above.</sub>

</div>

---

> **Unofficial Project Disclaimer**
> **osu!next** is an independent, unofficial project. It is **not** affiliated with or endorsed by ppy Pty Ltd. "osu!" is a trademark of ppy Pty Ltd. No official `osu-resources` assets (skins, sounds, or proprietary fonts) are used in this repository.

## Overview

**osu!next** ports the core game logic, rulesets, difficulty calculators, scoring, mods, replays, storyboards, and Argon-style UI mechanics of [osu!lazer](https://github.com/ppy/osu) to the modern web platform.

- **100% Static Front-End:** `vite build` produces a self-contained static bundle deployable to any static host. **No backend, no user accounts, no multiplayer, and no telemetry.** The only network access beyond the site itself is the beatmap listing you open yourself, which searches and downloads beatmaps from third-party mirrors.
- **Local-First & Private:** Import your own `.osz` beatmaps, `.osk` skins, and `.osr` replays directly in the browser. Everything stays locally in IndexedDB and is never uploaded. You can also search and download beatmaps from the in-app beatmap listing, which is the one place that talks to the network: your browser contacts unofficial third-party mirrors (Mino, osu.direct, and SayoBot as a fallback) directly, so they can see your search text and IP address. Covers and previews load from the official `assets.ppy.sh` and `b.ppy.sh` hosts, which also see your IP address. Every one of these requests carries the default `Referer` naming this site, because some mirrors reject downloads without it. Nothing else is sent, and local play works fully offline.
- **Three-Layer Parity:**
  - **Numerical parity:** Hit windows, difficulty/star calculation, HP drain, scoring, and seeded RNG are ported from `ppy/osu` and verified against upstream test vectors.
  - **Functional parity:** Full coverage of osu!standard, osu!taiko, osu!catch, and osu!mania, plus 35+ mods, custom mod settings, replays, storyboards, and background video.
  - **Structural & motion parity:** UI layout, proportions, hierarchy, timing, and easing curves mirror osu!lazer, paired with 100% original procedural SVG textures, synthesized PCM hit sounds, and custom color palettes.

---

## Showcase

<div align="center">
  <img src="docs/assets/screenshots/song-select.png" alt="Song Select screen in osu!next" width="96%" />
  <br />
  <sub><em>Song Select — live star spectrum filtering, beatmap details, mod summary, and local ranking</em></sub>
</div>

<br />

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-osu.png" alt="osu!standard gameplay" width="100%" /><br />
      <sub><strong>osu!standard</strong> — circles, sliders, spinners &amp; Argon HUD</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-taiko.png" alt="osu!taiko gameplay" width="100%" /><br />
      <sub><strong>osu!taiko</strong> — don/kat notes, drum rolls &amp; swells</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-catch.png" alt="osu!catch gameplay" width="100%" /><br />
      <sub><strong>osu!catch</strong> — fruits, juice streams, hyperdashes &amp; catcher</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/gameplay-mania.png" alt="osu!mania gameplay" width="100%" /><br />
      <sub><strong>osu!mania</strong> — 1K–10K columns, hold notes &amp; Argon lanes</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/mod-select.png" alt="Mod Select overlay" width="100%" /><br />
      <sub><strong>Mod Select</strong> — 35+ mods, live star/BPM preview &amp; presets</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/screenshots/main-menu.png" alt="Main Menu screen" width="100%" /><br />
      <sub><strong>Main Menu</strong> — beat-synced interactive logo &amp; toolbar</sub>
    </td>
  </tr>
</table>

---

## Features

| Category | Highlights |
| --- | --- |
| **4 Rulesets** | Full gameplay & beatmap conversion for **osu!standard**, **osu!taiko**, **osu!catch**, and **osu!mania** (including `1K`–`10K` key conversion) |
| **35+ Mods & Presets** | `EZ`, `NF`, `HT`, `DC`, `NR`, `HR`, `SD`, `PF`, `DT`, `NC`, `FI`, `HD`, `CO`, `FL`, `AC`, `DA`, `RD`, `MR`, `AL`, `SG`, `SW`, `DS`, `IN`, `CS`, `HO`, `1K–10K`, `AT`, `CN`, `RX`, `AP`, `SO`, `WU`, `WD`, `MU`, `AS`, `SY` — with customizable mod parameters, personal presets, and pitch-preserving time stretch |
| **Upstream-Verified Engine** | Off-thread star rating & difficulty calculation, `PathApproximator` Bezier/Catmull/Circular-arc curves, beatmap stacking, exact `.NET` `System.Random` port for seeded mods, and unstable rate / hit-error meters |
| **Skins, Storyboards & Replays** | Import `.osk` skins (or use the original procedural Argon-inspired default skin), full `.osb` & embedded storyboards, background video playback, local leaderboards, and `.osr` replay recording, playback, import, and export |
| **Beatmap Roam & Radio** | Full-screen beatmap recommendation feed with background radio, mid-song seamless play resume, and adaptive star/length profiling — recommendation algorithm ported from [lEttEr93/OsuRoam](https://github.com/lEttEr93/OsuRoam) (MIT) |
| **Audio Engine** | Web Audio API sample/track mixer with audio offset, hitsound layering, rate adjustment, pitch-preserving Web Worker time stretch, and low-pass / ducking filters |
| **Internationalization** | Built-in UI localization for **English**, **简体中文**, **日本語**, and **한국어** |

---

## Quick Start (Players)

1. Open **[osu-next.anti-entropy.link](https://osu-next.anti-entropy.link)** (or the [GitHub Pages mirror](https://lingxuanyin.github.io/osu-next/)).
2. Drag and drop any `.osz` beatmap archive (or `.osk` skin / `.osr` replay) into the window — or use the import dialog in Song Select / Settings.
3. Pick a ruleset from the top toolbar, configure mods if desired, and click a difficulty to play.

> **Tip:** All imported beatmaps, skins, scores, replays, and settings are stored locally in your browser's IndexedDB. Clearing site data in your browser will erase your local library.

---

## Local Development & Self-Hosting

### Requirements

- **Node.js 24+** (recommended)
- Modern Chromium / WebGL-capable browser

### Commands

```bash
# 1. Clone and install dependencies
git clone https://github.com/LingXuanYin/osu-next.git
cd osu-next
npm ci

# 2. Start local dev server (http://localhost:5173)
npm run dev

# 3. Run full verification chain (style, types, floating promises, unit & tool tests)
npm run check

# 4. Build static production bundle (output in dist/)
npm run build

# 5. Build & verify subpath static bundle (output in dist-pages/)
npm run build:pages
node tools/check-pages-dist.mjs
```

The `dist/` directory is a pure static site that can be hosted on Cloudflare Pages / Workers, GitHub Pages, Vercel, Netlify, or any static file server.

### End-to-End Testing

`npm run check` runs completely offline across **760+ unit test suites** (`src/**/*.test.mts`), TypeScript checks (`svelte-check`, `tsc`), and static invariants. To run optional network fixture tests, set `OW_NET_FIXTURES=1`.

For the **390+ Playwright browser E2E specs** (`tests/`) and isolated screenshot tooling, see [`tools/local/README.md`](tools/local/README.md).

---

## Tech Stack & Project Layout

- **UI Framework:** [Svelte 5](https://svelte.dev/) (runes) + TypeScript + [Vite](https://vite.dev/)
- **2D / WebGL Rendering:** [PixiJS 8](https://pixijs.com/)
- **Audio & Storage:** Web Audio API, Web Workers, IndexedDB (`idb-keyval`), `fflate` (ZIP), `lzma-js-simple-v2` (`.osr` replay codec)

```text
src/
├── audio/        # Web Audio engine, hitsounds, pitch-preserving time stretch, filters
├── beatmap/      # .osu/.osz parser, slider path approximation, stacking, control points
├── difficulty/   # 4-mode difficulty & star rating calculators + Web Worker + oracle tests
├── engine/       # Audio clock, PixiJS lifecycle, backdrop & storyboard stage
├── i18n/         # Localization (en, zh, ja, ko)
├── modes/        # Ruleset logic & WebGL renderers (osu, taiko, catch, mania)
├── mods/         # Mod catalogue, custom settings, presets, seeded RNG
├── replay/       # .osr codec, replay recorder/player, Autoplay generators
├── roam/         # Beatmap recommendation feed & radio (algorithm ported from lEttEr93/OsuRoam, MIT)
├── scores/       # Local score persistence & leaderboards
├── scoring/      # ScoreProcessor, HP drain, ranks, unstable rate
├── screens/      # Intro, Main Menu, Song Select, PlayerLoader, Gameplay, Results
├── settings/     # Settings schema, persistence, and Settings overlay
├── shell/        # Toolbar, notifications, jukebox, overlays, icons
├── skin/         # .osk loader + original procedural SVG & synthesized PCM default skin
├── storage/      # IndexedDB library & import flows
└── storyboard/   # .osb / embedded storyboard parser & evaluator
```

Additional technical references:
- [`docs/ALGORITHMS.md`](docs/ALGORITHMS.md) — Ruleset, difficulty, scoring, and timing algorithm notes
- [`docs/FORMATS.md`](docs/FORMATS.md) — `.osu`, `.osz`, `.osb`, `.osr`, and `.osk` format notes
- [`CLAUDE.md`](CLAUDE.md) — Project conventions, reference-tree workflow, and engineering invariants

---

## Contributing

Contributions, bug reports, and parity discrepancy reports are welcome! Please read:

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Setup, parity workflow, hard asset/license boundaries, and the [branch model](CONTRIBUTING.md#branches)
- [`ROADMAP.md`](ROADMAP.md) — Community roadmap (multi-platform launch, mobile adaptation & gameplay, generative music/beatmap/stage gameplay, upstream parity, and our 100%-to-ppy revenue transparency pledge)
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — Community standards
- [`SECURITY.md`](SECURITY.md) — Security model and vulnerability reporting

---

## License & Attribution

This project's source code is governed by the **[osu!next Source License](LICENSE)** (Mandatory Verbatim Attribution, Non-Rebranding & Non-Commercial).

- **Required verbatim attribution:** Any use, fork, modification, redistribution, wrapping, or deployment/hosting of this codebase (or any portion thereof) must prominently display at first glance upon opening its source homepage, built artifact, or any downstream output — verbatim and without alteration, omission, or rebranding/renaming — the `osu!next` project identity and all four links:
  - Project repository: <https://github.com/LingXuanYin/osu-next>
  - Project website: <https://osu-next.anti-entropy.link/>
  - Upstream osu! repository: <https://github.com/ppy/osu>
  - Upstream osu! website: <https://osu.ppy.sh/>
  - When including or deploying the Roam beatmap recommendation feature (`src/roam/`), also preserve verbatim: <https://github.com/lEttEr93/OsuRoam> (MIT).
- **Non-commercial; store publishing only for ppy:** Commercial exploitation (ads, paywalls, paid hosting/SaaS, sponsored traffic diversion) is prohibited without prior written permission from LingXuanYin. Publishing onto third-party app stores or mini-game platforms is allowed only if all revenue from it is publicly disclosed and, after taxes, platform fees and payment fees, 100% of the remainder goes to supporting ppy.
- Portions of the game logic and algorithms are ported from [ppy/osu](https://github.com/ppy/osu) (MIT), [ppy/osu-framework](https://github.com/ppy/osu-framework) (MIT), [dotnet/runtime](https://github.com/dotnet/runtime) (MIT), and [lEttEr93/OsuRoam](https://github.com/lEttEr93/OsuRoam) (MIT).
- Full upstream notices, bundled runtime dependency licenses, bundled font licenses (SIL OFL 1.1), and icon attributions (CC BY 4.0) are documented in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
- **Asset boundary:** Official `osu-resources` assets are **not** MIT-licensed and are **never** included. Default skin textures are procedurally generated pure-ASCII SVG data URIs and default hit sounds are synthesized PCM WAV.
