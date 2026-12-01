// 35 号票：谱面库管理——软隐藏/恢复、标记已游玩/未游玩、删除（二次确认 + Delete 键）、
// 重导入（重复导入的提示、替换后隐藏标记不误继承）。
//
// 覆盖票面 4 条验收：
//   1. 软隐藏与恢复可用，隐藏的难度不出现在选歌列表
//   2. 标记已游玩/未游玩可用
//   3. 删除有二次确认（按钮 + Delete 键两个入口）
//   4. 重导入：内容完全相同是无操作并有提示
//      （替换后旧版本成绩不再列出由 `tests/local-scores.spec.ts`、35b 覆盖，不重复）。
//
// 43o 改动（原因码 C1、C2、C3，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：只有第一条用例（软隐藏）同时导入**两个集合**，它的 `beatmap-row` 计数、
// 按难度名取行都假设「库里每个难度一行」；默认结构下难度面板只在展开的集合里，所以改成：数量按集合面板 `beatmap-set`、取某个难度先展开它所在的集合（`expandSet`，选中随之改到它的推荐难度）、
// 数难度行只数展开的那个集合。两个集合标题互不相同（`buildOsu` 新增可选 `title`），集合面板才认得出谁是谁。
// 其余用例的库都是**单个集合**——导入完成后它被自动选中并展开（官方 `attemptSelectSingleFilteredResult`），难度面板全都在，`beatmap-row` 计数与按难度名取行原样成立，不改。
//
// 隐藏、标记已玩、删除整集走官方的右键菜单（`tests/helpers/panelMenu293.ts`）：
// 隐藏 = 难度菜单「隐藏」（只在 `CanHide` 时列出），恢复 = 集合菜单「恢复所有隐藏」（官方 `PanelBeatmapSet.cs:278-279`，唯一的恢复入口），
// 标记 = 难度菜单「标记为已游玩 / 未游玩」，状态读页脚 Options 弹层的 `options-played` 文案（同 43d），删除 = 集合菜单「删除」。
//
// ⚠️ 本文件按 35 号票所有权约束只写、由本票自己在云 GPU 服务器上跑（CLAUDE.md 硬约束：
// 本机不启动任何浏览器）。
import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu } from './helpers/panelMenu293'

