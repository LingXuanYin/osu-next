# Classic (pre-2026-rework) difficulty calculator reference

`docs/ALGORITHMS.md` §5.1/§5.2 only documents the **current** (mid-2026-reworked) osu!standard
and osu!taiko difficulty calculators, pinned directly to `ppy/osu` source. It does not cover the
long-stable **classic** calculators that `src/difficulty/osu/classic.ts` and
`src/difficulty/taiko/classic.ts` target — those files were originally written from the
implementing agents' pre-2026 training knowledge, with constants flagged as unverified
recollections.

This file records the reference used to audit and correct those two files, so the pin is
reproducible and the corrections are traceable.

## Source

**Project**: [`rosu-pp`](https://github.com/MaxOhn/rosu-pp) (MaxOhn, MIT licence) — a from-scratch
Rust reimplementation of osu!'s difficulty/pp calculators, widely used by third-party osu! tools.
It tracks `ppy/osu` upstream closely but not instantly, which is what makes it useful here: as of
this audit, its `main` branch had already picked up taiko's Reading-skill rework but **not yet**
osu!standard's Snap/Agility/Flow rework — i.e. a genuine mixed/in-between state, not usable as a
single consistent "classic" pin on its own.

**Pin used**: tag [`v2.0.0`](https://github.com/MaxOhn/rosu-pp/tree/v2.0.0), commit `37ebd0ddf8`
(dated 2024-12-03 per `git log`, though the exact date shown in tooling may vary). Confirmed via
its file tree that at this tag:
- `src/taiko/difficulty/skills/` contains only `color.rs`, `rhythm.rs`, `stamina.rs`, `mod.rs` —
  no `reading.rs` (the file that introduces taiko's Reading skill first appears in `main`'s history
  with commits dated from 2025-03 onward, per `GET /repos/MaxOhn/rosu-pp/commits?path=...`).
- `src/osu/difficulty/skills/aim.rs` uses `WIDE_ANGLE_MULTIPLIER`/`ACUTE_ANGLE_MULTIPLIER`/
  `SLIDER_MULTIPLIER` on a single unified Aim evaluator — the classic pre-Snap/Agility/Flow shape,
  not the 70.9/2.35/242.0-multiplier three-evaluator blend documented in ALGORITHMS.md §5.1.5.

This makes `v2.0.0` a consistent classic baseline for **both** rulesets simultaneously.

Files fetched (raw, via `raw.githubusercontent.com/MaxOhn/rosu-pp/v2.0.0/...`):
```
src/osu/difficulty/skills/{aim,speed,flashlight,strain}.rs
src/osu/difficulty/{mod,scaling_factor,object}.rs
src/osu/performance/mod.rs
src/osu/strains.rs
src/taiko/difficulty/skills/{color,rhythm,stamina,mod}.rs
src/taiko/difficulty/{mod,rhythm,object}.rs
src/taiko/difficulty/color/{mod,mono_streak,alternating_mono_pattern,repeating_hit_patterns,preprocessor}.rs
src/taiko/performance/mod.rs
src/taiko/strains.rs
```

## What was verified and corrected

See the file-header provenance comments in `src/difficulty/osu/classic.ts` and
`src/difficulty/taiko/classic.ts` for the itemized corrections (skill multipliers, decay bases,
the "reduce hardest N peaks" nerf, star-rating combination shape, and — for taiko — the discovery
that classic pp is *already* deviation/unstable-rate based, not the ad-hoc formula previously
assumed). Both files still retain several **unverified approximations** for raw per-object
evaluator formulas that would require reconstructing source this pass didn't fetch (taiko's
`TaikoRhythmDifficultyPreprocessor`/`TaikoColourDifficultyPreprocessor` grouping internals, osu's
exact wide/acute angle-bonus split) — those are called out individually at their definition sites.

## Caveat

`rosu-pp` is a third-party reimplementation, not `ppy/osu` itself — treat it as strong corroborating
evidence (it's widely relied upon and cross-checked by the osu! tooling community), not as an
infallible primary source the way the directly-fetched `ppy/osu` commit pinned in
`docs/ALGORITHMS.md` is. Where the two could be compared directly (e.g. the shared `DiffUtils`-style
primitives, the `10.43·ln(x/8+1)` taiko rescale), they agreed exactly.
