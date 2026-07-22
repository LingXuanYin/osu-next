# osu! Difficulty, Scoring, HP & Hit-Window Algorithms — Consolidated Reference

This document is the ground-truth reference for implementing osu!'s gameplay-judgement and
difficulty/performance-points math in TypeScript. It consolidates three research passes:

- `docs/research/hitwindows-scoring-hp.md` — hit windows, AR/CS, scoring (ScoreV1 + standardised), HP drain, all four rulesets
- `docs/research/difficulty-standard.md` — osu!standard star rating & pp (current lazer algorithm)
- `docs/research/difficulty-other-modes.md` — taiko/catch/mania star rating & pp

## Source provenance

All code claims below were read directly from raw file fetches against `ppy/osu` (not summarized
by an intermediary), pinned to:

- **Commit**: `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (branch `master`, HEAD 2026-07-17T12:24:35Z)
- **Fetched**: 2026-07-19

Wiki claims are pinned to `ppy/osu-wiki` commit `f5fa3859c803aa785b52861d2964713ed29c1d69` (also
fetched 2026-07-19), except where a raw `master` URL is cited directly (equivalent content at
fetch time). Where wiki prose and source code diverge, the source code is treated as authoritative
for a "faithful port" and the discrepancy is called out explicitly. Permalinks use the pinned SHA
so line references stay stable as `master` moves.

**⚠️ Important context on recency**: This snapshot reflects a **major mid-2026 rework** of the
osu!standard, taiko, and catch difficulty calculators — materially different from the "classic"
pp system most third-party reimplementations and older wiki prose describe. If you have prior
knowledge of "the" osu! pp formula (fixed 0.9ⁿ strain peaks, simple `sqrt(aim²+speed²)`-style
combination, no `Reading` skill), **discard it** for osu!standard/taiko and use the formulas below
instead. **Mania's calculator is untouched since `Version = 20241007`** and matches the long-stable
"SR-to-pp curve" formula. Each ruleset section below reports its calculator's `Version` int
(`yyyyMMdd` cache-busting stamp) so implementers can judge staleness risk against future upstream
changes.

Two scoring systems exist in lazer and are both documented in Part 3:
- **ScoreV1 ("classic")** — osu!stable's original per-object score formula, reimplemented bit-for-bit in lazer's `*LegacyScoreSimulator` classes (used to convert/replay old scores and to drive the "classic" mod).
- **Standardised scoring (current lazer default)** — `ScoreProcessor`/`ComputeTotalScore`, combo-progress + accuracy-progress + bonus based, out of 1,000,000.

---

# Part 1 — Hit Windows (OD → judgement timing)

## 1.1 The shared piecewise-linear primitive

All rulesets map OD (or another 0–10 difficulty value) to a timing window via the same two-piece linear interpolator, `IBeatmapDifficultyInfo.DifficultyRange`:

```
DifficultyRange(diff, min, mid, max):
  if diff > 5: mid + (max - mid) * (diff - 5) / 5
  if diff < 5: mid + (mid - min) * (diff - 5) / 5   // (diff-5) is negative here
  else: mid
```
[`IBeatmapDifficultyInfo.cs#L57-L65`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs#L57-L65) — `min`/`mid`/`max` are the values at OD 0 / 5 / 10. When `min`, `mid`, `max` are equally spaced the two segments collapse into one straight line (e.g. osu! Great window); when they aren't, there's a slope change at OD 5 (e.g. taiko Ok/Miss windows). Each ruleset's `HitWindows.SetDifficulty()` runs this per judgement tier, then applies `Math.Floor(...) - 0.5` (osu!/taiko) or `Math.Floor(...) + 0.5` (mania) so the final window always ends in `.5`, matching stable's integer-hit-error-vs-half-open-window comparison quirk. `HitWindows.WindowFor()` returns **one half** of the total hittable range (i.e. it's a `±` value); `ResultFor(timeOffset)` picks the tightest tier whose window still contains `|timeOffset|` ([`HitWindows.cs#L82-L93`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/HitWindows.cs#L82-L93)).

This same `DifficultyRange` helper is reused throughout the codebase for AR→preempt (Part 2),
HP-target-value mapping (Part 4), and various difficulty-calculator internals — it is the single
most important shared primitive to port first.

## 1.2 osu! (standard)

