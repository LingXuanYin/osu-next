// 44 段 A：样本表的单测——每个 id 都能合成、非空、不削波、确定性；循环样本首尾相接；仓库里没有二进制音频。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUiSampleCache, HOVER_SETS, UI_SAMPLE_IDS, uiSampleSamples, uiSampleSpec, type UiSampleId } from './uiSamples.ts'

test('样本表：七个样本集各有悬停与点击音，加上全部出声点要用的命名样本', () => {
  for (const set of HOVER_SETS) {
    assert.ok(UI_SAMPLE_IDS.includes(`hover:${set}`))
    assert.ok(UI_SAMPLE_IDS.includes(`select:${set}`))
  }
  assert.equal(new Set(UI_SAMPLE_IDS).size, UI_SAMPLE_IDS.length, 'id 不重复')
  // 各行要用到的命名样本（段 B–E 的入口），缺一个就红
  for (const id of ['selectDisabled', 'error', 'carouselSpin', 'carouselRandom', 'carouselGroup', 'carouselExpand', 'carouselDifficulty', 'leaderboardSwish', 'confirmSelection', 'wedgePopIn', 'wedgePopOut', 'modColumnPopIn', 'modOverlayPopOut', 'checkOn', 'checkOff', 'notchTick', 'overlayPopIn', 'overlayPopOut', 'settingsPopIn', 'dialogPopIn', 'dialogPopOut', 'dropdownOpen', 'dropdownClose', 'notificationDefault', 'notificationError', 'notificationDone', 'notificationCancel', 'osdOn', 'osdOff', 'osdChange', 'cursorTap', 'menuButtonHover', 'menuButtonPlay', 'pauseLoop', 'skipConfirm', 'resultsPopIn', 'resultsPanelFocus', 'resultsTopAppear', 'resultsStatsPopIn', 'resultsStatsPopOut', 'resultsSwooshUp', 'resultsScoreTick', 'resultsBadgeDink', 'resultsBadgeDinkMax', 'resultsRankImpactFailD', 'resultsRankImpactFail', 'resultsRankImpactPass', 'resultsRankImpactPassSS', 'resultsApplauseD', 'resultsApplauseC', 'resultsApplauseB', 'resultsApplauseA', 'resultsApplauseS'] as const) {
    assert.ok(UI_SAMPLE_IDS.includes(id), `缺样本 ${id}`)
  }
})

test('每个样本：能合成、非空、有声（峰值大于 0）、不削波、同一 id 两次得同一段数据', () => {
  for (const id of UI_SAMPLE_IDS) {
    const samples = uiSampleSamples(id)
    assert.ok(samples.length > 0, `${id} 为空`)
    let peak = 0
    for (const v of samples) peak = Math.max(peak, Math.abs(v))
    assert.ok(peak > 1000, `${id} 几乎无声`)
    assert.ok(peak <= 0.65 * 0x7fff + 1, `${id} 峰值超过 0.65：界面音要比打击音含蓄`)
    assert.equal(uiSampleSamples(id), samples, `${id} 没有缓存`)
  }
})

test('循环样本 pauseLoop：平包络，首尾都在过零点附近，首尾相接不爆音', () => {
  const samples = uiSampleSamples('pauseLoop')
  assert.equal(uiSampleSpec('pauseLoop').decayRate, 0)
  assert.ok(Math.abs(samples[0]!) < 200)
  assert.ok(Math.abs(samples.at(-1)!) < 600, `末尾 ${samples.at(-1)}`)
})

test('缓存：同一个 id 只合成一次，之后取到的是同一段数据（合成器只被叫一次）', () => {
  const synthesized: UiSampleId[] = []
  const cache = createUiSampleCache((id) => {
    synthesized.push(id)
    return new Int16Array(4)
  })
  assert.equal(cache.has('settingsPopIn'), false)
  const first = cache.samples('settingsPopIn')
  assert.equal(cache.samples('settingsPopIn'), first)
  assert.equal(cache.has('settingsPopIn'), true)
  assert.deepEqual(synthesized, ['settingsPopIn'])
})

test('缓存 put（235）：放进别处算好的采样；已经有了就保持原来那段', () => {
  const cache = createUiSampleCache(() => new Int16Array(2))
  const fromWorker = new Int16Array([1, 2, 3])
  assert.equal(cache.put('settingsPopIn', fromWorker), fromWorker)
  assert.equal(cache.has('settingsPopIn'), true)
  assert.equal(cache.samples('settingsPopIn'), fromWorker, 'put 之后取到的是放进去的那段，不再合成')
  const later = new Int16Array([9])
  assert.equal(cache.put('settingsPopIn', later), fromWorker, '已经有了：保持原来那段')
})

test('src/audio/ui/ 下没有二进制音频资源（样本全部由代码合成）', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  const allowed = new Set(['.ts', '.mts', '.svelte'])
  for (const name of readdirSync(dir)) assert.ok(allowed.has(extname(name)), `${name} 不是源码文件`)
})
