// 19c 号票：每局第一次判定发声时的主线程停顿——起播前预热本局打击音采样的端到端证据。
//
// 症状（诊断 `.scratch/rebuild/lane-reports-2026-10-01/diag/timing-report.md`「19c」）：8kHz 静音音轨 + 单果实，首次判定后
// rAF 间隔 96.4 / 64.9ms，四个模式都有。官方在 load 阶段就把本局的采样池建好（`Playfield.preloadSamples`，
// `Playfield.cs:308-319`），本仓的解码是懒的：第一次判定发声时才 `decodeAudioData`。
//
// **本文件区分两类断言，别混读**：
//   契约（确定性，红绿证据）：本局会用到的采样在主音轨起播之前就解码完成，起播之后不再有任何 `decodeAudioData`。
//     旧实现（起播后才解码）必红，新实现必绿；由探针直接读 `decodeAudioData` 的调用/完成时刻与主音轨 `start()` 时刻。
//   症状（统计，**本机 PARTIAL**）：首次判定窗口内最大 rAF 间隔不超过 `max(65ms, 2×稳态帧长+2ms)`。**本机 `--gpu`（D3D11 /
//     RTX 4060 Laptop，rAF≈31ms）HEAD 上 A 格 10/10、跨模式各 5/5 都复现不出 ≥65ms 的停顿**（最大 31.9ms），所以这条断言在 HEAD
//     与修后都绿，不能当红绿证据，只在能复现症状的机器上起守卫作用。结论见 `19c-evidence/`。
//
// 夹具：`tests/helpers/hitch19cFixtures.ts`（8kHz 静音音轨，第一个会发声的判定在起播后约 3s）；探针
// `tests/helpers/hitch19cProbe.ts`（包 `decodeAudioData`/`start`/节点创建 + rAF 采样器 + `__owHitSoundLog` 时刻）；
// 驱动 `tests/helpers/hitch19cDrive.ts`（页内 rAF 轮询谱面时刻，到点派发真实 PointerEvent/KeyboardEvent）。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { encodeWavPcm16Mono } from './helpers/wavPcm16.ts'
import {
  comboBreakStarts,
  decodesAfterPlay,
  firstHitSoundStart,
  hitchWindow,
  mainTrackStart,
  readHitchProbe,
  shortDecodes,
  type HitchProbeData,
  type HitchProbeOptions,
} from './helpers/hitch19cProbe'
import { buildHitchOsz, HITCH_FIRST_OBJECT_MS, type HitchMode } from './helpers/hitch19cFixtures'
import { driveFirstAudibleEvent, gotoGameplayWithHitchFixture, logResult, waitUntilTrackTime } from './helpers/hitch19cDrive'

test.setTimeout(90000)

/** 症状断言的停顿阈值（事前写死）：≥ 这个值算「卡」。本机 --gpu 帧长 ≈31ms，65 ≈ 2 帧。
 *
 *  02g 读数（本机 --gpu，RDP 会话；帧长中位数 31.1–31.4ms）：四个模式各 ×20，共 80 次全过。首次判定窗口的 maxGap：
 *  catch / osu / taiko / mania 的中位数 32.2 / 32.5 / 32.1 / 32.6ms，最大 34.5 / 39.5 / 39.6 / 38.9ms，没有一次到 40ms。
 *  叠上 16b 全量门禁 B 段与对照跑（leader，`16b-evidence/S2fix-S3/leader-gate/`）的读数：mania 红过一次 104.0ms（约 3.3 帧的停顿，
 *  契约断言全绿，单跑复现不出）；单帧掉帧（= 2×31.3 = 62.6ms）两次，离 65 只余 2.4ms；没有落在 63–65ms 之间的读数。
 *  ⇒ 阈值不动（票面 02g 裁定第 6 条：出现 63–65ms 的单帧掉帧才改成按帧归一）。本机余量：掉一帧（≈62.6ms）仍在阈值内，
 *  掉两帧（≈94ms）必红。帧率更高的机器上（16.7ms 帧）65ms 约 3.9 帧，余量更大。 */
const STALL_MS = 65
/** 起播之后到首个打击音 `start()` 的最大间隔——只防「预热等完了却播晚了」，不是红绿证据。 */
const FIRST_HIT_LATENCY_MAX_MS = 30

let setId = 419950
function nextSetId(): number {
  return ++setId
}

interface RunResult {
  probe: HitchProbeData
  warnings: string[]
  errors: string[]
}

