# osu! `.osz` Package Format and `skin.ini` Skin Format — Research Notes

Compiled for a faithful web port of osu!. Sources: `ppy/osu-wiki` (raw.githubusercontent.com/ppy/osu-wiki/master/wiki/...) and `ppy/osu` client source (raw.githubusercontent.com/ppy/osu/master/osu.Game/...). Every non-obvious claim is cited inline. Items I could not verify from a primary source are explicitly flagged `UNVERIFIED`.

---

## 1. `.osz` package structure

### 1.1 What it is

`.osz` is officially just described as an "overall file archive, containing beatmaps and any additional resources such as skin or hitsounds" — i.e. a **beatmapset** package.
Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osz_(file_format)/en.md

Structurally it is a standard **ZIP archive** (not a custom container format) — confirmed by the client reading it with a general-purpose ZIP archive reader (see 1.4 below), the same code path used for `.osk` skin archives. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs

The sibling `.osk` format ("skin archive") is described identically as "a file archive containing an osu! skin folder" — i.e. the zipped contents of a skin directory, read through the same `ZipArchiveReader`.
Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osk_(file_format)/en.md

### 1.2 Contents / how multiple difficulties relate

A `.osz` is a **beatmapset**: a flat collection of files at (effectively) one directory level containing:

- One or more `.osu` files — one per difficulty. Each `.osu` file is a self-contained, human-readable text file with its own `[General]`, `[Editor]`, `[Metadata]`, `[Difficulty]`, `[Events]`, `[TimingPoints]`, `[Colours]`, and `[HitObjects]` sections, in that order. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md
- Audio file(s) — each `.osu` file references its own track via `AudioFilename` in `[General]` ("Location of the audio file relative to the current folder"). In practice all difficulties in a set normally point at the same audio file, but the format does not enforce this — it is per-difficulty. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md
- Background image(s) / video — declared per-difficulty inside each `.osu` file's `[Events]` section using an event line `0,0,"filename",xOffset,yOffset` for the background image (a `Video`/type-`1` event using the same positional syntax for video backgrounds). Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md
- An optional storyboard `.osb` file — a separate text file (same key/event-line grammar family as `.osu`) holding the animated sprite storyboard for the set, referenced/loaded alongside whichever difficulty is played. It "stores data for an osu! storyboard" and is associated with the beatmapset as a whole rather than one difficulty. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osb_(file_format)/en.md. (A storyboard can alternatively be embedded directly inside a `.osu` file's `[Events]` section — this is standard osu! knowledge but I did not find an explicit wiki citation for it in the pages fetched; treat the "embedded storyboard" claim as **UNVERIFIED** in this document even though it's widely known.)
- Optional custom hitsound samples (`.wav`/`.mp3`/`.ogg`) and an optional beatmap-local `skin.ini` + skin sprites — a beatmap can ship a partial or full skin override that only applies while playing that beatmapset (see §3). Accepted audio formats for skinnable sounds are explicitly "`.wav`, `.mp3`, and/or `.ogg`". Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md

There is no manifest/index file listing the archive's contents — the client discovers difficulties by enumerating `*.osu` files in the archive and discovers referenced media by reading each `.osu`/`.osb` file's own field values (filenames are simple relative paths, case-handling is filesystem-dependent).

### 1.3 Filename / hit-sample resolution order

For a given hit sample, resolution order is: check the **beatmap**'s own files first (only if a nonzero custom `index` is specified on the hit object), then the **skin**, then the **default game resources**. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md — this is the same layered-fallback principle used for skin elements generally (§3).

### 1.4 Encoding notes / format quirks

