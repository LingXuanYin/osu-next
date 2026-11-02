/**
 * `runSamples.ts` 的测试：
 *   1. 枚举器本身（每个模式、每类派生、去重、空谱面）；
 *   2. **漂移守卫**：用真实 Ruleset 跑 autoplay，收集它**实际发出**的每一个采样，断言都在枚举集合里——
 *      哪个模式新增一类派生而忘了枚举器，这里就红。守卫自己也要有牙：先断言预期要被发出的逻辑名确实被发出了，
 *      否则「什么都没发出」也会让「发出的都在集合里」空真。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { TaikoRuleset } from '../modes/taiko/TaikoRuleset.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { toColumnObjects } from '../modes/mania/columnObjects.ts'
import { deriveSlidingSamples } from '../modes/hitSampleDerive.ts'
import type { HitSamplePlayback, ModeRuleset } from '../modes/types.ts'
import { generateAutoplayFrames } from '../replay/autoplay/index.ts'
import { ReplayPlayer } from '../replay/player.ts'
import { attachPlaybackPatch } from '../replay/patch.ts'
import { enumerateRunSamples, resolutionKeyOf } from './runSamples.ts'

// ---------------------------------------------------------------------
// 谱面构造
// ---------------------------------------------------------------------

function beatmapOf(mode: RulesetId, objects: string[], timing = '0,500,4,1,0,50,1,0'): Beatmap {
  const modeNumber = { osu: 0, taiko: 1, catch: 2, mania: 3 }[mode]
  return parseBeatmap(
    `osu file format v14

[General]
Mode: ${modeNumber}
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${mode === 'mania' ? 4 : 5}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timing}

[HitObjects]
${objects.join('\n')}
`,
    { onWarning: () => {} },
  )
}

const names = (list: readonly HitSamplePlayback[]): string[] => list.map((s) => s.name)

/** ppy 的 `mania-slider.osu`（`src/difficulty/mania/fixtures/`）：原生 mania 谱面里的一个滑条行。 */
const MANIA_SLIDER = fileURLToPath(new URL('../difficulty/mania/fixtures/mania-slider.osu', import.meta.url))

/** ppy 的 `mania-specific-spinner.osu`（同目录）：四个转盘行，时长都 ≥ 100 ms，转成长条。 */
const MANIA_SPINNER = fileURLToPath(new URL('../difficulty/mania/fixtures/mania-specific-spinner.osu', import.meta.url))

// ---------------------------------------------------------------------
// 1. 枚举器
// ---------------------------------------------------------------------

test('enumerateRunSamples：空谱面 → 空集合', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    assert.deepEqual(enumerateRunSamples([], mode), [], mode)
  }
})

test('enumerateRunSamples：两个相同的圆 → 同一采样只出现一次（按查找输入去重，音量不参与）', () => {
  const beatmap = beatmapOf('osu', ['100,100,1000,1,0,0:0:0:80:', '200,100,2000,1,0,0:0:0:30:'])
  const list = enumerateRunSamples(beatmap.hitObjects, 'osu')
  assert.deepEqual(names(list), ['hitnormal'])
})

test('enumerateRunSamples：不同 bank / 序号 / 附加音 / 自带文件名各自是独立输入', () => {
  const beatmap = beatmapOf('osu', [
    '100,100,1000,1,0,1:1:0:80:', // normal 库
    '100,100,2000,1,0,2:2:0:80:', // soft 库
    '100,100,3000,1,0,2:2:2:80:', // soft 库，序号 2
    '100,100,4000,1,0,0:0:0:80:custom.wav', // 自带文件
    '100,100,5000,1,14,1:1:0:80:', // whistle(2)+finish(4)+clap(8)，normal 库
  ])
  const list = enumerateRunSamples(beatmap.hitObjects, 'osu')
  const keys = new Set(list.map(resolutionKeyOf))
  assert.equal(keys.size, list.length, '枚举结果自身不含重复')
  assert.ok(list.some((s) => s.name === 'hitnormal' && s.normalSet === 'normal' && s.index === 0))
  assert.ok(list.some((s) => s.name === 'hitnormal' && s.normalSet === 'soft' && s.index === 0))
  assert.ok(list.some((s) => s.name === 'hitnormal' && s.normalSet === 'soft' && s.index === 2))
  assert.ok(list.some((s) => s.filename === 'custom.wav'))
  for (const name of ['hitwhistle', 'hitfinish', 'hitclap']) assert.ok(list.some((s) => s.name === name), `缺 ${name}`)
})

