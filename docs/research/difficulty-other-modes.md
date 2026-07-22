# osu!lazer Difficulty & PP Algorithms — Taiko, Catch, Mania

## Source provenance

All findings below were extracted directly from the `ppy/osu` GitHub repository source files (raw file fetches, not summarized), pinned to:

- **Commit**: `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`
- **Commit date**: 2026-07-17 (branch `master`)
- **Fetched**: 2026-07-19

Permalinks below use this commit SHA so line references stay stable even as `master` moves. Each ruleset's `*DifficultyCalculator.Version` int (a lazer-internal cache-busting stamp, format `yyyyMMdd`) is also reported per ruleset — it is the most reliable signal for "how recently was this ruleset's diffcalc touched," since taiko/catch/mania are not touched on the same cadence.

This snapshot is notably **more recent than my training cutoff (Jan 2026)** for taiko and catch — both received the deviation/logistic-based rework (`Reading` skill for taiko, evaluator-class refactor for both) some time in mid-2026. Treat the taiko section especially as "current master as of the date above," not as the long-stable algorithm documented in older wikis/blog posts. Mania's calculator is untouched since `Version = 20241007` and matches the well-known "SR-to-pp curve" formula that has been stable for a long time.

Anything not directly confirmed by reading the cited file is marked `UNVERIFIED`.

---

## 1. Taiko

Files (all under `osu.Game.Rulesets.Taiko/Difficulty/`, commit `b11b274d`):

- Calculator: [TaikoDifficultyCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs) — `Version => 20260706`
- Attributes: [TaikoDifficultyAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyAttributes.cs)
- Skills: [Skills/Rhythm.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Rhythm.cs), [Skills/Reading.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Reading.cs), [Skills/Colour.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Colour.cs), [Skills/Stamina.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Skills/Stamina.cs)
- Evaluators: [Evaluators/RhythmEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/RhythmEvaluator.cs), [Evaluators/ReadingEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ReadingEvaluator.cs), [Evaluators/ColourEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ColourEvaluator.cs), [Evaluators/StaminaEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/StaminaEvaluator.cs)
- Performance: [TaikoPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs), [TaikoPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceAttributes.cs)
- Shared base classes: [Skills/StrainSkill.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainSkill.cs), [Skills/StrainDecaySkill.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainDecaySkill.cs), math helpers [Utils/DiffUtils.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs)

### 1.1 Overview: taiko is **5 skills**, not 3

The task description mentions "Rhythm/Colour/Stamina" as taiko's three skills — this was true in older lazer, but as of this snapshot taiko computes **five** `Skill` instances (`CreateSkills`, [L43-56](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoDifficultyCalculator.cs#L48-L55)):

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

### 1.2 Evaluators (per-object difficulty, own-words)

