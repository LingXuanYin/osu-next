# osu! `.osr` Replay Binary Format — Research Notes

Compiled for a faithful web port of osu! that needs to read/write `.osr` in-browser (TypeScript). Sources: `ppy/osu-wiki` (raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md — note the current wiki path is under **Client → File formats**, not a separate "osu! File Formats" root) and `ppy/osu` client source, namespace `osu.Game.Scoring.Legacy` (`LegacyScoreEncoder.cs` / `LegacyScoreDecoder.cs`) plus the underlying `osu.Game.IO.Legacy` serialization helpers and the third-party `SharpCompress` LZMA implementation it depends on. Every non-obvious claim is cited inline. Items I could not verify from a primary source are flagged `UNVERIFIED`.

The wiki documents the format as it has existed since osu!stable; the `ppy/osu` ("lazer") source is the actual current writer/reader and is authoritative for what a modern `.osr` file contains byte-for-byte. Where the two disagree (they do, in a few places — lazer added an appended JSON blob, and lets some legacy fields go unused), this doc calls it out explicitly.

---

## 1. Primitive types and the ULEB128 string encoding

Source: https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md

| Type | Size | Notes |
|---|---|---|
| Byte | 1 | |
| Short | 2 | little-endian |
| Integer | 4 | little-endian |
| Long | 8 | little-endian |
| ULEB128 | variable | standard unsigned LEB128 varint |
| String | variable | see below |

**String encoding** (this is the field the task calls "ULEB128-prefixed string"): one marker byte, then — only if the marker is non-null — a ULEB128 length prefix and the UTF‑8 bytes themselves.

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

---

## 2. Header layout, in order

Primary source (wiki table): https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md
Cross-checked field-by-field against the actual encoder/decoder: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs (`Encode`, lines ~98-122) and https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs (`Parse`, lines ~47-148).