- **Archive format & library**: the official client (`ppy/osu`, "lazer") does not use `System.IO.Compression`; it reads `.osz`/`.osk` via **SharpCompress** (`SharpCompress.Archives.Zip`) wrapped in a `ZipArchiveReader` class shared by both extensions. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
- **Filename encoding is NOT UTF-8 by default — it's Shift-JIS (code page 932).** This is the single most important quirk for a faithful web port. The source contains the explicit comment:
  > "Archives created by osu!stable still write out as Shift-JIS. We want to force this fallback rather than leave it up to the library/system."
  The client hard-codes `ArchiveEncoding.Default = ArchiveEncoding.Password = Encoding.GetEncoding(932)` when opening the zip, rather than trusting the zip's UTF-8 general-purpose-bit flag or auto-detection, and registers `CodePagesEncodingProvider` specifically to make CP932 available in .NET. The code even leaves a forward-looking note: "In the future we may want to change exports to set the zip UTF-8 flag and use that instead" — implying **new** exports may be UTF-8-flagged while **old** archives (and possibly some current ones) are not. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
  - **Implication for a JS/web port**: a generic browser unzip library such as [fflate](https://github.com/101arrowz/fflate) (`unzip`/`unzipSync`) will decompress the byte streams fine, but filename *decoding* in most zip libraries either trusts the UTF-8 flag or falls back to CP437 (the historical MS-DOS zip default), **not Shift-JIS**. I could not confirm fflate's exact fallback-encoding behavior for non-UTF‑8-flagged entries from its README (**UNVERIFIED: fflate's non-UTF-8 filename fallback encoding**) — a robust web port should decode raw filename bytes itself (e.g., check the UTF-8 flag bit in the local file header / central directory, and if unset, decode with a Shift-JIS decoder such as `TextDecoder('shift-jis')` where supported, or a JS Shift-JIS table) rather than trusting the zip library's default string decoding, to correctly read archives with CJK filenames produced by the classic client.
  - Most ASCII-only filenames (the vast majority of real-world `.osu`/audio/image filenames) round-trip fine under either encoding, so this mostly affects sets with Japanese/Chinese/Korean filenames.
- **A known reader bug** the client works around: some zip entries created by certain tools report `Size == 0` in metadata even though they contain data; `ZipArchiveReader.GetStream` falls back to reading all remaining bytes into a plain `MemoryStream` when this happens, rather than trusting the reported size. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
- **System files are filtered out** of the archive's file listing via an `ExcludeSystemFileNames()` filter (e.g. macOS `.DS_Store`/`__MACOSX` or Windows `Thumbs.db` style artifacts), implying real-world `.osz` files in the wild sometimes contain such incidental entries that must be ignored by a compliant reader. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Archives/ZipArchiveReader.cs
- No compression-level or ZIP64 requirements are documented in the wiki pages fetched; treat maximum-supported-archive-size / compression method (deflate vs store) as **UNVERIFIED** beyond "it's a standard ZIP".

---

## 2. `skin.ini` format

Primary source for this whole section: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md, cross-checked against parsing logic in `LegacySkin.cs` / `LegacySkinDecoder.cs` (https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs).

**Correction to a common assumption**: `CursorRotate` is **not** its own INI section — it's an ordinary key inside `[General]`. The wiki page is explicit that only five section headers are valid in `skin.ini`: `[General]`, `[Colours]`, `[Fonts]`, `[CatchTheBeat]`, and `[Mania]`. (osu!taiko has no dedicated `skin.ini` section of its own.)

### 2.1 Value-type conventions
- Booleans are `0` (false/no) and `1` (true/yes).
- RGB colour values are written `R,G,B`; RGBA as `R,G,B,A` with alpha defaulting to `255` if omitted.
- Comma-split lists are comma-separated positive integers (used for e.g. mania per-column widths).

### 2.2 `[General]` (selected keys)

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

### 2.3 `[Colours]` (note British spelling — `Colours`, not `Colors`)

| Key | Default | Notes |
|---|---|---|
| `Combo1`..`Combo8` | `255,192,0` / `0,202,0` / `18,124,255` / `242,24,57` / *(4–8 empty unless set)* | Combo colour cycle. Interestingly, per the wiki's own ordering `Combo2` is described as the *first* colour applied and `Combo1` as the *last* — worth double-checking against actual client behavior before relying on it (wiki wording may be imprecise; **UNVERIFIED: exact combo-colour cycle order**) |
| `InputOverlayText` | `0,0,0` | osu!/catch only |
| `MenuGlow` | `0,78,155` | Requires supporter; main-menu spectrum bars |
| `SliderBall` | `2,170,255` | osu! std only, used when tinting disabled |
| `SliderBorder` | `255,255,255` | osu! std only |
| `SliderTrackOverride` | *current combo colour* | osu! std only; forces a flat slider-body colour |
| `SongSelectActiveText` / `SongSelectInactiveText` | `0,0,0` / `255,255,255` | Song-select panel text colour |
| `SpinnerBackground` | `100,100,100` | Tint added to `spinner-background` |
| `StarBreakAdditive` | `255,182,193` | Colour of the `star2` particle during breaks |

Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md

### 2.4 `[Fonts]`

| Key | Type | Default | Notes |
|---|---|---|---|
| `HitCirclePrefix` | text (filename/path prefix) | `default` | Prefix for the hit-circle number digit sprites (see §2.6 digit-font convention) |
| `HitCircleOverlap` | int | `-2` | Horizontal kerning between digits; negative = overlap, positive = gap |
| `ScorePrefix` | text | `score` | Prefix for in-gameplay score digit sprites |
| `ScoreOverlap` | int | `0` | |
| `ComboPrefix` | text | `score` | Prefix for combo-counter digit sprites (defaults to reusing the score font) |
| `ComboOverlap` | int | `0` | |

Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md

### 2.5 `[CatchTheBeat]` and `[Mania]`

`[CatchTheBeat]` has three keys: `HyperDash`, `HyperDashFruit` (defaults to `HyperDash`'s colour), `HyperDashAfterImage` (defaults to `HyperDash`'s colour).

`[Mania]` is the most complex section: it is **repeated once per key-count** the skin wants to customize (each block must start with its own `[Mania]` header + `Keys: N`, e.g. separate blocks for 4K and 5K), covers full stage layout (`ColumnStart`, `ColumnWidth`, `ColumnSpacing`, `HitPosition`, `LightPosition`, `SpecialStyle`, `UpsideDown`, etc.), per-column colours (`Colour#`, `ColourLight#`), and per-column/per-note-state image filenames (`KeyImage#`, `KeyImage#D`, `NoteImage#`, `NoteImage#H/L/T`, `StageLeft/Right/Bottom/Hint/Light`, `LightingN/L`, `Hit0`..`Hit300g`). Full stage customization requires skin version ≥2.5. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md — full key table omitted here for brevity; consult the source page directly when implementing mania skin parsing.

### 2.6 Sprite filename conventions

**Resolution suffix**: any sprite file may have a `@2x` suffix (e.g. `hitcircle@2x.png`) added right before the extension to provide a double-resolution ("HD") variant; this convention was introduced in skin version 2.0. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/skin.ini/en.md. The client's texture lookup explicitly strips any `@2x` a caller embedded in a *component name* first, then separately probes for a real `@2x` file and — if found — sets a `ScaleAdjust`/`ratio = 2` so the sprite renders at the same on-screen size as its 1x counterpart; the code comment notes this exists "to match stable behaviour". Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs

**Animation frame numbering** is *not* fully consistent across element families:
- Most animated elements use a **hyphenated** `-{n}` suffix starting at 0, e.g. `comboburst-{n}.png`, `followpoint-{n}.png`, `hit0-{n}.png`, `mania-hit300-{n}.png`, `LightingN-{n}.png`.
- The slider-ball animation is the documented exception: frames are `sliderb0.png`, `sliderb1.png`, … — **no hyphen** before the frame number. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/osu!/en.md

**osu! standard element filenames** (non-exhaustive; see source for full list/blend-mode/size guidance): `hitcircle.png`, `hitcircleoverlay.png`, `hitcircleselect.png` (editor only), `approachcircle.png`, `followpoint.png` (+ `-{n}` frames), `lighting.png` (kiai glow), `sliderstartcircle(overlay).png`, `sliderendcircle(overlay).png`, `reversearrow.png`, `sliderfollowcircle.png` (+ `-{n}`), `sliderb{n}.png` (ball animation, no hyphen), `sliderb-nd.png` (ball shadow layer, ignored once `sliderb.png` is custom-skinned), `sliderb-spec.png` (additive top layer), `sliderscorepoint.png` (tick), `spinner-approachcircle.png`, `spinner-rpm.png`, `spinner-clear.png`, `spinner-spin.png`; old-style spinner: `spinner-background.png` (its mere presence forces the whole spinner into old-style rendering), `spinner-circle.png`, `spinner-metre.png`; new-style (2.0+) spinner: `spinner-glow.png`, `spinner-bottom.png`, `spinner-top.png`, `spinner-middle.png`, `spinner-middle2.png`; hit-judgement particles `particle50/100/300.png` (each requires the matching `hit50/100/300.png` interface element to also be skinned); cursor family `cursor.png`, `cursormiddle.png`, `cursortrail.png`, `cursor-smoke.png`, `cursor-ripple.png`. Sources: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/osu!/en.md and https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Interface/en.md

**Digit fonts** use a `<Prefix>-N.png` naming scheme where `N` is `0`–`9` plus punctuation glyphs, e.g. default hit-circle numbers are `default-0.png`…`default-9.png` (`HitCirclePrefix` in `[Fonts]` selects the prefix; `default` if unset), the HUD score font is `score-0.png`…`score-9.png` plus `score-comma.png`/`score-dot.png`/`score-percent.png`/`score-x.png` (prefix configurable via `ScorePrefix`), and leaderboard entries use `scoreentry-0.png`…`scoreentry-9.png` + `scoreentry-comma/dot/percent/x.png`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Interface/en.md

**osu!mania element filenames**: judgement bursts `mania-hit0/50/100/200/300/300g.png` (+ `-{n}` animation frames, fixed 60 FPS loop), `comboburst-mania.png` (+ `-{n}`), column keys `mania-key1(D).png` / `mania-key2(D).png` / `mania-keyS(D).png` (idle/pressed; `D` suffix = pressed state), notes `mania-note1/2/S.png` (+ `-{n}`), long-note parts use suffixes `H` (head), `L` (body), `T` (tail) appended to the note filename, e.g. `mania-note1H.png`, `mania-note1L.png`, `mania-note1T.png` (each independently animatable with `-{n}`). Stage: `mania-stage-left/right.png`, `mania-stage-bottom.png` (+`-{n}`, overlays the whole stage including notes), `mania-stage-light.png` (+`-{n}`, multiplicative blend), `mania-stage-hint.png` (judgement-line graphic), `mania-warningarrow.png`. Lighting: `lightingL.png`/`lightingN.png` (+`-{n}`, additive blend, centered on the judgement line/lane crossing). Default key→column-role layout by key count (1 = normal, 2 = second normal variant, S = "special"/scratch column) ranges from `S` (1K) up through patterns like `1,2,1,S,1,2,1` (7K) and `1,2,1,2,S,2,1,2,1` (9K). Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/osu!mania/en.md

**Interface/HUD elements** (large catalog; highlights only): scorebar `scorebar-bg.png`, `scorebar-colour.png` (+ blend-mode changes depending on whether `scorebar-marker.png` exists), `scorebar-ki.png`/`-kidanger.png`/`-kidanger2.png` (health-zone indicators, overridden as a set by `scorebar-marker.png` if present); rank grades `ranking-{SS/S/A/B/C/D...}.png` (+ `-small` variants, `X`/`XH`/`SH` for silver grades); mode-select icons `mode-osu/taiko/fruits/mania.png` (+ `-med`/`-small`); countdown `count1/2/3.png`, `go.png`, `ready.png`; pause/fail `pause-overlay.png`, `fail-background.png`, `pause-back/continue/replay/retry.png`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Interface/en.md

### 2.7 Hitsound filename conventions

Skinnable gameplay hit sounds follow `<sampleset>-hit<type>.wav` (also accept `.mp3`/`.ogg`) for the three sample sets **normal**, **soft**, **drum**, and four hit types **normal, whistle, finish, clap**, giving the 12-file matrix:

```
normal-hitnormal.wav   normal-hitwhistle.wav   normal-hitfinish.wav   normal-hitclap.wav
soft-hitnormal.wav     soft-hitwhistle.wav     soft-hitfinish.wav     soft-hitclap.wav
drum-hitnormal.wav     drum-hitwhistle.wav     drum-hitfinish.wav     drum-hitclap.wav
```

Plus per-sampleset slider-loop/tick sounds: `<sampleset>-slidertick.wav`, `<sampleset>-sliderslide.wav` (looped while sliding), `<sampleset>-sliderwhistle.wav` (looped, only if the slider carries a whistle addition) — note only normal/whistle additions apply to the continuous slider-body sound, not finish/clap. osu!taiko additionally has its own fully separate 12-file matrix prefixed `taiko-<sampleset>-hit<type>.wav`. Spinner sounds are set-independent: `spinnerspin.wav` (looped, pitch-modulated if `SpinnerFrequencyModulate=1`), `spinnerbonus.wav`, `spinnerbonus-max.wav` (lazer-only). Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md

This matches the `.osu` hit-object `hitSample` field grammar `normalSet:additionSet:index:volume:filename`, where `normalSet`/`additionSet` are `0` (inherit from timing point/beatmap default), `1` (Normal), `2` (Soft), or `3` (Drum) — i.e. the beatmap's per-object sample-set values map directly onto which of the above filename triplet is used, and an explicit `filename` on the hit object bypasses the naming convention entirely to reference a custom-named sample file instead. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md. The beatmap-level default sample set (used when a timing point doesn't override it) is set via `[General] SampleSet: Normal|Soft|Drum`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osu_(file_format)/en.md

