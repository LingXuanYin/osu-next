// Judgement hit-sound playback, shared across all four modes (SPEC.md #3: one shared AudioContext
// for judgement timing — this reuses the app-wide context owned by src/audio/AudioManager.ts, the
// same one AudioClock runs on; it never creates its own, and it never closes the one it is handed).
//
// What this resolves, per play, is the same thing official osu! resolves in
// `LegacyDecoder.LegacySampleControlPoint.ApplyTo` + `HitSampleInfo.LookupNames`
// (docs/AUDIO.md §1.7 — every rule below is quoted from there):
//
//   bank   = 物件 samples.normalSet, else the SampleControlPoint active at the object's time,
//            else beatmap.general.sampleSet, else Normal
//   index  = 物件 samples.index if > 0, else the control point's sampleIndex
//   volume = (物件 samples.volume if > 0, else the control point's volume) / 100,
//            **下限钳制到 5%** (MINIMUM_SAMPLE_VOLUME), then multiplied — never overwritten — by
//            the Effect and Master busses this player is routed through
//   name   = `{bank}-hit{type}{index}` → `{bank}-hit{type}` → `hit{type}`
//
// Before this file gained `setBeatmap()`, **the timing points' volume / sampleSet / sampleIndex
// were parsed but never applied** (docs/AUDIO.md §2.1 硬伤 #4): all four modes passed
// `beatmap.general.sampleSet`, fixed once at loadBeatmap(), so a mapper's entire hitsound
// arrangement — every volume ramp, every bank switch, every custom sample index — was silently
// discarded. `setBeatmap()` is what makes the control points real; a ruleset that forgets to call
// it degrades to exactly the old fixed-bank behaviour rather than breaking.
//
// Sample lookup order (docs/AUDIO.md §1.7 "完整回退链", collapsed to the two layers this project
// actually has): 谱面自带采样 (only when enabled, see `setBeatmapFiles`) → the injected SkinSource
// (which is itself already a user-skin → default-skin fallback chain, see skin/LoadedSkin.ts) →
// nothing, in which case playback is a **silent no-op**: no error, no sound. That last part is
// official behaviour, not a shortcut — `Sample` stays null and `Play()` does nothing.
//
// Deliberately still deferred (unchanged by this pass): slider-body continuous slide/whistle-loop
// sounds, spinner spin/bonus loop sounds, per-slider-edge hitSample overrides (edgeSounds/
// edgeSamples), and `GameplaySampleTriggerSource` (the second, judgement-independent path that
// plays a nearby object's sample on an input that hit nothing).
import type { Beatmap, HitSample, HitSoundFlags, SampleSetName, TimingPoint } from '../beatmap/types'
import { hitSoundSampleName, type SkinHitType, type SkinSampleSet } from '../skin/LoadedSkin'
import type { SkinSource } from '../skin/types'

const SAMPLE_SETS: SampleSetName[] = ['Normal', 'Soft', 'Drum']
const HIT_TYPES = ['normal', 'whistle', 'finish', 'clap'] as const

/** Official `DrawableHitObject.MINIMUM_SAMPLE_VOLUME` — a control point (or object) authored at
 *  volume 0 still plays, at 5%. Gameplay-only in official osu!; this player is gameplay-only.
 *  Verified live against `DrawableHitObject.cs` during this pass: `MINIMUM_SAMPLE_VOLUME = 5` and
 *  `PausableSkinnableSound { MinimumSampleVolume = MINIMUM_SAMPLE_VOLUME }`
 *  (https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs). */
const MINIMUM_SAMPLE_VOLUME = 0.05

