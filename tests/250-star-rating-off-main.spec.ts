// 250：选歌页的星级计算不经主线程中转整份谱面（复查 F N-1，`.scratch/rebuild/audit-2026-11-19/F.md`）。
//
// 官方取谱面与算星级都在后台线程（`BeatmapDifficultyCache.cs:39,187-200`），Update / Draw 线程不碰谱面对象。
// 改前本仓为了算星级，把 Worker 解析出的整份 `Beatmap` 在主线程上反序列化回来（`oszOffThread.ts` 的 `onmessage`），
// 缓存在主线程，再整份结构化克隆发给星级 Worker（`workerClient.ts` 的 `postMessage`）：20 万行的 mania 难度各几百毫秒。
// 星级跟随方给每个可见难度行都发请求，所以只选中集合里的小难度也会触发。
//
// 夹具同 124 A 与复查 S6：一集里一份很小的「Tiny」、一份 20 万行的 mania「Huge」。两个场景各量一个窗口里主线程的最长任务：
//   A 开着 EZ 点重集（Huge 在 EZ 下第一次算）——复查 S6 的同类读数：改前远端 `Worker.onmessage` 383–765 ms（取回解析结果 + 克隆发出）；
//   B 停在重集上加开 DT（Huge 的解析已在缓存里，只差重算）——改前在主线程整份克隆缓存里的谱面，复查 S6b 远端 337–379 ms。
// 窗口的终点不是固定时长：等全局星级缓存里出现 Huge 在这组 mods 下的条目（证明这一次计算真的做完了），再多等 500 ms 收尾。
// 上限 200 ms：改前读数的最小值 337 ms，改后这两个窗口里剩下的是选中 / 展开 / 浮层这些界面工作（复查 S6a 里没有重集时 ≤ 52 ms）。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { difficultyRow, selectDifficulty, setPanel } from './helpers/songSelect43o'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installLongTaskProbe, readLongTasks, watchLongTasks, type LongTaskRecord } from './helpers/longTaskProbe'

const ART = process.env.OW_ARTIFACT_DIR
const LIMIT_MS = 200

function artifact(name: string, data: unknown): void {
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, `${name}-${test.info().repeatEachIndex}.json`), JSON.stringify(data, null, 1))
}

const LIGHT_SET = 2500001
const HEAVY_SET = 2500002

function heavyManiaOsu(setId: number, lines: number): string {
  const objects: string[] = []
  for (let i = 0; i < lines; i++) objects.push(`${64 + (i % 4) * 128},192,${1000 + i * 5},1,0,0:0:0:0:`)
  return `osu file format v14\n\n[General]\nAudioFilename: audio.wav\nPreviewTime: 1000\nMode: 3\n\n[Metadata]\nTitle:250 Heavy\nTitleUnicode:250 Heavy\nArtist:250\nArtistUnicode:250\nCreator:250\nVersion:Huge\nTags:\nBeatmapID:0\nBeatmapSetID:${setId}\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:4\nOverallDifficulty:5\nApproachRate:5\nSliderMultiplier:1.4\nSliderTickRate:1\n\n[TimingPoints]\n0,500,4,2,0,50,1,0\n\n[HitObjects]\n${objects.join('\n')}\n`
}

/** 301：选歌页只列全局模式的谱面，Huge 是 mania，osu 模式下它不是可见行。夹具的 osu 难度改成 `Mode: 3`，整组都是 mania：
 *  导入后呈现 mania（`presentImportedRuleset`），两集的难度都可见；Light 仍是折叠着的一集，EZ 开关时 Huge 不在可见行里的前提照旧。 */
function maniaOf(osu: string): string {
  if (!osu.includes('Mode: 0')) throw new Error('夹具结构变了，补不上 Mode: 3')
  return osu.replace('Mode: 0', 'Mode: 3')
}

function files(): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  const light = buildMenuTestOsz({ 'light.osu': maniaOf(buildMenuTestOsu({ setId: LIGHT_SET, version: 'Light', previewTimeMs: 1000, lastObjectTimeMs: 15000, title: '250 Light' })) }, toneWav(20))
  const heavy = buildMenuTestOsz(
    {
      'tiny.osu': maniaOf(buildMenuTestOsu({ setId: HEAVY_SET, version: 'Tiny', previewTimeMs: 1000, lastObjectTimeMs: 15000, title: '250 Heavy' })),
      'huge.osu': heavyManiaOsu(HEAVY_SET, 200_000),
    },
    toneWav(120, 44100),
  )
  return [
    { name: 'light.osz', mimeType: 'application/octet-stream', buffer: light },
    { name: 'heavy.osz', mimeType: 'application/octet-stream', buffer: heavy },
  ]
}