/** 进入游玩、驱动到谱面时刻 `untilMs`（含），读探针。 */
async function runCase(
  page: Page,
  testInfo: TestInfo,
  opts: { mode: HitchMode; osz: Buffer; probe?: HitchProbeOptions; firstObjectMs?: number; untilMs?: number; drive?: boolean },
): Promise<RunResult> {
  const warnings: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text())
  })
  const handles = await gotoGameplayWithHitchFixture(page, opts.osz, { probe: opts.probe ?? {} })
  const firstMs = opts.firstObjectMs ?? HITCH_FIRST_OBJECT_MS
  if (opts.drive !== false) await driveFirstAudibleEvent(page, opts.mode, firstMs)
  await waitUntilTrackTime(page, opts.untilMs ?? firstMs + 900)
  const probe = await readHitchProbe(page)
  logResult(testInfo, '19C-CASE', {
    title: testInfo.title,
    ctxRate: probe.ctx?.sampleRate ?? null,
    decodes: probe.decodes.map((d) => ({ bytes: d.bytes, src: d.srcRate, dur: d.outDur === null ? null : Number(d.outDur.toFixed(3)), call: Math.round(d.tCall), done: d.tDone === null ? null : Math.round(d.tDone), failed: d.failed })),
    play: mainTrackStart(probe) ? Math.round(mainTrackStart(probe)!.t0) : null,
    events: probe.allEvents.map((e) => ({ t: Math.round(e.t), kind: e.kind, names: e.names })),
    starts: probe.starts.map((s) => ({ t: Math.round(s.t0), dur: Number(s.dur.toFixed(3)), loop: s.loop })),
  })
  return { probe, warnings, errors: handles.errors.filter((e) => !e.includes('19c injected')) }
}

/**
 * 契约：本局第一次判定要用的采样在主音轨起播之前就解码完成，起播之后一次 `decodeAudioData` 都没有。
 * `minShort` = 起播前至少应完成的短解码（打击音 + 断连音）个数。
 */
function expectWarmedBeforePlay(d: HitchProbeData, minShort: number): void {
  const play = mainTrackStart(d)
  expect(play, '没有认出主音轨起播的 start()').not.toBeNull()
  const late = decodesAfterPlay(d)
  expect(
    late.map((x) => `${x.bytes}B@${Math.round(x.tCall - play!.t0)}ms`),
    '起播之后不应再有任何 decodeAudioData——这些采样本该在起播前预热好',
  ).toEqual([])
  const shorts = shortDecodes(d)
  expect(shorts.length, `起播前应已解码至少 ${minShort} 份打击音/断连音，实际 ${shorts.length} 份`).toBeGreaterThanOrEqual(minShort)
  for (const x of shorts) {
    expect(x.tDone, `${x.bytes}B 的解码没有完成`).not.toBeNull()
    expect(x.tDone! <= play!.t0, `${x.bytes}B 的解码在主音轨起播之后才完成（done=${Math.round(x.tDone! - play!.t0)}ms 相对起播）`).toBe(true)
  }
}

/** 症状（PARTIAL，见文件头）+ 首个打击音延迟。`t` 是第一次会发声的事件的时刻。 */
function expectNoStallAndPromptHit(d: HitchProbeData, testInfo: TestInfo): void {
  const first = d.hitSoundEvents[0]
  expect(first, '本局没有捕到任何带采样名的判定/按键事件（没有真实判定）').toBeDefined()
  const w = hitchWindow(d, first!.t)
  expect(w, '没有足够的 rAF 记录算窗口').not.toBeNull()
  // baseline 样本不足（null）时的回落值，只影响 annotation 的 frame 字段：bound = max(65, 2×frame+2) 在 frame ≤ 31.5ms 时恒为 65，
  // 与回落值取 16.7 还是 31 无关（本机实际帧长 ≈31ms，见上面 STALL_MS 的读数）。
  const frame = w!.baselineMedianMs ?? 16.7
  const bound = Math.max(STALL_MS, 2 * frame + 2)
  testInfo.annotations.push({ type: '19C-SYMPTOM', description: `PARTIAL maxGap=${w!.maxGapMs.toFixed(1)}ms frame=${frame.toFixed(1)}ms bound=${bound.toFixed(1)}ms` })
  expect(w!.maxGapMs, `首次判定窗口内最大 rAF 间隔 ${w!.maxGapMs.toFixed(1)}ms（稳态帧长 ${frame.toFixed(1)}ms）`).toBeLessThan(bound)

  const hit = firstHitSoundStart(d, first!.t)
  expect(hit, '没有找到首个打击音的 start()').not.toBeNull()
  expect(hit!.t0 - first!.t, '首个打击音 start() 距判定事件的间隔').toBeLessThanOrEqual(FIRST_HIT_LATENCY_MAX_MS)
}