/**
 * `LegacyBeatmapDecoder.CONTROL_POINT_LENIENCY` — "a small adjustment to the start time of sample
 * control points to account for rounding/precision errors". Official resolves each object's
 * governing `SampleControlPoint` not at the object's raw start time but at
 * `GetEndTime() + CONTROL_POINT_LENIENCY` (a circle's end time equals its start time, so this
 * collapses to `StartTime + 5` for every object this project currently voices), specifically so a
 * mapper's bank/volume-switching green line placed at the *exact same tick* as the object still
 * governs it even if decode-time rounding left the point's stored time a hair after the object's.
 * Verified live during this pass:
 *   - the constant itself + doc comment:
 *     https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs
 *     (`public const double CONTROL_POINT_LENIENCY = 5;`)
 *   - where it's applied — `applySamples()` in the same file:
 *     `SamplePointAt(hitObject.GetEndTime() + CONTROL_POINT_LENIENCY)` for objects without repeats;
 *     sliders resolve their *head* sample at `StartTime + CONTROL_POINT_LENIENCY + 1` instead (the
 *     extra +1ms only disambiguates the head's resolution moment from its own nested ticks/repeats
 *     in official's per-node model; this project doesn't resolve ticks/repeats/tail individually
 *     — PARITY.md #20 — so that extra +1 has no observable effect here and is not replicated). */
const CONTROL_POINT_LENIENCY_MS = 5

/** Extensions probed when a sample name is resolved against the beatmap's own files. Same set
 *  skin/LoadedSkin.ts probes for its layers. */
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg'] as const

/** The subset of a TimingPoint that governs sample playback — official's `SampleControlPoint`.
 *  Both inherited and uninherited lines carry these three fields, and both take effect. */
interface SamplePoint {
  time: number
  sampleSet: SampleSetName
  sampleIndex: number
  volume: number
}

/** Used when a ruleset's gameplay-object model no longer carries the source object's HitSample
 *  (taiko's don/kat and catch's fruit both collapse it at conversion time) — every field reads as
 *  "not specified", so resolution falls through to the control point exactly as it should. */
const UNSPECIFIED_SAMPLE: HitSample = { normalSet: 'None', additionSet: 'None', index: 0, volume: 0, filename: '' }

/** Where a resolved sample's bytes come from. Doubles as the decode-cache key, so two different
 *  candidate chains that land on the same file share one decoded AudioBuffer. */
interface ResolvedSource {
  key: string
  url?: string
  bytes?: Uint8Array
}

export class SamplePlayer {
  private readonly context: AudioContext
  private readonly skin: SkinSource
  private readonly destination: AudioNode
  private readonly bufferCache = new Map<string, Promise<AudioBuffer | null>>()

  /** Sample control points in ascending time order (see `setBeatmap`). Empty until a ruleset
   *  calls setBeatmap(), in which case every lookup falls back to `FALLBACK_POINT`. */
  private samplePoints: SamplePoint[] = []
  private beatmapDefaultBank: SampleSetName = 'Normal'
  private beatmapFiles: ReadonlyMap<string, Uint8Array> | null = null

  /** Mirrors official osu!'s `ISamplePlaybackDisabler` / `SamplePlaybackDisabler`: while a
   *  (non-frame-stable) seek is re-simulating the replay from t=0, gameplay samples are DISABLED so
   *  `PausableSkinnableSound` simply does not `Play()` — NO audio nodes are created at all. Here that
   *  gate lives at the source: when true, `playHitSound()` and `playAsync()` return immediately,
   *  creating and connecting nothing. GameplayScreen.seekReplayTo() flips this around its from-0
   *  re-sim pump so the ~7331 queued sample plays never touch the live AudioContext graph. Music
   *  (AudioClock) does not run through this player and is therefore never suppressed. */
  private samplePlaybackDisabled = false
  /** Lowercased archive-relative path -> original key, so lookups are case-insensitive the way
   *  osu!'s own file matching is. Rebuilt only when `setBeatmapFiles` is called. */
  private beatmapFileIndex: Map<string, string> | null = null

  /** `destination` should be `audioManager.effectGain` (src/audio/AudioManager.ts) so hit sounds
   *  obey the global Effect × Master volume chain — GainNodes in series multiply, matching the
   *  multiplicative aggregation official osu! builds out of `AggregateBindable` (docs/AUDIO.md
   *  §1.2). Defaults to `context.destination` so a bare two-arg construction still makes noise. */
  constructor(context: AudioContext, skin: SkinSource, destination?: AudioNode) {
    this.context = context
    this.skin = skin
    this.destination = destination ?? context.destination
  }