test('enumerateRunSamples(osu)：滑条的节点采样、tick、滑行循环音都在', () => {
  // 滑条 1 次折返（slides=2），头/折返/尾各自不同的附加音（edgeSounds 0|2|4），整体 whistle(2)。
  const beatmap = beatmapOf('osu', ['100,100,1000,2,2,L|300:100,2,200,0|2|4,0:0|0:0|0:0,0:0:0:80:'])
  const list = enumerateRunSamples(beatmap.hitObjects, 'osu')
  const n = names(list)
  assert.ok(n.includes('slidertick'), '滑条 tick 采样（Slider.cs:263 的 tickSample）')
  assert.ok(n.includes('sliderslide'), '滑行循环音（CreateSlidingSamples 的 hitnormal 一路）')
  assert.ok(n.includes('sliderwhistle'), '哨声滑行循环音（hitwhistle 一路）')
  assert.ok(n.includes('hitfinish'), '尾节点 finish（nodeSamples 逐节点取样）')
})

test('enumerateRunSamples(osu)：转盘的旋转 / 加成 / 满加成三件，且都带 lookupNames（跨 bank 固定文件名）', () => {
  const beatmap = beatmapOf('osu', ['256,192,1000,12,0,4000,0:0:0:0:'])
  const list = enumerateRunSamples(beatmap.hitObjects, 'osu')
  const byName = new Map(list.map((s) => [s.name, s]))
  assert.deepEqual(byName.get('spinnerspin')?.lookupNames, ['spinnerspin'])
  assert.deepEqual(byName.get('spinnerbonus')?.lookupNames, ['spinnerbonus'])
  assert.deepEqual(byName.get('spinnerbonus-max')?.lookupNames, ['spinnerbonus-max', 'spinnerbonus'])
})

test('enumerateRunSamples(taiko)：每组物件采样都派生 centre/rim 的基础音与强击音四个名字', () => {
  const beatmap = beatmapOf('taiko', ['256,192,1000,1,0,0:0:0:0:'])
  const list = enumerateRunSamples(beatmap.hitObjects, 'taiko')
  assert.deepEqual([...names(list)].sort(), ['hitclap', 'hitfinish', 'hitnormal', 'hitwhistle'])
})

test('enumerateRunSamples(taiko)：鼓卷与摇铃的采样同样进集合（鼓面反馈取最合适物件，含它们）', () => {
  const beatmap = beatmapOf('taiko', ['256,192,1000,2,0,L|300:192,1,200,0|0,0:0|0:0,0:0:0:0:', '256,192,3000,12,0,4000,0:0:0:0:'])
  const list = enumerateRunSamples(beatmap.hitObjects, 'taiko')
  assert.deepEqual([...names(list)].sort(), ['hitclap', 'hitfinish', 'hitnormal', 'hitwhistle'])
})

test('enumerateRunSamples(catch)：果实 samples、droplet 的 slidertick、香蕉的 lookupNames + skinOnly', () => {
  const beatmap = beatmapOf('catch', ['100,200,1000,1,2,0:0:0:0:', '100,200,3000,2,0,L|300:200,1,200', '256,192,6000,12,0,8000,0:0:0:0:'], '0,1000,4,1,0,50,1,0')
  const list = enumerateRunSamples(beatmap.hitObjects, 'catch')
  const n = names(list)
  assert.ok(n.includes('hitwhistle'), '果实自己的附加音')
  assert.ok(n.includes('slidertick'), 'droplet 的 slidertick')
  const banana = list.find((s) => s.lookupNames?.[0] === 'catch-banana-hit')
  assert.ok(banana, '香蕉采样')
  assert.equal(banana.skinOnly, true)
})

