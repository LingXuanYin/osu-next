# osu! File Formats — Consolidated Reference

This document is the ground-truth reference for implementing osu! file-format parsers/encoders
(`.osu`, `.osz`/`.osk`, `skin.ini`, `.osr`) in TypeScript. It consolidates three research passes:

- `docs/research/beatmap-format.md` — `.osu` beatmap format
- `docs/research/osz-and-skin-format.md` — `.osz`/`.osk` package format and `skin.ini`
- `docs/research/replay-format.md` — `.osr` replay binary format

All source citations from the original research are preserved inline. Research dates: 2026-07-19.
Source pins: `ppy/osu-wiki` (`master`, fetched 2026-07-19), `ppy/osu` (`master`, fetched 2026-07-19),
`ppy/osu-framework` (`master`), `adamhathcock/sharpcompress` (`master`), `kionell/osu-parsers` (`master`).
Line numbers in cited files may drift as upstream changes; URLs are otherwise stable.

A "faithful web port" targeting the corpus of existing ranked/loved/graveyard maps should implement
the **v14 behaviour** for `.osu` files (osu!stable's format, and lazer's stable-compatible export).
Lazer-only extensions (format v128+: float coordinates, B-spline degree suffix, >3-point perfect
curves, multi-segment-typed sliders) are noted where relevant but are not required for compatibility
with existing ranked/loved content.

---

# Part 1 — `.osu` Beatmap Format

**Primary sources**

- Wiki (spec prose): [`wiki/Client/File_formats/osu_(file_format)/en.md`](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md) — raw: `https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md`. Note: this page moved at some point from the historically-documented `wiki/osu!_File_Formats/Osu_(file_format)/en.md` path to `wiki/Client/File_formats/osu_(file_format)/en.md`; the old path 404s today.
- Wiki: [`wiki/Beatmap/Stack_leniency/en.md`](https://github.com/ppy/osu-wiki/blob/master/wiki/Beatmap/Stack_leniency/en.md)
- Reference decoder: [`osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs)
- Reference decoder base: [`osu.Game/Beatmaps/Formats/LegacyDecoder.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyDecoder.cs)
- Hit object parsing: [`osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs), `ConvertSlider.cs`, `ConvertHitCircle.cs`, `ConvertSpinner.cs`, `ConvertHold.cs`, `ConvertHitObject.cs` (same directory)
- Legacy enums: [`osu.Game/Beatmaps/Legacy/`](https://github.com/ppy/osu/tree/master/osu.Game/Beatmaps/Legacy) (`LegacyHitObjectType.cs`, `LegacyHitSoundType.cs`, `LegacySampleBank.cs`, `LegacyEffectFlags.cs`, `LegacyEventType.cs`)
- Slider path math: [`osu.Game/Rulesets/Objects/SliderPath.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs), [`osu.Game/Rulesets/Objects/Types/PathType.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Types/PathType.cs)
- Curve approximation: [`osu.Framework/Utils/PathApproximator.cs`](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs), [`osu.Framework/Utils/CircularArcProperties.cs`](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/CircularArcProperties.cs)
- Stacking: [`osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs`](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs)
- Hit object base / stack offset / CS→scale / AR→preempt: [`osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs`](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs), [`osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs), [`osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs)
- Value-parsing bounds: [`osu.Game/Beatmaps/Formats/Parsing.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/Parsing.cs)

## 1.0 File structure & line-parsing rules

The first line of the file is `osu file format v<N>`, where `N` is the format version.
Stable's latest version is **14**; osu!(lazer)'s own encoder uses **128**
(`LATEST_VERSION = 14` / `FIRST_LAZER_VERSION = 128`).
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyDecoder.cs),
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapEncoder.cs)

Body parsing rules (from `LegacyDecoder<T>.ParseStreamInto`):

- Lines that are empty/whitespace, or whose trimmed start is `//`, are skipped entirely (not just blank — a whitespace-only line is also skipped).
- Outside of the `[Metadata]` section, an inline `//` (not at index 0) truncates the rest of the line as a comment; **inside `[Metadata]`, `//` is not stripped**, because song titles/artists may legitimately contain those characters.
- Every line has trailing whitespace trimmed (`TrimEnd`) before further processing.
- A section header is a line whose trimmed form starts with `[` and ends with `]`; the enum sections recognized are `General, Editor, Metadata, Difficulty, Events, TimingPoints, Colours, HitObjects` (plus lazer-only `Variables`, `Fonts`, `CatchTheBeat`, `Mania` which are not part of the documented stable format).
- `key: value` lines are split on the **first** `:` only, with both sides trimmed (`SplitKeyVal`, `Split(':', 2, TrimEntries)`).
- A malformed line raises an exception that is caught and logged per-line — the rest of the file continues to parse (i.e. a real client is very tolerant of garbage lines).

[Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyDecoder.cs)

The section table itself, and each section's content type, per the wiki:

| Section | Content type |
| :-- | :-- |
| `[General]` | `key: value` |
| `[Editor]` | `key: value` |
| `[Metadata]` | `key:value` (no space convention, but parser doesn't care) |
| `[Difficulty]` | `key:value` |
| `[Events]` | comma-separated lists, one event per line |
| `[TimingPoints]` | comma-separated lists, one timing point per line |
| `[Colours]` | `key : value`, RGB(A) triplets |
| `[HitObjects]` | comma-separated lists, one hit object per line |

[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

Numeric parsing bounds enforced by the reference implementation (`Parsing.cs`), useful for
input-validation parity in a from-scratch parser:

- `MAX_COORDINATE_VALUE = 131072` — any parsed `x`/`y` coordinate value throws if `|value| > 131072`.
- `MAX_PARSE_VALUE = int.MaxValue` (≈2.147×10⁹) — the default overflow bound for all other numeric fields (times, lengths, etc.).
- NaN is rejected by default (`allowNaN` must be explicitly passed as `true`); the one legitimate use of `allowNaN` is `beatLength` on timing points (see §1.2).

[Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/Parsing.cs)

## 1.1 Sections

### `[General]`

| Key | Type | Meaning | Default |
| :-- | :-- | :-- | :-- |
| `AudioFilename` | string | Audio file, relative to beatmap folder | — |
| `AudioLeadIn` | int | ms of silence before audio starts | 0 |
| `AudioHash` | string | *Deprecated*, unused | — |
| `PreviewTime` | int | ms offset for the audio preview; `-1` = unset | -1 |
| `Countdown` | int | `0`=none, `1`=normal, `2`=half, `3`=double | 1 |
| `SampleSet` | string | Default sample bank: `Normal`/`Soft`/`Drum` (also historically `None`, mapped to `Normal`) | `Normal` |
| `StackLeniency` | float | Multiplier 0–1 for the stacking time threshold (see §1.5) | 0.7 |
| `Mode` | int | `0`=osu!, `1`=taiko, `2`=catch, `3`=mania | 0 |
| `LetterboxInBreaks` | 0/1 | Whether breaks letterbox | 0 |
| `StoryFireInFront` | 0/1 | *Deprecated* | 1 |
| `UseSkinSprites` | 0/1 | Storyboard may use user skin's images | 0 |
| `AlwaysShowPlayfield` | 0/1 | *Deprecated* | 0 |
| `OverlayPosition` | string | `NoChange`/`Below`/`Above` — hit-circle overlay stacking vs. numbers | `NoChange` |
| `SkinPreference` | string | Preferred skin name | — |
| `EpilepsyWarning` | 0/1 | Show flashing-colours warning | 0 |
| `CountdownOffset` | int | Beats before first object that the countdown starts | 0 |
| `SpecialStyle` | 0/1 | mania "N+1" key layout | 0 |
| `WidescreenStoryboard` | 0/1 | Storyboard allows widescreen | 0 |
| `SamplesMatchPlaybackRate` | 0/1 | Samples pitch/tempo-shift with speed mods | 0 |

[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

**Undocumented-on-wiki key found in the reference decoder:** `SampleVolume` (int) — sets the
default hitsound volume percentage (`defaultSampleVolume`, default **100**) used whenever a
hit object/hit sample doesn't specify its own volume. This is a legacy key the wiki's own TODO
comment ("this is missing some functional options that are leftover from very old file formats")
acknowledges is missing. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs) (`handleGeneral`, case `"SampleVolume"`).

### `[Editor]` (editor-only, no gameplay effect)

| Key | Type | Meaning |
| :-- | :-- | :-- |
| `Bookmarks` | comma-separated ints | Bookmark times (ms) |
| `DistanceSpacing` | float | Distance-snap multiplier (clamped ≥0 on load) |
| `BeatDivisor` | int | Beat snap divisor |
| `GridSize` | int | Editor grid size |
| `TimelineZoom` | float | Object-timeline zoom (clamped ≥0 on load) |

There is also a lazer-only `VelocityPresets` key (comma-separated doubles) not part of the documented stable format. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs) (`handleEditor`).

### `[Metadata]`

`Title`, `TitleUnicode`, `Artist`, `ArtistUnicode`, `Creator`, `Version` (= difficulty name), `Source`,
`Tags` (space-separated), `BeatmapID` (int, difficulty ID), `BeatmapSetID` (int, set ID).
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

### `[Difficulty]`

| Key | Type | Range on-disk | Clamped range applied by reference decoder |
| :-- | :-- | :-- | :-- |
| `HPDrainRate` | float | 0–10 nominally | clamped to `[0, 10]` |
| `CircleSize` | float | 0–10 nominally (osu!/catch); mania uses it as key count | osu!/catch: `[0, 10]`; mania: `[1, 18]` (`MAX_MANIA_KEY_COUNT = 18`) |
| `OverallDifficulty` | float | 0–10 | clamped to `[0, 10]`; if `ApproachRate` key is absent, `ApproachRate` defaults to this value |
| `ApproachRate` | float | 0–10 | clamped to `[0, 10]` |
| `SliderMultiplier` | double | "base slider velocity in hundreds of osu! pixels per beat" | clamped to `[0.4, 3.6]` |
| `SliderTickRate` | double | ticks per beat | clamped to `[0.5, 8]` |

The AR-defaults-to-OD behaviour and all clamp bounds are from
[`LegacyBeatmapDecoder.applyDifficultyRestrictions`/`handleDifficulty`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs);
the clamp source comment cites parity with `osu!stable`'s `Beatmap.cs` restriction logic.

### `[Events]`

Syntax: `eventType,startTime,eventParams`.

- **Background**: `0,0,"filename.jpg",xOffset,yOffset` — `eventType` may be `0` or the literal string `Background`. `xOffset`/`yOffset` (int) are osu!-pixel offsets from screen centre; omit if `0,0`.
- **Video**: `Video,startTime,"filename.mp4",xOffset,yOffset` — `eventType` may be `Video` or `1`. If a `1`-typed event's filename extension isn't a known video extension, the client re-interprets it as a background (handles old maps that mislabeled backgrounds as `1`).
- **Break**: `2,startTime,endTime` — `eventType` may be `2` or `Break`.
- **Storyboard commands** (`Sprite`, `Animation`, and their sub-commands `F`,`M`,`MX`,`MY`,`S`,`V`,`R`,`C`,`P`,`L`,`T` etc.) also live in this section but are storyboard scripting syntax, out of scope here — see the wiki's Storyboard Scripting page.

If the first `Sprite` event has no background set yet, it's used as a fallback background.
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md),
[Source (decoder)](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs) (`handleEvent`).

### `[Colours]`