/** 全局星级缓存（`__ow16bStarCache`）里有没有 Huge 在这组 mods 下的条目。键形如 `<内容身份>|huge.osu|mania|DT`。 */
async function hugeComputed(page: Page, mods: string): Promise<boolean> {
  return page.evaluate((suffix) => {
    const hook = (window as unknown as { __ow16bStarCache?: { snapshot: () => { keys: string[] } } }).__ow16bStarCache
    return (hook?.snapshot().keys ?? []).some((key) => key.endsWith(suffix))
  }, `|huge.osu|mania|${mods}`)
}

async function now(page: Page): Promise<number> {
  return page.evaluate(() => performance.now())
}

/** 从 `t0` 起，等 Huge 在 `mods` 下的星级算完，再收尾 500 ms；返回窗口里的长任务（`longtask` 与带脚本归因的 `loaf`）。 */
async function windowUntilComputed(page: Page, t0: number, mods: string): Promise<{ tasks: LongTaskRecord[]; worst: number }> {
  await expect.poll(() => hugeComputed(page, mods), { timeout: 60_000, message: `Huge 在 mods「${mods}」下的星级没有算完` }).toBe(true)
  await page.waitForTimeout(500)
  const all = (await readLongTasks(page)) ?? []
  const tasks = all.filter((record) => record.start >= t0)
  const worst = Math.max(0, ...tasks.filter((record) => record.kind === 'longtask').map((record) => record.dur))
  return { tasks, worst }
}

test('点含 20 万行难度的集合、在它上面开 DT：算星级期间主线程没有 ≥ 200 ms 的任务', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  watchLongTasks(page, test.info())
  await page.addInitScript(installLongTaskProbe)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(files())
  await expect(setPanel(page, '250 Heavy')).toHaveCount(1, { timeout: 120_000 })
  await expect(setPanel(page, '250 Light')).toHaveCount(1)

  // 先停在轻集上（导入后可能自动选中了重集，那时 Huge 的无 mod 星级已经算过），开 EZ：这时重集收起，Huge 不在可见行里，
  // 于是「Huge 在 EZ 下」的星级一定要等点重集时才算——A 的窗口里一定有这一次计算。等导入的收尾、预览、详情都读完。
  await selectDifficulty(page, { set: '250 Light', version: 'Light' })
  await expect(difficultyRow(page, 'Huge')).toHaveCount(0)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-ez').click()
  await expect(page.getByTestId('mod-chip-ez')).toHaveClass(/active/)
  await closeSongSelectMods(page)
  await page.mouse.move(5, 400)
  await page.waitForTimeout(3000)
  expect(await hugeComputed(page, 'EZ'), '前提：Huge 在 EZ 下的星级还没算过').toBe(false)

  // A：点重集。展开后 Tiny 与 Huge 两行都可见，两行都向跟随器要星级。
  const tA = await now(page)
  await setPanel(page, '250 Heavy').first().click()
  await expect(difficultyRow(page, 'Huge')).toHaveCount(1)
  const a = await windowUntilComputed(page, tA, 'EZ')
  artifact('A-select-heavy', { t0: tA, worst: a.worst, tasks: a.tasks })

  // B：停在重集上加开 DT。mods 一变，跟随器对两行重新请求（官方 `BeatmapDifficultyCache.cs:209-243`）；Huge 刚算过，只差按新 mods 重算。
  await openSongSelectMods(page)
  await page.waitForTimeout(500)
  const tB = await now(page)
  await page.getByTestId('mod-chip-dt').click()
  await expect(page.getByTestId('mod-chip-dt')).toHaveClass(/active/)
  const b = await windowUntilComputed(page, tB, 'DT,EZ')
  artifact('B-heavy-toggle-dt', { t0: tB, worst: b.worst, tasks: b.tasks })
  await closeSongSelectMods(page)

  expect(a.worst, `A 点重集：窗口里最长的主线程任务（全部：${JSON.stringify(a.tasks)}）`).toBeLessThan(LIMIT_MS)
  expect(b.worst, `B 重集上开 DT：窗口里最长的主线程任务（全部：${JSON.stringify(b.tasks)}）`).toBeLessThan(LIMIT_MS)
  expect(errors).toEqual([])
})