test('enumerateRunSamples(mania)：tap 与长条头的采样；长条尾不额外产生', () => {
  const beatmap = beatmapOf('mania', ['64,192,1000,1,2,0:0:0:0:', '192,192,2000,128,0,2600:0:0:0:0:'])
  const list = enumerateRunSamples(beatmap.hitObjects, 'mania')
  assert.deepEqual([...new Set(names(list))].sort(), ['hitnormal', 'hitwhistle'])
  assert.ok(list.some((s) => s.name === 'hitnormal' && s.isLayered === true), '没有显式 Normal 位的附加音物件隐式追加的分层 hitnormal 是独立输入（mania 旧皮肤会静音它）')
})

test('enumerateRunSamples(mania)：滑条行的头取首组节点、尾取末组，并带 sliderslide（拔线：去掉尾，或去掉派生 ⇒ 这里红）', () => {
  // 边缘音：头 2 = whistle，尾 4 = finish；物件自己的 hitnormal 派生出 sliderslide。
  const beatmap = beatmapOf('mania', ['64,192,1000,2,0,L|164:192,1,100,2|4,0:0|0:0'])
  const found = new Set(names(enumerateRunSamples(beatmap.hitObjects, 'mania')))
  for (const expected of ['hitnormal', 'hitwhistle', 'hitfinish', 'sliderslide']) {
    assert.ok(found.has(expected), `缺 ${expected}，实际 ${[...found].join(',')}`)
  }
})

test('enumerateRunSamples(mania) 与 toColumnObjects 的采样规则逐个对得上：mania-slider.osu 与一张混排谱面（类型 128 + 滑条行 + 单点）', () => {
  const sliderFixture = parseBeatmap(readFileSync(MANIA_SLIDER, 'utf8'), { onWarning: () => {} })
  const mixed = beatmapOf('mania', ['64,192,1000,1,2,0:0:0:0:', '192,192,1500,128,0,2350:0:0:0:0:', '320,192,2000,2,0,L|320:100,1,100,2|4,0:0|0:0'])
  for (const beatmap of [sliderFixture, mixed]) {
    const expected = new Set<string>()
    for (const object of toColumnObjects(beatmap, 4)) {
      const groups =
        object.kind === 'tap'
          ? [object.samples]
          : [object.samples, object.headSamples, object.tailSamples, ...(object.playSlidingSamples ? [deriveSlidingSamples(object.samples)] : [])]
      for (const group of groups) for (const s of group) expected.add(resolutionKeyOf(s))
    }
    const actual = new Set(enumerateRunSamples(beatmap.hitObjects, 'mania').map(resolutionKeyOf))
    assert.deepEqual([...actual].sort(), [...expected].sort())
  }
})

// ---------------------------------------------------------------------
// 2. 漂移守卫：真实 Ruleset 实际发出的采样 ⊆ 枚举集合
// ---------------------------------------------------------------------

interface Emitted {
  readonly samples: HitSamplePlayback[]
  readonly kinds: Set<string>
}

function collectEmitted(
  ruleset: ModeRuleset,
  mode: RulesetId,
  beatmap: Beatmap,
  endMs: number,
  bindInput: 'patched' | 'raw',
  customFrames?: (ruleset: ModeRuleset) => Array<{ timeMs: number; action: unknown }>,
): Emitted {
  ruleset.loadBeatmap(beatmap)
  const samples: HitSamplePlayback[] = []
  const kinds = new Set<string>()
  ruleset.setSoundListener((event) => {
    kinds.add(event.kind)
    for (const s of event.samples) samples.push(s)
  })
  const frames = customFrames ? customFrames(ruleset) : generateAutoplayFrames(mode, ruleset)
  const applyInput = bindInput === 'patched' ? attachPlaybackPatch(ruleset).originalApplyInput : (ruleset.applyInput.bind(ruleset) as (a: unknown) => void)
  new ReplayPlayer(frames, applyInput).advanceTo(ruleset, endMs)
  return { samples, kinds }
}

