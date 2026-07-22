# osu! `.osu` Beatmap File Format — Research Notes

Research date: 2026-07-19. All claims below are sourced from the `master` branch of the
cited repositories at fetch time; line numbers may drift as upstream code changes.

**Primary sources**

- Wiki (spec prose): [`wiki/Client/File_formats/osu_(file_format)/en.md`](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md) — raw: `https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md`. Note the wiki page moved at some point from the historically-documented `wiki/osu!_File_Formats/Osu_(file_format)/en.md` path to `wiki/Client/File_formats/osu_(file_format)/en.md`; the old path 404s today.
- Wiki: [`wiki/Beatmap/Stack_leniency/en.md`](https://github.com/ppy/osu-wiki/blob/master/wiki/Beatmap/Stack_leniency/en.md)
- Reference decoder: [`osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs)
- Reference decoder base: [`osu.Game/Beatmaps/Formats/LegacyDecoder.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/LegacyDecoder.cs)
- Hit object parsing: [`osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs), `ConvertSlider.cs`, `ConvertHitCircle.cs`, `ConvertSpinner.cs`, `ConvertHold.cs`, `ConvertHitObject.cs` (all in the same directory)
- Legacy enums: [`osu.Game/Beatmaps/Legacy/`](https://github.com/ppy/osu/tree/master/osu.Game/Beatmaps/Legacy) (`LegacyHitObjectType.cs`, `LegacyHitSoundType.cs`, `LegacySampleBank.cs`, `LegacyEffectFlags.cs`, `LegacyEventType.cs`)
- Slider path math: [`osu.Game/Rulesets/Objects/SliderPath.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs), [`osu.Game/Rulesets/Objects/Types/PathType.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Types/PathType.cs)
- Curve approximation: [`osu.Framework/Utils/PathApproximator.cs`](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/PathApproximator.cs), [`osu.Framework/Utils/CircularArcProperties.cs`](https://github.com/ppy/osu-framework/blob/master/osu.Framework/Utils/CircularArcProperties.cs)
- Stacking: [`osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs`](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs)
- Hit object base / stack offset / CS→scale / AR→preempt: [`osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs`](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs), [`osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/LegacyRulesetExtensions.cs), [`osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs)
- Value-parsing bounds: [`osu.Game/Beatmaps/Formats/Parsing.cs`](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/Parsing.cs)

Where the *lazer* codebase (osu!'s modern C#/.NET client, which is also the reference decoder
used for `osu!(lazer)` beatmaps up to format v128) diverges from what actually matters for
parsing the beatmaps in the wild today (format v14, produced by osu!stable and lazer's stable-compatible
export), this is called out explicitly. A "faithful web port" targeting the corpus of existing
ranked/loved/graveyard maps should implement the **v14 behaviour**; the v128/lazer-only extensions
(float coordinates, B-spline degree suffix, >3-point perfect curves) are noted but are not required
for compatibility with existing content.

---

## 0. File structure & line-parsing rules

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

[Source](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md)

Numeric parsing bounds enforced by the reference implementation (`Parsing.cs`), useful for
input-validation parity in a from-scratch parser:

- `MAX_COORDINATE_VALUE = 131072` — any parsed `x`/`y` coordinate value throws if `|value| > 131072`.
- `MAX_PARSE_VALUE = int.MaxValue` (≈2.147×10⁹) — the default overflow bound for all other numeric fields (times, lengths, etc.).
- NaN is rejected by default (`allowNaN` must be explicitly passed as `true`); the one legitimate use of `allowNaN` is `beatLength` on timing points (see §2).

[Source](https://github.com/ppy/osu/blob/master/osu.Game/Beatmaps/Formats/Parsing.cs)

---

## 1. Sections

### `[General]`

| Key | Type | Meaning | Default |
| :-- | :-- | :-- | :-- |
| `AudioFilename` | string | Audio file, relative to beatmap folder | — |
| `AudioLeadIn` | int | ms of silence before audio starts | 0 |
| `AudioHash` | string | *Deprecated*, unused | — |
| `PreviewTime` | int | ms offset for the audio preview; `-1` = unset | -1 |
| `Countdown` | int | `0`=none, `1`=normal, `2`=half, `3`=double | 1 |
| `SampleSet` | string | Default sample bank: `Normal`/`Soft`/`Drum` (also historically `None`, mapped to `Normal`) | `Normal` |
| `StackLeniency` | float | Multiplier 0–1 for the stacking time threshold (see §5) | 0.7 |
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

---

## 2. `[TimingPoints]`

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

---

## 3. `[HitObjects]`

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

- `curveType`: single letter — `B` bézier, `C` centripetal-catmull-rom (see caveat in §4), `L`
  linear, `P` perfect circle.
- `curvePoints`: `|`-separated `x:y` anchors *after* the leading `curveType|` token; the object's
  own `x,y` is implicitly the path's first vertex.
- `slides` (int): repeat count + 1 (i.e. total pass count, "span count").
  Values `> 9000` are rejected as a corrupt-file guard by the reference parser.
  [Source](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs)
- `length` (decimal, optional): target path length in osu! pixels; if `0` or absent, the path's
  own geometric length is used with no truncation/extension (see §4).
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

---

## 4. Slider curve math

### 4.1 Parsing the point string into segments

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

### 4.2 Per-curve-type flattening algorithm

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

### 4.3 Length truncation / extension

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

---

## 5. Hit object stacking algorithm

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
  community-documented constants.)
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
spinner (belt-and-suspenders duplicate of the decoder-level rule in §3, re-applied here because the
editor can mutate combos after decode). [Source](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) (`PreProcess`)

---

## 6. Unverified / not pursued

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