`Combo1`..`Combo8` (max 8 — `MAX_COMBO_COLOUR_COUNT = 8`), `SliderTrackOverride`, `SliderBorder`.
Each value is `R,G,B` (0–255 8-bit ints); an optional 4th `A` component is accepted by the parser
signature but alpha is disabled (`allowAlpha:false`) for the beatmap-level colours handler, so a
4-component colour line for beatmap colours would throw. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyDecoder.cs) (`HandleColours`).

## 1.2 `[TimingPoints]`

**Syntax:** `time,beatLength,meter,sampleSet,sampleIndex,volume,uninherited,effects`
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

| Field | Type | Meaning |
| :-- | :-- | :-- |
| `time` | decimal→ms | Start of this timing section (chronologically sorted in the file) |
| `beatLength` | decimal | **Uninherited** point: ms per beat. **Inherited** point: `-100 / SV`, i.e. a negative number whose magnitude is `100/SV` as a percentage — `-50` ⇒ `SV = 2` (2× normal slider speed), `-200` ⇒ `SV = 0.5` |
| `meter` | int | Beats per measure (ignored for inherited points) |
| `sampleSet` | int | 0=beatmap default, 1=normal, 2=soft, 3=drum |
| `sampleIndex` | int | Custom sample index; `0` = default hitsounds |
| `volume` | int | Hit-sound volume % |
| `uninherited` | 0/1 | `1` = this line sets a new BPM/measure (a "red line"); `0` = this line only changes SV/sample/effects (a "green line") |
| `effects` | int | Bit flags, see below |

**Effects bit flags** (`LegacyEffectFlags`): bit 0 (`1`) = Kiai time; bit 3 (`8`) = omit first
barline (taiko/mania only); other bits unused.
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Legacy/LegacyEffectFlags.cs)

### Deriving pixels-per-beat / slider speed

Effective **SV multiplier** for a slider at a given time = the `SliderVelocity` (`speedMultiplier`) of the closest-preceding-or-equal-time inherited (green) timing point, or `1` if none exists. It is computed at parse time directly from the raw beatLength as `speedMultiplier = beatLength < 0 ? 100.0 / -beatLength : 1`, **and is then clamped to `[0.1, 10]`** by the bindable that stores it. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs) (`handleTimingPoint`), [Source (clamp)](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/ControlPoints/DifficultyControlPoint.cs).

Slider velocity in **osu! pixels per beat**:

```
pixelsPerBeat = SliderMultiplier * 100 * SV
```

Slider velocity in **osu! pixels per millisecond**:

```
velocity = pixelsPerBeat / beatLength     // beatLength taken from the governing UNINHERITED point at this time
```

Time (ms) to complete **one pass** of a slider whose path length is `length` osu! pixels:

```
timePerSpan = length / velocity = length * beatLength / (SliderMultiplier * 100 * SV)
```

Total slider duration = `timePerSpan * slides` (`slides` = repeat count + 1, i.e. span count).
[Source (formula + derivation)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md),
confirmed against the reference implementation's `ConvertSlider`:
`scoringDistance = 100 * SliderMultiplier * SliderVelocityMultiplier; Velocity = scoringDistance / timingPoint.BeatLength; Duration = SpanCount * Distance / Velocity`.
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertSlider.cs)

### Control-point application order & edge cases

- `beatLength` is allowed to be `NaN` **only on inherited (green) points** — this is a historical
  quirk some ranked maps abuse to disable slider tick generation entirely at that point (an
  uninherited/red point with NaN beatLength is a hard parse error).
  When `beatLength` is NaN: `speedMultiplier` stays `1` (NaN comparisons are always false) and
  tick generation (`GenerateTicks`) becomes `false` for that section.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs)
- Multiple control-point "flavours" (timing/BPM, difficulty/SV, sample, effect) can be attached to
  the same `time`; the reference decoder buffers all points at one timestamp and flushes them
  together, applying "non-timing-change" (green-line) attributes with priority over "timing-change"
  (red-line) attributes when both exist at the exact same ms — i.e. a green line and red line
  stacked at identical time both contribute, but conflicting duplicate control-point types from
  the later-processed (green) source win. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs) (`addControlPoint`/`flushPendingPoints`).
- A `CONTROL_POINT_LENIENCY = 5` ms fudge factor is added when resolving which sample/timing
  control point governs a hit object's samples, to route around floating point / rounding edge
  cases at exact boundary timestamps. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs)
- Beatmaps with format version `< 5` receive a flat **+24 ms** offset applied to all times on load
  (`EARLY_VERSION_TIMING_OFFSET`), correcting for a historical client-side timing bug.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs)

### Worked example (from wiki)

```
10000,333.33,4,0,0,100,1,1
12000,-25,4,3,0,100,0,1
```

Point 1 (`t=10000`, uninherited): BPM = `1/333.33*1000*60 = 180`; 4/4 time; beatmap-default sample
set; default sample index; 100% volume; kiai on.
Point 2 (`t=12000`, inherited): SV = `100/25 = 4×`; sample set → drum; kiai remains on (inherited
from previous effect state is *not* automatic — this point's own `effects` value of `1` re-asserts kiai).
[Source](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

## 1.3 `[HitObjects]`

**Syntax:** `x,y,time,type,hitSound,objectParams,hitSample`
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

- `x`,`y` — int osu! pixels in format ≤14 (float allowed only in lazer format ≥128).
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs)
- `time` — int ms.
- `type` — 8-bit flag field (`LegacyHitObjectType`):

  | Bit | Value | Meaning |
  | :-- | :-- | :-- |
  | 0 | 1 | Hit circle |
  | 1 | 2 | Slider |
  | 2 | 4 | New combo |
  | 3 | 8 | Spinner |
  | 4–6 | `0x70` | 3-bit "combo colour skip" count (only meaningful if bit 2 set) |
  | 7 | 128 | osu!mania hold |

  `ObjectTypes` mask = `Circle | Slider | Spinner | Hold` = `1|2|8|128`.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Legacy/LegacyHitObjectType.cs)

  Parsing order of precedence in the reference parser: circle → slider → spinner → hold (checked
  via `HasFlag`, so if multiple type bits are nonsensically combined, circle wins).
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs)

  **New-combo forcing rules** the reference decoder applies beyond the raw bit: the very first hit
  object in the map is always forced to start a new combo, as is the first non-spinner object
  following a spinner, and the first object following the end of a `Break` event.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs) (`createHitCircle`/`createSlider`), [Source (post-break)](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs) (`postProcessBreaks`).

- `hitSound` — 4-bit flag field (`LegacyHitSoundType`): bit0=Normal(1), bit1=Whistle(2),
  bit2=Finish(4), bit3=Clap(8). If none set, Normal plays by default.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Legacy/LegacyHitSoundType.cs)
  In every mode except mania, the skin's `LayeredHitSounds` setting (default **on**) forces the
  normal sample to also play even if bit 0 isn't set. [Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

- `hitSample` — colon-separated `normalSet:additionSet:index:volume:filename`, default `"0:0:0:0:"`
  if omitted:
  - `normalSet`/`additionSet` ∈ `{0=None/inherit, 1=Normal, 2=Soft, 3=Drum}`
    (`LegacySampleBank`). `0` on `normalSet` inherits the *timing point's* sample set; `0` on
    `additionSet` inherits from whichever set `normalSet` resolved to.
  - `index`: `0` ⇒ use the governing timing point's sample index (custom sample sets, e.g. `3` in
    `soft-hitnormal3.wav`); index `1` is the same as omitting a suffix.
  - `volume`: `1`–`100`; `0` ⇒ inherit the timing point's volume.
  - `filename`: if present, this exact file (beatmap-relative) is played instead of any
    normal/addition bank lookup, and no addition sounds play.
  - Sample filename resolution: `<sampleSet>-hit<hitSound><index>.wav`, where `index` suffix is
    omitted entirely if it's `0` or `1`. Lookup order: beatmap folder (only if `index != 0`) → skin
    (index stripped) → default game resources (index stripped).
  [Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

### Hit circles

No extra `objectParams`. `x,y,time,type,hitSound[,hitSample]`.

### Sliders

**Syntax:** `x,y,time,type,hitSound,curveType|curvePoints,slides,length,edgeSounds,edgeSets,hitSample`

- `curveType`: single letter — `B` bézier, `C` centripetal-catmull-rom (see caveat in §1.4), `L`
  linear, `P` perfect circle.
- `curvePoints`: `|`-separated `x:y` anchors *after* the leading `curveType|` token; the object's
  own `x,y` is implicitly the path's first vertex.
- `slides` (int): repeat count + 1 (i.e. total pass count, "span count").
  Values `> 9000` are rejected as a corrupt-file guard by the reference parser.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs)
- `length` (decimal, optional): target path length in osu! pixels; if `0` or absent, the path's
  own geometric length is used with no truncation/extension (see §1.4.3).
- `edgeSounds` (optional, `|`-separated ints): one hit-sound flag set per **node** (start, each
  repeat, end) — `nodes = slides + 1`.
- `edgeSets` (optional, `|`-separated `normalSet:additionSet`): per-node sample-set override,
  same semantics as the base `hitSample` fields.
- Trailing `hitSample` (optional, same colon syntax as circles) supplies the *fallback* bank info
  applied uniformly to any node not covered by `edgeSounds`/`edgeSets`.
  [Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md),
  [Source (parser)](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs)

Slider body/track hitsounds (the continuous "slide"/"whistle" loop while riding the ball) reuse
the head hit object's own `hitSound`/`hitSample` (only Normal and Whistle bits are meaningful
there), filename pattern `<sampleSet>-slider<slide|whistle><index>.wav`.
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

**Zero-length-slider-with-repeats guard:** if the computed path distance is ~0 but `slides > 1`,
the reference decoder resets the repeat count to 0 (collapsing to a single-node slider) — this
neutralizes a known scoring exploit present in some ranked maps and should be replicated for score
parity, though it's explicitly *not* how osu!stable itself behaves.
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs) (`createSlider`).

### Spinners

**Syntax:** `x,y,time,type,hitSound,endTime[,hitSample]`. `x,y` are ignored for gameplay and
conventionally `256,192` (playfield centre, i.e. half of the 512×384 osu! pixel playfield).
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

### Mania holds

