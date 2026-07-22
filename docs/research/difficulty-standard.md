# osu!lazer osu!standard Star Rating & pp — Source-Verified Notes

## 0. Source pin (READ THIS FIRST — the algorithm has changed a lot)

All formulas below are transcribed from **`ppy/osu`, commit `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`** (branch `master`, HEAD as of 2026‑07‑17T12:24:35Z; fetched 2026‑07‑19). `OsuDifficultyCalculator.Version` in this commit is `20260706` — the client uses this as a "recalculate if stale" marker, so this snapshot corresponds to whatever went live around 2026‑07‑06.

**This is materially different from the "classic" pp system** that most third‑party reimplementations (and the osu‑wiki prose) describe (the one with `AimDifficulty`/`SpeedDifficulty`/`sqrt`‑only ratings, `5 * max(1, sr/0.0675) - 4` cubed, and a simple `flashlight`‑or‑nothing extra term). Two structural changes matter most for a reimplementation:

1. **Aim is now a blend of three sub‑evaluators** (`Snap`, `Agility`, `Flow`) combined probabilistically, instead of one "Aim" strain evaluator.
2. **A fourth always‑on skill, `Reading`**, was added (cognition/memorisation difficulty — related to AR and object density, independent of any mod), and it's combined with `Flashlight` into a single "cognition" pp/SR term. Speed and Reading no longer use the classic fixed‑400ms‑section peak‑strain architecture at all — they use a new per‑object "harmonic" weighting scheme (`HarmonicSkill`). Aim uses a bug‑fixed variable‑length‑section variant (`VariableLengthStrainSkill`), and only **Flashlight** still literally derives from the classic `StrainSkill`, but even it overrides the final summation to a flat (unweighted) sum.

Every claim below cites the exact file/line range on GitHub. Where I could not verify something from source, it is marked `UNVERIFIED`.

Base source folders:
- `osu.Game/Rulesets/Difficulty/` — engine-agnostic base classes (`Skill`, `StrainSkill`, `StrainDecaySkill`, `HarmonicSkill`, `VariableLengthStrainSkill`, `DifficultyCalculator`, `DifficultyHitObject`, `DiffUtils`)
- `osu.Game.Rulesets.Osu/Difficulty/` — osu!standard-specific calculator, skills, evaluators, hit-object preprocessing

---

## 1. General architecture

### 1.1 Beatmap → `DifficultyHitObject`s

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

### 1.2 Strain accumulation — **three different mechanisms coexist**

All skills derive from abstract `Skill` (`Process(obj) → ObjectDifficulties.Add(ProcessInternal(obj))`), but each of osu!standard's four skills picks a different intermediate base class:

| Skill | Base class | Section model |
|---|---|---|
| `Aim` (×2: with/without sliders) | `VariableLengthStrainSkill` | variable-length peak segments |
| `Speed` | `HarmonicSkill` | none — per-object, no sectioning |
| `Reading` | `HarmonicSkill` | none — per-object, no sectioning |
| `Flashlight` | `StrainSkill` (fixed 400ms sections) but **overrides `DifficultyValue()`** | fixed 400ms sections, flat sum |

#### (a) Classic `StrainSkill` mechanism (background — the "well-known" 0.9ⁿ formula, still literally used only by `Flashlight`'s peak *tracking*, not its summation)

Each object updates an **exponential moving average** kept by the (unused-directly-in-osu!std) `StrainDecaySkill`:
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

#### (b) `VariableLengthStrainSkill` — used by `Aim`

Same EMA-strain idea, but section boundaries are **not** fixed 400ms bins. A section only ends early when a *new peak* strain object is seen; if a strain is lower than the current section peak it's queued instead of immediately truncating the section, and a "backfill" step later re-derives sections of up to `MaxSectionLength=400`ms from the queue — this specifically fixes the old bug where a single very-hard object right before a much-easier stretch would get an unfairly short (and thus underweighted) section. Peaks are stored as `(Value, SectionLength)` pairs, trimmed once total stored length exceeds `11 / (1 - DecayWeight)` sections (≈ 99.999% of achievable difficulty preserved).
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