| # | Type | Field | Notes |
|---|---|---|---|
| 1 | Byte | Ruleset/game-mode ID | 0 = osu!, 1 = taiko, 2 = catch, 3 = mania. Written as `(byte)Ruleset.OnlineID`. |
| 2 | Integer | "Version" | See §2.1 — for legacy/stable scores this is the game build date (e.g. `20131216`); for lazer-produced scores it's a large `TotalScoreVersion` starting at `30000000`. |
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
| 15 | Integer (int32) | Mods bitflag | Legacy stable bitflag, via `ConvertToLegacyMods` on write / `ConvertFromLegacyMods` on read. See §5. |
| 16 | String (ULEB128) | Life bar graph | See §3. **The current lazer encoder always writes an empty string here** (`getHpGraphFormatted()` is a stub — `// todo: implement, maybe?`, returns `string.Empty`). So modern lazer-exported `.osr` files have *no* HP graph data even though the field is present (as a valid zero-length string, marker `0x0b` + ULEB128 `0` + 0 bytes). Old stable-generated replays do populate it. |
| 17 | Long (int64) | Timestamp | Windows ticks (100ns units since 0001-01-01), written as `dt.ToUniversalTime().Ticks` — i.e. **UTC** ticks, reconstructed on read as `new DateTime(ticks, DateTimeKind.Utc)`. Source: `SerializationWriter.Write(DateTime)` / `SerializationReader.ReadDateTime()`, https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationWriter.cs and .../SerializationReader.cs. |
| 18 | Integer (int32) | Length of compressed replay data | This is just the standard `Int32` length prefix of the byte-array field below — not a separately named field in the source, it's `WriteByteArray`'s built-in length. |
| 19 | Byte array | Compressed replay data | LZMA-compressed frame stream — see §4/§6. Empty/zero-length is valid (no frames). |
| 20 | Long (int64) *or* Integer (int32) *or absent* | Online score ID | **Version-gated on read**: `version >= 20140721` → read as `Int64`; else `version >= 20121008` → read as `Int32`; else field is absent entirely. The **encoder always writes it as a plain `Int64`** (`sw.Write(score.ScoreInfo.LegacyOnlineID)`, no ULEB128/marker), since any lazer-produced version number is far above `20140721`. A written value of `0` is normalized to `-1` by the decoder. For a from-scratch writer targeting "current" format, always emit Int64 unconditionally after the replay blob. |
| — | (nothing) | "Additional mod info" (Double, Target Practice only) | The wiki's legacy table lists an optional trailing `Double` here, present only if the (long-defunct, cuttingedge-only) Target Practice mod is set. **The current encoder does not write this at all** — `writeModSpecificData()` exists as an extension point but its body is empty. Treat this as dead/legacy-only; a modern-format writer can skip it entirely and go straight to the JSON blob below. |
| 21 | Byte array | Compressed lazer score-info blob | **Only present/read if `version >= 30000001`** (`LegacyScoreEncoder.FIRST_LAZER_VERSION`-and-later versioning scheme). Same `Int32`-length-prefixed + LZMA-compressed encoding as the replay blob (§6), but the decompressed payload is **JSON**, not the frame text format — a serialized `LegacyReplaySoloScoreInfo` carrying online ID, per-judgement `Statistics`/`MaximumStatistics`, structured `Mods` (not the legacy bitflag — full mod objects/settings), `ClientVersion`, `Rank`, real user ID, `TotalScoreWithoutMods`, and pause-period data. This is the mechanism referenced in the task as "online score ID / additional mod data if present" — in the current format it is *this* JSON blob (mods here are richer/lossless vs. the header's lossy legacy bitflag), not literally extra fields bolted onto the fixed header. |

### 2.1 On the "Version" field's double meaning

Source: https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs (constants block) and `LegacyScoreDecoder.Parse`.

`LegacyScoreEncoder.FIRST_LAZER_VERSION = 30000000`; current `LATEST_VERSION = 30000018` (as of the fetched source; it is bumped with format changes — treat the exact latest number as a moving target, `UNVERIFIED: exact value at any future point in time`). The decoder sets `IsLegacyScore = version < FIRST_LAZER_VERSION`. So: a genuine osu!stable-produced replay has a real client-build version like `20131216`; a lazer-produced replay instead stores an internal scoring-format revision counter that happens to look like a huge date. Both are just a 4-byte int in the same header slot — a reader must not assume "version" means "game build date" for gating feature availability; it must compare against `30000000`/`30000001`/etc. as shown in the table above.

---

## 3. Life bar graph string format

Source (wiki, verbatim): "comma separated pairs u/v, where u is the time in milliseconds into the song and v is a floating point value from 0 - 1 that represents the amount of life you have at the given time". https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md

The wiki's prose notation "`u/v`" is describing the pair conceptually (u *and* v), not literally a `/`-delimited pair — real-world stable-generated `.osr` life-graph strings, and the field's common description elsewhere, use **`|` to separate time and HP-value within a pair, and `,` to separate pairs**: `time1|hp1,time2|hp2,...`. I could not find a byte-exact worked example in the primary sources fetched (the current lazer encoder never populates this field at all — see §2 row 16 — so there is no live reference implementation to cross-check against); **UNVERIFIED: literal delimiter character between `u` and `v` within one pair** beyond the widely-corroborated `|`, which is also what the task brief itself expects. Practical recommendation: when *writing* an HP graph, use `time|hp` pairs joined by `,`; when *reading*, parse defensively (split on `,` for pairs, then on `|` for the two components) and don't hard-fail if the field is empty, since that's now the common case.

---

## 4. Replay data blob — pre-compression frame text format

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
with an explicit source comment explaining why it's a hardcoded literal rather than an interpolated `$"...{seed}"`: some .NET culture/locale settings don't encode the minus sign as plain ASCII `-` (U+002D... the comment says "U+00C2" wording is imprecise but the intent is clear: locale-dependent minus-sign glyphs would silently corrupt this sentinel), so the whole terminator is a fixed literal. On the decoder side, the seed field is parsed out positionally but explicitly discarded: `// Todo: The seed is provided in split[3], which we'll need to use at some point` — i.e. **the current official client does not actually make use of the RNG seed it nominally stores**, and in practice always stores `0` rather than a real seed. A web port should still *recognize* frames where `split[0] == "-12345"` as the terminator/seed-frame (skip them, don't treat as a real cursor-movement frame), but should not expect a meaningful seed value in current-format files, and if writing its own files, writing literal `-12345|0|0|0` is format-conformant and matches what the reference client itself does today.

**Known start-of-replay placeholder frames** (reader-side normalization, relevant if you want frame timing to match stable/lazer behavior exactly, not just "parse without crashing"): stable historically emits two placeholder frames at the very start of a replay, both at cursor position `(256, -500)` (off-screen), which the decoder explicitly strips (`legacyFrames.RemoveAt(...)` for the 2nd-then-1st such frame if found at index 1/0). There's also a specific timing-correction quirk ported from stable (`osu-stable-reference` `ReplayWatcher.cs`) for the first two/three frames' relative ordering. These are implementation quirks of the reference client's tolerance for malformed/legacy input, not part of the format's "happy path" — cite: comments + code in `readLegacyReplay`, https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs lines ~319-337.

---

## 5. Mods bitflag (header field #15)

Full table (as sourced from the osu!api wiki, reproduced by the osu-wiki page): https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md, cross-referenced at https://github.com/ppy/osu-api/wiki#mods. It's a standard `int32` bitflag; only the legacy/stable-relevant mods have bit positions (e.g. `NoFail=1, Easy=2, Hidden=8, HardRock=16, DoubleTime=64, HalfTime=256, Nightcore=512 [always OR'd with DoubleTime's 64], Flashlight=1024, Perfect=16384`, the `KeyN` mania key-count mods, `ScoreV2=1<<29`, `Mirror=1<<30`, etc.) — not reproduced in full here since it's a long enumeration better consulted directly at the source link; nothing about its layout is unusual (plain OR'd bitflags). On write, lazer converts its internal structured mod list to this legacy int via `Ruleset.ConvertToLegacyMods()`; on read it's expanded back via `ConvertFromLegacyMods()`. Note this legacy encoding is lossy for mod *settings* (e.g. a custom DT rate) — full-fidelity mod data (if present) instead lives in the trailing JSON blob's structured `Mods` array (§2, row 21), which a web port should prefer when available and fall back to the legacy bitflag otherwise.

---

## 6. Compression: LZMA1, classic "LZMA-alone" header framing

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
- Both the replay-frame blob and the appended lazer score-info JSON blob (§2, row 21) use this exact same `compress()`/framing — i.e. **the same header format appears twice** in a modern `.osr` file, once for each LZMA-compressed `Int32`-length-prefixed byte-array field.

This whole envelope is applied on top of the outer `Int32` length prefix from `WriteByteArray` (§1) — so the on-disk layout for the replay-data field is: `Int32 totalCompressedLength`, then within those bytes, `5-byte props | 8-byte size | LZMA1 stream`.

### 6.1 Practical notes for decoding in a JS/TS LZMA library

- Any LZMA1 decoder that supports the classic `.lzma`/"LZMA-alone" framing (5-byte props + 8-byte size header) should Just Work here, since that's precisely what this is — no osu-specific massaging of the compressed bytes themselves is needed, only the outer `Int32` length prefix around it (which is osu's own framing, not LZMA's).
- A **real, working reference** for this exact use case: the `osu-parsers` npm package (TypeScript, explicitly "works in browsers", implements full `.osr` decode **and** encode "based on the osu!lazer source code") ships `lzma-js-simple-v2` as its one runtime dependency specifically because, per its own README, "This package comes with built-in LZMA codec as it is required for replay processing." Source: https://raw.githubusercontent.com/kionell/osu-parsers/master/README.md and https://raw.githubusercontent.com/kionell/osu-parsers/master/package.json (`"dependencies": { "lzma-js-simple-v2": "^1.2.3" }`). This confirms a plain npm-published, browser-compatible pure-JS LZMA1 codec is sufficient in practice — no WASM/native binding is required. I did not independently trace `lzma-js-simple-v2`'s internals to confirm it auto-detects the props/size header vs. requiring the caller to split it manually (**UNVERIFIED: whether `lzma-js-simple-v2`'s public API expects the raw 13-byte-header-prefixed buffer or wants props/size passed separately**) — when integrating any such library, verify experimentally against one real `.osr` file whether you must manually slice off the first 13 bytes (5 props + 8 size) and feed them to the library separately, or can hand it the whole blob as-is.
- Because `eos=false` and the true size is always embedded, prefer a decoder mode/library that consumes an explicit output-size parameter (or the 8-byte header field) rather than one that only knows how to stream-decode until an in-band end marker — a library that assumes `.xz`-style end-marker-terminated streams may not terminate correctly (or may need the size passed explicitly) here.
- When *encoding* your own replay from a web client, mirror the same envelope exactly: ASCII/UTF‑8-encode your frame string, LZMA1-compress it (any standard settings should decode fine in the reference client, since the *decoder* just reads whatever props/size the 13-byte header says — it isn't hardcoded to osu's specific encoder settings), prepend the 5-byte props + 8-byte little-endian size, then prepend the outer `Int32` byte-count of that whole envelope.

---

## 7. Summary: full byte-order walkthrough for a modern (`version >= 30000001`) `.osr` file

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
18–19. Int32 length + bytes — LZMA1-compressed (5+8-byte header, §6) replay frame text (§4)
20. Int64 — online score ID (`0` → normalize to `-1`)
21–22. Int32 length + bytes — LZMA1-compressed JSON `LegacyReplaySoloScoreInfo` (§2 row 21)

For files with `version < 30000001` (old-format / legacy-stable-compatible), stop after field 20, and note field 20 itself shrinks to Int32 or disappears entirely below the `20140721`/`20121008` version thresholds respectively (§2).

---

## Sources consulted

- https://raw.githubusercontent.com/ppy/osu-wiki/master/wiki/Client/File_formats/osr_(file_format)/en.md
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationReader.cs
- https://raw.githubusercontent.com/ppy/osu/master/osu.Game/IO/Legacy/SerializationWriter.cs
- https://raw.githubusercontent.com/adamhathcock/sharpcompress/master/src/SharpCompress/Compressors/LZMA/LzmaStream.cs
- https://raw.githubusercontent.com/adamhathcock/sharpcompress/master/src/SharpCompress/Compressors/LZMA/LzmaEncoderProperties.cs
- https://raw.githubusercontent.com/kionell/osu-parsers/master/README.md and .../package.json (real-world browser-TS reference implementation + its LZMA dependency choice)
- https://github.com/ppy/osu-api/wiki#mods (referenced by the wiki page as the source of the mods bitflag table)