[`OsuHitWindows.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs#L12-L19):

| Result | Range (OD0, OD5, OD10) | Collapses to |
|---|---|---|
| Great (300) | (80, 50, 20) | `80 − 6×OD` ms |
| Ok (100) | (140, 100, 60) | `140 − 8×OD` ms |
| Meh (50) | (200, 150, 100) | `200 − 10×OD` ms |
| Miss | fixed `400` ms, not OD-scaled | — |

Matches [osu-wiki Overall difficulty §osu!](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osu). Sliders/spinners are exempt from these timing windows for their whole-object judgement (they use hit-count/rotation thresholds instead — see Part 3 §3.1).

## 1.3 osu!taiko

[`TaikoHitWindows.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoHitWindows.cs#L12-L14) — taiko only has **two** hit judgements plus Miss (no "Meh" tier):

| Result | Range (OD0, OD5, OD10) | Collapses to |
|---|---|---|
| Great | (50, 35, 20) | `50 − 3×OD` ms (linear, equally spaced) |
| Ok | (120, 80, 50) | `120 − 8×OD` for OD≤5, `110 − 6×OD` for OD≥5 (piecewise) |
| Miss | (135, 95, 70) | `135 − 8×OD` for OD≤5, `120 − 5×OD` for OD≥5 (piecewise) |

Matches [osu-wiki OD §osu!taiko](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osutaiko). Note "Miss" here is itself a *hittable* result tier (drum hits outside the Ok window but inside the Miss window still register as a miss judgement rather than being ignored) — see `IsHitResultAllowed`.

## 1.4 osu!catch

Catch has **no timing-based hit windows at all**. `CatchHitObject.CreateHitWindows()` returns `HitWindows.Empty` ([`CatchHitObject.cs#L184`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs#L184)), i.e. judgement is purely positional: a fruit/droplet is caught if it's under the catcher's plate (`Catcher.CanCatch`, Part 2 §2.4) at the moment it reaches the catch line — no early/late timing tolerance exists. OD is visible in beatmap info for catch but **does not affect gameplay** ([osu-wiki OD §osu!catch](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osucatch)).

## 1.5 osu!mania

Mania is the most complex case: [`ManiaHitWindows.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs#L121-L161) branches on whether the "classic" mod (and not ScoreV2) is active:

**Lazer default (non-classic, "ScoreV2-style") windows** — `DifficultyRange` curves, all *not* collinear (true piecewise curves):

| Result | Range (OD0, OD5, OD10) |
|---|---|
| Perfect | (22.4, 19.4, 13.9) |
| Great | (64, 49, 34) |
| Good | (97, 82, 67) |
| Ok | (127, 112, 97) |
| Meh | (151, 136, 121) |
| Miss | (188, 173, 158) |

**Classic/stable-faithful windows** (`ClassicModActive && !ScoreV2Active`, non-convert) — linear in OD, matching [osu-wiki OD §osu!mania](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osumania) exactly:

```
invertedOd = clamp(10 - OD, 0, 10)
perfect = 16                    (fixed, not OD-scaled — wiki's "MAX: 16")
great   = 34 + 3×invertedOd     = 64 − 3×OD
good    = 67 + 3×invertedOd     = 97 − 3×OD
ok      = 97 + 3×invertedOd     = 127 − 3×OD
meh     = 121 + 3×invertedOd    = 151 − 3×OD
miss    = 158 + 3×invertedOd    = 188 − 3×OD
```
A separate branch applies when the beatmap is a *convert* from another mode (uses fixed 34/47 and 67/77 thresholds gated on `round(OD) > 4`) — [`ManiaHitWindows.cs#L131-L139`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs#L131-L139); not detailed further here as it's a mode-conversion edge case.

**Rate-independence multiplier**: every mania window (both branches) is scaled by `totalMultiplier = SpeedMultiplier / DifficultyMultiplier` before flooring ([`ManiaHitWindows.cs#L58,144-159`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs#L58)) — `SpeedMultiplier` tracks track-rate mods (DT/HT) so the *real-world* hit window stays constant regardless of playback speed; `DifficultyMultiplier` is a separate mod-driven difficulty knob (e.g. difficulty-adjust mods). This is mania's only OD "mod interaction" beyond the classic/non-classic branch.

---

# Part 2 — AR / CS Formulas

## 2.1 Approach Rate → preempt / fade-in (osu! standard)

[`OsuHitObject.cs#L37-L52,170-183`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs#L37-L52):

```
PREEMPT_RANGE = DifficultyRange(min=1800 [@AR0], mid=1200 [@AR5], max=450 [@AR10])
TimePreempt = DifficultyRangeInt(AR, PREEMPT_RANGE)   // int-truncated
```
Expanding the piecewise formula (note the range's `min`/`max` fields are deliberately the AR0/AR10 *outputs*, so higher AR → shorter preempt):
- `AR < 5`: `preempt = 1200 + 120 × (5 − AR)` ms
- `AR = 5`: `preempt = 1200` ms
- `AR > 5`: `preempt = 1200 − 150 × (AR − 5)` ms

This matches [osu-wiki Approach rate](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Approach_rate/en.md#animation-timing) exactly. `AR` here can exceed the nominal 0–10 range via mods (e.g. DT-adjusted AR beyond 10), which pushes `TimePreempt` below 450 — the code explicitly allows this to go below `PREEMPT_MIN`.

**Fade-in duration** (source of truth — this is *not* what the wiki's "full opacity at 2/3 of preempt" prose implies for AR≠5, see caveat below):
```
TimeFadeIn = 400 × min(1, TimePreempt / 450)
```
For all AR ≤ 10 (`TimePreempt ≥ 450`), this is a **flat 400 ms** fade-in regardless of AR — the object reaches full opacity at `TimePreempt − 400` ms before it must be hit. Only for AR > 10 (mod-extended, `TimePreempt < 450`) does the fade-in duration shrink proportionally, to avoid the object never finishing its fade. `TimePreempt − TimeFadeIn` equals 2/3 of `TimePreempt` *only* at AR 5 (1200 − 400 = 800 = 2/3×1200) — it is **not** 2/3 at other AR values (e.g. AR0: full opacity at 1800−400=1400ms into the 1800ms preempt, i.e. 77.8%, not 66%). The wiki's "2/3 of preempt" framing is a simplification that happens to be exact only at the midpoint; a faithful port should implement the flat-400ms formula from source, not a proportional 2/3 rule.

## 2.2 AR for catch / taiko / mania

osu!catch also has a `TimePreempt` computed with the **same** `PREEMPT_RANGE`/`DifficultyRangeInt` call ([`CatchHitObject.cs#L153,192-206`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs#L153)) — used purely for when fruit visually appears, with no scoring/timing-window consequence (§1.4). Taiko and mania AR has no effect at all — scroll speed is slider-velocity-driven instead ([osu-wiki AR](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Approach_rate/en.md)).

## 2.3 Circle Size → radius / catch width / column count — shared primitive

```
CalculateScaleFromCircleSize(CS, applyFudge):
  scale = (1 - 0.7 × (CS - 5)/5) / 2 × (applyFudge ? 1.00041 : 1)
```
[`LegacyRulesetExtensions.cs#L46-L59`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs#L46-L59). The `1.00041` "fudge" factor compensates for an old stable widescreen rounding bug and is applied only by osu!-standard hit circles (`applyFudge: true`), not catch.

## 2.4 osu! (standard) radius

```
Radius = OBJECT_RADIUS(64) × CalculateScaleFromCircleSize(CS, applyFudge: true)
       = (54.4 − 4.48 × CS) × 1.00041   px
```
[`OsuHitObject.cs#L20-L22,94,182`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs#L94); confirmed algebraically equal to the closed form in [osu-wiki Circle size §osu!](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Circle_size/en.md#osu) (`r = (54.4 − 4.48×CS) × 1.00041`).

## 2.5 osu!taiko CS

CS has **no gameplay effect** — [osu-wiki Circle size §osu!taiko](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Circle_size/en.md#osutaiko); confirmed no CS reference anywhere in `TaikoHitObject`/`TaikoHitWindows`/`TaikoScoreProcessor`.

## 2.6 osu!catch CS

Two related but distinct scale uses, both without the osu!-only fudge factor:
- **Fruit visual/hitbox scale**: `Scale = CalculateScaleFromCircleSize(CS)` per fruit ([`CatchHitObject.cs#L155`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs#L155)).
- **Catcher plate scale**: `calculateScale(difficulty) = CalculateScaleFromCircleSize(CS) × 2` (both axes) ([`Catcher.cs#L495`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/UI/Catcher.cs#L495)).
- **Catch width** (the horizontal band a fruit is caught in, i.e. the actual difficulty-relevant hitbox): `CalculateCatchWidth(scale) = BASE_SIZE(106.75) × scale.X × ALLOWED_CATCH_RANGE(0.8)` ([`Catcher.cs#L184,190`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/UI/Catcher.cs#L184)). Substituting the catcher scale:
```
CatchWidth = 106.75 × 2 × 0.8 × (1 − 0.7×(CS−5)/5) / 2
           = 85.4 × (1 − 0.14×(CS − 5))   px   (85.4 px at CS=5)
```
A fruit is caught (`Catcher.CanCatch`) iff its effective X is within `±CatchWidth/2` of the catcher's centre X at the moment of collection ([`Catcher.cs#L195-L203`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/UI/Catcher.cs#L195-L203)).

## 2.7 osu!mania CS → column count

For beatmaps authored natively for mania: **column count = `max(1, round(CS))`** ([`ManiaBeatmapConverter.cs#L75-L80`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Beatmaps/ManiaBeatmapConverter.cs#L75-L80)); i.e. CS is directly the key count (matches [osu-wiki Circle size §osu!mania](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Circle_size/en.md#osumania)). Beatmaps > `ManiaRuleset.MAX_STAGE_KEYS` columns get halved and marked "Dual" (two stages). Converting a beatmap *from* another ruleset into mania uses a considerably more involved density/object-count-driven heuristic (`getColumnCount`, same file, continues past L80) — out of scope here beyond the native-mania case above (see Open Questions).

---

# Part 3 — Scoring Formulas

## 3.1 ScoreV1 ("classic") — osu!stable-faithful

Base per-hit formula (osu!/catch share this exact shape), from [osu-wiki ScoreV1 (osu!)](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Score/ScoreV1/osu!/en.md) and confirmed byte-for-byte against [`OsuLegacyScoreSimulator.cs#L162-L166`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuLegacyScoreSimulator.cs#L162-L166):

```
Score = HitValue × (1 + ComboMultiplier × DifficultyMultiplier × ModMultiplier / 25)
ComboMultiplier = max(0, comboBeforeThisHit − 1)
```
The lazer reimplementation does this with **integer truncation at intermediate steps** (`scoreIncrease / 25`, an `int` division, computed *before* multiplying by combo/difficulty — e.g. a slider tick's 30-point base truncates to `30/25=1`, not `1.2`) — this integer-truncation-order detail matters for exact reproduction and is easy to get subtly wrong with a naive floating-point translation.

- **Base hit values** (osu!): HitCircle/Slider/Spinner whole-object judgement = 300/100/50; slider tick = 10; slider tail/repeat = 30; spinner bonus tick (post-completion) = 100 pre-completion / 1100 total per full spin after completion ([`OsuLegacyScoreSimulator.cs#L90-L159`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuLegacyScoreSimulator.cs#L90-L159), matches [osu-wiki ScoreV1 §Sliders/§Spinners](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Score/ScoreV1/osu!/en.md#sliders)).
- **DifficultyMultiplier** ("peppy stars"): `round((HP + CS + OD + clamp(objectCount/drainSeconds×8, 0, 16)) / 38 × 5)`, computed with `decimal` arithmetic in lazer specifically to bit-match stable's x87-FPU rounding behaviour ([`LegacyRulesetExtensions.CalculateDifficultyPeppyStars`, L61-94](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs#L61-L94); prose confirmed at [osu-wiki ScoreV1 §Difficulty multiplier](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Score/ScoreV1/osu!/en.md#difficulty-multiplier)). Uses the beatmap's *unmodified* HP/CS/OD regardless of active mods.
- **osu!catch** uses the identical `max(0,combo−1) × (scoreIncrease/25 × scoreMultiplier)` shape ([`CatchLegacyScoreSimulator.cs#L128`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchLegacyScoreSimulator.cs#L128)), with fruit=300, droplet=100, tiny droplet=10, banana bonus=1100.
- **osu!taiko** is *not* a simple multiplier — it's additive and combo-tier-scaled: `scoreIncrease += scoreIncrease/35 × 2 × (peppyStars+1) × (min(100,combo)/10)` (all integer division), plus a ×1.2 Kiai bonus and ×2 "strong" (don+kat) doubling applied around it ([`TaikoLegacyScoreSimulator.cs#L184-L216`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoLegacyScoreSimulator.cs#L184-L216)). This is intricate enough that a port should translate the source algorithm directly rather than re-derive a closed form.
- **osu!mania ScoreV1** does not use a combo multiplier at all — every beatmap's maximum is a fixed **1,000,000**, split 50/50 into a base-score component (driven by hit judgement value) and a bonus-score component (driven by a `[0,100]`-bounded "bonus meter" that rises on good hits and falls on bad ones), per note:
```
BaseScore  = (1,000,000 × ModMultiplier × 0.5 / TotalNotes) × (HitValue / 320)
BonusScore = (1,000,000 × ModMultiplier × 0.5 / TotalNotes) × (HitBonusValue × sqrt(Bonus) / 320)
Bonus(after) = clamp(Bonus(before) + HitBonus − HitPunishment/ModDivider, 0, 100)   // starts at 100
```
with per-judgement `HitValue`/`HitBonusValue`/`HitBonus`/`HitPunishment` = MAX 320/32/2/–, 300 300/32/1/–, 200 200/16/–/8, 100 100/8/–/24, 50 50/4/–/44, Miss 0/0/–/∞ — [osu-wiki ScoreV1 (osu!mania)](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Score/ScoreV1/osu!mania/en.md); confirmed lazer's simulator just hardcodes the resulting max as `ComboScore = 1,000,000` ([`ManiaLegacyScoreSimulator.cs#L18-L22`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaLegacyScoreSimulator.cs#L18-L22)) rather than reimplementing the per-note formula (it isn't needed for score-conversion purposes). The per-note formula above is wiki-only (see Open Questions).

Mod score multipliers (`ModMultiplier` above) are a large per-mod table (`GetLegacyScoreMultiplier` in each `*LegacyScoreSimulator`) — the mechanism (single multiplicative `double`, defaulting to `1.0`, `0` for Relax/Autopilot) is confirmed present in all four simulators; the full per-mod matrix is not reproduced here.

## 3.2 Standardised scoring (lazer's current default)

Base engine, [`ScoreProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/ScoreProcessor.cs):

```
TotalScoreWithoutMods = ComputeTotalScore(comboProgress, accuracyProgress, bonusPortion)   // ruleset-specific, see below
TotalScore = round(TotalScoreWithoutMods × scoreMultiplier)   // scoreMultiplier = product of active mods' multipliers, 1.0 with no mods
comboProgress    = currentComboPortion / maximumComboPortion
accuracyProgress = currentAccuracyJudgementCount / maximumAccuracyJudgementCount
Accuracy = currentBaseScore / currentMaximumBaseScore   // running, using GetBaseScoreForResult
```
[`ScoreProcessor.cs#L391-L432`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/ScoreProcessor.cs#L391-L432). Default `MAX_SCORE = 1,000,000`.

**Default combo-score-change per judgement** (overridden per ruleset below): `GetBaseScoreForResult(maxResult) × comboAfterJudgement^0.5` (`COMBO_EXPONENT = 0.5`) — [`ScoreProcessor.cs#L344`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/ScoreProcessor.cs#L344).

**Base score values per `HitResult`** ([`ScoreProcessor.GetBaseScoreForResult`, L346-381](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/ScoreProcessor.cs#L346-L381)): SmallTickHit 10, LargeTickHit 30, SliderTailHit 150, Meh 50, Ok 100, Good 200, Great/Perfect 300, SmallBonus 10, LargeBonus 50 (everything else 0). Per-ruleset overrides: **taiko** `Ok = 150` ([`TaikoScoreProcessor.cs#L55-L64`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoScoreProcessor.cs#L55-L64)); **catch** `Great/LargeTickHit/SmallTickHit = 300`, `LargeBonus = 200` ([`CatchScoreProcessor.cs#L57-L72`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Scoring/CatchScoreProcessor.cs#L57-L72)); **mania** `Perfect = 305` for accuracy purposes ([`ManiaScoreProcessor.cs#L40-L49`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaScoreProcessor.cs#L40-L49), but combo-scoring still treats Perfect as 300).

**`ComputeTotalScore` per ruleset:**

| Ruleset | Formula | Source |
|---|---|---|
| osu! | `500000×Acc×comboProgress + 500000×Acc⁵×accuracyProgress + bonus` | default in `ScoreProcessor.cs#L427-L432` |
| taiko | `250000×comboProgress + 750000×Acc^3.6×accuracyProgress + bonus` | [`TaikoScoreProcessor.cs#L23-L28`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoScoreProcessor.cs#L23-L28) |
| catch | `comboPortion×comboProgress + dropletsPortion×dropletsHitRatio + bonus`, where `comboPortion = 600000 + 400000×(1−tinyDropletRatio)`, `dropletsPortion = 400000×tinyDropletRatio` | [`CatchScoreProcessor.cs#L36-L55`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Scoring/CatchScoreProcessor.cs#L36-L55) |
| mania | `150000×comboProgress + 850000×Acc^(2+2×Acc)×accuracyProgress + bonus` | [`ManiaScoreProcessor.cs#L28-L33`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaScoreProcessor.cs#L28-L33) |

**`GetComboScoreChange` overrides** (all keep the "log-scaled by current combo, clamped" shape, base `4`):
- **taiko**: `GetBaseScoreForResult(type) × clamp(log₄(comboAfterJudgement), 0.5, log₄(400)) × strongScale`, where `strongScale` is 3 (drumroll strong tick) or 7 (other strong hit), else 1 ([`TaikoScoreProcessor.cs#L32-L37,66-72`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoScoreProcessor.cs#L32-L37)).
- **catch**: fixed `300` (Great/fruit) or `100` (LargeTickHit/droplet) `× clamp(log₄(comboAfterJudgement), 0.5, log₄(200))` — combo cap 200 here vs 400 elsewhere ([`CatchScoreProcessor.cs#L74-L90`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Scoring/CatchScoreProcessor.cs#L74-L90)).
- **mania**: `baseComboScore(type) × clamp(log₄(comboAfterJudgement), 0.5, log₄(400))`, where `baseComboScore(Perfect)=300` (not 305) and otherwise defers to the standard base score table ([`ManiaScoreProcessor.cs#L35-L60`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaScoreProcessor.cs#L35-L60)).

**Rank cutoffs** (accuracy-based, checked after mods can adjust): default X=100%, S≥95%, A≥90%, B≥80%, C≥70%, D otherwise ([`ScoreProcessor.cs#L559-L573`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/ScoreProcessor.cs#L559-L573)); osu!/taiko downgrade S/X→A if `Miss > 0` ([`OsuScoreProcessor.cs#L19-L33`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuScoreProcessor.cs#L19-L33), `TaikoScoreProcessor.cs#L39-L53`); mania requires an all-Great/Perfect run for X even at 100% accuracy S ([`ManiaScoreProcessor.cs#L62-L78`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaScoreProcessor.cs#L62-L78)); catch uses its own tighter cutoffs X=100%, S≥98%, A≥94%, B≥90%, C≥85%, D otherwise ([`CatchScoreProcessor.cs#L14-L19,92-106`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Scoring/CatchScoreProcessor.cs#L14-L19)).

---

# Part 4 — HP Drain

## 4.1 Base mechanism (all rulesets)

`HealthProcessor.Health` is a `[0,1]`-clamped bindable starting at `1`. On every judgement, `Health += GetHealthIncreaseFor(result)`; the default fail condition is simply `Health ≤ 0` ([`HealthProcessor.cs#L46-L81`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/HealthProcessor.cs#L46-L81)). Beyond this, each ruleset uses a different concrete subclass — this is the biggest source of cross-ruleset divergence, more so than for hit windows/scoring:

| Ruleset (lazer default) | Processor class | Passive time-based drain? |
|---|---|---|
| osu! | `OsuHealthProcessor : DrainingHealthProcessor` | Yes (ms-based) |
| taiko | `TaikoHealthProcessor : AccumulatingHealthProcessor` | **No** |
| catch | `CatchHealthProcessor : LegacyDrainingHealthProcessor` | Yes (stable-style) |
| mania | `ManiaHealthProcessor : LegacyDrainingHealthProcessor` | **No** (explicitly zeroed) |

(confirmed via each ruleset's `CreateHealthProcessor`, e.g. [`OsuRuleset.cs#L58`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/OsuRuleset.cs#L58), [`TaikoRuleset.cs#L53`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/TaikoRuleset.cs#L53), [`CatchRuleset.cs#L50`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/CatchRuleset.cs#L50), [`ManiaRuleset.cs#L57`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/ManiaRuleset.cs#L57)). osu! additionally ships `OsuLegacyHealthProcessor : LegacyDrainingHealthProcessor` used for classic-mod/legacy-score-accurate playback.

## 4.2 `DrainingHealthProcessor` (osu!'s lazer-default drain algorithm)

[`DrainingHealthProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs):

- **Per-frame drain**: `Health -= DrainRate × elapsedGameplayMs` every frame from `DrainStartTime` to the end of the last object, skipped entirely during break periods ([`Update()`, L85-98](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L85-L98)). `DrainRate` is a **single scalar per beatmap**, not a formula of HP directly — it's *solved for* once per beatmap (see below).
- **Target minimum health**: `targetMinimumHealth = DifficultyRange(HP, min=0.99, mid=0.90, max=0.40)`, i.e. HP0→99%, HP5→90%, HP10→40% floor for a perfect play, then adjusted by `DrainLenience` (e.g. No Fail sets lenience toward 1, disabling drain) and clamped to `[0,1]` ([L122-128](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L122-L128)). **Caveat**: the class's own doc comment states "HP=0 → 95%, HP=5 → 70%, HP=10 → 30%" ([L18-20](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L18-L20)), which does **not** match the `0.99/0.90/0.40` constants a few lines below — this looks like a stale comment; the constants are what's executed and should be treated as ground truth (see Open Questions).
- **Solving for `DrainRate`**: `ComputeDrainRate()` runs a doubling-step binary search (`adjustment *= 2` each iteration, `result += ±1/adjustment`) that replays a simulated "perfect play" (using each judgement's *max*-result health increase, at its recorded end-time) and adjusts the flat per-ms drain rate until the lowest health point reached during that simulated perfect play lands within `0.01` of `targetMinimumHealth` ([L163-213](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L163-L213)). In other words: **HP drain rate is not a closed-form function of the HP setting** — it's numerically fit per-beatmap so that a flawless run just barely dips to the HP-determined floor.
- **Per-judgement health deltas (osu!)**, from `OsuHealthProcessor.getHealthIncreaseFor` ([L77-126](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuHealthProcessor.cs#L77-L126)): Miss = `DifficultyRange(HP, -0.03, -0.125, -0.2)` (harsher at higher HP), SmallTickMiss/LargeTickMiss = `DifficultyRange(HP, -0.02, -0.075, -0.14)`, Meh = `+0.002`, Ok = `+0.011`, Great = `+0.03`, SmallTickHit = `+0.02`, LargeTickHit/SliderTailHit = `+0.02` (slider head/tail/repeat) or `+0.015` (slider tick), SmallBonus = `+0.0085`, LargeBonus = `+0.01`. Additionally, the **last object of a combo** ("colour combo end") grants a bonus of `+0.07`/`+0.05`/`+0.03` depending on whether every hit since the previous combo-start was Great (`Perfect` combo-quality tier), had an Ok/LargeTickMiss somewhere (`Good` tier), or had a Meh/Miss (`None` tier) ([L23-68](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuHealthProcessor.cs#L23-L68)).

## 4.3 `AccumulatingHealthProcessor` (taiko's lazer-default — no time drain)

[`AccumulatingHealthProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/AccumulatingHealthProcessor.cs): health starts at **0** (not 1) and only changes on judgements; fails only once all objects are judged and final `Health < requiredHealth`. Taiko passes `requiredHealth = 0.5` ([`TaikoHealthProcessor.cs#L41-L43`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoHealthProcessor.cs#L41-L43)), matching [osu-wiki Health §osu!taiko](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Health/en.md#osutaiko) ("must be filled 50% or more"). Per-hit health:
```
hpMultiplier      = 1 / (3 × max(1, hitObjectCount) × DifficultyRange(HP, 0.5, 0.75, 0.98))
hpMissMultiplier  = DifficultyRange(HP, 0.0018, 0.0075, 0.0120)
increase = baseHealthIncrease(result) × (isHit ? hpMultiplier : hpMissMultiplier)
```
([`TaikoHealthProcessor.cs#L67-L76`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoHealthProcessor.cs#L67-L76)) — `baseHealthIncrease` per-`HitResult` values come from `Judgement.HealthIncrease` defaults (see Open Questions), scaled so that hitting every object exactly reaches `1.0`.

## 4.4 `LegacyDrainingHealthProcessor` (catch & mania's lazer-default; also osu!'s classic-mode processor)

[`LegacyDrainingHealthProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/LegacyDrainingHealthProcessor.cs) reimplements osu!stable's original (and more convoluted) drain-fitting algorithm, per-object rather than per-millisecond: it geometrically adjusts a `testDrop` starting at `0.00025` (×0.94/×0.96 on each failure condition) until a simulated perfect play satisfies **three** simultaneous thresholds, each itself an HP-driven `DifficultyRange`:
- `lowestHpEver = DifficultyRange(HP, 0.975, 0.8, 0.3)` — health must never dip below this at any point;
- `lowestHpEnd = DifficultyRange(HP, 0.99, 0.9, 0.4)` — health at the very end must be at least this;
- `hpRecoveryAvailable = DifficultyRange(HP, 0.04, 0.02, 0)` — average uncapped recovery-per-object must be at least this (ensures the map is "winnable" after a bad patch).

([L33-158](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/LegacyDrainingHealthProcessor.cs#L33-L158)). A derived `HpMultiplierNormal` (starts at 1, grows ×1.01 per failed-iteration adjustment) scales every positive health increase — this is the mechanism by which "recovery per hit" implicitly grows on harder-to-pass configurations.

Per-judgement deltas (all pre-`HpMultiplierNormal`-scaled by the concrete subclass):
- **catch** ([`CatchHealthProcessor.cs#L42-L73`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Scoring/CatchHealthProcessor.cs#L42-L73)): SmallTickMiss (tiny droplet miss) = `0` (cannot cause fail — explicitly special-cased), LargeTickMiss/Miss = `DifficultyRange(HP, -0.03, -0.125, -0.2)`, SmallTickHit = `+0.0015`, LargeTickHit = `+0.015`, Great = `+0.03`, LargeBonus (banana) = `+0.0025`.
- **mania** ([`ManiaHealthProcessor.cs#L31-L67`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHealthProcessor.cs#L31-L67)): note-type-dependent Miss penalty — `-(HP+1)×0.00375` for a hold-note Head/Tail, else `-(HP+1)×0.0075`; Meh = `-(HP+1)×0.0016`; Ok = `0` (no effect); Good = `+(0.004 − HP×0.0004)`; Great = `+(0.005 − HP×0.0005)`; Perfect = `+(0.0055 − HP×0.0005)`. **Mania overrides `ComputeDrainRate()` to unconditionally return `0`** ([`ManiaHealthProcessor.cs#L18-L25`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHealthProcessor.cs#L18-L25)) — i.e. mania has **no passive time-based drain whatsoever**, only judgement-driven health changes, which matches [osu-wiki Health §osu!mania](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Health/en.md#osumania) ("health drain is disabled"). The base-class run is kept only to compute `HpMultiplierNormal` for scaling the per-note deltas above.

## 4.5 HP difficulty setting's role, summarized

In every processor, the **HP** beatmap setting is consumed as an input to `DifficultyRange(...)` calls that set either (a) a *target floor* that a fitting/search algorithm then reverse-engineers a drain-rate or multiplier to hit (osu!, catch, mania — all "legacy-style" or "draining-style" processors), or (b) a direct per-hit multiplier/penalty scale (taiko's `AccumulatingHealthProcessor`, and the per-judgement delta tables above for all four rulesets). There is no single "drain = k × HP" formula usable in isolation — a faithful port needs the fitting/search algorithm itself (§4.2/§4.4), not just the HP-to-target-value mapping.

---

# Part 5 — Difficulty Calculators & pp Formulas Per Mode

## 5.0 Shared math primitives (`DiffUtils`)

All rulesets lean on `osu.Game.Rulesets.Difficulty.Utils.DiffUtils` ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs)) for shared helper math — worth porting once as a shared TS module rather than per-ruleset:

- `Logistic(x, midpointOffset, multiplier, maxValue=1) = maxValue / (1 + e^(multiplier*(midpointOffset - x)))` — general sigmoid gate/ramp. An overload `Logistic(exponent, maxValue=1) = maxValue/(1+e^exponent)` takes a pre-computed exponent directly.
- `Norm(p, ...values) = (Σ|v_i|^p)^(1/p)` — generalised p-norm, used throughout (taiko's skill combination, osu!std's rating/pp combination).
- `BellCurve(x, mean, width, mult=1) = mult * exp(e * -((x-mean)/width)^2)` — note the unusual `e *` factor baked into the exponent (not a standard Gaussian normalization).
- `Smoothstep(x, start, end)` / `Smootherstep(x, start, end)` — classic 3x²-2x³ and 6x⁵-15x⁴+10x³ eased ramps, clamped to `[start,end]→[0,1]`.
- `ReverseLerp(x, start, end) = clamp((x-start)/(end-start), 0, 1)` — linear ramp/gate (same as `Smoothstep`'s clamp step without the easing).
- `Erf`/`ErfInv`/`Erfc`/`ErfcInv` — Abramowitz–Stegun polynomial approximations of the error function and its inverse (used by taiko's and osu!std's UR-from-accuracy inversion). **Porting note**: this approximation will not bit-match a "more correct"/library erf implementation — use the exact same polynomial approximation for parity.
- `Pow(x, exponent)` — thin wrapper, with an `int`-exponent overload micro-optimized via repeated multiplication up to `x^5` before falling back to `Math.Pow`.

Also shared: `IBeatmapDifficultyInfo.DifficultyRange` (Part 1 §1.1) and the generic `StrainSkill`/`StrainDecaySkill` peak-bucketing-and-weighted-sum machinery (`osu.Game/Rulesets/Difficulty/Skills/`): default `SectionLength = 400`ms, default `DecayWeight = 0.9`; peaks are sorted descending and summed with weight `0.9^rank`. Catch overrides to 750ms sections / 0.94 decay weight; other rulesets keep the defaults or use different base classes entirely (see below).

---

## 5.1 osu!standard

**Source pin**: `ppy/osu` commit `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (`master`, HEAD 2026-07-17T12:24:35Z). `OsuDifficultyCalculator.Version = 20260706`.

**⚠️ This is materially different from the "classic" pp system** most third-party reimplementations describe (fixed `AimDifficulty`/`SpeedDifficulty` `sqrt`-only ratings, `5 * max(1, sr/0.0675) - 4` cubed, simple flashlight-or-nothing extra term). Two structural changes matter most:

1. **Aim is now a blend of three sub-evaluators** (`Snap`, `Agility`, `Flow`) combined probabilistically, instead of one "Aim" strain evaluator.
2. **A fourth always-on skill, `Reading`**, was added (cognition/memorization difficulty — AR/density/HD-driven), merged with `Flashlight` into a single "cognition" pp/SR term. Speed and Reading use a new per-object "harmonic" weighting scheme (`HarmonicSkill`) instead of the classic fixed-400ms-section `0.9ⁿ` peak sum; only `Flashlight` still literally derives from the classic `StrainSkill`, but even it overrides the final summation to a flat (unweighted) sum. Aim uses a bug-fixed `VariableLengthStrainSkill`.

Base source folders: `osu.Game/Rulesets/Difficulty/` (engine-agnostic base classes), `osu.Game.Rulesets.Osu/Difficulty/` (osu!std-specific calculator/skills/evaluators).

### 5.1.1 Beatmap → `DifficultyHitObject`s

`DifficultyCalculator.Calculate()` builds the playable beatmap (mods applied), asks the ruleset for `DifficultyHitObject`s via `CreateDifficultyHitObjects`, sorts them by start time, then feeds them one at a time into every `Skill.Process()`.
[`DifficultyCalculator.cs#L56-L91`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/DifficultyCalculator.cs#L56-L91)

For osu!standard, `OsuDifficultyCalculator.CreateDifficultyHitObjects` walks hit objects `i = 1..N-1` and wraps each with its immediate predecessor into `OsuDifficultyHitObject(hitObject, previousHitObject, clockRate, allObjectsSoFar, index)` — the very first object never gets a `DifficultyHitObject` (no predecessor).
[`OsuDifficultyCalculator.cs#L147-L161`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L147-L161)

Base `DifficultyHitObject` (engine-agnostic) stores, all **clock-rate adjusted**:
`Index`, `BaseObject`, `LastObject`, `DeltaTime = (start - lastStart)/clockRate`, `StartTime`, `EndTime`, `ClockRate`, `HitWindowGreat` (= 2×raw great hit-window / clockRate), plus `Previous(n)`/`Next(n)` accessors into the shared object list.
[`DifficultyHitObject.cs#L15-L113`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Preprocessing/DifficultyHitObject.cs#L15-L113)

`OsuDifficultyHitObject` adds the geometry used by every osu! evaluator (`NORMALISED_RADIUS = 50`, i.e. all distances are rescaled as if CS gave radius 50; `MIN_DELTA_TIME = 25`ms floor):

| Field | Meaning |
|---|---|
| `AdjustedDeltaTime` | `DeltaTime` clamped to ≥25ms (prevents divide-by-zero / broken strain on stacked/overlapping notes) |
| `Preempt` | AR-derived time-to-click (`TimePreempt / clockRate`) |
| `JumpDistance` | straight-line distance, previous **object's raw position** → current, CS-normalised |
| `LazyJumpDistance` | distance from the previous object's **lazy end position** (where the cursor minimally needs to end up — edge of a slider's follow circle, not literally the slider's visual end) to current |
| `MinimumJumpDistance` / `MinimumJumpTime` | further reduces the jump distance for slider→object transitions by taking `min(lazy-path distance, "tail jump" distance)` — models that a player may cut a slider short (anti-flow) or flow through to its visual tail, whichever is a smaller/easier movement |
| `TravelDistance` / `TravelTime` | slider body traversal distance/time (lazy distance × `max(1, repeatCount^0.3)` bonus for repeats) |
| `LazyEndPosition` / `LazyTravelDistance` / `LazyTravelTime` | computed once per slider by walking its nested objects (ticks/repeats/tail) and only "moving" the assumed cursor position when a nested object is farther than an assumed follow-circle radius (`1.8×`normalised radius, tail uses `2.4×`) — see `computeSliderCursorPosition` |
| `Angle` | angle at the current object, vertex = previous object's (lazy) position, formed with (prev-prev pos, current pos); takes `min` of the "direct path" angle and a "slider-aware" angle variant |
| `NormalisedVectorAngle` | direction of the previous→current movement vector, folded into the first quadrant (`atan2(|Δy|,|Δx|)`) — used to detect repeated jump *vectors*, not just repeated angles |
| `SmallCircleBonus` | `max(1, 1 + (30 - radius)/70)` — bonus for small circle sizes (high CS) |
| `OverallDifficulty` | a per-object OD estimate derived from the object's own hit window: `(79.5 - HitWindowGreat/2) / 6` |

[`OsuDifficultyHitObject.cs#L16-L271`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Preprocessing/OsuDifficultyHitObject.cs#L16-L271), slider-cursor logic at [`#L273-L379`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Preprocessing/OsuDifficultyHitObject.cs#L273-L379).

### 5.1.2 Strain accumulation — three different mechanisms coexist

All skills derive from abstract `Skill` (`Process(obj) → ObjectDifficulties.Add(ProcessInternal(obj))`), but each of osu!standard's four skills picks a different intermediate base class:

| Skill | Base class | Section model |
|---|---|---|
| `Aim` (×2: with/without sliders) | `VariableLengthStrainSkill` | variable-length peak segments |
| `Speed` | `HarmonicSkill` | none — per-object, no sectioning |
| `Reading` | `HarmonicSkill` | none — per-object, no sectioning |
| `Flashlight` | `StrainSkill` (fixed 400ms sections) but **overrides `DifficultyValue()`** | fixed 400ms sections, flat sum |

**(a) Classic `StrainSkill` mechanism** (background — the "well-known" 0.9ⁿ formula, still literally used only by `Flashlight`'s peak *tracking*, not its summation): each object updates an exponential moving average kept by `StrainDecaySkill`:
```
decay(ms) = StrainDecayBase ^ (ms/1000)
CurrentStrain = CurrentStrain * decay(deltaTime) + StrainValueOf(object) * SkillMultiplier
```
[`StrainDecaySkill.cs#L37-L52`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainDecaySkill.cs#L37-L52)

`StrainSkill` buckets time into fixed `SectionLength = 400`ms windows, recording the **peak** `CurrentStrain` value in each window (with `DecayWeight = 0.9` used later). `DifficultyValue()` then:
```
peaks = strainPeaks.Where(p > 0).OrderByDescending()
difficulty = Σ_i peaks[i] * 0.9^i          // i = 0,1,2,...  (the classic 0.9ⁿ weighting)
```
[`StrainSkill.cs#L16-L140`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainSkill.cs#L16-L140)

**`Flashlight`** uses `StrainSkill` for peak tracking (own inline decay `0.15^(t/1000)`, `skill_multiplier = 0.058`) but its `DifficultyValue()` is overridden to a **plain unweighted sum** of all section peaks (no 0.9ⁿ at all), scaled by a short-map-length correction:
```
sum = Σ strainPeaks
sum *= 0.7 + 0.1*min(1, totalObjects/200) + (totalObjects>200 ? 0.2*min(1,(totalObjects-200)/200) : 0)
```
[`Flashlight.cs#L19-L91`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs#L19-L91)

**(b) `VariableLengthStrainSkill`** — used by `Aim`. Same EMA-strain idea, but section boundaries are **not** fixed 400ms bins. A section only ends early when a *new peak* strain object is seen; if a strain is lower than the current section peak it's queued instead of immediately truncating the section, and a "backfill" step later re-derives sections of up to `MaxSectionLength=400`ms from the queue — this specifically fixes the old bug where a single very-hard object right before a much-easier stretch would get an unfairly short (and thus underweighted) section. Peaks are stored as `(Value, SectionLength)` pairs, trimmed once total stored length exceeds `11 / (1 - DecayWeight)` sections (≈ 99.999% of achievable difficulty preserved).
[`VariableLengthStrainSkill.cs#L21-L266`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/VariableLengthStrainSkill.cs#L21-L266)

`Aim.DifficultyValue()` sums peaks (sorted descending) using a **continuous-time generalisation** of the 0.9ⁿ weight — the closed form of `∫ DecayWeight^x dx` over each peak's occupied time-range (normalised to units of `MaxSectionLength`):
```
startTime = 0
for each peak in peaks.OrderByDescending(p.Value):
    endTime = startTime + peak.SectionLength / 400
    weight  = 0.9^startTime - 0.9^endTime
    difficulty += peak.Value * weight
    startTime = endTime
DifficultyValue = difficulty / (1 - 0.9)     // = difficulty / 0.1
```
This collapses to the exact same value as the classic discrete 0.9ⁿ sum when every peak is exactly one 400ms section long. Before this, `Aim` also applies a **"reduce the hardest few seconds" nerf**: the highest-strain peaks within the first `reducedSectionTime = 4000`ms of accumulated (sorted) time are scaled down by a `log10`-interpolated ramp from `reduced_strain_baseline = 0.727` up to `1.0` (in 20ms sub-chunks), softening isolated extreme spikes.
[`Aim.cs#L171-L248`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Aim.cs#L171-L248)

**(c) `HarmonicSkill`** — used by `Speed` and `Reading`. No section binning at all. Each object gets one scalar difficulty (`ObjectDifficultyOf`, itself an inline EMA — see §5.1.3/§5.1.4). `DifficultyValue()` sorts **all processed objects** (not peaks) descending and applies a **harmonic-shaped** weight instead of geometric 0.9ⁿ:
```
weight_i = (1 + H/(1+i)) / (i^p + 1 + H/(1+i))      // i = rank 0,1,2,...
difficulty = Σ_i objectDifficulty_i * weight_i
```
where `H = HarmonicScale` (Speed: `20`; Reading: default `1`) and `p = DecayExponent` (both `0.9`). This gives relatively more residual weight to lower-ranked (easier) objects than pure `0.9^i` would, tunable independently of the decay curve. `ObjectWeightSum` (the running Σweight) is retained for later "count of top-weighted objects" calculations.
[`HarmonicSkill.cs#L12-L105`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/HarmonicSkill.cs#L12-L105)

`Reading` additionally overrides `GetTransformedDifficulties` to apply an **opening-minute memorisation discount**: for the first `reducedNoteCount` objects (all objects within the map's first 60 real seconds), each difficulty is scaled by a `log10`-interpolated ramp from `0.0` up to `1.0` — i.e. the very start of a map is assumed "fresh" and contributes nothing, ramping to full weight by the end of that first minute.
[`Reading.cs#L72-L109`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Reading.cs#L72-L109)

`HarmonicSkill.DifficultyToPerformance(d) = 4·d³` — this is the same "pp from rating" mapping reused for both actual pp and (with different rating inputs) star rating; see §5.1.4.
[`HarmonicSkill.cs#L103`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/HarmonicSkill.cs#L103)

### 5.1.3 Difficulty value → star-rating "rating" scaling

`OsuDifficultyCalculator` converts each skill's raw `DifficultyValue()` into a "rating" via one of two functions:
```
calculateAimDifficultyRating(v) = v^0.63 * 0.02275        // Aim ONLY
calculateDifficultyRating(v)    = sqrt(v) * 0.0675          // Speed, Reading, Flashlight
```
[`OsuDifficultyCalculator.cs#L138-L140`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L138-L140)

Aim uses a different exponent (`0.63` power instead of the classic `sqrt`/`0.5`) because its raw `DifficultyValue()` is a continuous-time integral (§5.1.2b) which scales differently with map length/density than the discrete harmonic/peak sums the other three skills use — exact tuning rationale not confirmed from source (see Open Questions), but the difference itself is confirmed directly.

### 5.1.4 Combining ratings into a single star rating

Star rating is computed by re-using the **pp-shape formulas** on each rating (as if evaluating a hypothetical 100%-accuracy play), then combining with a norm and taking a cube root — it is *not* a simple weighted sum/sqrt of aim & speed like the classic system:

```
baseAim        = 4 * aimRating^3                                   // OsuPerformanceCalculator.DifficultyToPerformance
baseSpeed      = 4 * speedRating^3                                 // HarmonicSkill.DifficultyToPerformance
baseReading    = 4 * readingRating^3
baseFlashlight = 25 * flashlightRating^2                            // Flashlight.DifficultyToPerformance (only if FL mod present, else 0)

baseCognition  = SumCognitionDifficulty(baseReading, baseFlashlight)   // see §5.1.7 — nerfs flashlight when reading already dominates
basePerformance = Norm(1.1; baseAim, baseSpeed, baseCognition)         // NOTE: no accuracy term feeds star rating
starRating = cbrt(basePerformance * 1.12)                              // 1.12 = PERFORMANCE_BASE_MULTIPLIER
```
where the generalised p-norm is `Norm(p; x₁..xₙ) = (Σ xᵢᵖ)^(1/p)`.
[`OsuDifficultyCalculator.cs#L88-L145`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L88-L145), `Norm` at [`DiffUtils.cs#L62-L70`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs#L62-L70)

`SliderFactor` (how much of Aim comes from sliders vs circles) is a byproduct: `calculateAimDifficultyRating(aimValueWithoutSliders) / calculateAimDifficultyRating(aimValueWithSliders)`, clamped to `1` if aim value is `0`.
[`OsuDifficultyCalculator.cs#L69-L71`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L69-L71)

`Speed`, `Aim` (no-slider variant), and `Reading` also expose "difficult strain/note count" helper metrics (`CountTopWeightedStrains`/`CountTopWeightedObjectDifficulties`) — a smooth logistic count of "how many objects are near the hardest strain", used later to scale the pp miss-penalty (§5.1.6), computed as:
```
consistentTop = difficultyValue * (1 - DecayWeight)        // StrainSkill-style skills
   or          difficultyValue / ObjectWeightSum            // HarmonicSkill-style skills
count = Σ Logistic(x/consistentTop; midpointOffset=0.88, multiplier=10, maxValue=1.1)
Logistic(x; m, k, max) = max / (1 + e^(k·(m - x)))
```
[`StrainSkill.cs#L69-L81`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainSkill.cs#L69-L81), [`HarmonicSkill.cs#L87-L101`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/HarmonicSkill.cs#L87-L101)

### 5.1.5 Skills instantiated for osu!standard

```
Aim(mods, includeSliders=true)
Aim(mods, includeSliders=false)   // used only to derive SliderFactor / difficult-slider metrics
Speed(mods)
Reading(mods)                      // always created — NOT gated on Hidden; Hidden only adds a bonus term inside it
Flashlight(mods, totalObjectCount) // only created if OsuModFlashlight is among mods
```
[`OsuDifficultyCalculator.cs#L163-L177`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L163-L177)

Mods that affect the *unmodded* difficulty-adjustment enumeration (`CreateDifficultyAllLegacyCombinations`): TouchDevice, DoubleTime, HalfTime, Easy, HardRock, Flashlight, Hidden.
[`OsuDifficultyCalculator.cs#L179-L188`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L179-L188)

#### Aim skill detail

`Aim`'s per-object strain input is a probabilistic blend of three independent evaluators, not one aim formula.
[`Aim.cs#L68-L122`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Aim.cs#L68-L122)

```
snap    = SnapAimEvaluator.EvaluateDifficultyOf(current, includeSliders) * 70.9
agility = AgilityEvaluator.EvaluateDifficultyOf(current)                 * 2.35
flow    = FlowAimEvaluator.EvaluateDifficultyOf(current, includeSliders) * 242.0

combinedSnap = Norm(1.2; snap, agility)                 // agility (rate of velocity change) folds into "snap" side
pSnap = Logistic(-7.27 * ln(flow / combinedSnap))        // symmetric probability: f(x)+f(1/x)=1
pFlow = 1 - pSnap

// CORRECTION (found during implementation debugging, verified against live ppy/osu source —
// see src/difficulty/osu/current/aimEvaluators.ts): the sentence below this block, describing
// "flow/combinedSnap → 0 gives pure snap, → ∞ gives pure flow", is TRANSCRIBED BACKWARDS from
// the actual source intent. The real behavior is a rational-player model: the object's perceived
// difficulty tracks whichever of snap/flow is *smaller* (easier), not the larger one. A literal
// implementation of the prose below (treating a small ratio as "pure snap dominates the blend
// value") inflates Aim difficulty well past real osu! output. Trust the formula line above and
// src/difficulty/osu/current/aimEvaluators.ts's implementation over the prose two lines down.

total = (combinedSnap * pSnap + flow * pFlow) * 1.12     // 1.12 = skill_multiplier_total
total *= 0.985 + max(0, OverallDifficulty)^2 / 4000       // small OD-scaling bonus
```
The probability model treats every object as "snapped" (cursor stops/aims discretely) OR "flowed" (cursor is continuously moving through the object) with a smooth logistic split based on the ratio of the two evaluators' outputs — chosen so `flow/combinedSnap → 0` gives pure snap, `→∞` gives pure flow.
[`Aim.cs#L91-L142`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Aim.cs#L91-L142)

Also: `OsuModTouchDevice` dampens `snapDifficulty` by `^0.89` before recombining (agility left alone — agility is claimed to already represent touch-device difficulty reasonably); `OsuModRelax` scales `combinedSnap *= 0.75`, `flow *= 0.6`; `OsuModMagnetised` scales total difficulty down by `(1 - attractionStrength)`.

**`SnapAimEvaluator`** — discrete/"jump" aiming. Reads (per object, `IncludeSliders` toggles whether slider-follow "lazy" distance is used vs raw jump distance):
- **velocity** = `distance / AdjustedDeltaTime` (extended through a preceding slider's travel distance if applicable)
- **wide-angle bonus**: `Smoothstep(angle; 40°, 140°)`, nerfed if the *previous* object's angle was similarly wide (anti-repetition), scaled by velocity computed with a `time^1.45` exponent instead of linear time, and further reduced if the current/prev/prev-prev objects are nearly collinear ("back and forth through a middle point")
- **acute-angle bonus**: `Smoothstep(angle; 140°, 40°)` (inverse direction — rewards *sharp* angles), only applied when consecutive rhythms are within 1.25× of each other, gated by a BPM-based smootherstep (only kicks in above ~300 BPM 1/2 and > 1 diameter distance) — the larger of the wide/acute bonus (each × its own multiplier, `9.67`/`2.41`) is added to snap difficulty
- **velocity-change bonus**: rewards overlapping/near-stationary jumps whose velocity is changing rapidly between consecutive objects, penalised quadratically for simultaneous rhythm changes
- **wiggle bonus**: small bonus for jumps in `[radius, 3×diameter]` with sharp turn-back angles (`<110°` on both sides) — models "wiggle" patterns
- **slider velocity bonus**: `sliderBonus = TravelDistance/TravelTime` (raised to `^0.75` if `≥1`), × `1.5`, added when current object is a slider and `IncludeSliders`
- **repeated-vector-angle nerf** (`vectorAngleRepetition`): looks back up to 6 same-rhythm-section objects and penalises snap difficulty (down to as low as ~15% via `maximum_repetition_nerf=0.15`) when the *movement vector angle* (`NormalisedVectorAngle`), not just the turning angle, keeps repeating — i.e. genuinely identical spacing patterns are nerfed even if turning angle metrics alone wouldn't catch it
- **small-circle bonus** (`SmallCircleBonus`) and a **high-BPM bonus** `1/(1 - 0.03^(t/1000))` are applied multiplicatively at the end

[`SnapAimEvaluator.cs#L12-L221`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/SnapAimEvaluator.cs#L12-L221)

**`AgilityEvaluator`** — cursor acceleration/velocity-change capacity. Much simpler: `distance = prevTravelDistance + LazyJumpDistance`, capped at `1.2` diameters, scaled `/AdjustedDeltaTime`, times `SmallCircleBonus^1.5` and a high-BPM bonus `1/(1-0.2^(t/1000))`. Intended to isolate "how fast can the cursor change direction/speed" independent of angle geometry.
[`AgilityEvaluator.cs#L12-L44`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/AgilityEvaluator.cs#L12-L44)

**`FlowAimEvaluator`** — continuous/"flow" aiming. Base velocity term similar to Snap, but: uses `sqrt(SmallCircleBonus)` (reduced CS scaling vs snap's linear), penalises rhythm changes up to `+25%`, scales by **angular velocity** (`sin(Δangle/2)·180 / (Δt·0.1)`, softened by `sqrt`) rather than static angle bonuses (consistent low-angular-velocity flow is *easier* than erratic direction changes at the same speed), adds an acute-angle penalty term (`SnapAimEvaluator.CalcAngleAcuteness`), the same velocity-change-overlap bonus as Snap (smaller multiplier `0.52`), an "all three objects overlapping → don't reward" dampener (`overlappedNotesWeight`), and slider velocity added linearly (not as a separate bonus term like Snap). Final value is raised to `^1.45` (flow scales convex with both distance and speed) then attenuated near-zero for sub-radius spacing via `Smootherstep(distance; 0, radius)`.
[`FlowAimEvaluator.cs#L13-L127`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/FlowAimEvaluator.cs#L13-L127)

#### Speed skill detail

`Speed : HarmonicSkill` (`HarmonicScale=20`, `DecayExponent=0.9`). Per-object processing:
```
decay = 0.3 ^ (AdjustedDeltaTime/1000)
currentStrain = currentStrain*decay + SpeedEvaluator.EvaluateDifficultyOf(current) * (1-decay) * 1.16
rhythmMultiplier = RhythmEvaluator.EvaluateDifficultyOf(current)     // ≥ ~1, unbounded above
objectDifficulty = currentStrain * rhythmMultiplier
```
[`Speed.cs#L21-L67`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Speed.cs#L21-L67)

**`SpeedEvaluator`** — raw tap speed + doubletap-cheese nerf:
```
strainTime = AdjustedDeltaTime, capped: strainTime /= clamp((strainTime/HitWindowGreat)/0.93, 0.92, 1)
speedBonus = BPM(strainTime) > 200 ? 0.75 * ((BPMToMs(200) - strainTime)/40)^2 : 0
speedDifficulty = (1+speedBonus) * 1000/strainTime
speedDifficulty *= highBpmBonus(deltaTime) = 1/(1 - 0.3^(t/1000))
speedDifficulty *= (1 - CalculateDoubleTapFeasibility(current, next))   // nerf if the pair is trivially "doubletappable"
```
`CalculateDoubleTapFeasibility` (on `OsuDifficultyHitObject`) estimates, from the ratio of consecutive delta-times, hit-window tightness, and jump distance, how likely a "doubletap" (hitting both notes with the same key in rapid succession without true alternation) would still pass judging — non-overlapping (`≥diameter` apart) or high-precision (small hit window relative to delta) patterns can't be cheesed, so this factor is close to 1 (no nerf) there.
[`SpeedEvaluator.cs#L12-L56`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Speed/SpeedEvaluator.cs#L12-L56), doubletap feasibility at [`OsuDifficultyHitObject.cs#L180-L196`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Preprocessing/OsuDifficultyHitObject.cs#L180-L196)

**`RhythmEvaluator`** — rhythmic complexity multiplier (most involved piece of the calculator; transcribed here at a conceptual level, full branch-by-branch fidelity requires reading the source directly):
- Walks back up to `history_objects_max=32` objects / `history_time_max=5000`ms, grouping consecutive objects with (nearly) equal delta-time into **"islands"** (`Island(delta, count)`), analogous to counting a run of the same subdivision (e.g. a triplet).
- For every point where the local delta-time changes by more than `deltaDifferenceEpsilon = 0.3 × HitWindowGreat`, it computes an `effectiveDifficulty` from the **ratio** of the old/new delta (`getEffectiveDifficulty`, a bell-curve-shaped function of the ratio's fractional part — deltas that are near-exact multiples of each other, e.g. 1/2↔1/4, are punished less than "awkward" ratios), then applies a cascade of situational multipliers: half-weight if changing into/out of a slider (easier because of the relaxed slider hit window), half-weight for "similar polarity" repeated islands (e.g. triplet→triplet-again pattern with matching parity), `0.125×` for a change that echoes one that happened one note ago, `0.65×` if the pattern is accelerating, and a repetition-count based dampener when the *exact same island shape* has already occurred (`min(3/occurrences, (1/occurrences)^power)`), plus the same doubletap-feasibility nerf as `SpeedEvaluator`.
- Single-note islands (`DeltaCount==1`) contribute a flat `0.7 * historicalDecay`; multi-note islands contribute `sqrt(effectiveDifficulty * startDifficulty) * historicalDecay` (geometric mean of the difficulty at the island's start and its transition difficulty).
- `historicalDecay = min(noteDecay, timeDecay)` linearly fades older history's contribution to zero at the 32-object / 5-second horizon.
- Final: `rhythmComplexitySum *= ReverseLerp(currentIslandLength; 22, 3)` (long, still-ongoing consistent islands are discounted), then
  ```
  multiplier = sqrt(4 + rhythmComplexitySum * 0.95) / 2      // range [1, ∞), applied multiplicatively to Speed's EMA strain
  ```
[`RhythmEvaluator.cs#L14-L275`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Speed/RhythmEvaluator.cs#L14-L275)

**Distance-based nerf on speed**: Speed itself has **no explicit distance term** in `SpeedEvaluator`/`RhythmEvaluator` (speed is purely about *timing*, not spacing) — spacing only affects speed indirectly through `CalculateDoubleTapFeasibility`'s `distanceFactor` (closer objects are more "cheesable" via doubletap and thus nerfed more) and through the shared `OsuDifficultyHitObject.LazyJumpDistance`/`MinimumJumpTime` (a slider's travel time can extend `MinimumJumpTime` beyond the raw delta, effectively easing the *rhythm* evaluator's perceived delta for post-slider notes). There is **no separate "high distance nerf"** on Speed of the kind some historical versions had (see Open Questions).

#### Flashlight & Reading skill detail

`Flashlight : StrainSkill`, only instantiated when the FL mod is enabled. `skill_multiplier = 0.058`, `strainDecay(t) = 0.15^(t/1000)` (fastest decay of any osu! skill — very short memory, matching FL's small visible radius).
[`Flashlight.cs#L19-L91`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs#L19-L91)

`FlashlightEvaluator.EvaluateDifficultyOf` looks back up to 10 objects and, for each, accumulates:
```
jumpDistance = |current.position - pastObject.endPosition|
opacityBonus = 1 + 0.4*(1 - OpacityAt(pastObject.startTime, hiddenAlsoActive))   // less-visible-when-current-appears past objects count more
flashlightDifficulty += stackNerf(pastObject) * opacityBonus * scalingFactor * jumpDistance / cumulativeStrainTimeSoFar
```
then squares the total (`^2`), nerfs it by `min(1, jumpDistanceToImmediatePrevious/75)` (near-stacked notes barely register since they're trivially visible within FL's own circle), adds `+20%` if Hidden is also active (no approach circles = harder), nerfs repeated identical angles (`min_angle_multiplier=0.2` floor as `angleRepeatCount→∞`), and adds a slider-memorisation term (`sqrt(max(0, pixelVelocity - 0.5)) × pixelTravelDistance`, halved per repeat).
[`FlashlightEvaluator.cs#L16-L121`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/FlashlightEvaluator.cs#L16-L121)

`Flashlight.DifficultyValue()` does **not** use the classic weighted-sum-of-sorted-peaks — it's a flat sum of section peaks × a short-map-length correction factor (§5.1.2a). `Flashlight.DifficultyToPerformance(d) = 25·d²` (quadratic, not cubic like the other three skills).
[`Flashlight.cs#L78-L90`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs#L78-L90)

`Reading : HarmonicSkill` (decay `0.8^(t/1000)`, slow — models genuine 3-second-window memorisation, `skill_multiplier=2.5`). `ReadingEvaluator` combines three sub-terms via `Norm(1.5; preemptDifficulty, hiddenDifficulty, noteDensityDifficulty)`:
- **preemptDifficulty**: grows as AR preempt time drops below `~500ms` (AR≈9.66), i.e. difficulty of processing high-AR "instant" reads, scaled by velocity and a repeated-angle nerf.
- **hiddenDifficulty** (only if HD active): grows with preempt time (longer invisible duration) and with local object density; has a special extra term for a perfectly-stacked, fully-invisible-when-clickable note pair.
- **noteDensityDifficulty**: exponential in "how many objects are visible/overlapping in the ~3s reading window" (both objects already placed and objects about to appear), soft-capped via `^0.45`.
All three are further scaled by a "constant angle nerf" (repeated/alternating angle patterns are easier to read) and a high-BPM bonus `1/(1-0.8^(t/1000))`.
[`Reading.cs#L18-L70`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Reading.cs#L18-L70), [`ReadingEvaluator.cs#L18-L273`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/ReadingEvaluator.cs#L18-L273)

### 5.1.6 Preprocessing / geometry recap

- **Jump vs flow vs slider distance**: `JumpDistance` (raw) vs `LazyJumpDistance`/`MinimumJumpDistance` (accounts for slider follow-circle leniency) are the two "how far did the cursor have to move" primitives every evaluator picks between via the `IncludeSliders`/`withSliderTravelDistance` flag.
- **Angle**: a single `Angle` value (radians, `[0, π]`) per object, computed once in `OsuDifficultyHitObject`, reused by Snap (wide/acute bonuses), Flow (angular velocity), Reading (constant-angle nerf) and Flashlight (angle-repeat nerf) — each evaluator applies its own `Smoothstep`/`Smootherstep` window over the same raw angle rather than recomputing geometry.

  **CORRECTION (verified against live source during implementation debugging)**: "Flow (angular velocity)" above is imprecise — Flow does NOT use the raw per-object `Angle` value directly as a velocity. It uses the *change* in angle between the current and previous object (`|currentAngle − previousAngle|`) divided by adjusted delta-time, then combines multiplicatively into the running value (`value *= 0.8 + sqrt(angularVelocity/270)`), not additively. Using the raw angle (not its frame-to-frame delta) as "angular velocity" — a literal reading of this bullet — produces a large spurious bonus even for perfectly regular, constant-turn-angle patterns that have zero real angular velocity. See `src/difficulty/osu/current/aimEvaluators.ts` for the corrected implementation.
- **Slider-velocity bonuses**: every skill that cares about sliders (Aim/Snap, Aim/Flow, Speed's rhythm via slider-aware island logic, Flashlight) reads `TravelDistance`/`TravelTime`/`LazyTravelDistance` computed once in `computeSliderCursorPosition`, not per-evaluator.

### 5.1.7 Combining skills into pp (single play, no top-play 0.95ⁿ weighting)

`OsuPerformanceCalculator.CreatePerformanceAttributes` computes 4 component values and combines them with the same generalised norm used for star rating:
```
totalValue = Norm(1.1; aimValue, speedValue, accuracyValue, cognitionValue) * multiplier
```
where `multiplier` starts at `PERFORMANCE_BASE_MULTIPLIER = 1.12`, then:
- `×max(0.90, 1 - 0.02·effectiveMissCount)` if `NoFail` is enabled
- `×(1 - (spinnerCount/totalHits)^0.85)` if `SpinOut` is enabled

[`OsuPerformanceCalculator.cs#L134-L180`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L134-L180)

**`cognitionValue` (Flashlight + Reading merge)**:
```
SumCognitionDifficulty(reading, flashlight):
    if reading <= 0:    return flashlight
    if flashlight <= 0: return reading
    return Norm(1.1; reading, flashlight * clamp(flashlight/reading, 0.25, 1.0))
```
i.e. Flashlight's pp contribution is discounted (down to 25% of its raw value) whenever Reading difficulty is much larger — the two skills overlap conceptually (both measure "cognitive"/visual difficulty) so they aren't simply additive.
[`OsuDifficultyCalculator.cs#L126-L136`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L126-L136)

**Aim pp**:
```
aimDifficulty = AimDifficulty (the rating from §5.1.3)
if SliderCount>0 and AimDifficultSliderCount>0:
    estimateBadSliders = clamp(droppedSliderEndsAndTicks, 0, AimDifficultSliderCount)   // classic scores estimate this from combo loss instead
    sliderNerf = (1-SliderFactor) * (1 - estimateBadSliders/AimDifficultSliderCount)^3 + SliderFactor
    aimDifficulty *= sliderNerf
aimValue = 4 * aimDifficulty^3
aimValue *= lengthBonus = 0.95 + 0.35·min(1, totalHits/2000) + (totalHits>2000 ? 0.5·log10(totalHits/2000) : 0)
if misses: aimValue *= missPenalty(effectiveMissCount + aimEstimatedSliderBreaks, AimDifficultStrainCount)
[Blinds / Traceable mod bonuses]
aimValue *= accuracy                              // LINEAR accuracy scaling
```
`Autopilot` → aim pp is forced to `0`.
[`OsuPerformanceCalculator.cs#L183-L235`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L183-L235)

**Speed pp**:
```
speedValue = 4 * SpeedDifficulty^3
if misses: speedValue *= missPenalty(effectiveMissCount + speedEstimatedSliderBreaks, SpeedDifficultStrainCount)
speedValue *= speedHighDeviationMultiplier          // below
effectiveHitWindow = 20 * (4 / SpeedDifficulty)^0.35      // higher speed SR → tighter "effective OD" window
effectiveAccuracy  = erf(effectiveHitWindow / speedDeviation)
speedValue *= effectiveAccuracy^2
```
`Relax` (or an unmeasurable deviation) → speed pp is `0`.
[`OsuPerformanceCalculator.cs#L237-L271`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L237-L271)

**Accuracy pp**:
```
relevantObjects = HitCircleCount + (SliderCount if using non-classic slider accuracy or ScoreV2)
betterAccuracyPercentage = ((countGreat - max(totalHits-relevantObjects,0))*6 + countOk*2 + countMeh) / (relevantObjects*6)
accuracyValue = 1.52163^OD * betterAccuracyPercentage^24 * 2.83
accuracyValue *= relevantObjects<1000 ? (relevantObjects/1000)^0.3 : (relevantObjects/1000)^0.1
[Blinds ×1.14 / Traceable AR-based bonus]
```
`Relax` → accuracy pp is `0`. Note the extreme `^24` exponent on accuracy percentage — this pp component is near-zero unless accuracy is very close to 100%.
[`OsuPerformanceCalculator.cs#L273-L312`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L273-L312)

**Reading & Flashlight pp**:
```
readingValue = 4 * ReadingDifficulty^3
if misses: readingValue *= missPenalty(effectiveMissCount + aimEstimatedSliderBreaks, ReadingDifficultNoteCount)
readingValue *= accuracy^3                            // HARSH cubic accuracy scaling

flashlightValue = 25 * FlashlightDifficulty^2          // only if FL mod active, else 0
if misses: flashlightValue *= 0.97 * (1 - (effectiveMissCount/totalHits)^0.775)^(effectiveMissCount^0.875)
flashlightValue *= comboScalingFactor = min((scoreMaxCombo/MaxCombo)^0.8, 1)
flashlightValue *= 0.5 + accuracy/2                    // mild linear accuracy scaling

cognitionValue = SumCognitionDifficulty(readingValue, flashlightValue)   // feeds into totalValue above
```
[`OsuPerformanceCalculator.cs#L314-L344`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L314-L344)

**Shared inputs**:

*Miss penalty* (used by aim/speed/reading, different `difficultStrainCount` per skill):
```
missPenalty(missCount, difficultStrainCount) = 0.93 / (missCount/(4·ln(max(1,difficultStrainCount))) + 1)
```
[`OsuPerformanceCalculator.cs#L539`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L539)

*`effectiveMissCount`*: `max(countMiss, estimate)`, clamped to `[0, totalHits]`. The estimate is either:
- **combo-based** (default): derived from how far `scoreMaxCombo` fell short of `MaxCombo` relative to an assumed "safe" slider-end-drop allowance — different formulas for classic vs modern (ScoreV2/lazer) slider-accuracy scoring, or
- **score-based** (delegated to `OsuLegacyScoreMissCalculator`, only used for classic scores with a legacy total score available — see Open Questions).
`Relax` further inflates `effectiveMissCount` by an OD-scaled fraction of Ok/Meh judgements (models Relax's lack of a true miss state).
[`OsuPerformanceCalculator.cs#L108-L152`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L108-L152), combo-based details at [`#L346-L392`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L346-L392)

*Tap deviation* (`calculateDeviation`, feeds Speed pp): treats hit-error as approximately normal, estimates σ ("deviation", ≈ classic "unstable rate"/10) from the proportion of Greats vs Oks using a one-sided 99% Wilson-score lower bound on that proportion, inverted through the normal-distribution hit window, with a variance correction for Mehs (assumed uniformly distributed) and a truncated-normal correction near the Ok-window boundary.
[`OsuPerformanceCalculator.cs#L442-L484`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L442-L484)

*Speed high-deviation nerf*: compresses (logarithmically) any speed pp value beyond an SR/deviation-derived cutoff — models "this player's raw speed rating implies tapping precision their actual UR doesn't support, so some of it must be luck/cheese" — with a lerp back to the raw (un-nerfed) value for very tight deviations (`≤22 UR-equivalent`).
[`OsuPerformanceCalculator.cs#L488-L510`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L488-L510)

*Estimated slider breaks* (`aimEstimatedSliderBreaks`/`speedEstimatedSliderBreaks`, classic scores only): distributes the miss-count estimate between "true misses" and "slider breaks that show up as Ok/Meh" using each skill's `TopWeightedSliderFactor` attribute and a logistic function of how much combo was lost.
[`OsuPerformanceCalculator.cs#L394-L412`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L394-L412)

### 5.1.8 Final single-play pp

```
pp = Norm(1.1; aimValue, speedValue, accuracyValue, cognitionValue) * multiplier
```
This `pp` (= `totalValue`, stored as `OsuPerformanceAttributes.Total`) is the value a reimplementation should reproduce per-score. The top-plays `Σ p·0.95^(n-1)` weighting (osu-wiki, [`Performance_points/en.md`](https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Performance_points/en.md)) is a separate, account-level aggregation step applied *after* this and is not detailed further in this document.

### 5.1.9 Fields not fully detailed (lower priority / out of core-formula scope)

- `OsuLegacyScoreSimulator.cs` / `OsuLegacyScoreMissCalculator.cs` / `Utils/LegacyScoreUtils.cs` — feed `NestedScorePerObject`, `LegacyScoreBaseMultiplier`, `MaximumLegacyComboScore` into `OsuDifficultyAttributes` and back `scoreBasedEstimatedMissCount` for classic (stable-era) scores; not required for computing SR or lazer-native-score pp (see Open Questions: full internal formulas not read in full, only skimmed via call sites).
- `OsuModBlinds`/`OsuModTraceable`/`OsuModDeflate`/`OsuModMagnetised` bonus terms are transcribed inline above where they modify core formulas but their own definitions (e.g. exact Blinds visual mechanic) were not fetched.
- `CalculateAllLegacyCombinations` / mod-combination enumeration machinery in base `DifficultyCalculator.cs` (lines 150-263) is engine plumbing for precomputing all legacy mod combos server-side; irrelevant to a single (beatmap, mods, score) reimplementation.

### 5.1.10 Suggested reimplementation order

1. Port `OsuDifficultyHitObject` geometry (§5.1.1) — everything downstream depends on it being bit-for-bit right (angles, lazy distances, slider cursor walk).
2. Port `DiffUtils` helpers (§5.0) verbatim (`Norm`, `Logistic`, `Smoothstep`/`Smootherstep`, `Erf`/`ErfInv`, `Pow`) — many skills depend on exact behavior of these, especially `Erf`/`ErfInv`'s Abramowitz–Stegun approximation which will not match a "more correct" erf implementation bit-for-bit.
3. Port the three strain-accumulation base patterns (§5.1.2 a/b/c) as generic, reusable pieces — do not hand-roll per skill.
4. Port evaluators bottom-up: `SnapAimEvaluator`/`AgilityEvaluator`/`FlowAimEvaluator` → `Aim`; `SpeedEvaluator`/`RhythmEvaluator` → `Speed`; `ReadingEvaluator` → `Reading`; `FlashlightEvaluator` → `Flashlight`.
5. Port `OsuDifficultyCalculator`'s rating/star-rating combination (§5.1.3–5.1.4) and `OsuPerformanceCalculator`'s pp combination (§5.1.7) last, since both are thin glue over the skills above — but note they reuse each other's `DifficultyToPerformance`-shaped functions, so keep those as shared, named constants rather than inlining `4*x^3`/`25*x^2` in multiple places.

---

## 5.2 osu!taiko

**Source pin**: same commit as above. `TaikoDifficultyCalculator.Version = 20260706` — this snapshot is notably **more recent than most public documentation**; taiko received a deviation/logistic-based rework (new `Reading` skill, evaluator-class refactor) in mid-2026. Treat this section as "current master as of 2026-07-19," not the long-stable algorithm documented in older wikis/blog posts.

Files (all under `osu.Game.Rulesets.Taiko/Difficulty/`):
- Calculator: [TaikoDifficultyCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs)
- Attributes: [TaikoDifficultyAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyAttributes.cs)
- Skills: [Skills/Rhythm.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Rhythm.cs), [Skills/Reading.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Reading.cs), [Skills/Colour.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Colour.cs), [Skills/Stamina.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Stamina.cs)
- Evaluators: [Evaluators/RhythmEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/RhythmEvaluator.cs), [Evaluators/ReadingEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ReadingEvaluator.cs), [Evaluators/ColourEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ColourEvaluator.cs), [Evaluators/StaminaEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/StaminaEvaluator.cs)
- Performance: [TaikoPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs), [TaikoPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceAttributes.cs)

### 5.2.1 Overview: taiko is 5 skills, not 3

Older documentation describes taiko as "Rhythm/Colour/Stamina" (3 skills) — this snapshot computes **five** `Skill` instances (`CreateSkills`, [L43-56](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs#L48-L55)):

1. **Rhythm** — irregular-interval / off-snap difficulty.
2. **Reading** — new skill; models how hard it is to *read* upcoming notes based on effective scroll speed (slider-velocity-driven "effective BPM"), independent of hitting them.
3. **Colour** — don-kat (red/blue) alternation pattern difficulty.
4. **Stamina** (`singleColourStamina = false`) — raw finger-alternation speed/stamina, with a bonus for long same-colour ("mono") streaks.
5. **Stamina** (`singleColourStamina = true`) — the *same* stamina evaluator but isolated to mono (single-colour) streams, used only to derive a "how much of your stamina difficulty is single-colour spam" factor; it does not directly enter star rating.

All five are `StrainSkill`/`StrainDecaySkill` subclasses: they walk hit objects in order, maintain a decaying `currentStrain` (`strain *= base^(Δt/1000)`, then add the new object's evaluated difficulty), bucket strains into 400 ms sections, and keep the section peaks. The general peak-combination pattern (shared with every ruleset, see [StrainSkill.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainSkill.cs#L120-L138)) is: sort all non-zero section peaks descending, sum with weight `0.9^rank` (`DecayWeight`). Taiko overrides none of `DecayWeight`/`SectionLength`, so it uses the 400 ms / 0.9 defaults.

Per-skill decay bases and multipliers ([Skills/*.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/)):

| Skill | StrainDecayBase | SkillMultiplier | notes |
|---|---|---|---|
| Rhythm | 0.4 | 1.0 | difficulty additionally gated by a logistic function of "stamina difficulty minus 0.5" — long slow rhythm changes not embedded in a fast stream are suppressed ([Rhythm.cs L25-34](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Rhythm.cs#L25-L34)) |
| Reading | 0.4 | 1.0 | strain additionally attenuated by a logistic of "how deep into a mono streak" the note is (index within `MonoStreak`) before decay is applied ([Reading.cs L29-46](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Reading.cs#L29-L46)) |
| Colour | 0.8 (slow decay — only first note of each "encoding class" carries value) | 0.12 | |
| Stamina ×2 | n/a — implements `StrainSkill` directly (not `StrainDecaySkill`), decay 0.4 computed manually via `Pow(0.4, Δt/1000)` | 1.1 baked into evaluator call | mono-colour variant applies an extra logistic damping once mono-streak index > 10, to avoid over-crediting converts that are just one long same-colour stream ([Stamina.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Stamina.cs#L39-L67)) |

### 5.2.2 Evaluators (per-object difficulty, own-words)

- **RhythmEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/RhythmEvaluator.cs)): difficulty is driven by the *ratio* between consecutive note-interval groupings (`ratioDifficulty`), which rewards ratios far from simple fractions (1/2, 1/3, ...) using a sum of `cos(denominator·π·ratio)^4` penalty terms across denominators 1-8, plus a small bonus for near-1 ratios (bell curve) with an even smaller penalty right at ratio≈1 (a second, narrower bell curve subtracted). This is then scaled by: (a) a "repeated interval" penalty when the last 3-4 intervals are too similar to each other (mapper reusing the same offbeat pattern isn't hard to keep reading), (b) a duration-vs-hit-window logistic that suppresses patterns short enough to be read/hit within one hit window, and (c) a "long gap" penalty for 1/4+1/6-with-1/2-gap style patterns that were found to over-reward. `SameRhythmGroupedHitObjects` (interval-based grouping) and `SamePatternsGroupedHitObjects` (higher-level grouping) each contribute, and the evaluator takes the max of the two contributions.
- **ReadingEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ReadingEvaluator.cs)): purely a function of the object's *EffectiveBPM* (scroll-speed-adjusted BPM, i.e. how fast the note visually approaches, which is affected by slider-velocity multipliers, not just the underlying song BPM) and *object density* (how much the actual delta-time deviates from the "expected" 1/4-note spacing at that effective BPM). Two logistic bumps are summed: a "mid velocity" bump centered at EffectiveBPM≈420, and a "high velocity" bump centered at EffectiveBPM≈560 (600 dampened when object density is high, since dense fast patterns are visually easier to read than sparse fast patterns).
  > **CORRECTION** (found during a taiko-magnitude audit, verified against live ppy/osu source — see `src/difficulty/taiko/current.ts`'s `evaluateReading`): the parenthetical above is wrong on both the number and the direction. The real high-velocity centre is `560 + 8*densityPenalty` — it starts at **560** (matching `VelocityRange(480,640).Center`) and *increases slightly* toward 568 as density rises, not "600 dampened toward 560". The actual density-driven dampening is a separate multiplicative term the doc omits entirely: `highVelocityDifficulty *= (1 - 0.33*densityPenalty)`. Also, "expected 1/4-note spacing" is a loose paraphrase — the real constant is `expectedDeltaTime = 21000.0 / EffectiveBPM`, not the literal music-theory `60000/EffectiveBPM/4 = 15000/EffectiveBPM` a reader would derive from that phrase.
- **ColourEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ColourEvaluator.cs)): only the *first* object of each of three nested pattern groupings scores anything — `MonoStreak` (a run of same-colour notes) → `AlternatingMonoPattern` (a run of alternating mono streaks, e.g. d-d-k-k-d-d) → `RepeatingHitPattern` (repeats of an alternating pattern). Each level's difficulty is a logistic function of "how many repeats deep" we are (more repeats of the *same* structure = easier, i.e. less difficulty, following an S-curve centered near index 2), nested multiplicatively bottom-up, and finally scaled by a `consistentRatioPenalty` that discounts colour difficulty when the surrounding rhythmic ratios have stayed consistent (predictable) over recent objects.
  > **CORRECTION** (same audit, verified against source — see `evaluateColourDifficulty`/`repeatingPatternFactor` in `src/difficulty/taiko/current.ts`): "nested multiplicatively bottom-up" describes how each level's *own* value is built (mono = monoLogistic × altValue × 0.5, undocumented `×0.5` included; alt = altLogistic × repeatingValue) but not how the three levels combine into the final per-object difficulty — real `EvaluateDifficultyOf` **adds** the three levels' values (each only when the current object starts that level's grouping), it does not chain them into one product. Separately, "S-curve centered near index 2" is only true for the `MonoStreak`/`AlternatingMonoPattern` levels (`Logistic(exponent: e·index − 2e)`, decaying toward 0 as repeats increase — a *closer-to-a-fraction*-of-e steepness than the doc's vague description suggests). `RepeatingHitPattern`'s own formula, `evaluateRepeatingHitPatternsDifficulty = 2·(1 − Logistic(exponent: e·interval − 2e))`, is the **opposite** shape — it *increases* toward 2 as its input (`RepetitionInterval`, not a repeat-depth index) grows, since a pattern *shape* that hasn't recurred in a while is more novel/harder, not easier. Applying the mono/alt S-curve's direction to the repeating level (as an earlier implementation pass did, by reusing the same helper for all three) inverts this level's contribution.
- **StaminaEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/StaminaEvaluator.cs)): models physical finger stamina by looking at the interval since the *same finger* last had to hit (i.e., the previous same-colour note, "PreviousMono"), converting interval → `20/interval` "speed bonus" (with a floor of 1 ms to avoid div-by-0), plus half that bonus again against the immediately-previous note regardless of colour. A base strain of 0.5 is always added. `availableFingersFor()` grants 2 "fingers" (i.e. treats consecutive same-colour taps within 300ms of a colour change as using alternating fingers, lowering difficulty) vs. 8 "fingers" (effectively unlimited/no special handling) otherwise — this encodes "you can alternate fingers on the same drum face if you're not about to switch colours."

### 5.2.3 Combining the 4 star-rating skills (Rhythm, Reading, Colour, Stamina — NOT mono-stamina)

From [TaikoDifficultyCalculator.CreateDifficultyAttributes](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs#L98-L153) and `combinedDifficultyValue`/`combinePeaks` ([L162-233](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs#L162-L233)):

1. Skill multipliers (constants, [L24-28](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs#L24-L28)): `difficulty_multiplier = 0.084375`, and each skill gets `x * difficulty_multiplier` where x = rhythm 0.770, reading 0.100, colour 0.375, stamina 0.445.
2. A `patternMultiplier = (staminaSkill * colourSkill)^0.10` is computed once from the *overall* stamina/colour `DifficultyValue()`s — because taiko has no true "pattern" skill that looks at colour+stamina interaction jointly, this softly couples rhythm's contribution to how hard the colour/stamina pattern already is.
3. A `strainLengthBonus = 1 + 0.15 * ReverseLerp(staminaDifficultStrains, 1000, 1555)` rewards maps with many "difficult" stamina strains (`CountTopWeightedStrains`, a weighted count of how many strains are close to the top strain — see [StrainSkill.cs L69-81](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainSkill.cs#L69-L81)).
4. Per 400ms section, the four skills' peak strains are individually scaled (rhythm by `rhythm_skill_multiplier * patternMultiplier`; reading by its multiplier; colour by its multiplier (zeroed entirely under the Relax mod — no colour difficulty in relax); stamina by `stamina_skill_multiplier * strainLengthBonus`, additionally divided by 1.5 if the map is a convert or Relax is active, modeling "more fingers available"), then combined via a nested **p-norm**: `Norm(2, Norm(1.5, colourPeak, staminaPeak), rhythmPeak, readingPeak)` — i.e. colour and stamina are first merged with a 1.5-norm (softer-than-Euclidean; big values in either dominate less abruptly than pure max, more than a plain sum would), and *that* combined "mechanical" peak is merged with rhythm and reading via a 2-norm (Euclidean).
5. The list of per-section combined peaks (zero-peaks dropped) is sorted descending and summed with weight `0.9^rank` → `combinedRating`.
6. `combinedRating * 1.4` is passed through a log rescale: `starRating = 10.43 * ln(sr/8 + 1)` ([`rescale`, L239-245](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs#L239-L245)).
7. The four *un-combined* `DifficultyValue()`s (each skill's own weighted peak sum, times its multiplier) are summed and used only as a **proportionality basis** to split the final `starRating` back out into `RhythmDifficulty`/`ReadingDifficulty`/`ColourDifficulty`/`StaminaDifficulty` attributes (`skillRating = starRating / Σskills`; each stored difficulty = `skillSum_i * skillRating`). These stored per-skill difficulties do **not** independently reconstruct star rating via any simple formula — they're star rating apportioned by each skill's relative weight, used for the pp calculator's `rhythmFactor` gate and for display, not the actual difficulty math (which lives in step 4's p-norm combine over strain *peaks*, not the final `DifficultyValue()`s).
8. A separate **ConsistencyFactor** is computed from *per-object* difficulties (not strain peaks): combine all 4 skills' per-object difficulty arrays the same way peaks are combined, take the top-5%-average object difficulty, and `consistencyFactor = Σ(all object difficulties) / (topAverage * count)`. This measures "what fraction of the hardest-possible-map difficulty is actually present throughout," and feeds directly into the pp calculator as a per-map "total difficult hits" scalar (see below) — essentially a length/density bonus normalized by how consistently hard the map is, rather than raw object count.
9. `MonoStaminaFactor = (monoStaminaSkill / staminaSkill)^5` (0 if staminaSkill is 0) — how much of stamina difficulty comes from long single-colour spam; used later in pp as an accuracy-scaling exponent.

### 5.2.4 Taiko pp formula

[TaikoPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs) — taiko pp is **deviation-based** (estimates the player's hit-timing standard deviation from their accuracy, not raw 300/100/miss counts plugged into ad-hoc formulas), consistent with the modern osu!std/taiko pp direction. `Total = Difficulty + Accuracy` (no combo component in taiko pp).

**Step 1 — estimate unstable rate (UR).** `computeDeviationUpperBound(accuracy)` ([L175-189](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L175-L189)) treats "great" hits as Bernoulli trials, computes a 99%-confidence Wilson-score lower bound `pLowerBound` on the true great-hit probability, then inverts the normal CDF (`greatHitWindow / (√2 · erf⁻¹(pLowerBound))`) to get an upper-bound deviation estimate; `estimatedUnstableRate = deviation * 10`. This makes SS scores with the same settings always reproduce the same UR (deterministic upper bound, not sample stdev of actual hit offsets, since lazer's PP calc doesn't have access to replay data at this layer).

**Step 2 — Difficulty component** (`computeDifficultyValue`, [L80-143](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L80-L143)):
- `totalDifficultHits = totalHits * ConsistencyFactor` (from §5.2.3 step 8) — a "how many hits actually mattered" scalar used throughout for length bonuses/penalties instead of raw note count.
- A **rhythm penalty**: compares the player's estimated UR against two UR reference points — the UR that would result from a perfect (100% great) score, and the UR corresponding to ~90% in-game accuracy (0.8 great-rate) — via a logistic curve, gated by `rhythmFactor = ReverseLerp(RhythmDifficulty/StarRating, 0.15, 0.4)` (maps where rhythm is a small fraction of total difficulty get little/no rhythm penalty). This penalizes players who "brute force" a rhythmically hard map by just mashing at a flat tempo rather than actually reading the rhythm changes.
- `baseDifficulty = 5*max(1, StarRating*rhythmPenalty/0.110) - 4`, then `difficultyValue = min(baseDifficulty^3/69052.51, baseDifficulty^2.25/1250)` — the classic dual-exponent-curve-take-the-min shape used across osu! rulesets' pp formulas, extended here with an extra `*(1 + 0.10*max(0, SR-10))` super-linear bump for very high SR maps.
- Length bonus `1 + 0.25 * totalDifficultHits/(totalDifficultHits+4000)`.
- Miss penalty `(0.97 + 0.03*totalDifficultHits/(totalDifficultHits+1500)) ^ countMiss` — misses hurt more on maps with fewer "difficult hits."
- Mod bonuses: Hidden (+10% base, halved to +2.5% for converts, further ×0.2 on non-classic scores since lazer's wider HD playfield makes reading easier, ×0.5 extra under Easy+Hidden classic); Flashlight scales inversely with `MonoStaminaFactor` and length.
- Final multiplicative gate: `erf(monoAccScalingShift / (√2·UR))^(2+MonoStaminaFactor)` where `monoAccScalingShift = 500 - 300*MonoStaminaFactor` — an accuracy-vs-error-function penalty that's harsher (higher exponent, tighter shift) the more the map is dominated by mono-colour speed, since a specific low deviation matters much more for pure-speed mono maps than for varied patterns.
- Overall `Difficulty *= 1.08` at the call site ([L68](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L68)).

**Step 3 — Accuracy component** (`computeAccuracyValue`, [L145-168](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L145-L168)):
- Base `470 * 0.9885^UR`, scaled up further for high-SR maps: `*(1 + (50/UR)^2 * SR^2.8/600)`.
- Hidden (non-convert) ×1.075; length bonus `1 + 0.3*totalDifficultHits/(totalDifficultHits+4000)`; an extra HD+FL memory-length bonus `max(1, 1.05 * min(1.15, (totalHits/1500)^0.3))` for non-convert HD+FL scores.
- Overall `Accuracy *= 1.1` at the call site ([L69](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L69)).

`EstimatedUnstableRate` is also exposed directly as a display attribute ([TaikoPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceAttributes.cs)).

---

## 5.3 osu!catch

**Source pin**: same commit. `CatchDifficultyCalculator.Version = 20260706`.

Files (all under `osu.Game.Rulesets.Catch/Difficulty/`):
- Calculator: [CatchDifficultyCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs)
- Attributes: [CatchDifficultyAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyAttributes.cs)
- Skill: [Skills/Movement.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Skills/Movement.cs)
- Evaluator: [Evaluators/MovementEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Evaluators/MovementEvaluator.cs)
- Performance: [CatchPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceCalculator.cs), [CatchPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceAttributes.cs)

### 5.3.1 The single skill: Movement (catcher positioning)

Catch has exactly **one** difficulty skill, `Movement`, a `StrainDecaySkill` with `SkillMultiplier = 1`, `StrainDecayBase = 0.2` (fast decay — catch difficulty is driven by very local, moment-to-moment catcher repositioning, not sustained holds), `DecayWeight = 0.94` (peaks decay slower across sections than the 0.9 default — catch rewards sustained difficulty more), and `SectionLength = 750` ms (vs. the 400 ms default elsewhere) ([Movement.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Skills/Movement.cs)).

**Preprocessing note** (exact catcher-width/hyperdash geometry formulas not fully re-derived here — see Open Questions): hit objects are converted into `CatchDifficultyHitObject`s carrying a precomputed `DistanceMoved` (horizontal catcher travel needed, in a normalized unit where catcher half-width ≈ `NORMALIZED_HALF_CATCHER_WIDTH`), `ExactDistanceMoved` (undamped raw distance), `StrainTime`, and hyperdash proximity info (`LastObject.DistanceToHyperDash`, `LastObject.HyperDash`). Catcher width itself is computed from Circle Size in `CreateDifficultyHitObjects` ([CatchDifficultyCalculator.cs L56-59](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs#L56-L59)): base catch width from CS, then further shrunk by `1 - max(0, CS-5.5)*0.0625` above CS 5.5 to simulate imperfect real-world catching. Only fruits/hold-note ticks that count toward combo are considered (Bananas and TinyDroplets are skipped, [L64-66](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs#L64-L66)).

**MovementEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Evaluators/MovementEvaluator.cs)), own-words:
- Core term: `distanceAddition = |DistanceMoved|^1.3 / 510`, normalized by `weightedStrainTime = StrainTime + 13 + 3/clockRate` (a small constant offset that keeps very-close-together objects from producing near-infinite strain, plus a clock-rate-aware term since catcher movement speed itself is rate-scaled, not just note timing).
- **Direction-change bonus**: when the current movement's sign flips relative to the previous movement, adds `21 / √(prevStrainTime+16) * bonusFactor * antiflowFactor * max(1 - (weightedStrainTime/1000)^3, 0)`, where `bonusFactor = min(50,|dist|)/50` and `antiflowFactor = max(min(70,|prevDist|)/70, 0.38)` — rewards sharp zig-zags, more so for larger movements, dampened to zero once movements get slow (>~1000ms apart, i.e. not really "twitchy").
- **Base streams bonus**: `+= 12.5 * min(|dist|, 2·halfCatcherWidth) / (6·halfCatcherWidth) / √weightedStrainTime` — gives baseline credit to any nonzero movement, capped by catcher width, so that fast same-direction streams still register difficulty.
- **Linear spacing nerf**: walks back up to 10 previous objects; as long as consecutive movements keep the same direction and near-identical spacing-per-time (within 5% relative difference), a streak counter increments; the whole `distanceAddition` is then multiplied by `0.7^streakLength` — repetitive, perfectly-even streams are easier than the raw distance math would suggest and are discounted.
- **Edge-dash bonus**: if the object sits within 20 (osu!px, normalized) of a hyperdash trigger but isn't itself a hyperdash, add up to +5.7 bonus scaled by proximity and by `min(StrainTime·clockRate, 265)/265)^1.5` (edge dashes are harder to execute the faster they must be done, capped at 265ms).
- **"Buzz slider" cancellation**: detects a specific degenerate case — three consecutive objects at identical `StrainTime` whose `ExactDistanceMoved` perfectly alternates sign within one catcher width (a back-and-forth "buzz" that isn't really extra difficulty after the first oscillation) — and zeroes `distanceAddition` for the repeat.
- Returns `distanceAddition / weightedStrainTime` as the final per-object strain contribution.

### 5.3.2 Combining into star rating

[CatchDifficultyCalculator.CreateDifficultyAttributes](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs#L33-L46) — with only one skill, there's no cross-skill combination step. Star rating is simply:

```
starRating = sqrt(Movement.DifficultyValue()) * 4.59
```

where `Movement.DifficultyValue()` is the standard `StrainSkill` weighted-peak-sum (catch's 750ms sections and 0.94 decay weight).

### 5.3.3 Catch pp formula

[CatchPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceCalculator.cs) — this is the long-stable "classic" catch pp formula (no deviation/UR modeling here, unlike taiko/osu!std), still driven by raw hit-judgement counts and combo:

```
value = (5 * max(1, StarRating/0.0049) - 4)^2 / 100000

numTotalHits = countMiss + count100 + count300          // combo-relevant hits (LargeTickHit/Great)
lengthBonus  = 0.95 + 0.3*min(1, numTotalHits/2500)
             + (numTotalHits>2500 ? log10(numTotalHits/2500)*0.475 : 0)
value *= lengthBonus

value *= 0.97 ^ countMiss

if MaxCombo > 0:
    value *= min( (scoreMaxCombo^0.35) / (MaxCombo^0.35), 1 )   // combo scaling

// AR bonus, derived from the SAME preempt-range formula as osu!std:
preempt = DifficultyRange(AR, 1800, 1200, 450) / clockRate
approachRate = preempt>1200 ? -(preempt-1800)/120 : -(preempt-1200)/150 + 5
approachRateFactor = 1
  + (approachRate>9  ?  0.1  * (approachRate-9)  : 0)
  + (approachRate>10 ?  0.1  * (approachRate-10) : 0)     // stacks with the >9 term
  + (approachRate<8  ?  0.025* (8-approachRate)  : 0)
value *= approachRateFactor

if Hidden mod:
    value *= approachRate<=10 ? 1.05 + 0.075*(10-approachRate) : 1.01 + 0.04*(11 - min(11, approachRate))

if Flashlight mod:
    value *= 1.35 * lengthBonus

value *= accuracy^5.5          // accuracy = (count50+count100+count300) / totalHits, clamped [0,1]

if NoFail mod:
    value *= max(0.90, 1 - 0.02*countMiss)

Total = value
```

(No separate Aim/Accuracy/Difficulty breakdown is stored — `CatchPerformanceAttributes` only exposes `Total`, per [CatchPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceAttributes.cs).) Note catch's judgement naming is osu!std-legacy-derived: `count300`=Great, `count100`=LargeTickHit (a "droplet"/fruit-body tick), `count50`=SmallTickHit, `countKatu`=SmallTickMiss, `countMiss`=Miss+LargeTickMiss combined ([source comments, L34-38](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceCalculator.cs#L34-L38)).

`CatchDifficultyAttributes` stores star rating under the legacy database attribute id `ATTRIB_ID_AIM` (a TODO comment in-source acknowledges this naming is wrong/historical: "osu!catch should not output star rating in the 'aim' attribute", [CatchDifficultyAttributes.cs L17-18](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyAttributes.cs#L17-L18)).

---

## 5.4 osu!mania

**Source pin**: same commit. `ManiaDifficultyCalculator.Version = 20241007` — unmodified since Oct 2024, much older than taiko/catch's July 2026 rework. Matches the well-known, long-stable "SR-to-pp curve" formula.

Files (all under `osu.Game.Rulesets.Mania/Difficulty/`):
- Calculator: [ManiaDifficultyCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyCalculator.cs)
- Attributes: [ManiaDifficultyAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyAttributes.cs)
- Skill: [Skills/Strain.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs)
- Evaluators: [Evaluators/IndividualStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/IndividualStrainEvaluator.cs), [Evaluators/OverallStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/OverallStrainEvaluator.cs)
- Performance: [ManiaPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceCalculator.cs), [ManiaPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceAttributes.cs)

### 5.4.1 The single skill: Strain (per-column density + cross-column overlap)

Mania also has exactly **one** difficulty skill, `Strain` ([Skills/Strain.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs)), but internally it tracks **two parallel strain quantities** that are combined per-object:

- `individualStrains[column]` — one decaying strain accumulator *per column*, decay base `0.125` (very fast decay — resets almost every note; effectively "how hard was the most recent hit in this specific column"), incremented by `IndividualStrainEvaluator.EvaluateDifficultyOf` = a flat `2.0`, multiplied by `1.25` if this note starts and ends strictly inside another still-held hold note in a *different* column (jack/chord-under-hold bonus) — see [IndividualStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/IndividualStrainEvaluator.cs). Chords (`DeltaTime <= 1`) take the max of simultaneous columns' strains rather than double counting.
- `overallStrain` — one decaying strain shared across the whole chart, decay base `0.30`, incremented by `OverallStrainEvaluator.EvaluateDifficultyOf` = base `1.0`, ×`1.25` if a still-held earlier hold note overlaps this note's body (same "something else is being held" bonus as above but for the *global* track rather than per-column), plus a `holdAddition` term when this note's own end overlaps a previous hold's end: a logistic function of "how close in time is the *closest* competing release," `Logistic(closestEndTime, multiplier=0.27, midpointOffset=30)` — releasing multiple holds near-simultaneously is almost as easy as releasing one, but releases spaced apart by ≳30ms are increasingly independently difficult. See [OverallStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/OverallStrainEvaluator.cs).

Per-object strain returned to the base `StrainDecaySkill` machinery is `highestIndividualStrain + overallStrain − CurrentStrain` ([Strain.cs L48](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs#L48)) — because `StrainDecaySkill.StrainValueAt` already re-adds `CurrentStrain` on top of whatever `StrainValueOf` returns, subtracting it here is a trick to make the *effective* recorded strain equal to `highestIndividualStrain + overallStrain` exactly, i.e. Strain is really "peak single-column difficulty right now, plus a track-wide chord/density term," not a naive sum across all columns (which would make higher key-count charts trivially harder). `Strain` itself uses `StrainDecayBase = 1` (no additional top-level decay — all decay is handled by the two inner accumulators) and `SkillMultiplier = 1`.

Star rating combination uses the standard `StrainSkill` peak/weighted-sum pattern (400ms default sections, 0.9 default decay weight — mania overrides neither) — no other skills to combine with, so:

```
starRating = Strain.DifficultyValue() * 0.018     // difficulty_multiplier, ManiaDifficultyCalculator.cs L28
```

`MaxCombo` for mania sums `1` per regular note plus `1 + floor((EndTime-StartTime)/100)` per hold note (hold-note tick combo, [ManiaDifficultyCalculator.cs L58-64](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyCalculator.cs#L58-L64)) but note this max-combo figure is **not used** by `ManiaPerformanceCalculator` at all (see below) — mania pp has no combo scaling term.

### 5.4.2 Mania pp formula — accuracy/SR-driven, no combo or per-skill terms

[ManiaPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceCalculator.cs) — mania pp is a star-rating-to-pp curve gated by a custom (score-independent-of-window) accuracy figure, with a small length bonus and flat mod multipliers. Full formula:

```
customAccuracy = (countPerfect*320 + countGreat*300 + countGood*200 + countOk*100 + countMeh*50)
                  / (totalHits * 320)                       // clamped to [0,1]

difficultyValue = 8.0 * max(StarRating - 0.15, 0.05)^2.2    // star rating → pp curve
                * max(0, 5*customAccuracy - 4)               // pp only starts accruing above 80% custom-accuracy;
                                                               // +1/20 of this factor per +1% accuracy above that
                * (1 + 0.1 * min(1, totalHits/1500))          // length bonus, caps at 1500 notes

multiplier = 1
  * (NoFail mod ? 0.75 : 1)
  * (Easy mod   ? 0.5  : 1)

Total = difficultyValue * multiplier
Difficulty (displayed) = difficultyValue   // pre-multiplier value
```

There is **no** miss-count term, **no** combo term, and **no** explicit accuracy-window/UR modeling — everything routes through the single `customAccuracy` weighted-judgement figure (note the weights 320/300/200/100/50 mirror mania's *scoring* judgement values, not timing windows). This matches upstream community documentation of mania pp being comparatively simplistic versus the other three rulesets. `HitResult.Perfect`/`Great`/`Good`/`Ok`/`Meh`/`Miss` map to mania's 6 judgement tiers (rainbow 300/300/200/100/50/miss in legacy terms).

`ManiaPerformanceAttributes` only stores `Difficulty` and the inherited `Total` — no accuracy/aim/speed breakdown fields exist ([ManiaPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceAttributes.cs)).

---

## 5.5 Summary table — difficulty calculators across modes

| | Skills feeding star rating | Combination method | pp formula shape |
|---|---|---|---|
| **osu!standard** | Aim (Snap+Agility+Flow blend), Speed, Reading (always on), Flashlight (FL mod only) | `Norm(1.1; baseAim, baseSpeed, baseCognition)` on pp-shaped ratings, then `cbrt(x*1.12)` | `Norm(1.1; aimValue, speedValue, accuracyValue, cognitionValue) * multiplier`, deviation-based speed/accuracy nerfs |
| **Taiko** | Rhythm, Reading, Colour, Stamina (4; a 5th mono-only Stamina variant feeds a pp-side factor only) | Per-section: weighted p-norm of the 4 skills' scaled peaks (`Norm(2, Norm(1.5, colour, stamina), rhythm, reading)`), summed top-down with 0.9 decay weight, ×1.4, then `10.43·ln(x/8+1)` rescale | Deviation/UR-based: `Total = Difficulty + Accuracy`, both functions of estimated UR, StarRating, ConsistencyFactor-derived "difficult hit count," and MonoStaminaFactor |
| **Catch** | Movement (1) | `sqrt(DifficultyValue()) * 4.59`, no cross-skill combination needed | Classic count-based: SR→pp curve × length × miss-decay × combo-scaling × AR bonus × mod multipliers × accuracy^5.5 |
| **Mania** | Strain (1, internally split into per-column "individual" + track-wide "overall" strain) | `DifficultyValue() * 0.018`, no cross-skill combination needed | Pure SR/accuracy curve: `8·max(SR-0.15,0.05)^2.2 · max(0,5·accuracy-4) · lengthBonus`, ×0.75 NF / ×0.5 EZ; no combo or miss term |

All rulesets share the generic `StrainSkill`/`StrainDecaySkill` peak-bucketing-and-weighted-sum machinery from `osu.Game/Rulesets/Difficulty/Skills/` (400ms sections / 0.9 decay weight by default; taiko keeps the defaults, catch overrides to 750ms/0.94; osu!standard's Aim/Speed/Reading use the newer `VariableLengthStrainSkill`/`HarmonicSkill` base classes instead, §5.1.2).

---

# Open Questions / Unverified

The following items are carried forward verbatim (in substance) from the source research files.
They were not confirmed against a primary source and should not be treated as settled fact by
implementers — verify experimentally or against a fresh primary-source read before depending on them.

## From hit-windows / scoring / HP research

- Mania's ScoreV1 per-note `BaseScore`/`BonusScore` formula (Part 3 §3.1) is wiki-only; lazer's `ManiaLegacyScoreSimulator` only reproduces the *aggregate* max (1,000,000) and was not cross-checked against a lower-level lazer source file for the per-note mechanic.
- Mania's non-native "convert" column-count heuristic (Part 2 §2.7) and the mania hit-window "convert" branch (Part 1 §1.5) were located in source but not fully traced/expanded — flagged as out of scope for a native-beatmap port.
- Exact base `Judgement.HealthIncrease` values feeding taiko's `AccumulatingHealthProcessor` (Part 4 §4.3) were not independently re-verified against `TaikoJudgement.cs` in this pass.
- The `DrainingHealthProcessor` doc-comment's 95/70/30 claim vs. the executed 99/90/40 constants (Part 4 §4.2) is an internal source inconsistency, not resolved here — the constants are what's executed and should be treated as ground truth, but whether the comment reflects some now-removed behaviour or was simply never updated is unresolved.
- Full per-mod multiplier matrices for both ScoreV1 (`GetLegacyScoreMultiplier`) and standardised scoring (`*ScoreMultiplierCalculatorV1/V2`) were confirmed to exist and use a simple multiplicative-`double` mechanism, but were intentionally not enumerated (out of scope per original research task framing).

## From osu!standard difficulty research

- **UNVERIFIED: exact tuning rationale** for why Aim's rating uses a `v^0.63` power instead of the classic `sqrt`/`0.5` exponent used by Speed/Reading/Flashlight (§5.1.3) — the difference itself is confirmed directly in source, but the design reasoning behind the specific exponent was not found.
- **UNVERIFIED: whether prior lazer builds had a more explicit spacing/distance term on the Speed skill** — not present in this commit; Speed currently has no direct distance term (§5.1.5, Speed skill detail).
- `OsuLegacyScoreSimulator.cs` / `OsuLegacyScoreMissCalculator.cs` / `Utils/LegacyScoreUtils.cs` internals (§5.1.9) were only skimmed via call sites, not read in full — full internal formulas for classic-score-based effective-miss-count estimation are unverified.
- `OsuModBlinds`/`OsuModTraceable`/`OsuModDeflate`/`OsuModMagnetised` bonus terms' own mechanic definitions (e.g. exact Blinds visual mechanic) were not fetched — only their effect on core pp formulas (transcribed inline in §5.1.7) is confirmed.

## From taiko/catch/mania difficulty research

- **UNVERIFIED: exact catcher-width/hyperdash geometry preprocessing internals** for osu!catch (§5.3.1) — out of scope for the difficulty-math focus of the original research pass; the high-level `DistanceMoved`/hyperdash-proximity fields are confirmed to exist and feed `MovementEvaluator`, but the precise geometry computation that derives them was not fully re-derived.
- No other items were explicitly flagged UNVERIFIED in the taiko/catch/mania source material; the mania "convert" column-count heuristic and mania hit-window "convert" branch are cross-referenced above under the hit-windows/scoring section.