**Syntax:** `x,y,time,type,hitSound,endTime:hitSample`
(note: `endTime` and `hitSample` are joined with `:` rather than `,` — it's a single comma-field
that is then colon-split). `y` is ignored (defaults to `192`). Column index =
`clamp(floor(x * columnCount / 512), 0, columnCount - 1)`.
[Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

## 1.4 Slider curve math

### 1.4.1 Parsing the point string into segments

The full anchor list for a slider is `[x,y] ++ curvePoints` (the head position is always the
implicit first control point). The list is then split into one or more **segments** by two rules:

1. **Explicit split** — not used in the compact `curveType|pts` line format itself (that only ever
   declares one curve-type letter per hit object in the standard v14 format); the "X|...|Y|..."
   multi-segment-with-different-types syntax the wiki mentions is a **lazer-only (v128+)** extension
   for exposing multiple differently-typed segments within one slider object. Ordinary v14 files
   always have exactly one curve-type letter per slider.
2. **Implicit split on duplicate anchors ("red anchors")** — within a single curve-type run, any
   time two *consecutive* anchors share the exact same `(x,y)`, the path is cut there: the segment
   ending at the duplicate and the segment starting after it are each independent curves of the
   declared type, sharing that point as a coincident start/end. This is what lets one `B|...` slider
   contain multiple visually-joined bézier arcs. **Exception:** for Catmull-Rom (`C`) segments, this
   split does *not* apply after the first anchor — adjacent duplicate points in a Catmull run are
   merged into one continuous segment instead of being split (a legacy-format-only quirk).
   [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs) (`convertPoints`)

   Worked example from the wiki: `B|200:200|250:200|250:200|300:150` with head `(100,100)` →
   two bézier segments: `{(100,100),(200,200),(250,200)}` (quadratic) and `{(250,200),(300,150)}`
   (degenerates to a straight line, being only 2 points). [Source](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

3. **Perfect-circle special-casing** (v14 semantics): a `P` segment is only actually rendered as a
   circular arc if it has **exactly 3 points**. If it has more, the whole segment falls back to
   being treated as **Bézier**. If it has exactly 3 but they're collinear (cross product of
   `(p1−p0)` and `(p2−p0)` ≈ 0), it falls back to **Linear** instead of attempting a
   (mathematically undefined) circumcircle.
   [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs) (`convertPoints`, format-version-gated branch)

Each segment is then independently converted to a piecewise-linear polyline (below), and the
polylines are concatenated (skipping a duplicate leading vertex where two consecutive segments'
polylines touch) to form the slider's full render path.
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs) (`calculatePath`)

### 1.4.2 Per-curve-type flattening algorithm

**Linear (`L`).** Trivial — the polyline *is* the control-point list, no subdivision.
[Source](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs) (`LinearToPiecewiseLinear`)

