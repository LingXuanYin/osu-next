// 250：星级 Worker 直接从归档字节解析、计算，主线程不再中转整份谱面。数值必须与改前的链路逐位相同。
//
// 改前的链路（`songSelectRawBeatmap.ts` 取谱面 + `workerClient.ts` 发给星级 Worker）一共过两次线程边界：
//   oszWorker 解析（`handleOszWorkerRequest` 的 `parseEntry`）→ 结构化克隆 → 主线程 `rehydrateParsedBeatmap`
//   → `buildWorkerRequest` → 结构化克隆 → 星级 Worker `handleDifficultyWorkerRequest`。
// 下面在 Node 里用 `structuredClone` 原样走一遍那条链路当对照，和新入口 `ArchiveBeatmapCache.calculate` 的结果比 `deepEqual`
// （属性对象的每个字段，数值是 `===` 级的相等）。夹具是 ppy 的合成测试谱面与本仓自造的边界谱面，四个模式都有；
// mods 覆盖改速率、改判定 / 物件的几种，外加 22i 的设置值。解析结果缓存之后（只发键、不发字节）再换 mods 算一遍，
// 证明缓存里的谱面没有被前一次计算改动。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { handleOszWorkerRequest, rehydrateParsedBeatmap } from '../beatmap/oszWorkerProtocol.ts'
import { buildWorkerRequest } from './workerClient.ts'
import { handleDifficultyWorkerRequest } from './worker.ts'
import { ArchiveBeatmapCache } from './archiveDifficulty.ts'
import type { RulesetId } from './types.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

const CASES: ReadonlyArray<readonly [RulesetId, string]> = [
  ['osu', 'diffcalc-test'],
  ['osu', 'nan-slider'],
  ['osu', 'very-fast-slider'],
  ['osu', 'zero-length-sliders'],
  ['osu', 'ow-hidden-stack'],
  ['osu', 'ow-old-stack-v5'],
  ['taiko', 'diffcalc-test'],
  ['taiko', 'diffcalc-test-strong'],
  ['catch', 'diffcalc-test'],
  ['catch', 'ow-juice-tinydroplet-clamp'],
  ['mania', 'diffcalc-test'],
  ['mania', 'mania-dual-stage-cs11'],
]

const MOD_SETS: ReadonlyArray<{ readonly mods: readonly string[]; readonly settings?: SelectedModSettings }> = [
  { mods: [] },
  { mods: ['HR'] },
  { mods: ['DT', 'HD'] },
  { mods: ['EZ', 'HT'] },
  { mods: ['DT'], settings: { DT: { speed_change: 1.35 } } },
]

function archiveFor(mode: RulesetId, name: string): Uint8Array {
  const bytes = new Uint8Array(fs.readFileSync(path.join(here, mode, 'fixtures', `${name}.osu`)))
  return zipSync({ [`${name}.osu`]: bytes, 'other.osu': new TextEncoder().encode('osu file format v14\n') })
}

/** 改前的链路：oszWorker 解析 → 克隆回主线程 → 再克隆给星级 Worker。 */
async function viaMainThread(archive: Uint8Array, entry: string, mode: RulesetId, mods: readonly string[], settings?: SelectedModSettings): Promise<unknown> {
  const { response } = handleOszWorkerRequest({ id: 1, op: 'parseEntry', data: archive, name: entry.toLowerCase() })
  if (!response.ok || response.result.kind !== 'parsed' || !response.result.parsed) throw new Error('parseEntry failed')
  const beatmap = rehydrateParsedBeatmap(structuredClone(response.result.parsed))
  const result = await handleDifficultyWorkerRequest(structuredClone(buildWorkerRequest(2, beatmap, mode, mods, settings)))
  if (!result.ok) throw new Error(result.error)
  return result.attributes
}

for (const [mode, name] of CASES) {
  test(`${mode}/${name}：归档直算与改前的主线程中转链路逐位相同（${MOD_SETS.length} 组 mods，第二组起走解析缓存）`, async () => {
    const archive = archiveFor(mode, name)
    const cache = new ArchiveBeatmapCache()
    const key = `hash|${name}.osu`
    for (const [index, { mods, settings }] of MOD_SETS.entries()) {
      const expected = await viaMainThread(archive, `${name}.osu`, mode, mods, settings)
      // 第一组带字节（解析并留下），其余只发键：走的是缓存里同一份谱面。
      const outcome = await cache.calculate({ key, entry: `${name}.osu`, archive: index === 0 ? archive : null, retain: true, mode, mods, modSettings: settings })
      assert.equal(outcome.kind, 'computed', `第 ${index} 组`)
      if (outcome.kind !== 'computed') return
      assert.deepEqual(outcome.attributes, expected, `mods ${mods.join(',') || '(无)'} ${settings ? JSON.stringify(settings) : ''}`)
    }
  })
}