  /**
   * Hands this player the beatmap whose objects it is about to voice. **Every ruleset must call
   * this from its own `loadBeatmap()`** — it is what makes the timing points' volume / sampleSet /
   * sampleIndex actually apply (docs/AUDIO.md §2.1 硬伤 #4). Cheap: one array copy + sort, no I/O.
   *
   * Idempotent and safe to call on every reload/seek-rebuild.
   */
  /** Toggles the `ISamplePlaybackDisabler`-style suppression gate (see `samplePlaybackDisabled`).
   *  When true, every hit-sample play is a no-op that creates NO audio nodes — used to swallow the
   *  burst of plays a replay-seek re-simulation fires without flooding the AudioContext graph. Must
   *  be set back to false once the seek completes, or real play would stay silent. */
  setSamplePlaybackDisabled(v: boolean): void {
    this.samplePlaybackDisabled = v
  }

  setBeatmap(beatmap: Beatmap | null): void {
    if (!beatmap) {
      this.samplePoints = []
      this.beatmapDefaultBank = 'Normal'
      return
    }
    this.beatmapDefaultBank = beatmap.general.sampleSet === 'None' ? 'Normal' : beatmap.general.sampleSet
    this.samplePoints = beatmap.timingPoints
      .map((tp: TimingPoint): SamplePoint => ({
        time: tp.time,
        sampleSet: tp.sampleSet,
        sampleIndex: tp.sampleIndex,
        volume: tp.volume,
      }))
      // .osu files are conventionally already sorted, but nothing in the parser enforces it and the
      // lookup below is a binary search — sort defensively rather than mis-resolve on a hand-edited
      // map. Stable sort keeps co-timed points in file order, which is what osu! resolves to.
      .sort((a, b) => a.time - b.time)
  }

  /**
   * Enables 谱面自带采样 — the custom hitsounds shipped inside the .osz alongside the .osu
   * (docs/AUDIO.md §2.1 硬伤 #5). `files` is the archive-relative filename -> bytes map, i.e.
   * `BeatmapArchive.files` from beatmap/osz.ts. Pass `null` to disable.
   *
   * Supplying this map does **not** by itself make beatmap samples win: per docs/AUDIO.md §1.7 the
   * beatmap folder is consulted only when the object's effective custom sample index `C >= 1`
   * (`C = 0` 完全不查谱面文件夹，只查皮肤), or when the object names an explicit
   * `HitSample.filename`. See `resolveSource` for where that gate is applied.
   *
   * NOT CURRENTLY CALLED BY ANYTHING — see this file's owner note in the task report. The only
   * place that holds both a SamplePlayer and a BeatmapArchive is App.svelte's startGameplay()/
   * startReplayWatch(), which is outside this change's file ownership. One line there
   * (`samplePlayer.setBeatmapFiles(archive.files)`, next to the existing
   * `samplePlayer.preloadDefaultSamples()`) switches the whole path on; until then beatmap-owned
   * samples resolve to the skin exactly as before, which is a correct, silent degradation.
   */
  setBeatmapFiles(files: ReadonlyMap<string, Uint8Array> | null): void {
    this.beatmapFiles = files
    if (!files) {
      this.beatmapFileIndex = null
      return
    }
    const index = new Map<string, string>()
    for (const name of files.keys()) {
      const normalized = name.replace(/\\/g, '/').toLowerCase()
      if (!index.has(normalized)) index.set(normalized, name)
      // Archives that wrap everything in a folder still need bare-basename hits, same as
      // skin/LoadedSkin.ts's byBasename fallback.
      const basename = normalized.slice(normalized.lastIndexOf('/') + 1)
      if (!index.has(basename)) index.set(basename, name)
    }
    this.beatmapFileIndex = index
  }