// ---------------------------------------------------------------------------------------------
// 1–4：四个模式，C1 形态（8kHz 静音音轨，默认 normal 库的 hitnormal）
// ---------------------------------------------------------------------------------------------

for (const mode of ['catch', 'osu', 'taiko', 'mania'] as const) {
  test(`${mode}：8kHz 静音音轨，首个打击音在起播前解码完成，起播后无任何解码`, async ({ page }, testInfo) => {
    const osz = buildHitchOsz({ mode, trackRateHz: 8000, content: 'silence', beatmapSetId: nextSetId() })
    const { probe, errors } = await runCase(page, testInfo, { mode, osz })
    expect(probe.ctx?.sampleRate, 'AudioContext 采样率').toBeGreaterThan(0)
    expect(probe.decodes.find((x) => x.srcRate === 8000), '夹具的主音轨应该是 8kHz WAV').toBeDefined()
    // 默认 normal 库：hitnormal（65ms）+ 断连音（260ms）。
    expectWarmedBeforePlay(probe, 2)
    expect(probe.hitSoundEvents[0]?.names, '首次发声的采样名').toContain('hitnormal')
    expectNoStallAndPromptHit(probe, testInfo)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------
// 5：bank + 附加音——预热集合不止一份默认采样
// ---------------------------------------------------------------------------------------------

test('osu：soft 库 + whistle/finish/clap 附加音，全部采样在起播前解码完成', async ({ page }, testInfo) => {
  const osz = buildHitchOsz({
    mode: 'osu',
    trackRateHz: 8000,
    content: 'silence',
    beatmapSetId: nextSetId(),
    hitObjectLines: ['256,192,3000,5,14,2:2:0:80:', '256,192,6500,1,0,2:2:0:80:'],
  })
  const { probe } = await runCase(page, testInfo, { mode: 'osu', osz })
  const names = new Set(probe.hitSoundEvents.flatMap((e) => e.names))
  for (const n of ['hitwhistle', 'hitfinish', 'hitclap']) expect(names.has(n), `首次判定应带 ${n}，实际 ${[...names].join(',')}`).toBe(true)
  // soft 库的 whistle / finish / clap / （分层的）hitnormal 各一份 + 断连音。
  expectWarmedBeforePlay(probe, 5)
})

// ---------------------------------------------------------------------------------------------
// 6：谱面自带 wav——归档优先于皮肤，同样在起播前解码
// ---------------------------------------------------------------------------------------------

test('osu：谱面自带打击音文件（归档优先于皮肤），在起播前解码完成并且真的是它在响', async ({ page }, testInfo) => {
  const n = Math.round(44100 * 0.05)
  const pcm = new Float32Array(n)
  for (let i = 0; i < n; i++) pcm[i] = 0.3 * Math.sin((2 * Math.PI * 880 * i) / 44100)
  const customWav = encodeWavPcm16Mono(pcm, 44100) // 50ms，与默认 hitnormal 的 65ms 区分
  const osz = buildHitchOsz({
    mode: 'osu',
    trackRateHz: 8000,
    content: 'silence',
    beatmapSetId: nextSetId(),
    hitObjectLines: ['256,192,3000,5,0,0:0:0:80:custom19c.wav', '256,192,6500,1,0,0:0:0:80:custom19c.wav'],
    extraFiles: { 'custom19c.wav': customWav },
  })
  const { probe } = await runCase(page, testInfo, { mode: 'osu', osz })
  const custom = probe.decodes.find((x) => x.bytes === customWav.length)
  expect(custom, `没有解码谱面自带文件（${customWav.length}B）`).toBeDefined()
  expectWarmedBeforePlay(probe, 2)
  const hit = firstHitSoundStart(probe, probe.hitSoundEvents[0]!.t)
  expect(hit, '没有首个打击音 start()').not.toBeNull()
  expect(hit!.dur, '响的应该是谱面自带的 50ms 文件，不是皮肤的 65ms hitnormal').toBeCloseTo(0.05, 2)
})

// ---------------------------------------------------------------------------------------------
// 7：慢解码——起播必须等预热完成
// ---------------------------------------------------------------------------------------------

test('osu：打击音解码被拖慢 400ms 时，主音轨起播仍然晚于它的解码完成', async ({ page }, testInfo) => {
  const osz = buildHitchOsz({ mode: 'osu', trackRateHz: 8000, content: 'silence', beatmapSetId: nextSetId() })
  const { probe } = await runCase(page, testInfo, { mode: 'osu', osz, probe: { delayMs: 400, delayMaxBytes: 30000 } })
  const play = mainTrackStart(probe)
  expect(play).not.toBeNull()
  const delayed = shortDecodes(probe)
  expect(delayed.length, '应有被拖慢的打击音解码').toBeGreaterThanOrEqual(1)
  for (const x of delayed) {
    expect(x.tDone, '被拖慢的解码没有完成').not.toBeNull()
    expect(x.tDone! - x.tCall, `被拖慢的解码耗时 ${Math.round(x.tDone! - x.tCall)}ms，应 ≥ 380ms（探针注入的延迟没生效？）`).toBeGreaterThanOrEqual(380)
    expect(x.tDone! <= play!.t0, `起播没有等预热：${x.bytes}B 的解码在起播之后 ${Math.round(x.tDone! - play!.t0)}ms 才完成`).toBe(true)
  }
  expect(decodesAfterPlay(probe).length, '起播之后不应再有解码').toBe(0)
})

// ---------------------------------------------------------------------------------------------
// 8：解码失败——照常起播，告警点名失败的采样
// ---------------------------------------------------------------------------------------------

test('osu：打击音解码失败时照常起播与判定，console.warn 点名失败的采样', async ({ page }, testInfo) => {
  const osz = buildHitchOsz({ mode: 'osu', trackRateHz: 8000, content: 'silence', beatmapSetId: nextSetId() })
  const { probe, warnings, errors } = await runCase(page, testInfo, { mode: 'osu', osz, probe: { failMaxBytes: 30000 } })
  expect(mainTrackStart(probe), '预热失败不应阻止起播').not.toBeNull()
  expect(probe.allEvents.some((e) => e.kind === 'judgement'), '预热失败后判定照常发生').toBe(true)
  const warn = warnings.find((w) => w.includes('Hit sample warm-up failed'))
  expect(warn, `应有一条点名预热失败的 console.warn，实际告警：\n${warnings.join('\n')}`).toBeDefined()
  expect(warn, '告警里要点名失败的采样').toContain('hitnormal')
  expect(errors, `预热失败不应产生页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 9：断连音（D176）
// ---------------------------------------------------------------------------------------------

test('catch：第一个判定就是 miss（连击 0 → 0）时没有断连音的 start()', async ({ page }, testInfo) => {
  // 接盘初始居中，x=0 的果实够不着。
  const osz = buildHitchOsz({
    mode: 'catch',
    trackRateHz: 8000,
    content: 'silence',
    beatmapSetId: nextSetId(),
    hitObjectLines: ['0,192,3000,5,0,0:0:0:0:', '0,192,6500,1,0,0:0:0:0:'],
  })
  const { probe } = await runCase(page, testInfo, { mode: 'catch', osz, drive: false, untilMs: 4500 })
  const judgements = probe.allEvents.filter((e) => e.kind === 'judgement')
  expect(judgements.length, '第一个果实应已被判定').toBeGreaterThanOrEqual(1)
  expect(judgements[0]!.names, '第一个判定应是 miss（不发声）').toEqual([])
  expect(probe.hitSoundEvents.length, '没有命中过，不该有任何打击音事件').toBe(0)
  expect(comboBreakStarts(probe).length, '连击本来就是 0 时 miss，官方 Bindable 同值不触发回调，不响断连音').toBe(0)
})

test('catch：先命中一次再 miss（连击 1 → 0），断连音恰好响一次，且在起播前已解码', async ({ page }, testInfo) => {
  const osz = buildHitchOsz({
    mode: 'catch',
    trackRateHz: 8000,
    content: 'silence',
    beatmapSetId: nextSetId(),
    hitObjectLines: ['256,192,3000,5,0,0:0:0:0:', '0,192,4500,1,0,0:0:0:0:', '256,192,7500,1,0,0:0:0:0:'],
  })
  const { probe } = await runCase(page, testInfo, { mode: 'catch', osz, drive: false, untilMs: 5800 })
  const play = mainTrackStart(probe)
  expect(play).not.toBeNull()
  expect(probe.hitSoundEvents.length, '第一个果实应被接住并发声').toBeGreaterThanOrEqual(1)
  const miss = probe.allEvents.find((e) => e.kind === 'judgement' && e.names.length === 0)
  expect(miss, '第二个果实应是 miss').toBeDefined()
  const breaks = comboBreakStarts(probe)
  expect(breaks.length, '1 → 0 是真正的断连：恰好响一次').toBe(1)
  expect(breaks[0]!.t0 - miss!.t, '断连音在 miss 判定之后立刻响').toBeGreaterThanOrEqual(0)
  expect(breaks[0]!.t0 - miss!.t).toBeLessThanOrEqual(100)
  // 契约：断连音与打击音一样在起播前解码完成。
  expectWarmedBeforePlay(probe, 2)
})
