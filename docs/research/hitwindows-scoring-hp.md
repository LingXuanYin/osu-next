# osu!lazer Hit Windows, Scoring, and HP Drain — All Four Rulesets

## Source provenance

All code claims below were read directly from raw file fetches against `ppy/osu` (not summarized by an intermediary), pinned to:

- **Commit**: `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` (branch `master`)
- **Fetched**: 2026-07-19

Wiki claims are pinned to `ppy/osu-wiki` commit `f5fa3859c803aa785b52861d2964713ed29c1d69` (also fetched 2026-07-19). Where wiki prose and source code diverge, the source code is treated as authoritative for a "faithful port" and the discrepancy is called out explicitly. Permalinks below use the pinned SHAs so line references stay stable as `master` moves. Anything not directly confirmed by a fetched file is marked `UNVERIFIED`.

Two scoring systems exist in lazer and are both documented below:
- **ScoreV1 ("classic")** — osu!stable's original per-object score formula, reimplemented bit-for-bit in lazer's `*LegacyScoreSimulator` classes (used to convert/replay old scores and to drive the "classic" mod).
- **Standardised scoring ("ScoreV2"-successor)** — lazer's current default `ScoreProcessor`/`ComputeTotalScore`, combo-progress + accuracy-progress + bonus based, out of 1,000,000.

---

## 1. Hit windows (OD → judgement timing)

### 1.1 The shared piecewise-linear primitive

All rulesets map OD (or another 0–10 difficulty value) to a timing window via the same two-piece linear interpolator, `IBeatmapDifficultyInfo.DifficultyRange`:

```
DifficultyRange(diff, min, mid, max):
  if diff > 5: mid + (max - mid) * (diff - 5) / 5
  if diff < 5: mid + (mid - min) * (diff - 5) / 5   // (diff-5) is negative here
  else: mid
```
[`IBeatmapDifficultyInfo.cs#L57-L65`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs#L57-L65) — `min`/`mid`/`max` are the values at OD 0 / 5 / 10. When `min`, `mid`, `max` are equally spaced the two segments collapse into one straight line (e.g. osu! Great window); when they aren't, there's a slope change at OD 5 (e.g. taiko Ok/Miss windows). Each ruleset's `HitWindows.SetDifficulty()` runs this per judgement tier, then applies `Math.Floor(...) - 0.5` (osu!/taiko) or `Math.Floor(...) + 0.5` (mania) so the final window always ends in `.5`, matching stable's integer-hit-error-vs-half-open-window comparison quirk. `HitWindows.WindowFor()` returns **one half** of the total hittable range (i.e. it's a `±` value); `ResultFor(timeOffset)` picks the tightest tier whose window still contains `|timeOffset|` ([`HitWindows.cs#L82-L93`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/HitWindows.cs#L82-L93)).

### 1.2 osu! (standard)

[`OsuHitWindows.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs#L12-L19):

| Result | Range (OD0, OD5, OD10) | Collapses to |
|---|---|---|
| Great (300) | (80, 50, 20) | `80 − 6×OD` ms |
| Ok (100) | (140, 100, 60) | `140 − 8×OD` ms |
| Meh (50) | (200, 150, 100) | `200 − 10×OD` ms |
| Miss | fixed `400` ms, not OD-scaled | — |

Matches [osu-wiki Overall difficulty §osu!](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osu). Sliders/spinners are exempt from these timing windows for their whole-object judgement (they use hit-count/rotation thresholds instead — see §4.1).

### 1.3 osu!taiko

[`TaikoHitWindows.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoHitWindows.cs#L12-L14) — taiko only has **two** hit judgements plus Miss (no "Meh" tier):

| Result | Range (OD0, OD5, OD10) | Collapses to |
|---|---|---|
| Great | (50, 35, 20) | `50 − 3×OD` ms (linear, equally spaced) |
| Ok | (120, 80, 50) | `120 − 8×OD` for OD≤5, `110 − 6×OD` for OD≥5 (piecewise) |
| Miss | (135, 95, 70) | `135 − 8×OD` for OD≤5, `120 − 5×OD` for OD≥5 (piecewise) |

Matches [osu-wiki OD §osu!taiko](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osutaiko). Note "Miss" here is itself a *hittable* result tier (drum hits outside the Ok window but inside the Miss window still register as a miss judgement rather than being ignored) — see `IsHitResultAllowed`.

### 1.4 osu!catch

Catch has **no timing-based hit windows at all**. `CatchHitObject.CreateHitWindows()` returns `HitWindows.Empty` ([`CatchHitObject.cs#L184`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs#L184)), i.e. judgement is purely positional: a fruit/droplet is caught if it's under the catcher's plate (`Catcher.CanCatch`, §3.3) at the moment it reaches the catch line — no early/late timing tolerance exists. OD is visible in beatmap info for catch but **does not affect gameplay** ([osu-wiki OD §osu!catch](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Overall_difficulty/en.md#osucatch)).

### 1.5 osu!mania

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

## 2. Approach Rate → preempt / fade-in (osu! standard)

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

osu!catch also has a `TimePreempt` computed with the **same** `PREEMPT_RANGE`/`DifficultyRangeInt` call ([`CatchHitObject.cs#L153,192-206`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs#L153)) — used purely for when fruit visually appears, with no scoring/timing-window consequence (§1.4). Taiko and mania AR has no effect at all — scroll speed is slider-velocity-driven instead ([osu-wiki AR](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Approach_rate/en.md)).

---

## 3. Circle Size → radius / catch width / column count

### 3.1 The shared scale primitive

```
CalculateScaleFromCircleSize(CS, applyFudge):
  scale = (1 - 0.7 × (CS - 5)/5) / 2 × (applyFudge ? 1.00041 : 1)
```
[`LegacyRulesetExtensions.cs#L46-L59`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs#L46-L59). The `1.00041` "fudge" factor compensates for an old stable widescreen rounding bug and is applied only by osu!-standard hit circles (`applyFudge: true`), not catch.

### 3.2 osu! (standard)

```
Radius = OBJECT_RADIUS(64) × CalculateScaleFromCircleSize(CS, applyFudge: true)
       = (54.4 − 4.48 × CS) × 1.00041   px
```
[`OsuHitObject.cs#L20-L22,94,182`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs#L94); confirmed algebraically equal to the closed form in [osu-wiki Circle size §osu!](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Circle_size/en.md#osu) (`r = (54.4 − 4.48×CS) × 1.00041`).

### 3.3 osu!taiko

CS has **no gameplay effect** — [osu-wiki Circle size §osu!taiko](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Circle_size/en.md#osutaiko); confirmed no CS reference anywhere in `TaikoHitObject`/`TaikoHitWindows`/`TaikoScoreProcessor`.

### 3.4 osu!catch

Two related but distinct scale uses, both without the osu!-only fudge factor:
- **Fruit visual/hitbox scale**: `Scale = CalculateScaleFromCircleSize(CS)` per fruit ([`CatchHitObject.cs#L155`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs#L155)).
- **Catcher plate scale**: `calculateScale(difficulty) = CalculateScaleFromCircleSize(CS) × 2` (both axes) ([`Catcher.cs#L495`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/UI/Catcher.cs#L495)).
- **Catch width** (the horizontal band a fruit is caught in, i.e. the actual difficulty-relevant hitbox): `CalculateCatchWidth(scale) = BASE_SIZE(106.75) × scale.X × ALLOWED_CATCH_RANGE(0.8)` ([`Catcher.cs#L184,190`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/UI/Catcher.cs#L184)). Substituting the catcher scale:
```
CatchWidth = 106.75 × 2 × 0.8 × (1 − 0.7×(CS−5)/5) / 2
           = 85.4 × (1 − 0.14×(CS − 5))   px   (85.4 px at CS=5)
```
A fruit is caught (`Catcher.CanCatch`) iff its effective X is within `±CatchWidth/2` of the catcher's centre X at the moment of collection ([`Catcher.cs#L195-L203`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/UI/Catcher.cs#L195-L203)).

### 3.5 osu!mania

For beatmaps authored natively for mania: **column count = `max(1, round(CS))`** ([`ManiaBeatmapConverter.cs#L75-L80`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Beatmaps/ManiaBeatmapConverter.cs#L75-L80)); i.e. CS is directly the key count (matches [osu-wiki Circle size §osu!mania](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Beatmap/Circle_size/en.md#osumania)). Beatmaps > `ManiaRuleset.MAX_STAGE_KEYS` columns get halved and marked "Dual" (two stages). Converting a beatmap *from* another ruleset into mania uses a considerably more involved density/object-count-driven heuristic (`getColumnCount`, same file, continues past L80) — not detailed here as it's out of scope for a native-mania port; UNVERIFIED beyond the native-mania case above.

---

## 4. Combo & score formulas

### 4.1 ScoreV1 ("classic") — osu!stable-faithful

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
with per-judgement `HitValue`/`HitBonusValue`/`HitBonus`/`HitPunishment` = MAX 320/32/2/–, 300 300/32/1/–, 200 200/16/–/8, 100 100/8/–/24, 50 50/4/–/44, Miss 0/0/–/∞ — [osu-wiki ScoreV1 (osu!mania)](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Score/ScoreV1/osu!mania/en.md); confirmed lazer's simulator just hardcodes the resulting max as `ComboScore = 1,000,000` ([`ManiaLegacyScoreSimulator.cs#L18-L22`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaLegacyScoreSimulator.cs#L18-L22)) rather than reimplementing the per-note formula (it isn't needed for score-conversion purposes). The per-note formula above is wiki-only and marked `UNVERIFIED` against current lazer source — treat it as osu!stable-accurate but not independently re-derived from a lazer file in this pass.

Mod score multipliers (`ModMultiplier` above) are a large per-mod table (`GetLegacyScoreMultiplier` in each `*LegacyScoreSimulator`) — out of scope per task framing; the mechanism (single multiplicative `double`, defaulting to `1.0`, `0` for Relax/Autopilot) is confirmed present in all four simulators.

### 4.2 Standardised scoring (lazer's current default, informally "ScoreV2 successor")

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

## 5. HP drain

### 5.1 Base mechanism (all rulesets)

`HealthProcessor.Health` is a `[0,1]`-clamped bindable starting at `1`. On every judgement, `Health += GetHealthIncreaseFor(result)`; the default fail condition is simply `Health ≤ 0` ([`HealthProcessor.cs#L46-L81`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/HealthProcessor.cs#L46-L81)). Beyond this, each ruleset uses a different concrete subclass — this is the biggest source of cross-ruleset divergence, more so than for hit windows/scoring:

| Ruleset (lazer default) | Processor class | Passive time-based drain? |
|---|---|---|
| osu! | `OsuHealthProcessor : DrainingHealthProcessor` | Yes (ms-based) |
| taiko | `TaikoHealthProcessor : AccumulatingHealthProcessor` | **No** |
| catch | `CatchHealthProcessor : LegacyDrainingHealthProcessor` | Yes (stable-style) |
| mania | `ManiaHealthProcessor : LegacyDrainingHealthProcessor` | **No** (explicitly zeroed) |

(confirmed via each ruleset's `CreateHealthProcessor`, e.g. [`OsuRuleset.cs#L58`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/OsuRuleset.cs#L58), [`TaikoRuleset.cs#L53`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/TaikoRuleset.cs#L53), [`CatchRuleset.cs#L50`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/CatchRuleset.cs#L50), [`ManiaRuleset.cs#L57`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/ManiaRuleset.cs#L57)). osu! additionally ships `OsuLegacyHealthProcessor : LegacyDrainingHealthProcessor` used for classic-mod/legacy-score-accurate playback.

### 5.2 `DrainingHealthProcessor` (osu!'s lazer-default drain algorithm)

[`DrainingHealthProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs):

- **Per-frame drain**: `Health -= DrainRate × elapsedGameplayMs` every frame from `DrainStartTime` to the end of the last object, skipped entirely during break periods ([`Update()`, L85-98](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L85-L98)). `DrainRate` is a **single scalar per beatmap**, not a formula of HP directly — it's *solved for* once per beatmap (see below).
- **Target minimum health**: `targetMinimumHealth = DifficultyRange(HP, min=0.99, mid=0.90, max=0.40)`, i.e. HP0→99%, HP5→90%, HP10→40% floor for a perfect play, then adjusted by `DrainLenience` (e.g. No Fail sets lenience toward 1, disabling drain) and clamped to `[0,1]` ([L122-128](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L122-L128)). **Caveat**: the class's own doc comment states "HP=0 → 95%, HP=5 → 70%, HP=10 → 30%" ([L18-20](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L18-L20)), which does **not** match the `0.99/0.90/0.40` constants a few lines below — this looks like a stale comment; the constants are what's executed and should be treated as ground truth, but flagging as `UNVERIFIED: whether the 95/70/30 comment reflects some now-removed behaviour or was simply never updated`.
- **Solving for `DrainRate`**: `ComputeDrainRate()` runs a doubling-step binary search (`adjustment *= 2` each iteration, `result += ±1/adjustment`) that replays a simulated "perfect play" (using each judgement's *max*-result health increase, at its recorded end-time) and adjusts the flat per-ms drain rate until the lowest health point reached during that simulated perfect play lands within `0.01` of `targetMinimumHealth` ([L163-213](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/DrainingHealthProcessor.cs#L163-L213)). In other words: **HP drain rate is not a closed-form function of the HP setting** — it's numerically fit per-beatmap so that a flawless run just barely dips to the HP-determined floor.
- **Per-judgement health deltas (osu!)**, from `OsuHealthProcessor.getHealthIncreaseFor` ([L77-126](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuHealthProcessor.cs#L77-L126)): Miss = `DifficultyRange(HP, -0.03, -0.125, -0.2)` (harsher at higher HP), SmallTickMiss/LargeTickMiss = `DifficultyRange(HP, -0.02, -0.075, -0.14)`, Meh = `+0.002`, Ok = `+0.011`, Great = `+0.03`, SmallTickHit = `+0.02`, LargeTickHit/SliderTailHit = `+0.02` (slider head/tail/repeat) or `+0.015` (slider tick), SmallBonus = `+0.0085`, LargeBonus = `+0.01`. Additionally, the **last object of a combo** ("colour combo end") grants a bonus of `+0.07`/`+0.05`/`+0.03` depending on whether every hit since the previous combo-start was Great (`Perfect` combo-quality tier), had an Ok/LargeTickMiss somewhere (`Good` tier), or had a Meh/Miss (`None` tier) ([L23-68](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Scoring/OsuHealthProcessor.cs#L23-L68)).

### 5.3 `AccumulatingHealthProcessor` (taiko's lazer-default — no time drain)

[`AccumulatingHealthProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/AccumulatingHealthProcessor.cs): health starts at **0** (not 1) and only changes on judgements; fails only once all objects are judged and final `Health < requiredHealth`. Taiko passes `requiredHealth = 0.5` ([`TaikoHealthProcessor.cs#L41-L43`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoHealthProcessor.cs#L41-L43)), matching [osu-wiki Health §osu!taiko](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Health/en.md#osutaiko) ("must be filled 50% or more"). Per-hit health:
```
hpMultiplier      = 1 / (3 × max(1, hitObjectCount) × DifficultyRange(HP, 0.5, 0.75, 0.98))
hpMissMultiplier  = DifficultyRange(HP, 0.0018, 0.0075, 0.0120)
increase = baseHealthIncrease(result) × (isHit ? hpMultiplier : hpMissMultiplier)
```
([`TaikoHealthProcessor.cs#L67-L76`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Scoring/TaikoHealthProcessor.cs#L67-L76)) — `baseHealthIncrease` per-`HitResult` values come from `Judgement.HealthIncrease` defaults (not independently re-verified in this pass; `UNVERIFIED: exact base values per taiko HitResult`), scaled so that hitting every object exactly reaches `1.0`.

### 5.4 `LegacyDrainingHealthProcessor` (catch & mania's lazer-default; also osu!'s classic-mode processor)

[`LegacyDrainingHealthProcessor.cs`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/LegacyDrainingHealthProcessor.cs) reimplements osu!stable's original (and more convoluted) drain-fitting algorithm, per-object rather than per-millisecond: it geometrically adjusts a `testDrop` starting at `0.00025` (×0.94/×0.96 on each failure condition) until a simulated perfect play satisfies **three** simultaneous thresholds, each itself an HP-driven `DifficultyRange`:
- `lowestHpEver = DifficultyRange(HP, 0.975, 0.8, 0.3)` — health must never dip below this at any point;
- `lowestHpEnd = DifficultyRange(HP, 0.99, 0.9, 0.4)` — health at the very end must be at least this;
- `hpRecoveryAvailable = DifficultyRange(HP, 0.04, 0.02, 0)` — average uncapped recovery-per-object must be at least this (ensures the map is "winnable" after a bad patch).

([L33-158](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Scoring/LegacyDrainingHealthProcessor.cs#L33-L158)). A derived `HpMultiplierNormal` (starts at 1, grows ×1.01 per failed-iteration adjustment) scales every positive health increase — this is the mechanism by which "recovery per hit" implicitly grows on harder-to-pass configurations.

Per-judgement deltas (all pre-`HpMultiplierNormal`-scaled by the concrete subclass):
- **catch** ([`CatchHealthProcessor.cs#L42-L73`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Scoring/CatchHealthProcessor.cs#L42-L73)): SmallTickMiss (tiny droplet miss) = `0` (cannot cause fail — explicitly special-cased), LargeTickMiss/Miss = `DifficultyRange(HP, -0.03, -0.125, -0.2)`, SmallTickHit = `+0.0015`, LargeTickHit = `+0.015`, Great = `+0.03`, LargeBonus (banana) = `+0.0025`.
- **mania** ([`ManiaHealthProcessor.cs#L31-L67`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHealthProcessor.cs#L31-L67)): note-type-dependent Miss penalty — `-(HP+1)×0.00375` for a hold-note Head/Tail, else `-(HP+1)×0.0075`; Meh = `-(HP+1)×0.0016`; Ok = `0` (no effect); Good = `+(0.004 − HP×0.0004)`; Great = `+(0.005 − HP×0.0005)`; Perfect = `+(0.0055 − HP×0.0005)`. **Mania overrides `ComputeDrainRate()` to unconditionally return `0`** ([`ManiaHealthProcessor.cs#L18-L25`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Scoring/ManiaHealthProcessor.cs#L18-L25)) — i.e. mania has **no passive time-based drain whatsoever**, only judgement-driven health changes, which matches [osu-wiki Health §osu!mania](https://github.com/ppy/osu-wiki/blob/f5fa3859c803aa785b52861d2964713ed29c1d69/wiki/Gameplay/Health/en.md#osumania) ("health drain is disabled"). The base-class run is kept only to compute `HpMultiplierNormal` for scaling the per-note deltas above.

### 5.5 HP difficulty setting's role, summarized

In every processor, the **HP** beatmap setting is consumed as an input to `DifficultyRange(...)` calls that set either (a) a *target floor* that a fitting/search algorithm then reverse-engineers a drain-rate or multiplier to hit (osu!, catch, mania — all "legacy-style" or "draining-style" processors), or (b) a direct per-hit multiplier/penalty scale (taiko's `AccumulatingHealthProcessor`, and the per-judgement delta tables above for all four rulesets). There is no single "drain = k × HP" formula usable in isolation — a faithful port needs the fitting/search algorithm itself (§5.2/§5.4), not just the HP-to-target-value mapping.

---

## Summary of `UNVERIFIED` items

- Mania's ScoreV1 per-note `BaseScore`/`BonusScore` formula (§4.1) is wiki-only; lazer's `ManiaLegacyScoreSimulator` only reproduces the *aggregate* max (1,000,000) and was not cross-checked against a lower-level lazer source file for the per-note mechanic.
- Mania's non-native "convert" column-count heuristic (§3.5) and the mania hit-window "convert" branch (§1.5) were located in source but not fully traced/expanded — flagged as out of scope for a native-beatmap port.
- Exact base `Judgement.HealthIncrease` values feeding taiko's `AccumulatingHealthProcessor` (§5.3) were not independently re-verified against `TaikoJudgement.cs` in this pass.
- The `DrainingHealthProcessor` doc-comment's 95/70/30 claim vs. the executed 99/90/40 constants (§5.2) is an internal source inconsistency, not resolved here.
- Full per-mod multiplier matrices for both ScoreV1 (`GetLegacyScoreMultiplier`) and standardised scoring (`*ScoreMultiplierCalculatorV1/V2`) were confirmed to exist and use a simple multiplicative-`double` mechanism, but were intentionally not enumerated (out of scope per task).
