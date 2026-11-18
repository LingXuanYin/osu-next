// 21b-2：失败层的「保存成绩」横栏与按钮、F1（saveReplay）、保存后的失败成绩入库与观看（端到端）。
//
// 全部从真实入口开始：导入谱面 → 选难度 → 开始 → 游玩到失败 → 失败层。夹具 `failerOsz()`（`tests/helpers/failFixtures.ts`）HP 10、12 个圆，
// 本文件在开局之后先在空处点一下（录下 down / up 两帧）：没有帧的回放永不失败（`src/replay/failGate.ts`，官方 `ReplayPlayer.cs:66`），
// 一个输入都没有的失败局，保存下来再看是看不到失败的。
//
// 运行：node tools/local/e2e.mjs 21b 42122 --gpu --trace off tests/21b-2-save-failed-score.spec.ts
//
// 拔线：先红后绿（CLAUDE.md「计划与流程」），用例在接线之前就写好，接线之前整份是红的（没有保存横栏）。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { failerOsz, silentWav } from './helpers/failFixtures'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { measureBrightTextOnBlock, settledBox } from './helpers/renderedContrast'
import { clickEmptySpotOnce, watchToFailureAndGoToResults } from './helpers/saveFailed21b'
import { zipSync } from 'fflate'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** `ScoreRank.F`（`src/scoring/rank.ts`）。 */
const RANK_F = -1

interface StoredRecord {
  id: string
  beatmapMd5: string
  rank: number
  mods: string[]
  totalScore: number
  accuracy: number
  highestCombo: number
  title: string
  version: string
}