- **RhythmEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/RhythmEvaluator.cs)): difficulty is driven by the *ratio* between consecutive note-interval groupings (`ratioDifficulty`), which rewards ratios far from simple fractions (1/2, 1/3, ...) using a sum of `cos(denominator·π·ratio)^4` penalty terms across denominators 1-8, plus a small bonus for near-1 ratios (bell curve) with an even smaller penalty right at ratio≈1 (a second, narrower bell curve subtracted). This is then scaled by: (a) a "repeated interval" penalty when the last 3-4 intervals are too similar to each other (mapper reusing the same offbeat pattern isn't hard to keep reading), (b) a duration-vs-hit-window logistic that suppresses patterns short enough to be read/hit within one hit window, and (c) a "long gap" penalty for 1/4+1/6-with-1/2-gap style patterns that were found to over-reward. `SameRhythmGroupedHitObjects` (interval-based grouping) and `SamePatternsGroupedHitObjects` (higher-level grouping) each contribute, and the evaluator takes the max of the two contributions.
- **ReadingEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ReadingEvaluator.cs)): purely a function of the object's *EffectiveBPM* (scroll-speed-adjusted BPM, i.e. how fast the note visually approaches, which is affected by slider-velocity multipliers, not just the underlying song BPM) and *object density* (how much the actual delta-time deviates from the "expected" 1/4-note spacing at that effective BPM). Two logistic bumps are summed: a "mid velocity" bump centered at EffectiveBPM≈420, and a "high velocity" bump centered at EffectiveBPM≈560 (600 dampened when object density is high, since dense fast patterns are visually easier to read than sparse fast patterns — see the desmos link in-source).
- **ColourEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/ColourEvaluator.cs)): only the *first* object of each of three nested pattern groupings scores anything — `MonoStreak` (a run of same-colour notes) → `AlternatingMonoPattern` (a run of alternating mono streaks, e.g. d-d-k-k-d-d) → `RepeatingHitPattern` (repeats of an alternating pattern). Each level's difficulty is a logistic function of "how many repeats deep" we are (more repeats of the *same* structure = easier, i.e. less difficulty, following an S-curve centered near index 2), nested multiplicatively bottom-up, and finally scaled by a `consistentRatioPenalty` that discounts colour difficulty when the surrounding rhythmic ratios have stayed consistent (predictable) over recent objects.
- **StaminaEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/Evaluators/StaminaEvaluator.cs)): models physical finger stamina by looking at the interval since the *same finger* last had to hit (i.e., the previous same-colour note, "PreviousMono"), converting interval → `20/interval` "speed bonus" (with a floor of 1 ms to avoid div-by-0), plus half that bonus again against the immediately-previous note regardless of colour. A base strain of 0.5 is always added. `availableFingersFor()` grants 2 "fingers" (i.e. treats consecutive same-colour taps within 300ms of a colour change as using alternating fingers, lowering difficulty) vs. 8 "fingers" (effectively unlimited/no special handling) otherwise — this encodes "you can alternate fingers on the same drum face if you're not about to switch colours."

### 1.3 Combining the 4 star-rating skills (Rhythm, Reading, Colour, Stamina — NOT mono-stamina)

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

### 1.4 Taiko pp formula

[TaikoPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs) — taiko pp is **deviation-based** (estimates the player's hit-timing standard deviation from their accuracy, not raw 300/100/miss counts plugged into ad-hoc formulas), consistent with the modern osu!std/taiko pp direction. `Total = Difficulty + Accuracy` (no combo component in taiko pp).

**Step 1 — estimate unstable rate (UR).** `computeDeviationUpperBound(accuracy)` ([L175-189](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L175-L189)) treats "great" hits as Bernoulli trials, computes a 99%-confidence Wilson-score lower bound `pLowerBound` on the true great-hit probability, then inverts the normal CDF (`greatHitWindow / (√2 · erf⁻¹(pLowerBound))`) to get an upper-bound deviation estimate; `estimatedUnstableRate = deviation * 10`. This makes SS scores with the same settings always reproduce the same UR (deterministic upper bound, not sample stdev of actual hit offsets, since lazer's PP calc doesn't have access to replay data at this layer).

**Step 2 — Difficulty component** (`computeDifficultyValue`, [L80-143](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Taiko/Difficulty/TaikoPerformanceCalculator.cs#L80-L143)):
- `totalDifficultHits = totalHits * ConsistencyFactor` (from §1.3 step 8) — a "how many hits actually mattered" scalar used throughout for length bonuses/penalties instead of raw note count.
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

## 2. Catch

Files (all under `osu.Game.Rulesets.Catch/Difficulty/`, commit `b11b274d`):

- Calculator: [CatchDifficultyCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs) — `Version => 20260706`
- Attributes: [CatchDifficultyAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyAttributes.cs)
- Skill: [Skills/Movement.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Skills/Movement.cs)
- Evaluator: [Evaluators/MovementEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Evaluators/MovementEvaluator.cs)
- Performance: [CatchPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceCalculator.cs), [CatchPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchPerformanceAttributes.cs)

### 2.1 The single skill: Movement (catcher positioning)

Catch has exactly **one** difficulty skill, `Movement`, a `StrainDecaySkill` with `SkillMultiplier = 1`, `StrainDecayBase = 0.2` (fast decay — catch difficulty is driven by very local, moment-to-moment catcher repositioning, not sustained holds), `DecayWeight = 0.94` (peaks decay slower across sections than the 0.9 default — catch rewards sustained difficulty more), and `SectionLength = 750` ms (vs. the 400 ms default elsewhere) ([Movement.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Skills/Movement.cs)).

**Preprocessing note (not fully re-derived here, `UNVERIFIED: exact catcher-width/hyperdash geometry formulas`)**: hit objects are converted into `CatchDifficultyHitObject`s carrying a precomputed `DistanceMoved` (horizontal catcher travel needed, in a normalized unit where catcher half-width ≈ `NORMALIZED_HALF_CATCHER_WIDTH`), `ExactDistanceMoved` (undamped raw distance), `StrainTime`, and hyperdash proximity info (`LastObject.DistanceToHyperDash`, `LastObject.HyperDash`). Catcher width itself is computed from Circle Size in `CreateDifficultyHitObjects` ([CatchDifficultyCalculator.cs L56-59](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs#L56-L59)): base catch width from CS, then further shrunk by `1 - max(0, CS-5.5)*0.0625` above CS 5.5 to simulate imperfect real-world catching. Only fruits/hold-note ticks that count toward combo are considered (Bananas and TinyDroplets are skipped, [L64-66](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs#L64-L66)).

**MovementEvaluator** ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/Evaluators/MovementEvaluator.cs)), own-words:
- Core term: `distanceAddition = |DistanceMoved|^1.3 / 510`, normalized by `weightedStrainTime = StrainTime + 13 + 3/clockRate` (a small constant offset that keeps very-close-together objects from producing near-infinite strain, plus a clock-rate-aware term since catcher movement speed itself is rate-scaled, not just note timing).
- **Direction-change bonus**: when the current movement's sign flips relative to the previous movement, adds `21 / √(prevStrainTime+16) * bonusFactor * antiflowFactor * max(1 - (weightedStrainTime/1000)^3, 0)`, where `bonusFactor = min(50,|dist|)/50` and `antiflowFactor = max(min(70,|prevDist|)/70, 0.38)` — rewards sharp zig-zags, more so for larger movements, dampened to zero once movements get slow (>~1000ms apart, i.e. not really "twitchy").
- **Base streams bonus**: `+= 12.5 * min(|dist|, 2·halfCatcherWidth) / (6·halfCatcherWidth) / √weightedStrainTime` — gives baseline credit to any nonzero movement, capped by catcher width, so that fast same-direction streams still register difficulty.
- **Linear spacing nerf**: walks back up to 10 previous objects; as long as consecutive movements keep the same direction and near-identical spacing-per-time (within 5% relative difference), a streak counter increments; the whole `distanceAddition` is then multiplied by `0.7^streakLength` — repetitive, perfectly-even streams are easier than the raw distance math would suggest and are discounted.
- **Edge-dash bonus**: if the object sits within 20 (osu!px, normalized) of a hyperdash trigger but isn't itself a hyperdash, add up to +5.7 bonus scaled by proximity and by `min(StrainTime·clockRate, 265)/265)^1.5` (edge dashes are harder to execute the faster they must be done, capped at 265ms).
- **"Buzz slider" cancellation**: detects a specific degenerate case — three consecutive objects at identical `StrainTime` whose `ExactDistanceMoved` perfectly alternates sign within one catcher width (a back-and-forth "buzz" that isn't really extra difficulty after the first oscillation) — and zeroes `distanceAddition` for the repeat.
- Returns `distanceAddition / weightedStrainTime` as the final per-object strain contribution.

### 2.2 Combining into star rating

[CatchDifficultyCalculator.CreateDifficultyAttributes](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Catch/Difficulty/CatchDifficultyCalculator.cs#L33-L46) — with only one skill, there's no cross-skill combination step. Star rating is simply:

```
starRating = sqrt(Movement.DifficultyValue()) * 4.59
```

where `Movement.DifficultyValue()` is the standard `StrainSkill` weighted-peak-sum (§ generic pattern above, using catch's 750ms sections and 0.94 decay weight).

### 2.3 Catch pp formula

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

## 3. Mania

Files (all under `osu.Game.Rulesets.Mania/Difficulty/`, commit `b11b274d`):

- Calculator: [ManiaDifficultyCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyCalculator.cs) — `Version => 20241007` (unmodified since Oct 2024 — much older than taiko/catch's July 2026 rework)
- Attributes: [ManiaDifficultyAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyAttributes.cs)
- Skill: [Skills/Strain.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs)
- Evaluators: [Evaluators/IndividualStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/IndividualStrainEvaluator.cs), [Evaluators/OverallStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/OverallStrainEvaluator.cs)
- Performance: [ManiaPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceCalculator.cs), [ManiaPerformanceAttributes.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceAttributes.cs)

### 3.1 The single skill: Strain (per-column density + cross-column overlap)

Mania also has exactly **one** difficulty skill, `Strain` ([Skills/Strain.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs)), but internally it tracks **two parallel strain quantities** that are combined per-object:

- `individualStrains[column]` — one decaying strain accumulator *per column*, decay base `0.125` (very fast decay — resets almost every note; effectively "how hard was the most recent hit in this specific column"), incremented by `IndividualStrainEvaluator.EvaluateDifficultyOf` = a flat `2.0`, multiplied by `1.25` if this note starts and ends strictly inside another still-held hold note in a *different* column (jack/chord-under-hold bonus) — see [IndividualStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/IndividualStrainEvaluator.cs). Chords (`DeltaTime <= 1`) take the max of simultaneous columns' strains rather than double counting.
- `overallStrain` — one decaying strain shared across the whole chart, decay base `0.30`, incremented by `OverallStrainEvaluator.EvaluateDifficultyOf` = base `1.0`, ×`1.25` if a still-held earlier hold note overlaps this note's body (same "something else is being held" bonus as above but for the *global* track rather than per-column), plus a `holdAddition` term when this note's own end overlaps a previous hold's end: a logistic function of "how close in time is the *closest* competing release," `Logistic(closestEndTime, multiplier=0.27, midpointOffset=30)` — releasing multiple holds near-simultaneously is almost as easy as releasing one, but releases spaced apart by ≳30ms are increasingly independently difficult. See [OverallStrainEvaluator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Evaluators/OverallStrainEvaluator.cs).

Per-object strain returned to the base `StrainDecaySkill` machinery is `highestIndividualStrain + overallStrain − CurrentStrain` ([Strain.cs L48](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/Skills/Strain.cs#L48)) — because `StrainDecaySkill.StrainValueAt` already re-adds `CurrentStrain` on top of whatever `StrainValueOf` returns, subtracting it here is a trick to make the *effective* recorded strain equal to `highestIndividualStrain + overallStrain` exactly, i.e. Strain is really "peak single-column difficulty right now, plus a track-wide chord/density term," not a naive sum across all columns (which would make higher key-count charts trivially harder). `Strain` itself uses `StrainDecayBase = 1` (no additional top-level decay — all decay is handled by the two inner accumulators) and `SkillMultiplier = 1`.

Star rating combination uses the standard `StrainSkill` peak/weighted-sum pattern (400ms default sections, 0.9 default decay weight — mania overrides neither) — no other skills to combine with, so:

```
starRating = Strain.DifficultyValue() * 0.018     // difficulty_multiplier, ManiaDifficultyCalculator.cs L28
```

`MaxCombo` for mania sums `1` per regular note plus `1 + floor((EndTime-StartTime)/100)` per hold note (hold-note tick combo, [ManiaDifficultyCalculator.cs L58-64](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaDifficultyCalculator.cs#L58-L64)) but note this max-combo figure is **not used** by `ManiaPerformanceCalculator` at all (see below) — mania pp has no combo scaling term.

### 3.2 Mania pp formula — confirmed: accuracy/SR-driven, no combo or per-skill terms

[ManiaPerformanceCalculator.cs](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Mania/Difficulty/ManiaPerformanceCalculator.cs) — as the task description anticipated, mania pp really is just a star-rating-to-pp curve gated by a custom (score-independent-of-window) accuracy figure, with a small length bonus and flat mod multipliers. Full formula:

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

## 4. Shared math primitives referenced above

All rulesets above lean on `osu.Game.Rulesets.Difficulty.Utils.DiffUtils` ([source](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs)) for shared helper math — worth porting once as a shared TS module rather than per-ruleset:

- `Logistic(x, midpointOffset, multiplier, maxValue=1) = maxValue / (1 + e^(multiplier*(midpointOffset - x)))` — general sigmoid gate/ramp. An overload `Logistic(exponent, maxValue=1) = maxValue/(1+e^exponent)` takes a pre-computed exponent directly.
- `Norm(p, ...values) = (Σ|v_i|^p)^(1/p)` — p-norm, used by taiko's skill combination.
- `BellCurve(x, mean, width, mult=1) = mult * exp(e * -((x-mean)/width)^2)` — note the unusual `e *` factor baked into the exponent (not a standard Gaussian normalization).
- `Smoothstep(x, start, end)` / `Smootherstep(x, start, end)` — classic 3x²-2x³ and 6x⁵-15x⁴+10x³ eased ramps, clamped to `[start,end]→[0,1]`.
- `ReverseLerp(x, start, end) = clamp((x-start)/(end-start), 0, 1)` — linear ramp/gate (same as `Smoothstep`'s clamp step without the easing).
- `Erf`/`ErfInv`/`Erfc`/`ErfcInv` — Abramowitz–Stegun polynomial approximations of the error function and its inverse (used by taiko's UR-from-accuracy inversion).
- `Pow(x, exponent)` — thin wrapper, with an `int`-exponent overload micro-optimized via repeated multiplication up to `x^5` before falling back to `Math.Pow`.

---

## 5. Summary table

| | Skills feeding star rating | Combination method | pp formula shape |
|---|---|---|---|
| **Taiko** | Rhythm, Reading, Colour, Stamina (4; a 5th mono-only Stamina variant feeds a pp-side factor only) | Per-section: weighted p-norm of the 4 skills' scaled peaks (`Norm(2, Norm(1.5, colour, stamina), rhythm, reading)`), summed top-down with 0.9 decay weight, ×1.4, then `10.43·ln(x/8+1)` rescale | Deviation/UR-based: `Total = Difficulty + Accuracy`, both functions of estimated UR, StarRating, ConsistencyFactor-derived "difficult hit count," and MonoStaminaFactor |
| **Catch** | Movement (1) | `sqrt(DifficultyValue()) * 4.59`, no cross-skill combination needed | Classic count-based: SR→pp curve × length × miss-decay × combo-scaling × AR bonus × mod multipliers × accuracy^5.5 |
| **Mania** | Strain (1, internally split into per-column "individual" + track-wide "overall" strain) | `DifficultyValue() * 0.018`, no cross-skill combination needed | Pure SR/accuracy curve: `8·max(SR-0.15,0.05)^2.2 · max(0,5·accuracy-4) · lengthBonus`, ×0.75 NF / ×0.5 EZ; no combo or miss term |

All three share the generic `StrainSkill`/`StrainDecaySkill` peak-bucketing-and-weighted-sum machinery from `osu.Game/Rulesets/Difficulty/Skills/` (400ms sections / 0.9 decay weight by default; taiko keeps the defaults, catch overrides to 750ms/0.94).