function assertSubset(mode: RulesetId, beatmap: Beatmap, emitted: Emitted): void {
  const enumerated = new Set(enumerateRunSamples(beatmap.hitObjects, mode).map(resolutionKeyOf))
  const missing = emitted.samples.filter((s) => !enumerated.has(resolutionKeyOf(s)))
  assert.deepEqual(
    missing.map((s) => `${s.name}/${s.normalSet}/${s.index}/${s.filename || '-'}/${(s.lookupNames ?? []).join('|')}`),
    [],
    `${mode}：Ruleset 实际发出了枚举器没有覆盖的采样——预热会漏掉它们，第一次发声时才解码`,
  )
}

test('漂移守卫(osu)：圆 + 滑条(折返、各节点附加音) + 转盘 autoplay 实际发出的采样都被枚举', () => {
  const beatmap = beatmapOf('osu', [
    '256,192,1000,1,2,1:1:0:80:',
    '100,100,2000,2,2,L|300:100,2,200,0|2|4,0:0|0:0|0:0,1:1:0:80:',
    '256,192,5000,12,8,9000,1:2:0:80:',
  ])
  const ruleset = new OsuRuleset()
  const emitted = collectEmitted(ruleset, 'osu', beatmap, 9500, 'patched')
  const emittedNames = new Set(emitted.samples.map((s) => s.name))
  for (const expected of ['hitnormal', 'hitwhistle', 'slidertick', 'sliderslide', 'spinnerspin', 'spinnerbonus']) {
    assert.ok(emittedNames.has(expected), `守卫要有牙：autoplay 应该发出 ${expected}，实际发出 ${[...emittedNames].join(',')}`)
  }
  assertSubset('osu', beatmap, emitted)
})

test('漂移守卫(taiko)：don/kat/强击/鼓卷/摇铃 autoplay 实际发出的鼓面反馈采样都被枚举', () => {
  const beatmap = beatmapOf('taiko', [
    '256,192,1000,1,0,0:0:0:0:',
    '256,192,1500,1,2,0:0:0:0:',
    '256,192,2000,1,4,0:0:0:0:',
    '256,192,2500,1,6,0:0:0:0:',
    '256,192,3000,2,0,L|300:192,1,200',
    '256,192,5000,12,0,5600,0:0:0:0:',
  ])
  const ruleset = new TaikoRuleset()
  // taiko 的 autoplay 只用同一侧的键（centreLeft / rimLeft），永远构不成强击（要 30ms 内「同类型对侧」第二击，
  // `TaikoRuleset.triggerDrumFeedback`）。守卫要覆盖 hitfinish / hitwhistle，所以自己喂一组真实的按键序列：
  // centre 与 rim 各一次普通单击，再各一次对侧双击。
  const press = (action: string, timeMs: number) => ({ timeMs, action: { type: 'press', action, timeMs } })
  const frames = () => [
    press('centreLeft', 1000),
    press('rimLeft', 1500),
    press('centreLeft', 2000),
    press('centreRight', 2010),
    press('rimLeft', 2500),
    press('rimRight', 2510),
  ]
  const emitted = collectEmitted(ruleset, 'taiko', beatmap, 6000, 'raw', frames)
  const emittedNames = new Set(emitted.samples.map((s) => s.name))
  for (const expected of ['hitnormal', 'hitclap', 'hitfinish', 'hitwhistle']) {
    assert.ok(emittedNames.has(expected), `守卫要有牙：autoplay 应该发出 ${expected}，实际发出 ${[...emittedNames].join(',')}`)
  }
  assertSubset('taiko', beatmap, emitted)
})