  /**
   * Resolves and plays every sample a hit object's judgement should trigger: the base "normal"
   * sample always plays (there must always be audible feedback), plus one additional layered
   * sample per whistle/finish/clap bit set.
   *
   * `objectTimeMs` is the **hit object's own start time**, NOT the moment of judgement. That is
   * deliberate and matches official osu!, where the sample control point is baked into the object's
   * HitSampleInfo during beatmap post-processing and merely *played* later. Using the judgement
   * time would let a hit landing a few ms across a timing-point boundary pick up the next section's
   * bank/volume — audibly wrong on maps that switch banks on the beat. (The *play* still happens at
   * judgement time; that part is the caller's, and every ruleset already only calls this on a
   * non-miss result.) Internally this looks the control point up at
   * `objectTimeMs + CONTROL_POINT_LENIENCY_MS`, not the raw value — see that constant's own doc.
   *
   * `samples` may be null for modes whose gameplay-object model dropped the source HitSample
   * (taiko, catch): resolution then comes entirely from the control point.
   *
   * Never call this for a miss — misses are silent (docs/AUDIO.md §1.7 播放时机; verified live this
   * pass against `DrawableHitObject.UpdateState()`: `PlaySamples()` is only reached when
   * `newState == ArmedState.Hit`, never `ArmedState.Miss` —
   * https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs).
   */
  playHitSound(hitSound: HitSoundFlags, samples: HitSample | null, objectTimeMs: number): void {
    // ISamplePlaybackDisabler gate: during a non-frame-stable seek the sample is simply not played,
    // and (crucially) no lookup/decode/graph work happens at all — return before touching anything.
    if (this.samplePlaybackDisabled) return
    const spec = samples ?? UNSPECIFIED_SAMPLE
    const point = this.samplePointAt(objectTimeMs + CONTROL_POINT_LENIENCY_MS)

    const controlBank = point.sampleSet !== 'None' ? point.sampleSet : this.beatmapDefaultBank
    const normalSet = spec.normalSet !== 'None' ? spec.normalSet : controlBank
    const additionSet = spec.additionSet !== 'None' ? spec.additionSet : normalSet
    const index = spec.index > 0 ? spec.index : point.sampleIndex
    const rawVolume = spec.volume > 0 ? spec.volume : point.volume
    const volume = Math.max(MINIMUM_SAMPLE_VOLUME, rawVolume / 100)

    // An explicit filename replaces the *base* sample only; whistle/finish/clap additions still
    // resolve through the bank chain. Verified live this pass against `convertSoundType()`: when
    // `bankInfo.Filename` is set it adds a single `FileHitSampleInfo` in place of the normal
    // `LegacyHitSampleInfo`, but the Finish/Whistle/Clap branches immediately below are unconditional
    // and still add their own `LegacyHitSampleInfo`s off the bank/index chain regardless —
    // https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs
    if (spec.filename) this.playFile(spec.filename, volume)
    else this.playType(normalSet, 'normal', index, volume)

    if (hitSound.whistle) this.playType(additionSet, 'whistle', index, volume)
    if (hitSound.finish) this.playType(additionSet, 'finish', index, volume)
    if (hitSound.clap) this.playType(additionSet, 'clap', index, volume)
  }

