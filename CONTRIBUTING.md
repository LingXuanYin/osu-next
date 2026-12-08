# Contributing to osu!next

Thank you for your interest in contributing to **osu!next**! This guide covers project principles, legal boundaries, local setup, testing, and pull request expectations.

---

## Project Philosophy

**osu!next** is an unofficial, static-only browser port of [osu!lazer](https://github.com/ppy/osu) (`ppy/osu`, MIT). Every contribution should align with three core pillars:

1. **Static-only architecture** — The production output of `vite build` must remain a purely static site. No backend, no user accounts, no multiplayer servers, and no uploads of user data. The only network access beyond the site itself is the beatmap listing and roam mode, which the player opens and which talk to third-party beatmap mirrors straight from the browser (`src/mirror/`, `src/roam/`); the mirrors and the official cover and preview hosts see the player's IP address and the default `Referer` naming this site. Gameplay itself sends no requests, with one exception: roam prefetches. On the roam stage the first few recommended maps are downloaded in the background (the on-air map at once, the 2nd after the 1st is ready or 3 s, the 3rd after 10 s or when a roam play starts; at most 3 and never past the roam cache limit), and they keep downloading during a roam play (imports still wait until the results screen). While the on-air map is still downloading, the roam radio plays the official preview from `b.ppy.sh`. Leaving roam cancels in-flight roam downloads and searches, so non-roam play sends no requests. Any other new network request needs an issue first.
2. **Three-layer parity with `ppy/osu`**
   - **Functional parity:** Rulesets, mods, scoring, replays, storyboards, skins, and UX flows match osu!lazer.
   - **Numerical parity:** Timing windows, difficulty/star calculation, HP drain, scoring, and RNG (`System.Random`) match upstream `ppy/osu` and are verified against upstream test vectors.
   - **Structural & motion parity:** Layouts, proportions, hierarchy, timing durations, and easing curves mirror `osu!lazer`, while textures, hit sounds, and theme palettes are original.
3. **Verifiable changes** — Logic and algorithm changes should come with unit tests; UI and gameplay changes should be verified visually and with automated checks.

---

## Hard Licensing & Asset Boundaries

Please read these rules carefully before opening a PR — violations cannot be merged:

- **Custom License & No Copyleft Dependencies:** This repository is governed by the custom [osu!next Source License](LICENSE) (non-commercial, requiring first-glance verbatim attribution and links, prohibiting rebranding/renaming, and allowing third-party app-store/mini-game publishing only if all revenue is publicly disclosed and the net amount after taxes and platform fees goes entirely to supporting ppy). **Do not add copyleft dependencies** (`GPL`, `LGPL`, `AGPL`, `SSPL`, etc.). Check every new package's license and add bundled runtime packages/assets to [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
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
git clone https://github.com/LingXuanYin/osu-next.git
cd osu-next
npm ci
npm run dev        # Start Vite dev server at http://localhost:5173
```

### Verification Commands

Run the full check chain before submitting any pull request:

```bash
npm run check      # Style blocks, svelte-check, floating promises, tsc (node/tests/unit), unit tests & tool tests
npm run build      # Standard production build → dist/
npm run build:pages && node tools/check-pages-dist.mjs   # Verify GitHub Pages static bundle
```

For browser end-to-end tests (Playwright) and isolated screenshot runs, see [`tools/local/README.md`](tools/local/README.md).

### Optional: Reference Trees

If you are working on parity fixes against upstream `ppy/osu`, you can fetch the pinned read-only reference trees (`ppy/osu` and `ppy/osu-framework`, both MIT) using `tools/ref/fetch-ref-trees.sh`. When citing upstream behavior in issues, comments, or PRs, please reference the exact file and line (e.g., `osu.Game/Screens/Select/SongSelect.cs:768-793`).

---

## Branches

The repository has three kinds of long-lived branch and one kind of short-lived branch:

| Branch | Purpose | Who writes to it |
| --- | --- | --- |
| `master` | The only development line. Always buildable and releasable. | Squash-merged pull requests only; never force-pushed. |
| `gh-pages` | Built static site for GitHub Pages. Build output only, no sources. | The release process, when a release is made. |
| `archive/pre-cleanup-2026-12` | Read-only (locked) archive of the project's history documents before 2026-12-01: the old local tickets, spec, design drafts, lane reports, audits and hand-offs under `.scratch/`, and the old `docs/SPEC.md`. | Nobody. |
| `fix/…`, `feat/…`, `perf/…`, `docs/…`, `test/…` | One piece of work, named `<type>/<issue>-<short-name>` (e.g. `fix/30-watch-banner-clip`). Branch from the latest `master`. | You. Deleted after merge. |

Releases of the live site are not tied to merges: the site is rebuilt from `master` only when the maintainer decides to publish.

### Historical ticket numbers

Code comments often cite numbers like `332`, `46b` or `D28`. These are tickets and debt entries from before the move to GitHub Issues; their text is on the archive branch under [`.scratch/rebuild/issues/`](https://github.com/LingXuanYin/osu-next/tree/archive/pre-cleanup-2026-12/.scratch/rebuild/issues). New work references GitHub issues (`#30`).

---

## Reporting Issues

- **Bugs:** Use the **Bug Report** issue template and include your browser, OS, ruleset, and minimal reproduction steps.
- **Parity discrepancies:** Use the **Parity Discrepancy** template and cite the upstream `ppy/osu` file/line or observable difference.
- **Feature requests:** Use the **Feature Request** template. Please keep in mind that online features (accounts, cloud leaderboards, multiplayer) are intentionally out of scope. The mirror-backed beatmap listing is in scope; osu! account login and OAuth are not (tracked separately).
- **Security vulnerabilities:** Do **not** open a public issue; see [`SECURITY.md`](SECURITY.md).

---

## Pull Request Guidelines

1. Fork the repository and create a focused branch from `master`, named as in [Branches](#branches).
2. Keep changes scoped to a single bug fix, parity improvement, or feature.
3. Add or update unit tests (`src/**/*.test.mts`) for logic, parsing, scoring, difficulty, or mod changes.
4. Run `npm run check` and `npm run build` locally and confirm everything passes with zero warnings.
5. Fill out the pull request template checklist, including license and asset compliance checks, and link the issue (`Fixes #<n>`).
6. Be respectful and constructive in reviews — all participants follow our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Additional Internal Documentation

- [`docs/ALGORITHMS.md`](docs/ALGORITHMS.md) — Ruleset, difficulty, scoring, and timing algorithm notes
- [`docs/FORMATS.md`](docs/FORMATS.md) — `.osu`, `.osz`, `.osb`, `.osr`, and `.osk` format reference
- [`docs/asset-rules.md`](docs/asset-rules.md) — Asset, colour and visual-verification rules (Chinese)
- [`PRODUCT.md`](PRODUCT.md) — Product positioning and principles (Chinese)
- [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) — Upstream attributions and bundled dependency licenses
- [`CLAUDE.md`](CLAUDE.md) — Detailed engineering conventions and project architecture notes