Non-gameplay skinnable UI sounds (menu clicks/hovers, key presses, multiplayer chimes, etc.) are a large separate catalog documented at the Sounds wiki page and are not sample-set-dependent — e.g. `menuclick.wav`, `menuback.wav`, `applause.wav` (+ lazer-only `applause-{S,A,B,C,D}.wav` per grade), `key-press-{1..4}.wav`, `combobreak.wav`, `failsound.wav`. Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Skinning/Sounds/en.md

---

## 3. Skin fallback rules (per-skin → default skin)

### 3.1 Design principle (from `ISkinSource`)

The client models skin resolution through an `ISkinSource` abstraction whose doc comment states it exists to "properly handle component fallback across multiple layers of skins (e.g.: beatmap skin, user skin, default skin)." Consumers are expected to call `FindProvider(lookupFunction)` once to *lock* subsequent related lookups (texture + config + samples for one logical element) to the single skin layer that actually satisfies them — explicitly to avoid mixing, e.g., a hit-circle texture from one layer with a hit-circle *colour* from another. `AllSources` exposes every layer "with highest priority source first." Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/ISkinSource.cs

### 3.2 Mechanism (`SkinProvidingContainer`)

Fallback is implemented as a **chain of containers** in the dependency-injection hierarchy. Each `SkinProvidingContainer` "exposes an `ISkinSource` to its children," where that source "will first consider the skin provided via the constructor (if any), then fallback to any `ISkinSource` providers in the parent DI hierarchy." Concretely, `GetTexture`, `GetSample`, `GetConfig`, and `FindProvider` all: (1) check each locally-registered skin source in priority order and return the first non-null hit; (2) if none match **and** `AllowFallingBackToParent` is true, delegate the entire lookup to `ParentSource`. This nests naturally: a beatmap-skin container sits inside a user-skin container sits inside the game's default-skin container, so an element check walks beatmap → user skin → default skin, element by element (a missing texture in the beatmap skin doesn't hide the rest of that skin's other overridden elements — only that one lookup falls through). Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/SkinProvidingContainer.cs