test('漂移守卫(catch)：果实 + 果汁流 + 香蕉 autoplay 实际发出的采样都被枚举', () => {
  const beatmap = beatmapOf(
    'catch',
    ['100,200,1000,1,2,0:0:0:0:', '100,200,3000,2,0,L|300:200,1,200', '256,192,5500,12,0,7500,0:0:0:0:'],
    '0,1000,4,1,0,50,1,0',
  )
  const ruleset = new CatchRuleset()
  const emitted = collectEmitted(ruleset, 'catch', beatmap, 8000, 'patched')
  const emittedNames = new Set(emitted.samples.map((s) => s.name))
  assert.ok(emittedNames.has('slidertick'), `守卫要有牙：droplet 应该发出 slidertick，实际 ${[...emittedNames].join(',')}`)
  assert.ok(emitted.samples.some((s) => s.lookupNames?.[0] === 'catch-banana-hit'), '守卫要有牙：香蕉应该被接住并发出采样')
  assertSubset('catch', beatmap, emitted)
})

test('漂移守卫(mania)：tap + 长条 autoplay 实际发出的采样都被枚举', () => {
  const beatmap = beatmapOf('mania', ['64,192,1000,1,2,0:0:0:0:', '192,192,1500,1,0,0:0:0:0:', '320,192,2000,128,8,2600:0:0:0:0:', '448,192,3000,1,0,0:0:0:0:'])
  const ruleset = new ManiaRuleset()
  const emitted = collectEmitted(ruleset, 'mania', beatmap, 4000, 'raw')
  const emittedNames = new Set(emitted.samples.map((s) => s.name))
  assert.ok(emittedNames.has('hitnormal') && emittedNames.has('hitwhistle'), `守卫要有牙：实际 ${[...emittedNames].join(',')}`)
  assertSubset('mania', beatmap, emitted)
})

test('漂移守卫(mania)：转盘行 autoplay 实际发出的采样都被枚举（≥100 ms 转长条、<100 ms 转单点；拔线：mania 分支跳过 spinner ⇒ 这里红）', () => {
  // 20i 票面裁定 5：转盘长条的采样进预热。1000 ms 转盘（clap）转成长条，50 ms 转盘（whistle）转成单点，两条分支各测到一个。
  // 拔线：mania 分支跳过 spinner ⇒ 红在下面的 assertSubset（缺 hitclap、hitwhistle）。
  const beatmap = beatmapOf('mania', [
    '64,192,1000,1,0,0:0:0:0:',
    '256,192,2000,8,8,3000,0:0:0:0:',
    '448,192,5000,8,2,5050,0:0:0:0:',
  ])
  const ruleset = new ManiaRuleset()
  const emitted = collectEmitted(ruleset, 'mania', beatmap, 6000, 'raw')
  const emittedNames = new Set(emitted.samples.map((s) => s.name))
  assert.ok(emittedNames.has('hitclap') && emittedNames.has('hitwhistle'), `守卫要有牙：两个转盘行应发出 hitclap 与 hitwhistle，实际 ${[...emittedNames].join(',')}`)
  const columns = toColumnObjects(beatmap, 4)
  assert.ok(columns.some((c) => c.kind === 'hold' && c.headTime === 2000), '1000 ms 转盘应转成长条（kind === "hold"）')
  assert.ok(columns.some((c) => c.kind === 'tap' && c.time === 5000), '50 ms 转盘应转成单点（kind === "tap"）')
  assertSubset('mania', beatmap, emitted)
})

test('漂移守卫(mania)：ppy mania-specific-spinner.osu 的四个转盘行 autoplay 实际发出的采样都被枚举（拔线：mania 分支跳过 spinner ⇒ 这里红）', () => {
  // 20i 票面裁定 5：这四个转盘都 ≥ 100 ms，全部转成长条，头尾的采样都要在预热集合里。最后一个在 232974 结束，跑到 235000。
  // 拔线：mania 分支跳过 spinner ⇒ 红在 assertSubset（枚举集合为空，缺 hitnormal/soft/1）。
  const spinnerFixture = parseBeatmap(readFileSync(MANIA_SPINNER, 'utf8'), { onWarning: () => {} })
  const ruleset = new ManiaRuleset()
  const emitted = collectEmitted(ruleset, 'mania', spinnerFixture, 235000, 'raw')
  assertSubset('mania', spinnerFixture, emitted)
  assert.ok(emitted.samples.length > 0, '守卫要有牙：夹具的转盘 autoplay 应发出采样，实际为空')
})
