// Pure-function gate for three LegacyBeatmapDecoder/ConvertHitObjectParser behaviours the .osu
// text parser (src/beatmap/parser.ts) previously diverged on. No DOM/audio/rendering involved —
// same "construct known input, assert output against the official algorithm" style as
// mod-difficulty-scaling.spec.ts. Official references (fetched from ppy/osu during the audit that
// found these bugs, not transcribed from memory):
//   - osu.Game/Rulesets/Objects/Legacy/ConvertHitObjectParser.cs (mania Hold branch, ~line 164-178):
//     `string[] ss = split[5].Split(':'); endTime = ss[0]; readCustomSampleBanks(string.Join(':',
//     ss.Skip(1)), bankInfo)` — only the FIRST colon separates endTime from the sample spec; the
//     remainder (itself colon-delimited: additionSet:customIndex:volume:filename) is rejoined
//     verbatim before being re-split. A naive `split(':', 2)` in JS instead truncates everything
//     past the 2nd field.
//   - osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs applyDifficultyRestrictions (~line 113-131):
//     every difficulty setting is clamped to a fixed range after parsing, with mania's CircleSize
//     (repurposed as key count) using [1, 18] instead of the usual [0, 10].
//   - osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs postProcessBreaks (~line 136-152): the first
//     hit object whose start time is strictly after a break's end time has NewCombo forced on,
//     regardless of its own combo bit in the file.
import { test, expect } from '@playwright/test'
import { parseBeatmap } from '../src/beatmap/parser'

function osuText(opts: { mode?: number; difficultyLines?: string[]; events?: string[]; hitObjects: string[] }): string {
  const lines = [
    'osu file format v14',
    '',
    '[General]',
    `Mode: ${opts.mode ?? 0}`,
    '',
    '[Difficulty]',
    ...(opts.difficultyLines ?? []),
    '',
    '[Events]',
    ...(opts.events ?? []),
    '',
    '[TimingPoints]',
    '0,500,4,0,0,100,1,0',
    '',
    '[HitObjects]',
    ...opts.hitObjects,
  ]
  return lines.join('\n')
}

test.describe('beatmap parser: legacy-decode parity fixes', () => {
  test('mania hold note hit-sample: only the first colon separates endTime from the sample spec (additionSet/index/volume/filename must survive)', () => {
    // type 128 = mania hold, no other flags. `2000:1:2:3:80:hit.wav` -> endTime=2000,
    // normalSet=Normal(1), additionSet=Soft(2), customIndex=3, volume=80, filename='hit.wav'.
    const beatmap = osuText({
      mode: 3,
      hitObjects: ['100,100,1000,128,0,2000:1:2:3:80:hit.wav'],
    })
    const parsed = parseBeatmap(beatmap)
    expect(parsed.hitObjects).toHaveLength(1)
    const hold = parsed.hitObjects[0]
    expect(hold.kind).toBe('maniaHold')
    if (hold.kind !== 'maniaHold') throw new Error('expected maniaHold')
    expect(hold.endTime).toBe(2000)
    // Everything past the object's own 2nd colon-delimited field (normalSet) must have survived —
    // this is exactly what `split(':', 2)`'s truncation used to drop.
    expect(hold.samples.additionSet).toBe('Soft')
    expect(hold.samples.index).toBe(3)
    expect(hold.samples.volume).toBe(80)
    expect(hold.samples.filename).toBe('hit.wav')
  })

  test('difficulty settings are clamped to the official legacy-decode ranges', () => {
    const beatmap = osuText({
      mode: 0,
      difficultyLines: [
        'HPDrainRate: 15',
        'CircleSize: -2',
        'OverallDifficulty: 12',
        'ApproachRate: -5',
        'SliderMultiplier: 5.0',
        'SliderTickRate: 0.1',
      ],
      hitObjects: ['100,100,0,1,0,0:0:0:0:'],
    })
    const parsed = parseBeatmap(beatmap)
    expect(parsed.difficulty.hpDrainRate).toBe(10)
    expect(parsed.difficulty.circleSize).toBe(0)
    expect(parsed.difficulty.overallDifficulty).toBe(10)
    expect(parsed.difficulty.approachRate).toBe(0)
    expect(parsed.difficulty.sliderMultiplier).toBe(3.6)
    expect(parsed.difficulty.sliderTickRate).toBe(0.5)
  })

  test('mania CircleSize (key count) uses the [1, 18] range instead of the usual [0, 10]', () => {
    const tooMany = parseBeatmap(osuText({
      mode: 3,
      difficultyLines: ['CircleSize: 25'],
      hitObjects: ['100,100,0,1,0,0:0:0:0:'],
    }))
    expect(tooMany.difficulty.circleSize).toBe(18)

    const tooFew = parseBeatmap(osuText({
      mode: 3,
      difficultyLines: ['CircleSize: 0'],
      hitObjects: ['100,100,0,1,0,0:0:0:0:'],
    }))
    expect(tooFew.difficulty.circleSize).toBe(1)
  })

  test('postProcessBreaks: the first hit object after a break end forces NewCombo, and only that one', () => {
    const beatmap = osuText({
      mode: 0,
      events: ['2,1000,2000'],
      hitObjects: [
        '100,100,500,1,0,0:0:0:0:', // before the break -> untouched
        '100,100,1500,1,0,0:0:0:0:', // inside the break -> untouched
        '100,100,2500,1,0,0:0:0:0:', // first object after break end (2000) -> forced true
        '100,100,3000,1,0,0:0:0:0:', // second object after the break -> NOT forced (only the first is)
      ],
    })
    const parsed = parseBeatmap(beatmap)
    expect(parsed.hitObjects.map((h) => h.newCombo)).toEqual([false, false, true, false])
  })
})