### 3.3 Runtime default-skin chain (`SkinManager`)

At the top of the chain, `SkinManager.AllSources` defines the final default-skin fallback order used for resource lookups: (1) the currently selected skin; (2) if that skin is a **legacy** (stable-imported) skin and isn't already the bundled classic skin, fall back to the bundled `DefaultLegacySkin` ("classic") next; (3) if still unresolved and the current skin isn't already the bundled `TrianglesSkin`, fall back to that. The rationale given in-code is to handle the case where "a user skin doesn't have the required resources for complete display of certain elements." Note that the *actual* client-wide default skin selection (`CurrentSkinInfo`'s initial value, and what it resets to on deletion of the active skin) is the **Argon** skin, not the classic/legacy one — classic only enters the fallback chain when the active skin is itself legacy-flavoured. Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/SkinManager.cs

### 3.4 Element-level fallback inside a legacy skin (`LegacySkin.GetConfig`/`GetTexture`/`GetSample`)

Within a single legacy (`skin.ini`-based) skin object, individual config lookups already encode "fall through to null and let a higher layer decide" behavior — e.g. combo-colour lookups return `null` (rather than a hard default) when `Configuration.ComboColours` isn't set, deferring to whatever the next layer up the `SkinProvidingContainer` chain supplies; mania per-note-style lookups likewise return `null` when unset, except `NoteBodyStyle`, which has its own explicit version-gated default (different pre-2.5 vs ≥2.5 behavior) baked directly into the skin object rather than deferred. Texture lookups strip/re-detect the `@2x` suffix as described in §2.6. Sample (hitsound) lookups fall back through several filename variants — the full lookup name, then just the last path segment, then (for hit samples using a custom sample bank) stripping the custom-bank suffix and retrying against "so-called 'universal' samples … as the last resort." Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs

### 3.5 Practical summary for a web port

For each individual visual/audio element (not per-skin, per-element), resolution should be:

1. **Beatmap skin** (if the current beatmap ships a `skin.ini`/sprites and the user has beatmap skins enabled) — element by element, not all-or-nothing.
2. **User's selected skin** — same per-element check.
3. **Bundled default skin resources** — the game's built-in fallback (classic-style default sprites/sounds), guaranteeing every lookup eventually resolves to *something*, even if the active skin is nearly empty.

Each of the three layers should itself do the `@2x` HD-variant check (§2.6) before deciding "not found" and falling through to the next layer, and hitsound filename resolution should follow the `<sampleset>-hit<type>[index].wav`/custom-`hitSample`-filename rules of §2.7/§1.3 at each layer independently.

---

## Open items / things flagged as unverifiable from the sources consulted

- **UNVERIFIED**: whether a storyboard can be embedded directly inside a `.osu` file's `[Events]` section as an alternative to a separate `.osb` (widely believed true, but not confirmed from the specific wiki pages fetched here).
- **UNVERIFIED**: exact `Combo1`..`Combo8` application order (the wiki's own prose describing `Combo2` as "first" and `Combo1` as "last" reads as possibly a documentation slip; verify against actual combo-colour-cycling code before trusting the ordinal-to-position mapping literally).
- **UNVERIFIED**: fflate's (or other browser zip libraries') default fallback text encoding for zip filenames when the UTF-8 general-purpose-bit flag is unset — needs direct testing against a real Shift-JIS-named `.osz` before assuming any particular JS library "just works."
- **UNVERIFIED**: ZIP64 / maximum archive size support and compression-method (store vs deflate) requirements for `.osz`/`.osk` — not covered by the wiki pages fetched; SharpCompress's `ZipArchive.OpenArchive` presumably handles standard deflate transparently but this wasn't independently confirmed here.
