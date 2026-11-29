# Contributing to su!webo

Thank you for your interest in contributing to **su!webo**! This guide covers project principles, legal boundaries, local setup, testing, and pull request expectations.

---

## Project Philosophy

**su!webo** is an unofficial, static-only browser port of [osu!lazer](https://github.com/ppy/osu) (`ppy/osu`, MIT). Every contribution should align with three core pillars:

1. **Static-only architecture** — The production output of `vite build` must remain a purely static site. No backend, no user accounts, no multiplayer servers, and no external data uploads.
2. **Three-layer parity with `ppy/osu`**
   - **Functional parity:** Rulesets, mods, scoring, replays, storyboards, skins, and UX flows match osu!lazer.
   - **Numerical parity:** Timing windows, difficulty/star calculation, HP drain, scoring, and RNG (`System.Random`) match upstream `ppy/osu` and are verified against upstream test vectors.
   - **Structural & motion parity:** Layouts, proportions, hierarchy, timing durations, and easing curves mirror `osu!lazer`, while textures, hit sounds, and theme palettes are original.
3. **Verifiable changes** — Logic and algorithm changes should come with unit tests; UI and gameplay changes should be verified visually and with automated checks.

---

## Hard Licensing & Asset Boundaries

Please read these rules carefully before opening a PR — violations cannot be merged:

- **MIT License & No Copyleft Dependencies:** This repository is MIT-licensed. **Do not add copyleft dependencies** (`GPL`, `LGPL`, `AGPL`, `SSPL`, etc.). Check every new package's license and add bundled runtime packages/assets to [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
- **Never copy `osu-resources`:** Official osu! skin textures, hit sounds, and proprietary fonts in `osu-resources` are **not** MIT-licensed and must never be used.
  - Numeric constants, formulas, easing durations, and layout code in `osu.Game/*.cs` (MIT) may be ported with attribution.
  - Binary assets are prohibited under `src/skin/` (enforced automatically by `src/skin/noBinaryAssets.test.mts`). Built-in skin textures are runtime-generated pure-ASCII SVG data URIs, and built-in hit sounds are synthesized PCM WAV.
- **Never commit real community beatmaps:** Do not commit copyrighted songs, backgrounds, or community `.osz` archives. Use synthetic fixtures (such as `src/testing/demoBeatmaps.ts`) or upstream MIT-licensed `ppy/osu` test fixtures only.

---

## Development Setup

### Prerequisites

- **Node.js 24+** (recommended; matches `package.json` `engines` and native TypeScript test execution)
- **npm** (uses `package-lock.json` via `npm ci`)

### Quick Start

```bash
git clone https://github.com/LingXuanYin/suwebo.git
cd suwebo
npm ci
npm run dev        # Start Vite dev server at http://localhost:5173
```

### Verification Commands

Run the full check chain before submitting any pull request:

```bash
npm run check      # Style blocks, tracker, svelte-check, floating promises, tsc (node/tests/unit), unit tests & tool tests
npm run build      # Standard production build → dist/
npm run build:pages && node tools/check-pages-dist.mjs   # Verify GitHub Pages static bundle
```

For browser end-to-end tests (Playwright) and isolated screenshot runs, see [`tools/local/README.md`](tools/local/README.md).

### Optional: Reference Trees

If you are working on parity fixes against upstream `ppy/osu`, you can fetch the pinned read-only reference trees (`ppy/osu` and `ppy/osu-framework`, both MIT) using `tools/ref/fetch-ref-trees.sh`. When citing upstream behavior in issues, comments, or PRs, please reference the exact file and line (e.g., `osu.Game/Screens/Select/SongSelect.cs:768-793`).

---

## Reporting Issues

- **Bugs:** Use the **Bug Report** issue template and include your browser, OS, ruleset, and minimal reproduction steps.
- **Parity discrepancies:** Use the **Parity Discrepancy** template and cite the upstream `ppy/osu` file/line or observable difference.
- **Feature requests:** Use the **Feature Request** template. Please keep in mind that online features (accounts, cloud leaderboards, multiplayer) are intentionally out of scope.
- **Security vulnerabilities:** Do **not** open a public issue; see [`SECURITY.md`](SECURITY.md).

---

## Pull Request Guidelines

1. Fork the repository and create a focused branch from `master`.
2. Keep changes scoped to a single bug fix, parity improvement, or feature.
3. Add or update unit tests (`src/**/*.test.mts`) for logic, parsing, scoring, difficulty, or mod changes.
4. Run `npm run check` and `npm run build` locally and confirm everything passes with zero warnings.
5. Fill out the pull request template checklist, including license and asset compliance checks.
6. Be respectful and constructive in reviews — all participants follow our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Additional Internal Documentation

- [`docs/ALGORITHMS.md`](docs/ALGORITHMS.md) — Ruleset, difficulty, scoring, and timing algorithm notes
- [`docs/FORMATS.md`](docs/FORMATS.md) — `.osu`, `.osz`, `.osb`, `.osr`, and `.osk` format reference
- [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) — Upstream attributions and bundled dependency licenses
- [`CLAUDE.md`](CLAUDE.md) — Detailed engineering conventions and project architecture notes