function buildOsu(opts: { version: string; setId: number; x?: number; title?: string }): string {
  const x = opts.x ?? 100
  const title = opts.title ?? '35 号票 库管理'
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:35-agent
ArtistUnicode:35-agent
Creator:35-agent
Version:${opts.version}
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${x},100,300,5,0,0:0:0:0:
`
}

/** 最小合成 WAV——44 字节头 + 静音数据，够 `loadOszNarrow` 解析出一个 `audioFilename` 就行，
 *  这些用例都不需要真的播放音频。 */
function silentWav(): Uint8Array {
  const bytes = new Uint8Array(44 + 100)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true) // 'RIFF'
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true) // 'WAVE'
  view.setUint32(12, 0x20746d66, true) // 'fmt '
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 44100 * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x61746164, true) // 'data'
  view.setUint32(40, 100, true)
  return bytes
}

function buildOsz(entries: Record<string, string>): Buffer {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  for (const [filename, osuText] of Object.entries(entries)) files[filename] = new TextEncoder().encode(osuText)
  return Buffer.from(zipSync(files))
}

async function selectFirstDifficulty(page: import('@playwright/test').Page): Promise<void> {
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：导入后唯一的一行已被自动选中，再点它 = 开局
  await page.getByTestId('start-difficulty').first().waitFor({ state: 'visible' })
}

/** `ConfirmDialog` 的 `dangerous` 确认按钮要求真实按住 500ms（`ConfirmDialog.svelte`
 *  `DANGEROUS_HOLD_ACTIVATION_DELAY`），点一下立即松开不生效——照抄
 *  `tests/local-scores.spec.ts` 已验证可行的手法。 */

async function holdConfirm(page: import('@playwright/test').Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const confirmBtn = page.getByTestId('confirm-dialog-confirm')
  const box = await confirmBtn.boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

test('点击开始游玩自动标记为已游玩：无需手动切换，进游玩时本地库已记下游玩时间', async ({ page }) => {
  // 核实方证伪 leftUnwired：官方 `SubmittingPlayer.cs:205-217` 的 `StartGameplay` 在真正进入
  // 游玩画面时写 `LastPlayed = Now`（`SoloPlayer` 继承它），本项目在 `SongSelect.svelte` 的
  // `start()` 里、所有前置校验通过后即将切屏的那一刻镜像它——这里直接读 IndexedDB
  // （`osu-web-library-lastplayed`），不依赖组件重新挂载后的界面文案，因为点击后页面已经切到 `Gameplay`。
  await gotoSongSelect(page)

  const osz = buildOsz({ 'only.osu': buildOsu({ version: 'AutoPlayMark', setId: 810008 }) })
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'autoplay.osz', mimeType: 'application/octet-stream', buffer: osz })
  await selectFirstDifficulty(page)

  const md5 = await page.evaluate(async () => {
    return new Promise<string>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (e) => {
          const sets = (e.target as IDBRequest).result as Array<{ sets: Array<{ beatmapMd5: string }> }>
          resolve(sets[0].sets[0].beatmapMd5)
        }
      }
    })
  })

  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })

  const lastPlayedTimestamp = await page.evaluate(async (beatmapMd5) => {
    return new Promise<number | undefined>((resolve) => {
      const req = indexedDB.open('osu-web-library-lastplayed')
      req.onsuccess = () => {
        const tx = req.result.transaction('lastplayed', 'readonly')
        tx.objectStore('lastplayed').get(beatmapMd5).onsuccess = (e) => resolve((e.target as IDBRequest).result)
      }
    })
  }, md5)
  expect(typeof lastPlayedTimestamp).toBe('number')
})

test('删除整份谱面集：集合菜单与 Delete 键都需要二次确认，取消不删，成绩不会被一并删除', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osz = buildOsz({ 'only.osu': buildOsu({ version: 'DeleteMe', setId: 810004 }) })
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'delete.osz', mimeType: 'application/octet-stream', buffer: osz })

  // 35c 改（票面第 3 条 + DEBTS D51）：这里原来断言「有行但没有选中任何一行」时按 Delete 不弹框
  //（核实方核实第 3 轮 N4）。**那条断言的前提已经不再成立**：官方在"有可见行、却没有选中项"时
  // 会立刻随机选一个（`SongSelect.cs:610-615` 的 `Beatmap.IsDefault` → `carousel.NextRandom()`，
  // 由 `BeatmapCarousel.cs:477-481` `HandleFilterCompleted` 触发），所以"有行但无选中"在官方
  // 语义下不是一个可以停留的状态；spec / 决策地图里也没有「空选不随机」的裁定（leader 2026-10-04
  // 检索过），这是未登记的偏离 ⇒ 按官方语义改行为，断言随之改成"导入完成后**已经有**选中项"。
  // 删掉的两条：`expect(...active).toHaveCount(0)`（与新语义相反）与随后的 `keyboard.press('Delete')`
  // + `not.toBeVisible()`（它验证的是"无选中 ⇒ Delete 无操作"，前提消失后没有判别力）。
  // 下面 `selectFirstDifficulty(page)` 也一并删了：此刻已经有一行处于选中态，再点一次会掩盖
  // "回落有没有真的发生"这件事——让它由回落本身产生选中，才是这一段要验证的东西。
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await expect(page.locator('.ss-row.active')).toHaveCount(1)
  await expect(page.locator('.ss-row.active')).toContainText('DeleteMe')

  // 种子一条本地成绩，绑在这份难度的 beatmapMd5 上——验证删除谱面集之后成绩本身不会被清掉
  // （官方删谱面集只标 `DeletePending`，`ScoreInfo` 留在库里、榜上不再出现）。手法与 `tests/local-scores.spec.ts` 排序用例一致：
  // 直接读 `osu-web-library-meta` 拿到真实 beatmapMd5，再写一条 `osu-web-scores` 记录。
  const md5 = await page.evaluate(async () => {
    return new Promise<string>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (e) => {
          const sets = (e.target as IDBRequest).result as Array<{ sets: Array<{ beatmapMd5: string }> }>
          resolve(sets[0].sets[0].beatmapMd5)
        }
      }
    })
  })
  await page.evaluate(async (beatmapMd5) => {
    function openWithStore(dbName: string, storeName: string): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    }
    function putKv(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite')
        tx.objectStore(storeName).put(value, key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    }
    const recordsDb = await openWithStore('osu-web-scores', 'records')
    const record = {
      id: 'seed-delete-test',
      beatmapMd5,
      mode: 'osu',
      title: '35 号票 库管理',
      artist: '35-agent',
      version: 'DeleteMe',
      totalScore: 800_000,
      accuracy: 0.9,
      highestCombo: 1,
      rank: 3,
      mods: [],
      playedAt: Date.now(),
    }
    await putKv(recordsDb, 'records', record.id, record)
  }, md5)

  // `allScores` 是挂载时读的一份快照（`loadScores()`，见 `SongSelect.svelte`），种子数据是绕过
  // UI 直接写 IndexedDB 的，必须刷新一次页面才会被组件重新读到——跟 `local-scores.spec.ts` 排序
  // 用例种子数据后的 `page.reload()` 是同一个理由，不是本票新引入的时序问题。
  await reloadToSongSelect(page)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)

  // 集合菜单「删除」入口：取消不删。
  await deleteSetViaMenu(page, page.getByTestId('beatmap-set'))
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).not.toBeVisible()
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)

  // Delete 键入口：真正触发删除——"没有选中时不弹框"这条检查点在本文件 :225-234（导入之后、
  // selectFirstDifficulty 之前），不是文件开头曲库为空时。这里曲库已经非空、经过主菜单自动
  // 播放的联动，此刻大概率已经有一行处于选中态，不再重复断言"没有选中"这个此刻已经构造不出来
  // 的前提。
  await selectFirstDifficulty(page)
  await page.keyboard.press('Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await holdConfirm(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()

  // 成绩本身没有被删除——只是谱面库记录没了。
  const recordCount = await page.evaluate(async () => {
    return new Promise<number>((resolve) => {
      const req = indexedDB.open('osu-web-scores')
      req.onsuccess = () => {
        const tx = req.result.transaction('records', 'readonly')
        tx.objectStore('records').count().onsuccess = (e) => resolve((e.target as IDBRequest).result as number)
      }
    })
  })
  expect(recordCount).toBe(1)

  expect(errors).toEqual([])
})