**Bézier (`B`).** A segment of `n` control points is treated as a single true Bézier curve of
degree `n−1` (*not* auto-subdivided into cubics — high-point-count segments do produce
high-degree Bézier curves, which is why mappers avoid long undivided `B` runs). It's flattened by
**adaptive recursive subdivision** (a form of de Casteljau's algorithm):

```
function isFlatEnough(pts):
    for i in 1..len(pts)-2:
        # discrete 2nd derivative ≈ local curvature
        if |pts[i-1] - 2*pts[i] + pts[i+1]|² > (2 * TOLERANCE)²:
            return false
    return true

function subdivide(pts):
    # De Casteljau midpoint split into left/right control-point sets of equal length
    ...  # standard repeated-averaging construction

function flatten(pts, out):
    if isFlatEnough(pts):
        out += deCasteljauPolylineSameCount(pts)   # emits len(pts) points along the curve
    else:
        (left, right) = subdivide(pts)
        flatten(left, out); flatten(right, out)
```

`TOLERANCE = 0.25` osu! pixels (`BEZIER_TOLERANCE`). The recursion is implemented iteratively via
an explicit stack (depth-first) rather than true recursion, purely for perf/stack-safety — behaviour
is identical to the recursive form above.
[Source](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs) (`BSplineToPiecewiseLinear`, `bezierIsFlatEnough`, `bezierSubdivide`, `bezierApproximate`)

> Lazer-only note: in the current lazer codebase, `PathType.BEZIER` is implemented as a special
> case of a generalized B-spline-to-Bézier conversion (`BSplineToBezier`/Boehm's algorithm) with
> `degree == pointCount − 1`, which is mathematically a no-op that degenerates to exactly the
> classic single-Bézier-per-segment behaviour described above. Lazer additionally supports an
> **explicit B-spline degree** via a `B3`, `B4`, … suffix on the curve-type letter (format v128+
> beatmaps only) — not present in any v14 file, so a v14-only implementation can ignore
> `PathType.BSpline(degree)` entirely and just implement plain Bézier.
> [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Types/PathType.cs),
> [Source](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs) (`bSplineToBezierInternal`)

**Perfect circle (`P`).** Given exactly 3 non-collinear points `a,b,c` (head, then the 2 anchor
points):

1. Compute the circle's centre via the standard circumcentre-from-3-points formula (Cartesian
   coordinates form):
   ```
   d = 2 * (a.x*(b−c).y + b.x*(c−a).y + c.x*(a−b).y)
   centre.x = (|a|²*(b−c).y + |b|²*(c−a).y + |c|²*(a−b).y) / d
   centre.y = (|a|²*(c−b).x + |b|²*(a−c).x + |c|²*(b−a).x) / d
   ```
2. `radius = |a − centre|`.
3. `thetaStart = atan2(a − centre)`, raw `thetaEnd = atan2(c − centre)`, normalized so
   `thetaEnd ≥ thetaStart` (add `2π` while less).
4. Direction: default `+1`, `thetaRange = thetaEnd − thetaStart`; but if point `b` lies on the
   *clockwise* side of chord `a→c` (tested via the sign of the dot product between `b−a` and the
   perpendicular of `c−a`), flip `direction = −1` and `thetaRange = 2π − thetaRange` (go the "long
   way" around, through `b`).
5. Arc is sampled at `N` evenly spaced points, where
   `N = radius*2 ≤ 0.1 ? 2 : max(2, ceil(thetaRange / (2*acos(1 − 0.1/radius))))` — i.e. enough
   points that consecutive chord deviation from the true arc stays under a **0.1 px** tolerance
   (`circular_arc_tolerance`). Point `i`: `centre + radius * (cos θᵢ, sin θᵢ)`,
   `θᵢ = thetaStart + direction * (i/(N−1)) * thetaRange`.

[Source](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/CircularArcProperties.cs), [Source](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs) (`CircularArcToPiecewiseLinear`)

**Catmull-Rom (`C`).** ⚠️ **Naming caveat**: both the wiki and the codebase's comments call this
"centripetal" Catmull-Rom, but the actual formula implemented is the classic **uniform**
Catmull-Rom parameterization (fixed tangent scale of `0.5`, uniform `t ∈ [0,1]` steps) — it is
**not** re-parameterized by chord length (`√distance`) the way a true centripetal spline would be.
A faithful port must use the uniform formula below, not a "real" centripetal implementation, or
curve shapes will not match the game for non-uniformly-spaced anchors.

For each consecutive 4-point window `(v1,v2,v3,v4)` taken from the (virtually padded) control-point
list — where the very first window duplicates `v1=v2` and the very last window extrapolates
`v4 = v3 + (v3 − v2)` — 50 linear steps (`catmull_detail = 50`) are emitted between `v2` and `v3` via:

```
p(t) = 0.5 * ( 2*v2
             + (-v1 + v3)*t
             + (2*v1 - 5*v2 + 4*v3 - v4)*t²
             + (-v1 + 3*v2 - 3*v3 + v4)*t³ )     for t in [0, 1]
```

giving `50 × (pointCount − 1)` segments overall.
[Source](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs) (`CatmullToPiecewiseLinear`, `catmullFindPoint`)

An optional "optimise Catmull" post-pass (removing sub-6px "bulbs" that form around stacked
duplicate knots) exists in lazer's `SliderPath` but is **off by default**
(`OptimiseCatmull = false`) and is described in its own source comment as changing the path shape
and therefore something that "should therefore not be used" — skip it for a faithful port.
[Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs)

### 1.4.3 Length truncation / extension

After all segments are flattened and concatenated into one polyline with a cumulative-arclength
table, the file's declared `length` (if present and nonzero) is reconciled against the polyline's
actual geometric length (`calculatedLength`):

- **`length` > geometric length (extend):** the *final* vertex of the polyline is pushed further
  out along the direction of the last segment (`normalize(last − secondToLast)`) by exactly the
  missing distance — i.e. a straight-line extrapolation tacked onto the end, as the wiki states.
  Exception: if the last two polyline points already coincide (a truly zero-length final segment,
  direction undefined), extension is skipped entirely and the path just stays as computed (a
  documented osu!stable-compat quirk).
- **`length` < geometric length (truncate):** vertices (and their cumulative-length entries) are
  dropped from the end while the last remaining cumulative length is still ≥ target length; then
  the new final vertex is pulled back along the last remaining segment's direction to land at
  exactly `length`.
- **`length` ≤ 0 after this process:** the path collapses to a single point (cumulative length
  table becomes `[0]`).

```
function reconcileLength(path: Vec2[], cumLen: number[], targetLen: number):
    if lastTwoPointsEqual(path) and targetLen > cumLen[last]:
        return  # skip extension, degenerate case
    cumLen.pop()  # last entry always needs recompute
    end = path.length - 1
    if cumLen[last] > targetLen:  # will shorten further below anyway
        while cumLen.length > 0 and cumLen[last] >= targetLen:
            cumLen.pop(); path.pop(); end--
    if end <= 0:
        cumLen.push(0); return
    dir = normalize(path[end] - path[end-1])
    path[end] = path[end-1] + dir * (targetLen - cumLen[last])
    cumLen.push(targetLen)
```

[Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs) (`calculateLength`)

The ball/track position at slider progress `p ∈ [0,1]` is then a straightforward arclength-based
lerp between the two bracketing polyline vertices found via binary search on the cumulative-length
table. [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs) (`PositionAt`, `interpolateVertices`)

## 1.5 Hit object stacking algorithm

Stacking is an **osu!(-ruleset)-specific** post-process (`OsuBeatmapProcessor`), not a generic
beatmap-format concept — taiko/catch/mania don't stack. It runs once, after the whole beatmap
(all sections + all hit objects with their timing-derived defaults) is fully parsed.
[Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs)

### Constants & derived values

- `STACK_DISTANCE = 3` osu! pixels — the max centre-to-centre distance for two objects to be
  considered "the same spot" for stacking purposes.
- `stackThreshold = floor(TimePreempt) * StackLeniency` — the max time gap (ms) between objects
  for them to still be candidates for the same stack. `StackLeniency` is the beatmap's
  `[General] StackLeniency` value (default 0.7, range 0–1); `TimePreempt` is the AR-derived
  approach time for the *later* object in the pair being compared.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) (`calculateStackThreshold`), corroborated by the wiki's Stack Leniency page.
  [Source (wiki)](https://github.com/ppy/osu-wiki/blob/master/wiki/Beatmap/Stack_leniency/en.md)
- **AR → `TimePreempt` (ms)**, piecewise-linear around AR=5 (`PREEMPT_MIN=450` at AR10,
  `PREEMPT_MID=1200` at AR5, `PREEMPT_MAX=1800` at AR0), then floored to an integer:
  ```
  TimePreempt = AR <= 5 ? 1800 - 120*AR : 1950 - 150*AR      // then floor()
  ```
  (Derived from the generic two-piece `DifficultyRange(diff,min,mid,max)` helper applied to
  `(1800, 1200, 450)`; closed form algebraically simplified and verified against the known
  community-documented constants. See also `ALGORITHMS.md` §2 for the general-purpose form used
  by the difficulty calculator.)
  [Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs) (`PREEMPT_MIN/MID/MAX`, `ApplyDefaultsToSelf`), [Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs) (`DifficultyRange`, `DifficultyRangeInt`)
- **CS → object `Scale`** (a 0–1 multiplier on the base 64px object radius):
  ```
  Scale = (1 - 0.7 * (CS - 5) / 5) / 2 * fudge
        = (0.85 - 0.07 * CS) * fudge
  radius = 64 * Scale
  ```
  where `fudge = 1.00041` (`broken_gamefield_rounding_allowance`) is applied for actual gameplay
  objects (including for the stack-offset calc below) to preserve pixel-for-pixel replay parity
  with a historical widescreen-rounding bug — it is **not** applied to purely cosmetic/UI scale
  computations elsewhere in the client. Without the fudge factor this reduces to the
  well-known closed form `radius = 54.4 - 4.48 * CS`.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs) (`CalculateScaleFromCircleSize`), [Source (fudge applied)](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs) (`ApplyDefaultsToSelf`)
- **Per-object visual stack offset** applied once `StackHeight` (a signed integer, can be
  negative) is known:
  ```
  StackOffset = Vector2(StackHeight * Scale * -6.4)     // same value applied to both x and y
  StackedPosition = Position + StackOffset
  ```
  i.e. each additional stack level nudges the object `6.4 * Scale` osu!-pixels up-and-left (or
  down-and-right for negative `StackHeight`).
  [Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs) (`StackOffset`)

### The algorithm itself (format version ≥ 6 — i.e. essentially all real-world maps)

Older beatmaps (`BeatmapVersion < 6`) use a simpler, slightly buggy legacy algorithm
(`applyStackingOld`, single forward pass, uses `EndTime` where the modern one intentionally
doesn't) — described briefly at the end; implement the modern algorithm below for anything
practical.
[Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) (`ApplyStacking`)

Inputs: `hitObjects` sorted by `StartTime` (circles, sliders, spinners — spinners never
participate but must remain in index order since they factor into "closest neighbour" scans).
All `StackHeight` reset to 0 first.

**Pass 1 — find the true end of the stacking chain (backward scan, extends `endIndex`).**
Walking `i` from the last object backward, follow chains of "N is close enough in time and
position to be stacked under/with the current base" forward (`n` increasing) to find how far the
influence of position/timing proximity propagates; this just widens the working window
(`extendedEndIndex`) to make sure no relevant neighbour is excluded from pass 2 — it does not
itself assign final `StackHeight` values (only tentatively zeroes objects it touches).

**Pass 2 — reverse pass assigning actual stack heights**, iterating `i` from `extendedEndIndex`
down to `startIndex+1`, skipping any object that already has a nonzero `StackHeight` or is a
spinner:

- **If `objectI` is a hit circle:** scan backward (`n` from `i-1` down to 0) while the time gap
  to each candidate's end-time stays within `stackThreshold` (using **integer-truncated**
  `(int)StartTime - (int)EndTime`, matching a stable quirk). For each candidate `objectN`:
  - If `objectN` is a **slider** whose *end* position is within `STACK_DISTANCE` of `objectI`'s
    position: this is the "hit circles resting on a slider's tail" case. All objects from `n+1`
    to `i` whose position matches the slider's end position get their `StackHeight` decremented
    by `(objectI.StackHeight - objectN.StackHeight + 1)` — i.e. they stack **downward** (negative
    height) instead of upward, so they visually cascade away from the slider tail rather than
    burying it. Then **stop** the inward scan (the slider itself gets height 0 here and is
    resolved as its own base case later in the outer loop).
  - Else if `objectN`'s position is within `STACK_DISTANCE` of `objectI`'s position: chain them —
    `objectN.StackHeight = objectI.StackHeight + 1`, then continue scanning with `objectI = objectN`
    (walk the chain further back).
- **If `objectI` is a slider:** scan backward while `objectI.StartTime - objectN.StartTime` stays
  within `stackThreshold`. Any `objectN` whose **end** position is within `STACK_DISTANCE` of
  `objectI`'s (head) position gets `StackHeight = objectI.StackHeight + 1`, and the walk continues
  from that object — sliders **always** stack positively (upward) once one is found to anchor a
  chain.

```
function applyStacking(objs, startIndex, endIndex):
    extendedEndIndex = widen(endIndex)          # pass 1, see prose above
    extendedStartIndex = startIndex
    for i in extendedEndIndex downTo startIndex+1:
        objectI = objs[i]
        if objectI.stackHeight != 0 or objectI is Spinner: continue
        threshold = calculateStackThreshold(objectI)

        if objectI is HitCircle:
            n = i
            while --n >= 0:
                objectN = objs[n]
                if objectN is Spinner: continue
                if int(objectI.startTime) - int(objectN.endTime) > threshold: break
                if n < extendedStartIndex:
                    objectN.stackHeight = 0; extendedStartIndex = n
                if objectN is Slider and dist(objectN.endPos, objectI.pos) < STACK_DISTANCE:
                    offset = objectI.stackHeight - objectN.stackHeight + 1
                    for j in n+1..i:
                        if dist(objectN.endPos, objs[j].pos) < STACK_DISTANCE:
                            objs[j].stackHeight -= offset
                    break
                if dist(objectN.pos, objectI.pos) < STACK_DISTANCE:
                    objectN.stackHeight = objectI.stackHeight + 1
                    objectI = objectN
        elif objectI is Slider:
            n = i
            while --n >= startIndex:
                objectN = objs[n]
                if objectN is Spinner: continue
                if objectI.startTime - objectN.startTime > threshold: break
                if dist(objectN.endPos, objectI.pos) < STACK_DISTANCE:
                    objectN.stackHeight = objectI.stackHeight + 1
                    objectI = objectN
```

[Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) (`applyStacking`)

**Legacy algorithm (`BeatmapVersion < 6`, `applyStackingOld`), briefly:** single forward pass over
`i`; for each object not already stacked, scans forward `j` while
`hitObjects[j].StartTime − stackThreshold ≤ startTime` (where `startTime` is updated to the last
matched object's own `StartTime`, and `stackThreshold` uses `hitObjects[i]`'s preempt, not
`hitObjects[j]`'s). Matches on head-to-head proximity increment `StackHeight` on the current
object directly; matches against the current object's tail (if it's a slider) instead decrement a
running `sliderStack` counter applied to the matched note. This version is known-buggy (uses
`StartTime` where stable used `EndTime`, deliberately preserved for compatibility with specific old
ranked maps) — only implement it if pixel-parity with sub-v6 maps is required.
[Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) (`applyStackingOld`)

**Additional pre-step:** before stacking, every non-spinner hit object with `NewCombo == false`
is forced to `NewCombo = true` if it's the very first object or if the previous object was a
spinner (belt-and-suspenders duplicate of the decoder-level rule in §1.3, re-applied here because the
editor can mutate combos after decode). [Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) (`PreProcess`)

---

# Part 2 — `.osz` Package Format

Sources: `ppy/osu-wiki` (raw.githubusercontent.com/ppy/osu-wiki/master/wiki/...) and `ppy/osu` client source (raw.githubusercontent.com/ppy/osu/master/osu.Game/...).

## 2.1 What it is

`.osz` is officially just described as an "overall file archive, containing beatmaps and any additional resources such as skin or hitsounds" — i.e. a **beatmapset** package.
Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osz_(file_format)/en.md

Structurally it is a standard **ZIP archive** (not a custom container format) — confirmed by the client reading it with a general-purpose ZIP archive reader (see §2.4 below), the same code path used for `.osk` skin archives. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs

The sibling `.osk` format ("skin archive") is described identically as "a file archive containing an osu! skin folder" — i.e. the zipped contents of a skin directory, read through the same `ZipArchiveReader`.
Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osk_(file_format)/en.md

## 2.2 Contents / how multiple difficulties relate

A `.osz` is a **beatmapset**: a flat collection of files at (effectively) one directory level containing:

- One or more `.osu` files — one per difficulty. Each `.osu` file is a self-contained, human-readable text file with its own `[General]`, `[Editor]`, `[Metadata]`, `[Difficulty]`, `[Events]`, `[TimingPoints]`, `[Colours]`, and `[HitObjects]` sections, in that order. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md
- Audio file(s) — each `.osu` file references its own track via `AudioFilename` in `[General]` ("Location of the audio file relative to the current folder"). In practice all difficulties in a set normally point at the same audio file, but the format does not enforce this — it is per-difficulty. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md
- Background image(s) / video — declared per-difficulty inside each `.osu` file's `[Events]` section using an event line `0,0,"filename",xOffset,yOffset` for the background image (a `Video`/type-`1` event using the same positional syntax for video backgrounds). Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md
- An optional storyboard `.osb` file — a separate text file (same key/event-line grammar family as `.osu`) holding the animated sprite storyboard for the set, referenced/loaded alongside whichever difficulty is played. It "stores data for an osu! storyboard" and is associated with the beatmapset as a whole rather than one difficulty. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osb_(file_format)/en.md. (A storyboard can alternatively be embedded directly inside a `.osu` file's `[Events]` section — this is standard osu! knowledge but no explicit wiki citation was found for it; see Open Questions.)
- Optional custom hitsound samples (`.wav`/`.mp3`/`.ogg`) and an optional beatmap-local `skin.ini` + skin sprites — a beatmap can ship a partial or full skin override that only applies while playing that beatmapset (see Part 3). Accepted audio formats for skinnable sounds are explicitly "`.wav`, `.mp3`, and/or `.ogg`". Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md

There is no manifest/index file listing the archive's contents — the client discovers difficulties by enumerating `*.osu` files in the archive and discovers referenced media by reading each `.osu`/`.osb` file's own field values (filenames are simple relative paths, case-handling is filesystem-dependent).

## 2.3 Filename / hit-sample resolution order

For a given hit sample, resolution order is: check the **beatmap**'s own files first (only if a nonzero custom `index` is specified on the hit object), then the **skin**, then the **default game resources**. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md — this is the same layered-fallback principle used for skin elements generally (Part 3).

## 2.4 Encoding notes / format quirks

- **Archive format & library**: the official client (`ppy/osu`, "lazer") does not use `System.IO.Compression`; it reads `.osz`/`.osk` via **SharpCompress** (`SharpCompress.Archives.Zip`) wrapped in a `ZipArchiveReader` class shared by both extensions. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
- **Filename encoding is NOT UTF-8 by default — it's Shift-JIS (code page 932).** This is the single most important quirk for a faithful web port. The source contains the explicit comment:
  > "Archives created by osu!stable still write out as Shift-JIS. We want to force this fallback rather than leave it up to the library/system."
  The client hard-codes `ArchiveEncoding.Default = ArchiveEncoding.Password = Encoding.GetEncoding(932)` when opening the zip, rather than trusting the zip's UTF-8 general-purpose-bit flag or auto-detection, and registers `CodePagesEncodingProvider` specifically to make CP932 available in .NET. The code even leaves a forward-looking note: "In the future we may want to change exports to set the zip UTF-8 flag and use that instead" — implying **new** exports may be UTF-8-flagged while **old** archives (and possibly some current ones) are not. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
  - **Implication for a JS/web port**: a generic browser unzip library such as [fflate](https://github.com/101arrowz/fflate) (`unzip`/`unzipSync`) will decompress the byte streams fine, but filename *decoding* in most zip libraries either trusts the UTF-8 flag or falls back to CP437 (the historical MS-DOS zip default), **not Shift-JIS**. A robust web port should decode raw filename bytes itself (e.g., check the UTF-8 flag bit in the local file header / central directory, and if unset, decode with a Shift-JIS decoder such as `TextDecoder('shift-jis')` where supported, or a JS Shift-JIS table) rather than trusting the zip library's default string decoding, to correctly read archives with CJK filenames produced by the classic client.
  - Most ASCII-only filenames (the vast majority of real-world `.osu`/audio/image filenames) round-trip fine under either encoding, so this mostly affects sets with Japanese/Chinese/Korean filenames.
- **A known reader bug** the client works around: some zip entries created by certain tools report `Size == 0` in metadata even though they contain data; `ZipArchiveReader.GetStream` falls back to reading all remaining bytes into a plain `MemoryStream` when this happens, rather than trusting the reported size. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
- **System files are filtered out** of the archive's file listing via an `ExcludeSystemFileNames()` filter (e.g. macOS `.DS_Store`/`__MACOSX` or Windows `Thumbs.db` style artifacts), implying real-world `.osz` files in the wild sometimes contain such incidental entries that must be ignored by a compliant reader. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
- No compression-level or ZIP64 requirements are documented in the wiki pages fetched; treat maximum-supported-archive-size / compression method (deflate vs store) as unconfirmed beyond "it's a standard ZIP" (see Open Questions).

---

# Part 3 — `skin.ini` Skin Format

Primary source for this whole part: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md, cross-checked against parsing logic in `LegacySkin.cs` / `LegacySkinDecoder.cs` (https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs).

**Correction to a common assumption**: `CursorRotate` is **not** its own INI section — it's an ordinary key inside `[General]`. The wiki page is explicit that only five section headers are valid in `skin.ini`: `[General]`, `[Colours]`, `[Fonts]`, `[CatchTheBeat]`, and `[Mania]`. (osu!taiko has no dedicated `skin.ini` section of its own.)

## 3.1 Value-type conventions
- Booleans are `0` (false/no) and `1` (true/yes).
- RGB colour values are written `R,G,B`; RGBA as `R,G,B,A` with alpha defaulting to `255` if omitted.
- Comma-split lists are comma-separated positive integers (used for e.g. mania per-column widths).

## 3.2 `[General]` (selected keys)

| Key | Type | Default | Meaning |
|---|---|---|---|
| `Name` | text | `Unknown` | Skin display name (used in export filename) |
| `Author` | text | *(empty)* | Skin creator credit |
| `Version` | version # or `latest` | `1.0` if a `skin.ini` exists but omits it; `latest` if no `skin.ini` file at all | Selects which era of skinning behavior/filenames apply (see versions below) |
| `AnimationFramerate` | int / `-1` | `-1` | Frame rate for animated elements; `-1` = spread all frames evenly across one second. Explicitly excludes circle overlays, sliderball, "pippidon", mania notes, and lighting animations from this rule |
| `AllowSliderBallTint` | 0/1 | `0` | Whether the active combo colour tints the slider ball |
| `ComboBurstRandom` | 0/1 | `0` | Randomize comboburst image order (not used in taiko) |
| `CursorCentre` | 0/1 | `1` | Cursor sprite origin: `0` = top-left, `1` = centered |
| `CursorExpand` | 0/1 | `1` | Cursor grows on click |
| `CursorRotate` | 0/1 | `1` | Cursor sprite continuously rotates |
| `CursorTrailRotate` | 0/1 | `1` | Cursor trail continuously rotates |
| `CustomComboBurstSounds` | comma-list of ints | *(empty)* | Combo counts that trigger a comboburst sound |
| `HitCircleOverlayAboveNumber` | 0/1 | `1` | Whether `hitcircleoverlay.png` draws above or below the hit-circle number (osu! std only; a legacy misspelling `HitCircleOverlayAboveNumer` is also honored for back-compat) |
| `LayeredHitSounds` | 0/1 | `1` | Whether `hitnormal` always plays layered under other hit sounds (not taiko) |
| `SliderBallFlip` | 0/1 | `1` | Slider ball flips horizontally when traveling in reverse (osu! std) |
| `SpinnerFadePlayfield` | 0/1 | `0` | Adds black bars over the playfield during spinners |
| `SpinnerFrequencyModulate` | 0/1 | `1` | Pitch-shifts the spin loop sound as the spinner speeds up |
| `SpinnerNoBlink` | 0/1 | `0` | Disables blink of the fully-lit spinner meter bar |

**`Version` values**: `1.0` (original 2007–2013 look: numbers baked into hitbursts, old spinner style, segmented countdown), `2.0` (introduced `@2x.png` HD asset suffix, new spinner, separated hitburst/number layers), `2.1` (taiko positioning), `2.2` (UI/thumbnail changes), `2.3` (catch: new catcher states/combobursts, deprecates `fruit-ryuuta.png`), `2.4` (mania stage scaling, hold-tail support), `2.5` (mania column upscroll/flip keys, `NoteBodyStyle`, `LightingNWidth`/`LightingLWidth`), `2.6` (per-arrow-type skinning, deprecates `play-warningarrow.png`), `2.7` (adds `comboburst-mania.png`). `latest` always tracks the newest client version and is what's used automatically when a folder has no `skin.ini` at all — the wiki notes it's "not recommended for distributed skins" since behavior can change between client versions. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md

## 3.3 `[Colours]` (note British spelling — `Colours`, not `Colors`)

| Key | Default | Notes |
|---|---|---|
| `Combo1`..`Combo8` | `255,192,0` / `0,202,0` / `18,124,255` / `242,24,57` / *(4–8 empty unless set)* | Combo colour cycle. Interestingly, per the wiki's own ordering `Combo2` is described as the *first* colour applied and `Combo1` as the *last* — worth double-checking against actual client behavior before relying on it (see Open Questions: exact combo-colour cycle order) |
| `InputOverlayText` | `0,0,0` | osu!/catch only |
| `MenuGlow` | `0,78,155` | Requires supporter; main-menu spectrum bars |
| `SliderBall` | `2,170,255` | osu! std only, used when tinting disabled |
| `SliderBorder` | `255,255,255` | osu! std only |
| `SliderTrackOverride` | *current combo colour* | osu! std only; forces a flat slider-body colour |
| `SongSelectActiveText` / `SongSelectInactiveText` | `0,0,0` / `255,255,255` | Song-select panel text colour |
| `SpinnerBackground` | `100,100,100` | Tint added to `spinner-background` |
| `StarBreakAdditive` | `255,182,193` | Colour of the `star2` particle during breaks |

Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md

## 3.4 `[Fonts]`

| Key | Type | Default | Notes |
|---|---|---|---|
| `HitCirclePrefix` | text (filename/path prefix) | `default` | Prefix for the hit-circle number digit sprites (see §3.6 digit-font convention) |
| `HitCircleOverlap` | int | `-2` | Horizontal kerning between digits; negative = overlap, positive = gap |
| `ScorePrefix` | text | `score` | Prefix for in-gameplay score digit sprites |
| `ScoreOverlap` | int | `0` | |
| `ComboPrefix` | text | `score` | Prefix for combo-counter digit sprites (defaults to reusing the score font) |
| `ComboOverlap` | int | `0` | |

Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md

## 3.5 `[CatchTheBeat]` and `[Mania]`

`[CatchTheBeat]` has three keys: `HyperDash`, `HyperDashFruit` (defaults to `HyperDash`'s colour), `HyperDashAfterImage` (defaults to `HyperDash`'s colour).

`[Mania]` is the most complex section: it is **repeated once per key-count** the skin wants to customize (each block must start with its own `[Mania]` header + `Keys: N`, e.g. separate blocks for 4K and 5K), covers full stage layout (`ColumnStart`, `ColumnWidth`, `ColumnSpacing`, `HitPosition`, `LightPosition`, `SpecialStyle`, `UpsideDown`, etc.), per-column colours (`Colour#`, `ColourLight#`), and per-column/per-note-state image filenames (`KeyImage#`, `KeyImage#D`, `NoteImage#`, `NoteImage#H/L/T`, `StageLeft/Right/Bottom/Hint/Light`, `LightingN/L`, `Hit0`..`Hit300g`). Full stage customization requires skin version ≥2.5. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md — full key table omitted here for brevity; consult the source page directly when implementing mania skin parsing.

## 3.6 Sprite filename conventions

**Resolution suffix**: any sprite file may have a `@2x` suffix (e.g. `hitcircle@2x.png`) added right before the extension to provide a double-resolution ("HD") variant; this convention was introduced in skin version 2.0. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md. The client's texture lookup explicitly strips any `@2x` a caller embedded in a *component name* first, then separately probes for a real `@2x` file and — if found — sets a `ScaleAdjust`/`ratio = 2` so the sprite renders at the same on-screen size as its 1x counterpart; the code comment notes this exists "to match stable behaviour". Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs

**Animation frame numbering** is *not* fully consistent across element families:
- Most animated elements use a **hyphenated** `-{n}` suffix starting at 0, e.g. `comboburst-{n}.png`, `followpoint-{n}.png`, `hit0-{n}.png`, `mania-hit300-{n}.png`, `LightingN-{n}.png`.
- The slider-ball animation is the documented exception: frames are `sliderb0.png`, `sliderb1.png`, … — **no hyphen** before the frame number. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/osu!/en.md

**osu! standard element filenames** (non-exhaustive; see source for full list/blend-mode/size guidance): `hitcircle.png`, `hitcircleoverlay.png`, `hitcircleselect.png` (editor only), `approachcircle.png`, `followpoint.png` (+ `-{n}` frames), `lighting.png` (kiai glow), `sliderstartcircle(overlay).png`, `sliderendcircle(overlay).png`, `reversearrow.png`, `sliderfollowcircle.png` (+ `-{n}`), `sliderb{n}.png` (ball animation, no hyphen), `sliderb-nd.png` (ball shadow layer, ignored once `sliderb.png` is custom-skinned), `sliderb-spec.png` (additive top layer), `sliderscorepoint.png` (tick), `spinner-approachcircle.png`, `spinner-rpm.png`, `spinner-clear.png`, `spinner-spin.png`; old-style spinner: `spinner-background.png` (its mere presence forces the whole spinner into old-style rendering), `spinner-circle.png`, `spinner-metre.png`; new-style (2.0+) spinner: `spinner-glow.png`, `spinner-bottom.png`, `spinner-top.png`, `spinner-middle.png`, `spinner-middle2.png`; hit-judgement particles `particle50/100/300.png` (each requires the matching `hit50/100/300.png` interface element to also be skinned); cursor family `cursor.png`, `cursormiddle.png`, `cursortrail.png`, `cursor-smoke.png`, `cursor-ripple.png`. Sources: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/osu!/en.md and https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Interface/en.md

**Digit fonts** use a `<Prefix>-N.png` naming scheme where `N` is `0`–`9` plus punctuation glyphs, e.g. default hit-circle numbers are `default-0.png`…`default-9.png` (`HitCirclePrefix` in `[Fonts]` selects the prefix; `default` if unset), the HUD score font is `score-0.png`…`score-9.png` plus `score-comma.png`/`score-dot.png`/`score-percent.png`/`score-x.png` (prefix configurable via `ScorePrefix`), and leaderboard entries use `scoreentry-0.png`…`scoreentry-9.png` + `scoreentry-comma/dot/percent/x.png`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Interface/en.md

**osu!mania element filenames**: judgement bursts `mania-hit0/50/100/200/300/300g.png` (+ `-{n}` animation frames, fixed 60 FPS loop), `comboburst-mania.png` (+ `-{n}`), column keys `mania-key1(D).png` / `mania-key2(D).png` / `mania-keyS(D).png` (idle/pressed; `D` suffix = pressed state), notes `mania-note1/2/S.png` (+ `-{n}`), long-note parts use suffixes `H` (head), `L` (body), `T` (tail) appended to the note filename, e.g. `mania-note1H.png`, `mania-note1L.png`, `mania-note1T.png` (each independently animatable with `-{n}`). Stage: `mania-stage-left/right.png`, `mania-stage-bottom.png` (+`-{n}`, overlays the whole stage including notes), `mania-stage-light.png` (+`-{n}`, multiplicative blend), `mania-stage-hint.png` (judgement-line graphic), `mania-warningarrow.png`. Lighting: `lightingL.png`/`lightingN.png` (+`-{n}`, additive blend, centered on the judgement line/lane crossing). Default key→column-role layout by key count (1 = normal, 2 = second normal variant, S = "special"/scratch column) ranges from `S` (1K) up through patterns like `1,2,1,S,1,2,1` (7K) and `1,2,1,2,S,2,1,2,1` (9K). Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/osu!mania/en.md

**Interface/HUD elements** (large catalog; highlights only): scorebar `scorebar-bg.png`, `scorebar-colour.png` (+ blend-mode changes depending on whether `scorebar-marker.png` exists), `scorebar-ki.png`/`-kidanger.png`/`-kidanger2.png` (health-zone indicators, overridden as a set by `scorebar-marker.png` if present); rank grades `ranking-{SS/S/A/B/C/D...}.png` (+ `-small` variants, `X`/`XH`/`SH` for silver grades); mode-select icons `mode-osu/taiko/fruits/mania.png` (+ `-med`/`-small`); countdown `count1/2/3.png`, `go.png`, `ready.png`; pause/fail `pause-overlay.png`, `fail-background.png`, `pause-back/continue/replay/retry.png`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Interface/en.md

## 3.7 Hitsound filename conventions

Skinnable gameplay hit sounds follow `<sampleset>-hit<type>.wav` (also accept `.mp3`/`.ogg`) for the three sample sets **normal**, **soft**, **drum**, and four hit types **normal, whistle, finish, clap**, giving the 12-file matrix:

```
normal-hitnormal.wav   normal-hitwhistle.wav   normal-hitfinish.wav   normal-hitclap.wav
soft-hitnormal.wav     soft-hitwhistle.wav     soft-hitfinish.wav     soft-hitclap.wav
drum-hitnormal.wav     drum-hitwhistle.wav     drum-hitfinish.wav     drum-hitclap.wav
```

Plus per-sampleset slider-loop/tick sounds: `<sampleset>-slidertick.wav`, `<sampleset>-sliderslide.wav` (looped while sliding), `<sampleset>-sliderwhistle.wav` (looped, only if the slider carries a whistle addition) — note only normal/whistle additions apply to the continuous slider-body sound, not finish/clap. osu!taiko additionally has its own fully separate 12-file matrix prefixed `taiko-<sampleset>-hit<type>.wav`. Spinner sounds are set-independent: `spinnerspin.wav` (looped, pitch-modulated if `SpinnerFrequencyModulate=1`), `spinnerbonus.wav`, `spinnerbonus-max.wav` (lazer-only). Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md

This matches the `.osu` hit-object `hitSample` field grammar `normalSet:additionSet:index:volume:filename`, where `normalSet`/`additionSet` are `0` (inherit from timing point/beatmap default), `1` (Normal), `2` (Soft), or `3` (Drum) — i.e. the beatmap's per-object sample-set values map directly onto which of the above filename triplet is used, and an explicit `filename` on the hit object bypasses the naming convention entirely to reference a custom-named sample file instead. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md. The beatmap-level default sample set (used when a timing point doesn't override it) is set via `[General] SampleSet: Normal|Soft|Drum`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md

Non-gameplay skinnable UI sounds (menu clicks/hovers, key presses, multiplayer chimes, etc.) are a large separate catalog documented at the Sounds wiki page and are not sample-set-dependent — e.g. `menuclick.wav`, `menuback.wav`, `applause.wav` (+ lazer-only `applause-{S,A,B,C,D}.wav` per grade), `key-press-{1..4}.wav`, `combobreak.wav`, `failsound.wav`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md

## 3.8 Skin fallback rules (per-skin → default skin)

### 3.8.1 Design principle (from `ISkinSource`)

The client models skin resolution through an `ISkinSource` abstraction whose doc comment states it exists to "properly handle component fallback across multiple layers of skins (e.g.: beatmap skin, user skin, default skin)." Consumers are expected to call `FindProvider(lookupFunction)` once to *lock* subsequent related lookups (texture + config + samples for one logical element) to the single skin layer that actually satisfies them — explicitly to avoid mixing, e.g., a hit-circle texture from one layer with a hit-circle *colour* from another. `AllSources` exposes every layer "with highest priority source first." Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/ISkinSource.cs

### 3.8.2 Mechanism (`SkinProvidingContainer`)

Fallback is implemented as a **chain of containers** in the dependency-injection hierarchy. Each `SkinProvidingContainer` "exposes an `ISkinSource` to its children," where that source "will first consider the skin provided via the constructor (if any), then fallback to any `ISkinSource` providers in the parent DI hierarchy." Concretely, `GetTexture`, `GetSample`, `GetConfig`, and `FindProvider` all: (1) check each locally-registered skin source in priority order and return the first non-null hit; (2) if none match **and** `AllowFallingBackToParent` is true, delegate the entire lookup to `ParentSource`. This nests naturally: a beatmap-skin container sits inside a user-skin container sits inside the game's default-skin container, so an element check walks beatmap → user skin → default skin, element by element (a missing texture in the beatmap skin doesn't hide the rest of that skin's other overridden elements — only that one lookup falls through). Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/SkinProvidingContainer.cs

### 3.8.3 Runtime default-skin chain (`SkinManager`)

At the top of the chain, `SkinManager.AllSources` defines the final default-skin fallback order used for resource lookups: (1) the currently selected skin; (2) if that skin is a **legacy** (stable-imported) skin and isn't already the bundled classic skin, fall back to the bundled `DefaultLegacySkin` ("classic") next; (3) if still unresolved and the current skin isn't already the bundled `TrianglesSkin`, fall back to that. The rationale given in-code is to handle the case where "a user skin doesn't have the required resources for complete display of certain elements." Note that the *actual* client-wide default skin selection (`CurrentSkinInfo`'s initial value, and what it resets to on deletion of the active skin) is the **Argon** skin, not the classic/legacy one — classic only enters the fallback chain when the active skin is itself legacy-flavoured. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/SkinManager.cs

### 3.8.4 Element-level fallback inside a legacy skin (`LegacySkin.GetConfig`/`GetTexture`/`GetSample`)

Within a single legacy (`skin.ini`-based) skin object, individual config lookups already encode "fall through to null and let a higher layer decide" behavior — e.g. combo-colour lookups return `null` (rather than a hard default) when `Configuration.ComboColours` isn't set, deferring to whatever the next layer up the `SkinProvidingContainer` chain supplies; mania per-note-style lookups likewise return `null` when unset, except `NoteBodyStyle`, which has its own explicit version-gated default (different pre-2.5 vs ≥2.5 behavior) baked directly into the skin object rather than deferred. Texture lookups strip/re-detect the `@2x` suffix as described in §3.6. Sample (hitsound) lookups fall back through several filename variants — the full lookup name, then just the last path segment, then (for hit samples using a custom sample bank) stripping the custom-bank suffix and retrying against "so-called 'universal' samples … as the last resort." Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs

### 3.8.5 Practical summary for a web port

For each individual visual/audio element (not per-skin, per-element), resolution should be:

1. **Beatmap skin** (if the current beatmap ships a `skin.ini`/sprites and the user has beatmap skins enabled) — element by element, not all-or-nothing.
2. **User's selected skin** — same per-element check.
3. **Bundled default skin resources** — the game's built-in fallback (classic-style default sprites/sounds), guaranteeing every lookup eventually resolves to *something*, even if the active skin is nearly empty.

Each of the three layers should itself do the `@2x` HD-variant check (§3.6) before deciding "not found" and falling through to the next layer, and hitsound filename resolution should follow the `<sampleset>-hit<type>[index].wav`/custom-`hitSample`-filename rules of §3.7/§2.3 at each layer independently.

---

# Part 4 — `.osr` Replay Binary Format

Sources: `ppy/osu-wiki` (raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md — note the current wiki path is under **Client → File formats**, not a separate "osu! File Formats" root) and `ppy/osu` client source, namespace `osu.Game.Scoring.Legacy` (`LegacyScoreEncoder.cs` / `LegacyScoreDecoder.cs`) plus the underlying `osu.Game.IO.Legacy` serialization helpers and the third-party `SharpCompress` LZMA implementation it depends on.

The wiki documents the format as it has existed since osu!stable; the `ppy/osu` ("lazer") source is the actual current writer/reader and is authoritative for what a modern `.osr` file contains byte-for-byte. Where the two disagree (they do, in a few places — lazer added an appended JSON blob, and lets some legacy fields go unused), this section calls it out explicitly.

## 4.1 Primitive types and the ULEB128 string encoding

Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md

| Type | Size | Notes |
|---|---|---|
| Byte | 1 | |
| Short | 2 | little-endian |
| Integer | 4 | little-endian |
| Long | 8 | little-endian |
| ULEB128 | variable | standard unsigned LEB128 varint |
| String | variable | see below |

**String encoding**: one marker byte, then — only if the marker is non-null — a ULEB128 length prefix and the UTF‑8 bytes themselves.

- Marker byte `0x00` → the string is `null`/absent; nothing else follows.
- Marker byte `0x0b` (11 decimal) → followed by a ULEB128-encoded byte length, then that many UTF‑8 bytes.

This is confirmed exactly by the actual writer/reader (`osu.Game.IO.Legacy.SerializationWriter`/`SerializationReader`, both subclass `BinaryWriter`/`BinaryReader`): the marker byte is an `ObjType` enum value, where `ObjType.NullType = 0` and `ObjType.StringType = 11 (0x0b)` (`NullType` is the first, 0-valued member; `StringType` is the 12th member of the enum, landing on 11). Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationReader.cs (enum definition, near end of file) and https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationWriter.cs:

```csharp
public override void Write(string str)
{
    if (str == null) Write((byte)ObjType.NullType);
    else { Write((byte)ObjType.StringType); base.Write(str); }
}
```

After the marker byte, the actual length-prefix + UTF‑8 bytes are produced by the *base* `BinaryWriter.Write(string)` / consumed by `BinaryReader.ReadString()` (plain .NET `System.IO.BinaryWriter`/`BinaryReader`, not shown in the osu source since it's inherited) — this is .NET's standard "7-bit encoded length" prefix, which is bit-for-bit an unsigned LEB128 varint (7 payload bits per byte, high bit = continuation). This matches the wiki's ULEB128 claim precisely.

**Implication for a TS implementation**: to read a header string field, read 1 byte; if `0x00`, treat as empty/absent; if `0x0b`, decode a ULEB128 varint for byte length, then read that many bytes as UTF‑8. To write, always use `0x0b` (even for an empty string — length 0 is valid and distinct from the null/`0x00` case), unless you specifically want to encode `null`.

Note: **byte arrays** (used for the compressed replay-data blob and the trailing lazer score-info blob) do **not** use this ULEB128 string mechanism at all — they use a plain 4-byte little-endian `Int32` length prefix (`-1` = null, `0` = empty, positive = byte count), via `SerializationWriter.WriteByteArray` / `SerializationReader.ReadByteArray`. Source: same two files above.

## 4.2 Header layout, in order

Primary source (wiki table): https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md
Cross-checked field-by-field against the actual encoder/decoder: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs (`Encode`, lines ~98-122) and https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs (`Parse`, lines ~47-148).

| # | Type | Field | Notes |
|---|---|---|---|
| 1 | Byte | Ruleset/game-mode ID | 0 = osu!, 1 = taiko, 2 = catch, 3 = mania. Written as `(byte)Ruleset.OnlineID`. |
| 2 | Integer | "Version" | See §4.2.1 — for legacy/stable scores this is the game build date (e.g. `20131216`); for lazer-produced scores it's a large `TotalScoreVersion` starting at `30000000`. |
| 3 | String (ULEB128) | Beatmap MD5 hash | Used to look up the beatmap; decoder throws `BeatmapNotFoundException` if not resolvable. |
| 4 | String (ULEB128) | Player name | |
| 5 | String (ULEB128) | Replay MD5 hash | **Not actually a hash of the replay/frame data.** The lazer encoder writes `MD5("lazer-{Username}-{Date}")`. The decoder reads it and immediately discards it (`/* MD5Hash */ sr.ReadString();`) — it is not validated on read. Treat this field as opaque/cosmetic for a from-scratch implementation; don't rely on being able to verify a replay's integrity from it. |
| 6 | Short (uint16) | count300 | |
| 7 | Short (uint16) | count100 | 100s in osu!/catch/mania, 150s in taiko |
| 8 | Short (uint16) | count50 | 50s in osu!/mania, small fruit in catch |
| 9 | Short (uint16) | countGeki | Gekis in osu!, "Max 300s" in mania |
| 10 | Short (uint16) | countKatu | Katus in osu!, 200s in mania |
| 11 | Short (uint16) | countMiss | |
| 12 | Integer (int32) | Total score | |
| 13 | Short (uint16) | Max combo | |
| 14 | Byte (bool) | Perfect/full-combo flag | Written as `MaxCombo == GetMaximumAchievableCombo()`, i.e. computed, not independently tracked. |
| 15 | Integer (int32) | Mods bitflag | Legacy stable bitflag, via `ConvertToLegacyMods` on write / `ConvertFromLegacyMods` on read. See §4.5. |
| 16 | String (ULEB128) | Life bar graph | See §4.3. **The current lazer encoder always writes an empty string here** (`getHpGraphFormatted()` is a stub — `// todo: implement, maybe?`, returns `string.Empty`). So modern lazer-exported `.osr` files have *no* HP graph data even though the field is present (as a valid zero-length string, marker `0x0b` + ULEB128 `0` + 0 bytes). Old stable-generated replays do populate it. |
| 17 | Long (int64) | Timestamp | Windows ticks (100ns units since 0001-01-01), written as `dt.ToUniversalTime().Ticks` — i.e. **UTC** ticks, reconstructed on read as `new DateTime(ticks, DateTimeKind.Utc)`. Source: `SerializationWriter.Write(DateTime)` / `SerializationReader.ReadDateTime()`, https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationWriter.cs and .../SerializationReader.cs. |
| 18 | Integer (int32) | Length of compressed replay data | This is just the standard `Int32` length prefix of the byte-array field below — not a separately named field in the source, it's `WriteByteArray`'s built-in length. |
| 19 | Byte array | Compressed replay data | LZMA-compressed frame stream — see §4.4/§4.6. Empty/zero-length is valid (no frames). |
| 20 | Long (int64) *or* Integer (int32) *or absent* | Online score ID | **Version-gated on read**: `version >= 20140721` → read as `Int64`; else `version >= 20121008` → read as `Int32`; else field is absent entirely. The **encoder always writes it as a plain `Int64`** (`sw.Write(score.ScoreInfo.LegacyOnlineID)`, no ULEB128/marker), since any lazer-produced version number is far above `20140721`. A written value of `0` is normalized to `-1` by the decoder. For a from-scratch writer targeting "current" format, always emit Int64 unconditionally after the replay blob. |
| — | (nothing) | "Additional mod info" (Double, Target Practice only) | The wiki's legacy table lists an optional trailing `Double` here, present only if the (long-defunct, cuttingedge-only) Target Practice mod is set. **The current encoder does not write this at all** — `writeModSpecificData()` exists as an extension point but its body is empty. Treat this as dead/legacy-only; a modern-format writer can skip it entirely and go straight to the JSON blob below. |
| 21 | Byte array | Compressed lazer score-info blob | **Only present/read if `version >= 30000001`** (`LegacyScoreEncoder.FIRST_LAZER_VERSION`-and-later versioning scheme). Same `Int32`-length-prefixed + LZMA-compressed encoding as the replay blob (§4.6), but the decompressed payload is **JSON**, not the frame text format — a serialized `LegacyReplaySoloScoreInfo` carrying online ID, per-judgement `Statistics`/`MaximumStatistics`, structured `Mods` (not the legacy bitflag — full mod objects/settings), `ClientVersion`, `Rank`, real user ID, `TotalScoreWithoutMods`, and pause-period data. This is the mechanism for "online score ID / additional mod data if present" — in the current format it is *this* JSON blob (mods here are richer/lossless vs. the header's lossy legacy bitflag), not literally extra fields bolted onto the fixed header. |

### 4.2.1 On the "Version" field's double meaning

Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs (constants block) and `LegacyScoreDecoder.Parse`.

`LegacyScoreEncoder.FIRST_LAZER_VERSION = 30000000`; current `LATEST_VERSION = 30000018` (as of the fetched source; it is bumped with format changes — treat the exact latest number as a moving target). The decoder sets `IsLegacyScore = version < FIRST_LAZER_VERSION`. So: a genuine osu!stable-produced replay has a real client-build version like `20131216`; a lazer-produced replay instead stores an internal scoring-format revision counter that happens to look like a huge date. Both are just a 4-byte int in the same header slot — a reader must not assume "version" means "game build date" for gating feature availability; it must compare against `30000000`/`30000001`/etc. as shown in the table above.

## 4.3 Life bar graph string format

Source (wiki, verbatim): "comma separated pairs u/v, where u is the time in milliseconds into the song and v is a floating point value from 0 - 1 that represents the amount of life you have at the given time". https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md

The wiki's prose notation "`u/v`" is describing the pair conceptually (u *and* v), not literally a `/`-delimited pair — real-world stable-generated `.osr` life-graph strings, and the field's common description elsewhere, use **`|` to separate time and HP-value within a pair, and `,` to separate pairs**: `time1|hp1,time2|hp2,...`. Practical recommendation: when *writing* an HP graph, use `time|hp` pairs joined by `,`; when *reading*, parse defensively (split on `,` for pairs, then on `|` for the two components) and don't hard-fail if the field is empty, since that's now the common case (see Open Questions for the unverified delimiter).

## 4.4 Replay data blob — pre-compression frame text format

Source: wiki (https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md) and the actual serializer, `replayStringContent` in https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs, and the parser `readLegacyReplay` in https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs.

Decompressed content (before any further processing) is one long comma-separated sequence of frames, each frame four `|`-delimited fields: `deltaTime|x|y|keys`. The wiki table names these `w|x|y|z`:

| Field | Type | Meaning |
|---|---|---|
| `w` (deltaTime) | integer-as-text (see caveat) | milliseconds since the previous frame (i.e. a **delta**, not absolute time — the reader accumulates a running `lastTime`) |
| `x` | float-as-text | cursor X, nominal playfield range 0–512 |
| `y` | float-as-text | cursor Y, nominal playfield range 0–384 |
| `z` (keys) | integer-as-text | bitflag: `M1=1, M2=2, K1=4, K2=8, Smoke=16`. K1 is always paired with M1 (`4+1=5`), K2 with M2 (`8+2=10`). In **mania**, this field's lower 20 bits instead encode the set of pressed key-columns directly (different semantic, same wire field) — `LegacyScoreDecoder.readLegacyReplay` special-cases the mania ruleset's parse limit for this reason. |

Exact source line (encoder):
```csharp
replayData.Append(FormattableString.Invariant(
    $"{time - lastTime}|{legacyFrame.MouseX ?? 0}|{legacyFrame.MouseY ?? 0}|{(int)legacyFrame.ButtonState},"));
```
Delta time is computed from an integer-rounded frame time (`(int)Math.Round(legacyFrame.Time + offset)`) because "stable could only parse integral values" (source comment) — so a faithful writer should always emit integer millisecond deltas, even though the reader tolerates floats as a fallback (see next paragraph).

**Delta-time parsing quirk (reader side, matters for round-tripping arbitrary real-world files)**: the decoder first tries `int.TryParse` on the delta field, and only falls back to `float`-parse + round if that fails. This exists specifically because some historical lazer-emitted replays (pre a 2021 fix, ppy/osu#12583) wrote fractional deltas. A from-scratch TS reader should mirror this: try integer parse, fall back to float-then-round.

**RNG seed frame**: per the wiki, "On replays set on version `20130319` or later, the 32-bit integer RNG seed used for the score will be encoded into an additional replay frame at the end of the LZMA stream, under the format `-12345|0|0|seed`." **However**, the current encoder does *not* actually embed a real seed — it unconditionally appends the literal hardcoded string:
```csharp
replayData.Append(@"-12345|0|0|0");
```
with an explicit source comment explaining why it's a hardcoded literal rather than an interpolated `$"...{seed}"`: some .NET culture/locale settings don't encode the minus sign as plain ASCII `-`, so locale-dependent minus-sign glyphs would silently corrupt this sentinel — the whole terminator is a fixed literal. On the decoder side, the seed field is parsed out positionally but explicitly discarded: `// Todo: The seed is provided in split[3], which we'll need to use at some point` — i.e. **the current official client does not actually make use of the RNG seed it nominally stores**, and in practice always stores `0` rather than a real seed. A web port should still *recognize* frames where `split[0] == "-12345"` as the terminator/seed-frame (skip them, don't treat as a real cursor-movement frame), but should not expect a meaningful seed value in current-format files, and if writing its own files, writing literal `-12345|0|0|0` is format-conformant and matches what the reference client itself does today.

**Known start-of-replay placeholder frames** (reader-side normalization, relevant if you want frame timing to match stable/lazer behavior exactly, not just "parse without crashing"): stable historically emits two placeholder frames at the very start of a replay, both at cursor position `(256, -500)` (off-screen), which the decoder explicitly strips (`legacyFrames.RemoveAt(...)` for the 2nd-then-1st such frame if found at index 1/0). There's also a specific timing-correction quirk ported from stable (`osu-stable-reference` `ReplayWatcher.cs`) for the first two/three frames' relative ordering. These are implementation quirks of the reference client's tolerance for malformed/legacy input, not part of the format's "happy path" — cite: comments + code in `readLegacyReplay`, https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs lines ~319-337.

## 4.5 Mods bitflag (header field #15)

Full table (as sourced from the osu!api wiki, reproduced by the osu-wiki page): https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md, cross-referenced at https://github.com/ppy/osu-api/wiki#mods. It's a standard `int32` bitflag; only the legacy/stable-relevant mods have bit positions (e.g. `NoFail=1, Easy=2, Hidden=8, HardRock=16, DoubleTime=64, HalfTime=256, Nightcore=512 [always OR'd with DoubleTime's 64], Flashlight=1024, Perfect=16384`, the `KeyN` mania key-count mods, `ScoreV2=1<<29`, `Mirror=1<<30`, etc.) — not reproduced in full here since it's a long enumeration better consulted directly at the source link; nothing about its layout is unusual (plain OR'd bitflags). On write, lazer converts its internal structured mod list to this legacy int via `Ruleset.ConvertToLegacyMods()`; on read it's expanded back via `ConvertFromLegacyMods()`. Note this legacy encoding is lossy for mod *settings* (e.g. a custom DT rate) — full-fidelity mod data (if present) instead lives in the trailing JSON blob's structured `Mods` array (§4.2, row 21), which a web port should prefer when available and fall back to the legacy bitflag otherwise.

## 4.6 Compression: LZMA1, classic "LZMA-alone" header framing

Source: `compress()` in https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs and `readCompressedData()` in https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs, both built on the third-party `SharpCompress.Compressors.LZMA.LzmaStream` (https://raw.githubusercontent.com/adamhathcock/sharpcompress/master/src/SharpCompress/Compressors/LZMA/LzmaStream.cs and .../LzmaEncoderProperties.cs).

**It is LZMA1, not LZMA2, and not the `.xz` container.** `SharpCompress.LzmaStream` supports both algorithms internally, selected by an `isLzma2` flag; it auto-derives that flag from the properties buffer length (`isLzma2 = properties.Length < 5`), and the encoder explicitly passes 5-byte properties + `isLzma2: false`:
```csharp
using (var lzma = LzmaStream.Create(new LzmaEncoderProperties(false, 1 << 21, 255), false, outStream))
```
This is exactly the classic **"LZMA-alone" (`.lzma`) file framing** used by the original 7-Zip SDK's `LzmaAlone`/`LZMA SDK` C reference tool — i.e. what most generic "LZMA" JS libraries (as opposed to `.xz`/LZMA2/`.7z`-container libraries) expect by default:

```
[5 bytes: LZMA properties]  [8 bytes: uncompressed size, little-endian]  [raw LZMA1 compressed stream]
```

- **Properties (5 bytes)**: byte 0 encodes `(pb*5 + lp)*9 + lc` per the standard LZMA properties formula; bytes 1–4 are the dictionary size as a little-endian `UInt32`. Encoder settings used are effectively 7-Zip's own defaults: `lc=3, lp=0, pb=2, posStateBits=2` (these four aren't independently chosen by osu — they're `LzmaEncoderProperties`'s hardcoded defaults), `dictionarySize = 1<<21` (2 MiB), `numFastBytes = 255`, `matchFinder = "bt4"`, `algorithm = 2` (max compression), `endMarker (eos) = false`. Source: https://raw.githubusercontent.com/adamhathcock/sharpcompress/master/src/SharpCompress/Compressors/LZMA/LzmaEncoderProperties.cs.
- **Size field (8 bytes)**: the *exact* uncompressed byte length is always written (manual little-endian loop on both encode and decode sides — not the `0xFFFFFFFFFFFFFFFF`/"unknown, stream until EOS" sentinel some `.lzma` producers use). Because the real size is always known, `eos=false` (no in-stream end-of-stream marker is emitted) — decoders must rely on the 8-byte size field to know when to stop, not on an end marker.
- **Payload encoding**: the pre-compression text (frame string, or the JSON blob) is encoded as **plain ASCII** (`new ASCIIEncoding().GetBytes(data)`) before LZMA compression, not UTF-8. In practice the frame-data text is pure ASCII anyway (digits, `-`, `|`, `,`), so this only matters if the trailing JSON blob ever contains non-ASCII (e.g. a player name inside the JSON) — .NET's `ASCIIEncoding` silently replaces any non-ASCII character with `?` on encode, which would be a lossy/irrecoverable transformation upstream of compression. This is an osu!-side quirk to be aware of, not something a reader needs to work around (a reader just decodes the bytes it's given — UTF‑8-decoding ASCII-only bytes is a no-op, so decoding as UTF‑8 on the JS side is safe and simpler than special-casing ASCII).
- Both the replay-frame blob and the appended lazer score-info JSON blob (§4.2, row 21) use this exact same `compress()`/framing — i.e. **the same header format appears twice** in a modern `.osr` file, once for each LZMA-compressed `Int32`-length-prefixed byte-array field.

This whole envelope is applied on top of the outer `Int32` length prefix from `WriteByteArray` (§4.1) — so the on-disk layout for the replay-data field is: `Int32 totalCompressedLength`, then within those bytes, `5-byte props | 8-byte size | LZMA1 stream`.

### 4.6.1 Practical notes for decoding in a JS/TS LZMA library

- Any LZMA1 decoder that supports the classic `.lzma`/"LZMA-alone" framing (5-byte props + 8-byte size header) should Just Work here, since that's precisely what this is — no osu-specific massaging of the compressed bytes themselves is needed, only the outer `Int32` length prefix around it (which is osu's own framing, not LZMA's).
- A **real, working reference** for this exact use case: the `osu-parsers` npm package (TypeScript, explicitly "works in browsers", implements full `.osr` decode **and** encode "based on the osu!lazer source code") ships `lzma-js-simple-v2` as its one runtime dependency specifically because, per its own README, "This package comes with built-in LZMA codec as it is required for replay processing." Source: https://raw.githubusercontent.com/kionell/osu-parsers/master/README.md and https://raw.githubusercontent.com/kionell/osu-parsers/master/package.json (`"dependencies": { "lzma-js-simple-v2": "^1.2.3" }`). This confirms a plain npm-published, browser-compatible pure-JS LZMA1 codec is sufficient in practice — no WASM/native binding is required (see Open Questions for whether that library's API needs the header pre-split).
- Because `eos=false` and the true size is always embedded, prefer a decoder mode/library that consumes an explicit output-size parameter (or the 8-byte header field) rather than one that only knows how to stream-decode until an in-band end marker — a library that assumes `.xz`-style end-marker-terminated streams may not terminate correctly (or may need the size passed explicitly) here.
- When *encoding* your own replay from a web client, mirror the same envelope exactly: ASCII/UTF‑8-encode your frame string, LZMA1-compress it (any standard settings should decode fine in the reference client, since the *decoder* just reads whatever props/size the 13-byte header says — it isn't hardcoded to osu's specific encoder settings), prepend the 5-byte props + 8-byte little-endian size, then prepend the outer `Int32` byte-count of that whole envelope.

## 4.7 Summary: full byte-order walkthrough for a modern (`version >= 30000001`) `.osr` file

1. Byte — ruleset ID
2. Int32 — version (`TotalScoreVersion`, ≥ 30000000 for lazer-native)
3. String (ULEB128) — beatmap MD5
4. String (ULEB128) — player name
5. String (ULEB128) — replay MD5 (opaque, `MD5("lazer-{name}-{date}")`)
6–11. six × UInt16 — count300, count100, count50, countGeki, countKatu, countMiss
12. Int32 — total score
13. UInt16 — max combo
14. Byte(bool) — perfect flag
15. Int32 — legacy mods bitflag
16. String (ULEB128) — HP graph (empty in practice)
17. Int64 — timestamp, UTC Windows ticks
18–19. Int32 length + bytes — LZMA1-compressed (5+8-byte header, §4.6) replay frame text (§4.4)
20. Int64 — online score ID (`0` → normalize to `-1`)
21–22. Int32 length + bytes — LZMA1-compressed JSON `LegacyReplaySoloScoreInfo` (§4.2 row 21)

For files with `version < 30000001` (old-format / legacy-stable-compatible), stop after field 20, and note field 20 itself shrinks to Int32 or disappears entirely below the `20140721`/`20121008` version thresholds respectively (§4.2).

### Sources consulted (Part 4)

- https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationReader.cs
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationWriter.cs
- https://raw.githubusercontent.com/adamhathcock/sharpcompress/master/src/SharpCompress/Compressors/LZMA/LzmaStream.cs
- https://raw.githubusercontent.com/adamhathcock/sharpcompress/master/src/SharpCompress/Compressors/LZMA/LzmaEncoderProperties.cs
- https://raw.githubusercontent.com/kionell/osu-parsers/master/README.md and .../package.json (real-world browser-TS reference implementation + its LZMA dependency choice)
- https://github.com/ppy/osu-api/wiki#mods (referenced by the wiki page as the source of the mods bitflag table)

---

# Open Questions / Unverified

The following items are carried forward verbatim (in substance) from the source research files.
They were not confirmed against a primary source and should not be treated as settled fact by
implementers — verify experimentally or against a fresh primary-source read before depending on them.

## From `.osu` beatmap-format research

- **UNVERIFIED:** The precise legacy on-disk semantics of `AudioHash`, `StoryFireInFront`, and
  `AlwaysShowPlayfield` beyond "deprecated, parsed but ignored" — the wiki and the decoder both
  treat these as inert, and no further behavioural spec was found or was in scope for this
  research (not gameplay-relevant).
- **UNVERIFIED:** Exact filename-resolution fallback order when a `[Colours]` custom colour key
  doesn't match `Combo#`/`SliderTrackOverride`/`SliderBorder` (the decoder stores it into a generic
  `CustomColours` dictionary via `IHasCustomColours` for skin-adjacent use, but the consumer-side
  behaviour of arbitrary custom colour keys wasn't traced further as it's outside the beatmap
  format proper).
- Did not deep-dive **osu!taiko/catch/mania conversion** rules beyond what the wiki states
  (out of scope per the task's focus on the base `.osu` format + osu!-ruleset geometry/stacking).
- Did not fetch the `Gameplay/Hit_object/Slider/Slider_anchor` wiki sub-page referenced by the
  main format page (GitHub API rate-limited the request); the red-anchor behaviour is nonetheless
  fully corroborated directly from the `ConvertHitObjectParser.convertPoints` source, so this is a
  documentation-cross-reference gap only, not a factual gap.

## From `.osz`/`skin.ini` research

- **UNVERIFIED**: whether a storyboard can be embedded directly inside a `.osu` file's `[Events]` section as an alternative to a separate `.osb` (widely believed true, but not confirmed from the specific wiki pages fetched here).
- **UNVERIFIED**: exact `Combo1`..`Combo8` application order (the wiki's own prose describing `Combo2` as "first" and `Combo1` as "last" reads as possibly a documentation slip; verify against actual combo-colour-cycling code before trusting the ordinal-to-position mapping literally).
- **UNVERIFIED**: fflate's (or other browser zip libraries') default fallback text encoding for zip filenames when the UTF-8 general-purpose-bit flag is unset — needs direct testing against a real Shift-JIS-named `.osz` before assuming any particular JS library "just works."
- **UNVERIFIED**: ZIP64 / maximum archive size support and compression-method (store vs deflate) requirements for `.osz`/`.osk` — not covered by the wiki pages fetched; SharpCompress's `ZipArchive.OpenArchive` presumably handles standard deflate transparently but this wasn't independently confirmed here.

## From `.osr` replay-format research

- **UNVERIFIED: literal delimiter character between `u` and `v` within one life-bar-graph pair** beyond the widely-corroborated `|` (also what a from-scratch implementation should default to) — no byte-exact worked example exists since the current lazer encoder never populates this field (always writes empty), so there is no live reference implementation to cross-check against.
- **UNVERIFIED: exact value of `LegacyScoreEncoder.LATEST_VERSION` at any future point in time** — it is bumped with format changes; treat any specific number as a moving target and always gate behavior on the documented thresholds (`30000000`, `30000001`, `20140721`, `20121008`), not on a hardcoded "latest" constant.
- **UNVERIFIED: whether `lzma-js-simple-v2`'s public API expects the raw 13-byte-header-prefixed buffer or wants props/size passed separately** — verify experimentally against one real `.osr` file whether you must manually slice off the first 13 bytes (5 props + 8 size) and feed them to the library separately, or can hand it the whole blob as-is.