  /**
   * The `SampleControlPoint` in force at `timeMs` — the last point at or before it. Before the
   * first point, official osu! falls back to the *first* point rather than to hard defaults, which
   * matters for maps whose first object sits a hair ahead of their first timing line. Verified live
   * this pass against the real method (not just the shared binary-search helper it calls):
   * `LegacyControlPointInfo.SamplePointAt(double time) => BinarySearchWithFallback(SamplePoints,
   * time, SamplePoints.Count > 0 ? SamplePoints[0] : SampleControlPoint.DEFAULT)` —
   * https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Beatmaps/Legacy/LegacyControlPointInfo.cs
   *
   * Callers pass `timeMs` already shifted by `CONTROL_POINT_LENIENCY_MS` — this method itself does
   * no shifting, it only searches.
   */
  private samplePointAt(timeMs: number): SamplePoint {
    const points = this.samplePoints
    if (points.length === 0) return { time: 0, sampleSet: 'None', sampleIndex: 0, volume: 100 }
    if (timeMs < points[0].time) return points[0]
    let lo = 0
    let hi = points.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (points[mid].time <= timeMs) lo = mid
      else hi = mid - 1
    }
    return points[lo]
  }

  /** Warms the decode cache for the fixed 3-sample-set × 4-hit-type matrix (docs/FORMATS.md §3.7)
   *  before gameplay starts, so the *first* real hit of a play doesn't pay fetch+decode latency.
   *  Every sample name here is index-less and skin-only, so this needs no beatmap to scan — and
   *  crucially it stays at exactly 12 decodes, which tests/hitsound.spec.ts asserts as its
   *  baseline. */
  preloadDefaultSamples(): void {
    for (const set of SAMPLE_SETS) {
      for (const type of HIT_TYPES) {
        const name = hitSoundSampleName(bankToken(set), type)
        const source = this.resolveSource([name], [name], false)
        if (source) void this.getBuffer(source)
      }
    }
  }

  /** One layered sample of a judgement: `{bank}-hit{type}{index}`, with official's documented
   *  fallbacks to the index-less and bank-less names. */
  private playType(bank: SampleSetName, type: SkinHitType, index: number, volume: number): void {
    const token = bankToken(bank)
    // docs/AUDIO.md §1.7 LookupNames, in order. hitSoundSampleName() already drops the suffix for
    // index 0/1, so the first two entries collapse to one for the overwhelmingly common case.
    const suffixedName = hitSoundSampleName(token, type, index)
    const unsuffixedName = hitSoundSampleName(token, type)
    const universalName = `hit${type}`
    const beatmapCandidates = dedupe([suffixedName, unsuffixedName, universalName])
    // The custom-sample-bank suffix is only ever valid against the beatmap's own embedded skin
    // (`LegacyBeatmapSkin.UseCustomSampleBanks = true`) — a regular imported/default skin
    // (`LegacySkin.UseCustomSampleBanks = false`) must skip the suffixed candidate entirely and
    // go straight to the unsuffixed name. See LegacySkin.cs `getLegacyLookupNames`'s
    // `.Where(name => !name.EndsWith(hitSample.Suffix))` branch.
    const skinCandidates = dedupe([unsuffixedName, universalName])
    // 谱面自带采样 gate: C = 0 完全不查谱面文件夹 (docs/AUDIO.md §1.7).
    this.start(this.resolveSource(beatmapCandidates, skinCandidates, index >= 1), volume)
  }

  /** An object's explicit `HitSample.filename`: a direct reference to a file in the beatmap folder,
   *  so it is looked up there regardless of the custom-index gate (there is no skin equivalent of
   *  an arbitrary mapper-chosen filename). Silent no-op when the beatmap files aren't available. */
  private playFile(filename: string, volume: number): void {
    const bare = filename.replace(/\.[^./\\]+$/, '')
    const candidates = dedupe([filename, bare])
    this.start(this.resolveSource(candidates, candidates, true), volume)
  }

  /**
   * Walks the candidate names against the beatmap layer (when permitted) and then the skin layer,
   * mirroring official's "each skin source, all lookup names" ordering. Returns null when nothing
   * matches anywhere — the caller then does nothing at all, which is official behaviour.
   *
   * `beatmapCandidates` and `skinCandidates` are deliberately separate lists: the beatmap's own
   * embedded skin is the only one allowed to use a custom-sample-bank-suffixed name, so callers
   * with a suffix pass a shorter, unsuffixed list for the general skin layer (see `playType`).
   */
  private resolveSource(beatmapCandidates: readonly string[], skinCandidates: readonly string[], allowBeatmapSamples: boolean): ResolvedSource | null {
    if (allowBeatmapSamples && this.beatmapFiles && this.beatmapFileIndex) {
      for (const name of beatmapCandidates) {
        // A name that already carries an extension (HitSample.filename) is probed as-is first.
        const probes = /\.[a-z0-9]+$/i.test(name) ? [name] : AUDIO_EXTENSIONS.map((ext) => `${name}.${ext}`)
        for (const probe of probes) {
          const key = this.beatmapFileIndex.get(probe.replace(/\\/g, '/').toLowerCase())
          if (key === undefined) continue
          const bytes = this.beatmapFiles.get(key)
          if (bytes) return { key: `beatmap:${key}`, bytes }
        }
      }
    }
    for (const name of skinCandidates) {
      const url = this.skin.getSampleUrl(name)
      if (url) return { key: `skin:${name}`, url }
    }
    return null
  }

  private start(source: ResolvedSource | null, volume: number): void {
    if (!source) return // nothing in any layer resolved — silent no-op, per official
    void this.playAsync(source, volume)
  }

  private async playAsync(source: ResolvedSource, volume: number): Promise<void> {
    const buffer = await this.getBuffer(source)
    // The suppression flag can flip true across the awaited decode (a seek starting mid-flight) —
    // re-check here, at the very last moment before any node exists, so a play resolved just before
    // the seek still creates and connects NOTHING once the gate is up.
    if (this.samplePlaybackDisabled || !buffer || this.context.state === 'closed') return
    try {
      const node = this.context.createBufferSource()
      node.buffer = buffer
      const gain = this.context.createGain()
      // Multiplies with the Effect and Master busses downstream rather than replacing them — the
      // same "every level multiplies" rule official osu! gets from AggregateBindable.
      gain.gain.value = volume
      node.connect(gain).connect(this.destination)
      // Deterministic channel teardown (official osu!'s channel disposal when playback ends): a
      // BufferSource fires exactly one 'ended' event when its buffer finishes, so disconnect both
      // nodes then — otherwise every hit sound leaves a dead-but-connected node on the graph, and
      // during normal dense play those accumulate until the audio render thread stalls.
      node.onended = () => { try { node.disconnect(); gain.disconnect() } catch { /* already gone */ } }
      node.start(0)
    } catch {
      // Context closed mid-flight (e.g. player exited right as a late hit sound resolved) — not
      // worth surfacing, the gameplay session itself already ended.
    }
  }

  private getBuffer(source: ResolvedSource): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(source.key)
    if (cached) return cached
    const promise = this.loadBuffer(source)
    this.bufferCache.set(source.key, promise)
    return promise
  }

  private async loadBuffer(source: ResolvedSource): Promise<AudioBuffer | null> {
    try {
      if (source.bytes) {
        // Copy into a fresh, exact-length ArrayBuffer: decodeAudioData may detach it, and the
        // archive's own bytes must survive (other difficulties / a re-entered play still need them).
        return await this.context.decodeAudioData(source.bytes.slice().buffer as ArrayBuffer)
      }
      if (!source.url) return null
      const response = await fetch(source.url)
      // Guard before decoding: a non-OK response still has a body (an error page), and handing that
      // to decodeAudioData is both a guaranteed failure and a spurious decode call.
      if (!response.ok) return null
      return await this.context.decodeAudioData(await response.arrayBuffer())
    } catch {
      return null
    }
  }

  /** Drops the decode cache. Does not close the AudioContext — that's owned (and disposed)
   *  wherever it was constructed, same as AudioClock. */
  dispose(): void {
    this.bufferCache.clear()
    this.beatmapFiles = null
    this.beatmapFileIndex = null
    this.samplePoints = []
  }
}

/** 'None' can still reach here if a beatmap names no default bank at all; official treats that as
 *  Normal. */
function bankToken(set: SampleSetName): SkinSampleSet {
  switch (set) {
    case 'Soft': return 'soft'
    case 'Drum': return 'drum'
    default: return 'normal'
  }
}

function dedupe(names: readonly string[]): string[] {
  const out: string[] = []
  for (const name of names) {
    if (name && !out.includes(name)) out.push(name)
  }
  return out
}