#### (c) `HarmonicSkill` — used by `Speed` and `Reading`

No section binning at all. Each object gets one scalar difficulty (`ObjectDifficultyOf`, itself an inline EMA — see §3/§4). `DifficultyValue()` sorts **all processed objects** (not peaks) descending and applies a **harmonic-shaped** weight instead of geometric 0.9ⁿ:
```
weight_i = (1 + H/(1+i)) / (i^p + 1 + H/(1+i))      // i = rank 0,1,2,...
difficulty = Σ_i objectDifficulty_i * weight_i
```
where `H = HarmonicScale` (Speed: `20`; Reading: default `1`) and `p = DecayExponent` (both `0.9`). This gives relatively more residual weight to lower-ranked (easier) objects than pure `0.9^i` would, tunable independently of the decay curve. `ObjectWeightSum` (the running Σweight) is retained for later "count of top-weighted objects" calculations.
[`HarmonicSkill.cs#L12-L105`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/HarmonicSkill.cs#L12-L105)

`Reading` additionally overrides `GetTransformedDifficulties` to apply an **opening-minute memorisation discount**: for the first `reducedNoteCount` objects (all objects within the map's first 60 real seconds), each difficulty is scaled by a `log10`-interpolated ramp from `0.0` up to `1.0` — i.e. the very start of a map is assumed "fresh" and contributes nothing, ramping to full weight by the end of that first minute.
[`Reading.cs#L72-L109`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Reading.cs#L72-L109)

`HarmonicSkill.DifficultyToPerformance(d) = 4·d³` — this is the same "pp from rating" mapping reused for both actual pp and (with different rating inputs) star rating; see §6.
[`HarmonicSkill.cs#L103`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/HarmonicSkill.cs#L103)

### 1.3 Difficulty value → star-rating "rating" scaling

`OsuDifficultyCalculator` converts each skill's raw `DifficultyValue()` into a "rating" via one of two functions:
```
calculateAimDifficultyRating(v) = v^0.63 * 0.02275        // Aim ONLY
calculateDifficultyRating(v)    = sqrt(v) * 0.0675          // Speed, Reading, Flashlight
```
[`OsuDifficultyCalculator.cs#L138-L140`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L138-L140)

Aim uses a different exponent (`0.63` power instead of the classic `sqrt`/`0.5`) because its raw `DifficultyValue()` is a continuous-time integral (§1.2b) which scales differently with map length/density than the discrete harmonic/peak sums the other three skills use — `UNVERIFIED: exact tuning rationale`, but the difference is confirmed directly in source.

### 1.4 Combining ratings into a single star rating

Star rating is computed by re-using the **pp-shape formulas** on each rating (as if evaluating a hypothetical 100%-accuracy play), then combining with a norm and taking a cube root — it is *not* a simple weighted sum/sqrt of aim & speed like the classic system:

```
baseAim        = 4 * aimRating^3                                   // OsuPerformanceCalculator.DifficultyToPerformance
baseSpeed      = 4 * speedRating^3                                 // HarmonicSkill.DifficultyToPerformance
baseReading    = 4 * readingRating^3
baseFlashlight = 25 * flashlightRating^2                            // Flashlight.DifficultyToPerformance (only if FL mod present, else 0)

baseCognition  = SumCognitionDifficulty(baseReading, baseFlashlight)   // see §6.1 — nerfs flashlight when reading already dominates
basePerformance = Norm(1.1; baseAim, baseSpeed, baseCognition)         // NOTE: no accuracy term feeds star rating
starRating = cbrt(basePerformance * 1.12)                              // 1.12 = PERFORMANCE_BASE_MULTIPLIER
```
where the generalised p-norm is `Norm(p; x₁..xₙ) = (Σ xᵢᵖ)^(1/p)`.
[`OsuDifficultyCalculator.cs#L88-L145`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L88-L145), `Norm` at [`DiffUtils.cs#L62-L70`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Utils/DiffUtils.cs#L62-L70)

`SliderFactor` (how much of Aim comes from sliders vs circles) is a byproduct: `calculateAimDifficultyRating(aimValueWithoutSliders) / calculateAimDifficultyRating(aimValueWithSliders)`, clamped to `1` if aim value is `0`.
[`OsuDifficultyCalculator.cs#L69-L71`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L69-L71)

`Speed`, `Aim` (no-slider variant), and `Reading` also expose "difficult strain/note count" helper metrics (`CountTopWeightedStrains`/`CountTopWeightedObjectDifficulties`) — a smooth logistic count of "how many objects are near the hardest strain", used later to scale the pp miss-penalty (§6.4), computed as:
```
consistentTop = difficultyValue * (1 - DecayWeight)        // StrainSkill-style skills
   or          difficultyValue / ObjectWeightSum            // HarmonicSkill-style skills
count = Σ Logistic(x/consistentTop; midpointOffset=0.88, multiplier=10, maxValue=1.1)
Logistic(x; m, k, max) = max / (1 + e^(k·(m - x)))
```
[`StrainSkill.cs#L69-L81`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/StrainSkill.cs#L69-L81), [`HarmonicSkill.cs#L87-L101`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game/Rulesets/Difficulty/Skills/HarmonicSkill.cs#L87-L101)

### 1.5 Skills instantiated for osu!standard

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

---

## 2. Aim skill

`Aim`'s per-object strain input is a probabilistic blend of three independent evaluators, not one aim formula.
[`Aim.cs#L68-L122`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Aim.cs#L68-L122)

```
snap    = SnapAimEvaluator.EvaluateDifficultyOf(current, includeSliders) * 70.9
agility = AgilityEvaluator.EvaluateDifficultyOf(current)                 * 2.35
flow    = FlowAimEvaluator.EvaluateDifficultyOf(current, includeSliders) * 242.0

combinedSnap = Norm(1.2; snap, agility)                 // agility (rate of velocity change) folds into "snap" side
pSnap = Logistic(-7.27 * ln(flow / combinedSnap))        // symmetric probability: f(x)+f(1/x)=1
pFlow = 1 - pSnap

total = (combinedSnap * pSnap + flow * pFlow) * 1.12     // 1.12 = skill_multiplier_total
total *= 0.985 + max(0, OverallDifficulty)^2 / 4000       // small OD-scaling bonus
```
The probability model treats every object as "snapped" (cursor stops/aims discretely) OR "flowed" (cursor is continuously moving through the object) with a smooth logistic split based on the ratio of the two evaluators' outputs — chosen so `flow/combinedSnap → 0` gives pure snap, `→∞` gives pure flow.
[`Aim.cs#L91-L142`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Aim.cs#L91-L142)

Also: `OsuModTouchDevice` dampens `snapDifficulty` by `^0.89` before recombining (agility left alone — agility is claimed to already represent touch-device difficulty reasonably); `OsuModRelax` scales `combinedSnap *= 0.75`, `flow *= 0.6`; `OsuModMagnetised` scales total difficulty down by `(1 - attractionStrength)`.

### 2.1 `SnapAimEvaluator` — discrete/"jump" aiming

Reads (per object, `IncludeSliders` toggles whether slider-follow "lazy" distance is used vs raw jump distance):
- **velocity** = `distance / AdjustedDeltaTime` (extended through a preceding slider's travel distance if applicable)
- **wide-angle bonus**: `Smoothstep(angle; 40°, 140°)`, nerfed if the *previous* object's angle was similarly wide (anti-repetition), scaled by velocity computed with a `time^1.45` exponent instead of linear time, and further reduced if the current/prev/prev-prev objects are nearly collinear ("back and forth through a middle point")
- **acute-angle bonus**: `Smoothstep(angle; 140°, 40°)` (inverse direction — rewards *sharp* angles), only applied when consecutive rhythms are within 1.25× of each other, gated by a BPM-based smootherstep (only kicks in above ~300 BPM 1/2 and > 1 diameter distance) — the larger of the wide/acute bonus (each × its own multiplier, `9.67`/`2.41`) is added to snap difficulty
- **velocity-change bonus**: rewards overlapping/near-stationary jumps whose velocity is changing rapidly between consecutive objects, penalised quadratically for simultaneous rhythm changes
- **wiggle bonus**: small bonus for jumps in `[radius, 3×diameter]` with sharp turn-back angles (`<110°` on both sides) — models "wiggle" patterns
- **slider velocity bonus**: `sliderBonus = TravelDistance/TravelTime` (raised to `^0.75` if `≥1`), × `1.5`, added when current object is a slider and `IncludeSliders`
- **repeated-vector-angle nerf** (`vectorAngleRepetition`): looks back up to 6 same-rhythm-section objects and penalises snap difficulty (down to as low as ~15% via `maximum_repetition_nerf=0.15`) when the *movement vector angle* (`NormalisedVectorAngle`), not just the turning angle, keeps repeating — i.e. genuinely identical spacing patterns are nerfed even if turning angle metrics alone wouldn't catch it
- **small-circle bonus** (`SmallCircleBonus`) and a **high-BPM bonus** `1/(1 - 0.03^(t/1000))` are applied multiplicatively at the end

[`SnapAimEvaluator.cs#L12-L221`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/SnapAimEvaluator.cs#L12-L221)

### 2.2 `AgilityEvaluator` — cursor acceleration/velocity-change capacity

Much simpler: `distance = prevTravelDistance + LazyJumpDistance`, capped at `1.2` diameters, scaled `/AdjustedDeltaTime`, times `SmallCircleBonus^1.5` and a high-BPM bonus `1/(1-0.2^(t/1000))`. Intended to isolate "how fast can the cursor change direction/speed" independent of angle geometry.
[`AgilityEvaluator.cs#L12-L44`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/AgilityEvaluator.cs#L12-L44)

### 2.3 `FlowAimEvaluator` — continuous/"flow" aiming

Base velocity term similar to Snap, but: uses `sqrt(SmallCircleBonus)` (reduced CS scaling vs snap's linear), penalises rhythm changes up to `+25%`, scales by **angular velocity** (`sin(Δangle/2)·180 / (Δt·0.1)`, softened by `sqrt`) rather than static angle bonuses (consistent low-angular-velocity flow is *easier* than erratic direction changes at the same speed), adds an acute-angle penalty term (`SnapAimEvaluator.CalcAngleAcuteness`), the same velocity-change-overlap bonus as Snap (smaller multiplier `0.52`), an "all three objects overlapping → don't reward" dampener (`overlappedNotesWeight`), and slider velocity added linearly (not as a separate bonus term like Snap). Final value is raised to `^1.45` (flow scales convex with both distance and speed) then attenuated near-zero for sub-radius spacing via `Smootherstep(distance; 0, radius)`.
[`FlowAimEvaluator.cs#L13-L127`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Aim/FlowAimEvaluator.cs#L13-L127)

---

## 3. Speed skill

`Speed : HarmonicSkill` (`HarmonicScale=20`, `DecayExponent=0.9`). Per-object processing:
```
decay = 0.3 ^ (AdjustedDeltaTime/1000)
currentStrain = currentStrain*decay + SpeedEvaluator.EvaluateDifficultyOf(current) * (1-decay) * 1.16
rhythmMultiplier = RhythmEvaluator.EvaluateDifficultyOf(current)     // ≥ ~1, unbounded above
objectDifficulty = currentStrain * rhythmMultiplier
```
[`Speed.cs#L21-L67`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Speed.cs#L21-L67)

### 3.1 `SpeedEvaluator` — raw tap speed + doubletap-cheese nerf

```
strainTime = AdjustedDeltaTime, capped: strainTime /= clamp((strainTime/HitWindowGreat)/0.93, 0.92, 1)
speedBonus = BPM(strainTime) > 200 ? 0.75 * ((BPMToMs(200) - strainTime)/40)^2 : 0
speedDifficulty = (1+speedBonus) * 1000/strainTime
speedDifficulty *= highBpmBonus(deltaTime) = 1/(1 - 0.3^(t/1000))
speedDifficulty *= (1 - CalculateDoubleTapFeasibility(current, next))   // nerf if the pair is trivially "doubletappable"
```
`CalculateDoubleTapFeasibility` (on `OsuDifficultyHitObject`) estimates, from the ratio of consecutive delta-times, hit-window tightness, and jump distance, how likely a "doubletap" (hitting both notes with the same key in rapid succession without true alternation) would still pass judging — non-overlapping (`≥diameter` apart) or high-precision (small hit window relative to delta) patterns can't be cheesed, so this factor is close to 1 (no nerf) there.
[`SpeedEvaluator.cs#L12-L56`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Speed/SpeedEvaluator.cs#L12-L56), doubletap feasibility at [`OsuDifficultyHitObject.cs#L180-L196`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Preprocessing/OsuDifficultyHitObject.cs#L180-L196)

### 3.2 `RhythmEvaluator` — rhythmic complexity multiplier

This is the most involved piece of the calculator and is transcribed here at a conceptual level (full branch-by-branch fidelity requires reading the source directly):

- Walks back up to `history_objects_max=32` objects / `history_time_max=5000`ms, grouping consecutive objects with (nearly) equal delta-time into **"islands"** (`Island(delta, count)`), analogous to counting a run of the same subdivision (e.g. a triplet).
- For every point where the local delta-time changes by more than `deltaDifferenceEpsilon = 0.3 × HitWindowGreat`, it computes an `effectiveDifficulty` from the **ratio** of the old/new delta (`getEffectiveDifficulty`, a bell-curve-shaped function of the ratio's fractional part — deltas that are near-exact multiples of each other, e.g. 1/2↔1/4, are punished less than "awkward" ratios), then applies a cascade of situational multipliers: half-weight if changing into/out of a slider (easier because of the relaxed slider hit window), half-weight for "similar polarity" repeated islands (e.g. triplet→triplet-again pattern with matching parity), `0.125×` for a change that echoes one that happened one note ago, `0.65×` if the pattern is accelerating, and a repetition-count based dampener when the *exact same island shape* has already occurred (`min(3/occurrences, (1/occurrences)^power)`), plus the same doubletap-feasibility nerf as `SpeedEvaluator`.
- Single-note islands (`DeltaCount==1`) contribute a flat `0.7 * historicalDecay`; multi-note islands contribute `sqrt(effectiveDifficulty * startDifficulty) * historicalDecay` (geometric mean of the difficulty at the island's start and its transition difficulty).
- `historicalDecay = min(noteDecay, timeDecay)` linearly fades older history's contribution to zero at the 32-object / 5-second horizon.
- Final: `rhythmComplexitySum *= ReverseLerp(currentIslandLength; 22, 3)` (long, still-ongoing consistent islands are discounted), then
  ```
  multiplier = sqrt(4 + rhythmComplexitySum * 0.95) / 2      // range [1, ∞), applied multiplicatively to Speed's EMA strain
  ```
[`RhythmEvaluator.cs#L14-L275`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/Speed/RhythmEvaluator.cs#L14-L275)

### 3.3 Distance-based nerf on speed

Speed itself has **no explicit distance term** in `SpeedEvaluator`/`RhythmEvaluator` (speed is purely about *timing*, not spacing) — spacing only affects speed indirectly through `CalculateDoubleTapFeasibility`'s `distanceFactor` (closer objects are more "cheesable" via doubletap and thus nerfed more) and through the shared `OsuDifficultyHitObject.LazyJumpDistance`/`MinimumJumpTime` (a slider's travel time can extend `MinimumJumpTime` beyond the raw delta, effectively easing the *rhythm* evaluator's perceived delta for post-slider notes). There is **no separate "high distance nerf"** on Speed of the kind some historical versions had — `UNVERIFIED: whether prior lazer builds had a more explicit spacing term; not present in this commit`.

---

## 4. Flashlight skill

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

Notably, `Flashlight.DifficultyValue()` does **not** use the classic weighted-sum-of-sorted-peaks — it's a flat sum of section peaks × a short-map-length correction factor (§1.2a). `Flashlight.DifficultyToPerformance(d) = 25·d²` (quadratic, not cubic like the other three skills).
[`Flashlight.cs#L78-L90`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Flashlight.cs#L78-L90)

### 4.1 `Reading` skill (new; effectively "cognition/memorisation" difficulty, always computed)

Not explicitly requested by name in the brief but essential to this version's algorithm: `Reading : HarmonicSkill` (decay `0.8^(t/1000)`, slow — models genuine 3-second-window memorisation, `skill_multiplier=2.5`). `ReadingEvaluator` combines three sub-terms via `Norm(1.5; preemptDifficulty, hiddenDifficulty, noteDensityDifficulty)`:
- **preemptDifficulty**: grows as AR preempt time drops below `~500ms` (AR≈9.66), i.e. difficulty of processing high-AR "instant" reads, scaled by velocity and a repeated-angle nerf.
- **hiddenDifficulty** (only if HD active): grows with preempt time (longer invisible duration) and with local object density; has a special extra term for a perfectly-stacked, fully-invisible-when-clickable note pair.
- **noteDensityDifficulty**: exponential in "how many objects are visible/overlapping in the ~3s reading window" (both objects already placed and objects about to appear), soft-capped via `^0.45`.
All three are further scaled by a "constant angle nerf" (repeated/alternating angle patterns are easier to read) and a high-BPM bonus `1/(1-0.8^(t/1000))`.
[`Reading.cs#L18-L70`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Skills/Reading.cs#L18-L70), [`ReadingEvaluator.cs#L18-L273`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/Evaluators/ReadingEvaluator.cs#L18-L273)

---

## 5. Preprocessing / geometry recap (ties together §1.1 detail used by §2–4)

- **Jump vs flow vs slider distance**: `JumpDistance` (raw) vs `LazyJumpDistance`/`MinimumJumpDistance` (accounts for slider follow-circle leniency) are the two "how far did the cursor have to move" primitives every evaluator picks between via the `IncludeSliders`/`withSliderTravelDistance` flag.
- **Angle**: a single `Angle` value (radians, `[0, π]`) per object, computed once in `OsuDifficultyHitObject`, reused by Snap (wide/acute bonuses), Flow (angular velocity), Reading (constant-angle nerf) and Flashlight (angle-repeat nerf) — each evaluator applies its own `Smoothstep`/`Smootherstep` window over the same raw angle rather than recomputing geometry.
- **Slider-velocity bonuses**: every skill that cares about sliders (Aim/Snap, Aim/Flow, Speed's rhythm via slider-aware island logic, Flashlight) reads `TravelDistance`/`TravelTime`/`LazyTravelDistance` computed once in `computeSliderCursorPosition`, not per-evaluator.

---

## 6. Combining skills into pp (single play, no top-play 0.95ⁿ weighting)

`OsuPerformanceCalculator.CreatePerformanceAttributes` computes 4 component values and combines them with the same generalised norm used for star rating:
```
totalValue = Norm(1.1; aimValue, speedValue, accuracyValue, cognitionValue) * multiplier
```
where `multiplier` starts at `PERFORMANCE_BASE_MULTIPLIER = 1.12`, then:
- `×max(0.90, 1 - 0.02·effectiveMissCount)` if `NoFail` is enabled
- `×(1 - (spinnerCount/totalHits)^0.85)` if `SpinOut` is enabled

[`OsuPerformanceCalculator.cs#L134-L180`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L134-L180)

### 6.1 `cognitionValue` (Flashlight + Reading merge)

```
SumCognitionDifficulty(reading, flashlight):
    if reading <= 0:    return flashlight
    if flashlight <= 0: return reading
    return Norm(1.1; reading, flashlight * clamp(flashlight/reading, 0.25, 1.0))
```
i.e. Flashlight's pp contribution is discounted (down to 25% of its raw value) whenever Reading difficulty is much larger — the two skills overlap conceptually (both measure "cognitive"/visual difficulty) so they aren't simply additive.
[`OsuDifficultyCalculator.cs#L126-L136`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuDifficultyCalculator.cs#L126-L136)

### 6.2 Aim pp

```
aimDifficulty = AimDifficulty (the rating from §1.3)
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

### 6.3 Speed pp

```
speedValue = 4 * SpeedDifficulty^3
if misses: speedValue *= missPenalty(effectiveMissCount + speedEstimatedSliderBreaks, SpeedDifficultStrainCount)
speedValue *= speedHighDeviationMultiplier          // §6.5
effectiveHitWindow = 20 * (4 / SpeedDifficulty)^0.35      // higher speed SR → tighter "effective OD" window
effectiveAccuracy  = erf(effectiveHitWindow / speedDeviation)
speedValue *= effectiveAccuracy^2
```
`Relax` (or an unmeasurable deviation) → speed pp is `0`.
[`OsuPerformanceCalculator.cs#L237-L271`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L237-L271)

### 6.4 Accuracy pp

```
relevantObjects = HitCircleCount + (SliderCount if using non-classic slider accuracy or ScoreV2)
betterAccuracyPercentage = ((countGreat - max(totalHits-relevantObjects,0))*6 + countOk*2 + countMeh) / (relevantObjects*6)
accuracyValue = 1.52163^OD * betterAccuracyPercentage^24 * 2.83
accuracyValue *= relevantObjects<1000 ? (relevantObjects/1000)^0.3 : (relevantObjects/1000)^0.1
[Blinds ×1.14 / Traceable AR-based bonus]
```
`Relax` → accuracy pp is `0`. Note the extreme `^24` exponent on accuracy percentage — this pp component is near-zero unless accuracy is very close to 100%.
[`OsuPerformanceCalculator.cs#L273-L312`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L273-L312)

### 6.5 Reading & Flashlight pp

```
readingValue = 4 * ReadingDifficulty^3
if misses: readingValue *= missPenalty(effectiveMissCount + aimEstimatedSliderBreaks, ReadingDifficultNoteCount)
readingValue *= accuracy^3                            // HARSH cubic accuracy scaling

flashlightValue = 25 * FlashlightDifficulty^2          // only if FL mod active, else 0
if misses: flashlightValue *= 0.97 * (1 - (effectiveMissCount/totalHits)^0.775)^(effectiveMissCount^0.875)
flashlightValue *= comboScalingFactor = min((scoreMaxCombo/MaxCombo)^0.8, 1)
flashlightValue *= 0.5 + accuracy/2                    // mild linear accuracy scaling

cognitionValue = SumCognitionDifficulty(readingValue, flashlightValue)   // §6.1, feeds into totalValue
```
[`OsuPerformanceCalculator.cs#L314-L344`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L314-L344)

### 6.6 Shared inputs

**Miss penalty** (used by aim/speed/reading, different `difficultStrainCount` per skill):
```
missPenalty(missCount, difficultStrainCount) = 0.93 / (missCount/(4·ln(max(1,difficultStrainCount))) + 1)
```
[`OsuPerformanceCalculator.cs#L539`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L539)

**`effectiveMissCount`**: `max(countMiss, estimate)`, clamped to `[0, totalHits]`. The estimate is either:
- **combo-based** (default): derived from how far `scoreMaxCombo` fell short of `MaxCombo` relative to an assumed "safe" slider-end-drop allowance — different formulas for classic vs modern (ScoreV2/lazer) slider-accuracy scoring, or
- **score-based** (`UNVERIFIED in detail` — delegated to `OsuLegacyScoreMissCalculator`, only used for classic scores with a legacy total score available).
`Relax` further inflates `effectiveMissCount` by an OD-scaled fraction of Ok/Meh judgements (models Relax's lack of a true miss state).
[`OsuPerformanceCalculator.cs#L108-L152`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L108-L152), combo-based details at [`#L346-L392`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L346-L392)

**Tap deviation** (`calculateDeviation`, feeds §6.3): treats hit-error as approximately normal, estimates σ ("deviation", ≈ classic "unstable rate"/10) from the proportion of Greats vs Oks using a one-sided 99% Wilson-score lower bound on that proportion, inverted through the normal-distribution hit window, with a variance correction for Mehs (assumed uniformly distributed) and a truncated-normal correction near the Ok-window boundary.
[`OsuPerformanceCalculator.cs#L442-L484`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L442-L484)

**Speed high-deviation nerf** (§6.3): compresses (logarithmically) any speed pp value beyond an SR/deviation-derived cutoff — models "this player's raw speed rating implies tapping precision their actual UR doesn't support, so some of it must be luck/cheese" — with a lerp back to the raw (un-nerfed) value for very tight deviations (`≤22 UR-equivalent`).
[`OsuPerformanceCalculator.cs#L488-L510`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L488-L510)

**Estimated slider breaks** (`aimEstimatedSliderBreaks`/`speedEstimatedSliderBreaks`, classic scores only): distributes the miss-count estimate between "true misses" and "slider breaks that show up as Ok/Meh" using each skill's `TopWeightedSliderFactor` attribute and a logistic function of how much combo was lost.
[`OsuPerformanceCalculator.cs#L394-L412`](https://github.com/ppy/osu/blob/b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d/osu.Game.Rulesets.Osu/Difficulty/OsuPerformanceCalculator.cs#L394-L412)

### 6.7 Final single-play pp

```
pp = Norm(1.1; aimValue, speedValue, accuracyValue, cognitionValue) * multiplier
```
This `pp` (= `totalValue`, stored as `OsuPerformanceAttributes.Total`) is the value a reimplementation should reproduce per-score. The top-plays `Σ p·0.95^(n-1)` weighting (osu-wiki, [`Performance_points/en.md`](https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Performance_points/en.md)) is a separate, account-level aggregation step applied *after* this, and was explicitly out of scope per the task brief.

---

## 7. Fields not fully detailed here (lower priority / out of core-formula scope)

- `OsuLegacyScoreSimulator.cs` / `OsuLegacyScoreMissCalculator.cs` / `Utils/LegacyScoreUtils.cs` — feed `NestedScorePerObject`, `LegacyScoreBaseMultiplier`, `MaximumLegacyComboScore` into `OsuDifficultyAttributes` and back `scoreBasedEstimatedMissCount` for classic (stable-era) scores; not required for computing SR or lazer-native-score pp. `UNVERIFIED: full internal formulas` — only skimmed via call sites, not read in full.
- `OsuModBlinds`/`OsuModTraceable`/`OsuModDeflate`/`OsuModMagnetised` bonus terms are transcribed inline above where they modify core formulas but their own definitions (e.g. exact Blinds visual mechanic) were not fetched.
- `CalculateAllLegacyCombinations` / mod-combination enumeration machinery in base `DifficultyCalculator.cs` (lines 150-263) is engine plumbing for precomputing all legacy mod combos server-side; irrelevant to a single (beatmap, mods, score) reimplementation.

## 8. Suggested reimplementation order

1. Port `OsuDifficultyHitObject` geometry (§1.1) — everything downstream depends on it being bit-for-bit right (angles, lazy distances, slider cursor walk).
2. Port `DiffUtils` helpers (§ throughout) verbatim (`Norm`, `Logistic`, `Smoothstep`/`Smootherstep`, `Erf`/`ErfInv`, `Pow`) — many skills depend on exact behavior of these, especially `Erf`/`ErfInv`'s Abramowitz–Stegun approximation (§6.6) which will not match a "more correct" erf implementation bit-for-bit.
3. Port the three strain-accumulation base patterns (§1.2 a/b/c) as generic, reusable pieces — do not hand-roll per skill.
4. Port evaluators bottom-up: `SnapAimEvaluator`/`AgilityEvaluator`/`FlowAimEvaluator` → `Aim`; `SpeedEvaluator`/`RhythmEvaluator` → `Speed`; `ReadingEvaluator` → `Reading`; `FlashlightEvaluator` → `Flashlight`.
5. Port `OsuDifficultyCalculator`'s rating/star-rating combination (§1.3–1.4) and `OsuPerformanceCalculator`'s pp combination (§6) last, since both are thin glue over the skills above — but note they reuse each other's `DifficultyToPerformance`-shaped functions, so keep those as shared, named constants rather than inlining `4*x^3`/`25*x^2` in multiple places.