/** HP 0、3 个圆、一个都不点：不会失败，走完进结算页（失败夹具的对照；结算页上的 F1 用它）。 */
function passerOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const objects = [1000, 1400, 1800].map((t, i) => `256,192,${t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:21b Passer
TitleUnicode:21b Passer
Artist:21b-agent
ArtistUnicode:21b-agent
Creator:21b-agent
Version:Passer
Tags:
BeatmapID:0
BeatmapSetID:-3

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const zipped = zipSync({ '21b-passer.osu': new TextEncoder().encode(osu), 'audio.wav': silentWav(6) })
  return { name: '21b-passer.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

async function importAndStart(page: Page, osz: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(osz)
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

/** 开局、点一下空处、等到失败层。 */
async function startAndFail(page: Page): Promise<void> {
  await importAndStart(page, failerOsz())
  await clickEmptySpotOnce(page)
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
}

async function readRecords(page: Page): Promise<StoredRecord[]> {
  return page.evaluate(
    () =>
      new Promise<StoredRecord[]>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('records')) req.result.createObjectStore('records')
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const all = db.transaction('records', 'readonly').objectStore('records').getAll()
          all.onerror = () => reject(all.error)
          all.onsuccess = () => {
            db.close()
            resolve(all.result as StoredRecord[])
          }
        }
      }),
  )
}

async function readReplayFor(page: Page, id: string): Promise<{ mods: string[]; frames: unknown[] } | undefined> {
  return page.evaluate(
    (key) =>
      new Promise<{ mods: string[]; frames: unknown[] } | undefined>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores-replays', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('replays')) req.result.createObjectStore('replays')
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const got = db.transaction('replays', 'readonly').objectStore('replays').get(key)
          got.onerror = () => reject(got.error)
          got.onsuccess = () => {
            db.close()
            resolve(got.result as { mods: string[]; frames: unknown[] } | undefined)
          }
        }
      }),
    id,
  )
}

/** 往页面里装一个观察者：记下保存钮 `data-state` 的每一次取值（含开始时的），顺序保留。 */
async function recordSaveStates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const button = document.querySelector('[data-testid="fail-save-button"]') as HTMLElement
    const log: string[] = [button.dataset.state ?? '']
    ;(window as unknown as { __ow21bSaveStates: string[] }).__ow21bSaveStates = log
    new MutationObserver(() => {
      const now = button.dataset.state ?? ''
      if (log[log.length - 1] !== now) log.push(now)
    }).observe(button, { attributes: true, attributeFilter: ['data-state'] })
  })
}

const readSaveStates = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __ow21bSaveStates: string[] }).__ow21bSaveStates)

/** 已经进入了回放观看（回放横幅在，游玩屏在）。 */
async function expectWatching(page: Page): Promise<void> {
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('watch-banner')).toBeVisible({ timeout: 30_000 })
}

/** 等改键落盘：设置存在 IndexedDB `settings` 的 `kv` 里（读法照 `32e-keybind-override-persist.spec.ts`）。 */
async function waitForPersistedKey(page: Page, key: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (want) =>
            new Promise<boolean>((resolve, reject) => {
              const open = indexedDB.open('settings')
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const db = open.result
                const req = db.transaction('kv', 'readonly').objectStore('kv').getAll()
                req.onerror = () => {
                  db.close()
                  reject(req.error)
                }
                req.onsuccess = () => {
                  db.close()
                  resolve(JSON.stringify(req.result).includes(`"${want}"`))
                }
              }
            }),
          key,
        ),
      { timeout: 5_000 },
    )
    .toBe(true)
}

test.describe('21b-2：失败层的保存成绩', () => {
  test.setTimeout(150_000)

  test('主链路：失败层底部有横栏与按钮；点保存 → 导入中 → 观看回放；库里恰有一条（F、带回放）；点观看进入回放，到失败时刻出现指示器，前往结算为 F；选歌页本地成绩显示 F，点它也能观看', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)

    const bar = page.getByTestId('fail-save-bar')
    const button = page.getByTestId('fail-save-button')
    await expect(bar).toBeVisible()
    await expect(button).toBeVisible()
    // 横栏贴着视口底部、全宽、高 50；按钮宽 300（官方 `FailOverlay.cs:29-56`）。46c：官方单位 × s1（游玩中工具栏隐藏，屏幕层单位等于外层 s1）。
    const viewport = page.viewportSize()!
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    const barBox = (await bar.boundingBox())!
    expect(barBox.height).toBeCloseTo(50 * s1, 0)
    expect(barBox.x).toBeCloseTo(0, 0)
    expect(barBox.width).toBeCloseTo(viewport.width, 0)
    expect(barBox.y + barBox.height).toBeCloseTo(viewport.height, 0)
    expect((await button.boundingBox())!.width).toBeCloseTo(300 * s1, 0)
    await expect(button).toHaveAttribute('data-state', 'unsaved')
    await expect(button).toHaveAttribute('aria-label', '保存成绩')
    await expect(button).toBeEnabled()
    // 点保存之前，库里没有这一局。
    expect(await readRecords(page)).toHaveLength(0)

    await recordSaveStates(page)
    await button.click()
    await expect(button).toHaveAttribute('data-state', 'saved')
    await expect(button).toHaveAttribute('aria-label', '观看回放')
    expect(await readSaveStates(page), '依次经过导入中').toEqual(['unsaved', 'importing', 'saved'])
    // 已保存：白图标压按钮色的渲染像素读数 ≥ 3:1（非文字对比度，WCAG 1.4.11；`--fail-save-saved` 的偏离理由）。鼠标此刻还停在按钮上（悬停叠白 0.1，最差的一格），
    // 等 500 ms 的状态色渐变与悬停光走完再量。
    await page.waitForTimeout(900)
    const hovered = await measureBrightTextOnBlock(page, button.locator('.save-content'), button)
    test.info().annotations.push({ type: 'contrast', description: `已保存、悬停：图标 ${hovered.fg.join(',')} 压 ${hovered.bg.join(',')} = ${hovered.ratio.toFixed(2)}:1` })
    expect(hovered.ratio).toBeGreaterThanOrEqual(3)
    await page.mouse.move(2, 2)
    await page.waitForTimeout(900)
    const resting = await measureBrightTextOnBlock(page, button.locator('.save-content'), button)
    test.info().annotations.push({ type: 'contrast', description: `已保存、静止：图标 ${resting.fg.join(',')} 压 ${resting.bg.join(',')} = ${resting.ratio.toFixed(2)}:1` })
    expect(resting.ratio).toBeGreaterThanOrEqual(3)

    // 点保存之后恰有一条：等级 F，无 mod，带回放（至少录下的两帧）。
    const records = await readRecords(page)
    expect(records).toHaveLength(1)
    expect(records[0]!.rank).toBe(RANK_F)
    expect(records[0]!.mods).toEqual([])
    expect(records[0]!.title).toBe('46a Failer')
    const replay = await readReplayFor(page, records[0]!.id)
    expect(replay?.frames.length ?? 0).toBeGreaterThanOrEqual(2)

    // 点「观看回放」：进入这一局的回放，到失败时刻出现指示器；前往结算，评级 F；库里仍是一条。
    await button.click()
    await expectWatching(page)
    await watchToFailureAndGoToResults(page)
    await expect(page.getByTestId('results-rank')).toHaveText('F')
    expect(await readRecords(page)).toHaveLength(1)

    // 回到选歌页：本地成绩里有这一局，等级 F；点它。票 30 并入之后点成绩卡先进成绩详情页（结算页，等级 F），由底栏「回放」进入这局回放。
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('ranking-tab').click()
    await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })
    await expect(page.getByTestId('score-rank').first()).toHaveText('F')
    await expect(page.getByTestId('score-rank').first()).toHaveAttribute('data-rank', 'F')
    await page.getByTestId('score-row').first().click()
    await expect(page.getByTestId('results-rank')).toHaveText('F')
    await page.getByTestId('results-replay').click()
    await expectWatching(page)
    await expect(page.getByTestId('replay-fail-indicator')).toBeVisible({ timeout: 40_000 })
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test('不点保存就退出：库里没有这一局（失败的一局不默认入库）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    await expect(page.getByTestId('fail-save-button')).toHaveAttribute('data-state', 'unsaved')
    await page.getByTestId('fail-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    expect(await readRecords(page)).toHaveLength(0)
    expect(errors).toEqual([])
  })

  test('F1 与按钮同效：保存；再按 F1 是观看，库里仍是一条', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    const button = page.getByTestId('fail-save-button')
    await page.keyboard.press('F1')
    await expect(button).toHaveAttribute('data-state', 'saved')
    expect(await readRecords(page)).toHaveLength(1)
    await page.keyboard.press('F1')
    await expectWatching(page)
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test('F1 按住不重复：按住期间的重复键既不保存两次，也不在保存之后直接去观看；松开再按才是观看', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    const button = page.getByTestId('fail-save-button')
    await page.keyboard.down('F1') // 第一次按下：保存
    await expect(button).toHaveAttribute('data-state', 'saved')
    await page.keyboard.down('F1') // 键还按着：这是 repeat 事件
    await page.keyboard.down('F1')
    await page.waitForTimeout(500)
    await expect(page.getByTestId('fail-menu')).toBeVisible()
    await expect(button).toHaveAttribute('data-state', 'saved')
    expect(await readRecords(page)).toHaveLength(1)
    await page.keyboard.up('F1')
    await page.keyboard.press('F1')
    await expectWatching(page)
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test('游玩中与暂停层上按 F1 没有效果', async ({ page }) => {
    const errors = collectPageErrors(page)
    await importAndStart(page, failerOsz())
    await page.keyboard.press('F1')
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
    expect(await readRecords(page)).toHaveLength(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('F1')
    await page.waitForTimeout(400)
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await expect(page.getByTestId('fail-save-button')).toHaveCount(0)
    expect(await readRecords(page)).toHaveLength(0)
    await page.getByTestId('pause-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    expect(await readRecords(page)).toHaveLength(0)
    expect(errors).toEqual([])
  })

  test('改键：真实设置面板把 saveReplay 的第一个槽改成 F9 之后，F1 不再保存、F9 保存', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-global').click()
    await selectOption(page.getByTestId('keybinds-global-category-select'), 'inGame')
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="saveReplay"][data-slot-index="0"]')
    await expect(slot).toHaveText('F1')
    await slot.click()
    await page.keyboard.press('F9')
    await expect(slot).toHaveText('F9')
    await waitForPersistedKey(page, 'f9')
    await reloadToSongSelect(page)

    await startAndFail(page)
    const button = page.getByTestId('fail-save-button')
    await page.keyboard.press('F1')
    await page.waitForTimeout(400)
    await expect(button).toHaveAttribute('data-state', 'unsaved')
    expect(await readRecords(page)).toHaveLength(0)
    await page.keyboard.press('F9')
    await expect(button).toHaveAttribute('data-state', 'saved')
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test('键盘：方向键选中重试之后 Tab 到保存钮，Enter 只保存一次（不会触发之前选中的重试）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    await page.keyboard.press('ArrowDown') // 选中重试
    await expect(page.getByTestId('fail-retry')).toHaveAttribute('data-selected', 'true')
    await page.keyboard.press('Tab') // 退出
    await page.keyboard.press('Tab') // 保存钮
    await expect(page.getByTestId('fail-save-button')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('fail-save-button')).toHaveAttribute('data-state', 'saved')
    await expect(page.getByTestId('fail-menu')).toBeVisible()
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test('保存之后点重试：新的一局从未保存开始，库里仍是之前那一条', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    await page.getByTestId('fail-save-button').click()
    await expect(page.getByTestId('fail-save-button')).toHaveAttribute('data-state', 'saved')
    await page.getByTestId('fail-retry').click()
    await expect(page.getByTestId('fail-menu')).toHaveCount(0) // 旧失败层淡出（200 ms）走完；不等的话下面看到的是旧的那一个
    await waitForGameplayPlaying(page)
    await clickEmptySpotOnce(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
    await expect(page.getByTestId('fail-save-button')).toHaveAttribute('data-state', 'unsaved')
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })
})

test.describe('21b-2：结算页上的 F1', () => {
  test.setTimeout(150_000)

  test('刚打完一局进入的结算页：F1 等于点底栏「回放」钮，进入这一局的回放；按住不重复', async ({ page }) => {
    const errors = collectPageErrors(page)
    await importAndStart(page, passerOsz())
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
    await expect(page.getByTestId('results-replay')).toBeEnabled()
    await page.keyboard.down('F1')
    await page.keyboard.down('F1') // repeat：忽略；第一次已经切走，这里只确认没有第二次开局
    await expectWatching(page)
    await page.keyboard.up('F1')
    expect(errors).toEqual([])
  })

  test('看回放之后进入的结算页：F1 同样进入回放', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startAndFail(page)
    await page.getByTestId('fail-save-button').click()
    await expect(page.getByTestId('fail-save-button')).toHaveAttribute('data-state', 'saved')
    await page.getByTestId('fail-save-button').click()
    await expectWatching(page)
    await watchToFailureAndGoToResults(page)
    await page.keyboard.press('F1')
    await expectWatching(page)
    expect(await readRecords(page)).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test('改键之后结算页上新键生效、F1 不再响应', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-global').click()
    await selectOption(page.getByTestId('keybinds-global-category-select'), 'inGame')
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="saveReplay"][data-slot-index="0"]')
    await slot.click()
    await page.keyboard.press('F9')
    await expect(slot).toHaveText('F9')
    await waitForPersistedKey(page, 'f9')
    await reloadToSongSelect(page)

    await importAndStart(page, passerOsz())
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
    await page.keyboard.press('F1')
    await page.waitForTimeout(500)
    await expect(page.getByTestId('results')).toBeVisible()
    await page.keyboard.press('F9')
    await expectWatching(page)
    expect(errors).toEqual([])
  })
})

test.describe('21b-2：本地成绩里的失败成绩与其它成绩一起排', () => {
  test.setTimeout(150_000)

  test('已有一条高分成绩时，保存下来的失败成绩按分数排在它之后，等级 F', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    // 播种一条高分的通过成绩（形状同 `src/scores/scoreStore.ts` 落盘的字节；md5 等从库元数据读，写法同 `tests/27-2-replay-fail.spec.ts`）。
    await page.evaluate(async () => {
      const meta = await new Promise<{ title: string; artist: string; version: string; beatmapMd5: string }>((resolve, reject) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const all = req.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          all.onsuccess = () => resolve((all.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>)[0]!.sets[0]!)
        }
      })
      const open = (name: string, store: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(name, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const put = (db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(store, 'readwrite')
          tx.objectStore(store).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      await put(recordsDb, 'records', 'seed-21b-high', {
        id: 'seed-21b-high',
        beatmapMd5: meta.beatmapMd5,
        mode: 'osu',
        title: meta.title,
        artist: meta.artist,
        version: meta.version,
        totalScore: 987654321,
        accuracy: 0.99,
        highestCombo: 12,
        rank: 4,
        mods: [],
        playedAt: Date.parse('2026-02-01'),
      })
      await put(replaysDb, 'replays', 'seed-21b-high', { formatVersion: 1, mode: 'osu', mods: [], frames: [] })
    })
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await waitForGameplayPlaying(page)
    await clickEmptySpotOnce(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
    await page.getByTestId('fail-save-button').click()
    await expect(page.getByTestId('fail-save-button')).toHaveAttribute('data-state', 'saved')
    await page.getByTestId('fail-quit').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('ranking-tab').click()
    await expect(page.getByTestId('score-row')).toHaveCount(2, { timeout: 20_000 })
    const ranks = await page.getByTestId('score-rank').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.rank))
    expect(ranks).toEqual(['S', 'F'])
    expect(errors).toEqual([])
  })
})

test.describe('21b-2：视觉取证', () => {
  test.setTimeout(240_000)

  // 只在设了 OW_21B_SHOTS 时跑：失败层的整屏（横栏在底部）与横栏的特写，1280×720 与 1920×1080。
  // 状态：未保存（静止、悬停、键盘焦点）→ 真的点保存 → 已保存（静止、悬停）→ 往同一个按钮上写 `data-state` 与 `disabled` 看导入中、回放不可用的样式
  //（这两态的逻辑由 `saveReplay.test.mts` 与上面的用例证明，这里只看样式；Svelte 的状态没变，不会被改回去）。
  test('失败层横栏与按钮：未保存 / 悬停 / 键盘焦点 / 已保存 / 导入中 / 回放不可用', async ({ page }) => {
    test.skip(!process.env.OW_21B_SHOTS, '视觉取证只在 OW_21B_SHOTS 设了时跑')
    const dir = process.env.OW_SHOT_DIR ?? '.tmp/21b-shots'
    mkdirSync(dir, { recursive: true })
    const viewports = [
      { width: 1280, height: 720 },
      { width: 1920, height: 1080 },
    ]
    await page.setViewportSize(viewports[0]!)
    await startAndFail(page)
    const button = page.getByTestId('fail-save-button')
    const bar = page.getByTestId('fail-save-bar')
    await expect(button).toBeVisible()

    const shot = async (name: string, width: number): Promise<void> => {
      await page.waitForTimeout(900) // 菜单淡入 200 ms、状态色 500 ms、悬停光 500 ms 都走完
      await page.screenshot({ path: join(dir, `${name}-${width}.png`), animations: 'disabled' })
      const box = await settledBox(bar)
      await page.screenshot({ path: join(dir, `${name}-${width}-bar.png`), clip: { x: box.x, y: Math.max(0, box.y - 20), width: box.width, height: box.height + 20 }, animations: 'disabled' })
    }
    const poke = (state: string, disabled: boolean): Promise<void> =>
      button.evaluate(
        (el, v) => {
          el.setAttribute('data-state', v.state)
          ;(el as HTMLButtonElement).disabled = v.disabled
        },
        { state, disabled },
      )

    for (const vp of viewports) {
      await page.setViewportSize(vp)
      await page.mouse.move(2, 2)
      await shot('unsaved-idle', vp.width)
      await button.hover()
      await shot('unsaved-hover', vp.width)
      await page.mouse.move(2, 2)
      // 键盘焦点：第一个视口从没有焦点起 Tab 三下（重试、退出、保存钮）；第二个视口 blur 之后 Tab 的起点在保存钮之后，改用聚焦（键盘模态还在，仍是 :focus-visible）。
      if (vp === viewports[0]) {
        await page.keyboard.press('Tab')
        await page.keyboard.press('Tab')
        await page.keyboard.press('Tab')
      } else {
        await button.focus()
      }
      await expect(button).toBeFocused()
      await shot('unsaved-focus', vp.width)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      // 按下：缩到 0.75（官方 `OsuAnimatedButton.cs:21`）。按下之后挪到按钮外再松开，不触发点击。
      await button.hover()
      await page.mouse.down()
      await shot('unsaved-pressed', vp.width)
      await page.mouse.move(2, 2)
      await page.mouse.up()
      await expect(button).toHaveAttribute('data-state', 'unsaved')
    }
    await button.click()
    await expect(button).toHaveAttribute('data-state', 'saved')
    for (const vp of viewports) {
      await page.setViewportSize(vp)
      await page.mouse.move(2, 2)
      await shot('saved-idle', vp.width)
      await button.hover()
      await shot('saved-hover', vp.width)
      await page.mouse.move(2, 2)
      await page.keyboard.press('Shift') // 点过保存钮之后是指针模态，程序聚焦不会出 :focus-visible；先按一个键切回键盘模态
      await button.focus()
      await shot('saved-focus', vp.width)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await poke('importing', true)
      await shot('importing', vp.width)
      await poke('unavailable', true)
      await shot('unavailable', vp.width)
      await poke('saved', false)
    }
  })
})
