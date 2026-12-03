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

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected, difficultyRow, setPanel } from './helpers/songSelect43o'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu, openRowMenu, openSetMenu, pick } from './helpers/panelMenu293'
import { songSelectWithLibrary } from './helpers/songSelect43l'
import { CEDAR, holdConfirm, openPanelLibrary } from './helpers/songSelect43v'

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

// `ConfirmDialog` 的 `dangerous` 确认按钮要求真实按住 500ms（`ConfirmDialog.svelte`
// `DANGEROUS_HOLD_ACTIVATION_DELAY`），点一下立即松开不生效：用 `helpers/songSelect43v.ts` 的 `holdConfirm`
// （等确认框停稳、在确认钮中心按住 650 ms 再松开；与本文件原先的本地副本逐行相同）。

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

// -------------------- merged from tests/42-confirm-dialog.spec.ts --------------------
test.describe('42-confirm-dialog', () => {
  // 42 号票第二段：确认框的键盘路径（D184 数字键 1、Esc 取消）。
  // 裁定见 `.scratch/rebuild/issues/42-safety-prompts.md`「裁定（2026-10-22）」与「第一段审查」的「第二段要改的」。
  // 每条用例的标题里点名它守的是哪条裁定。拔线（M1–M9）在 `.tmp/42-m*-mut/` 的副本里做，工作树源码不为变异而改。

  test.setTimeout(120_000)

  const CANCEL_ID = 'confirm-dialog-cancel'

  // ---------------------------------------------------------------------------------------------
  // 进入各个删除入口
  // ---------------------------------------------------------------------------------------------

  /** 选歌页已有三份谱面（`songSelectWithLibrary`）。选中第一份，Shift+Delete 开删除谱面集的框；焦点落在取消钮上。 */
  async function selectAndOpenDeleteByKeyboard(page: Page): Promise<void> {
    await clickUnlessSelected(page.getByTestId('beatmap-row').first())
    await page.keyboard.press('Shift+Delete')
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect(page.getByTestId(CANCEL_ID), '焦点在取消钮上（43l 初始焦点）').toBeFocused()
    await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  }

  // ---------------------------------------------------------------------------------------------
  // 键盘（D184、D231；裁定「本仓照做的」1–3 条与「偏离官方的一处」）
  // ---------------------------------------------------------------------------------------------

  test('D184 数字键 1 = 危险钮，立即删除谱面集（裁定「本仓照做的」1、3；D231 键盘路径）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    await selectAndOpenDeleteByKeyboard(page)
    await page.keyboard.press('Digit1')
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set'), '数字键 1 删掉了一份谱面集').toHaveCount(2)
    // 194：框一按就收、焦点随即回到搜索框，数字键自己的字符不能跟过去（不吃默认动作时，`1` 会落进搜索框、把列表筛成一份）。
    await expect(page.getByTestId('search-input'), '数字键只确认，不往搜索框里打字').toHaveValue('')
    expect(errors).toEqual([])
  })

  test('Esc 取消（裁定「本仓照做的」，43l 既有）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    await selectAndOpenDeleteByKeyboard(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    expect(errors).toEqual([])
  })
})

// -------------------- merged from tests/43v-panel-context-menu.spec.ts --------------------
test.describe('43v-panel-context-menu', () => {
  // 43v：轮播面板的右键菜单——难度菜单「开始游玩」（开局的是被右键的那一行，不是当前选中的那一行）、集合菜单「删除」（推确认框；取消后集合还在，按住确认后消失）。
  //   官方出处与逐项做 / 不做的规则表在 `src/screens/songSelectPanelMenu.ts` 的文件头；菜单内容规则的纯函数在对应的 `.test.mts` 里，不在这里重复。
  //
  // 本 spec 钉的是**用户看得到的结果**：菜单里有哪些项、选了之后列表 / 选中项 / 确认框怎样变。
  //
  // 夹具与入口：`tests/helpers/songSelect43v.ts`（借 43m 的合成谱面：Ash 3 个难度 / Birch 2 个 / Cedar 1 个，成绩直接写进 IndexedDB）。
  //
  // 拔线对照（每条都写明拔哪一处、哪条断言红；本文件的断言是 DOM 接线的端到端检查，没有先红）：
  //   · 触发：去掉 `.ss-set` / `.ss-row` 的 `oncontextmenu` ⇒ 所有 `openSetMenu` / `openRowMenu` 等不到 `context-menu`，红。

  test.use({ viewport: { width: 1280, height: 720 } })
  // 导入三份谱面、每次点击前等列表静止（`quiet`，约 0.4 s 一次），长一点的用例会超过默认的 30 s。
  test.setTimeout(90_000)

  const matchCount = (page: Page) => page.getByTestId('search-match-count')
  const ACTIVE = /\bactive\b/

  // `menuItemIds` / `openSetMenu` / `openRowMenu` / `pick` / `closeMenu` 在 `tests/helpers/panelMenu293.ts`，各 spec 共用。

  // ---- 菜单 -----------------------------------------------------------------------------------------------

  test('集合菜单「删除」：推既有的确认框；取消后集合还在；按住确认后集合消失', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPanelLibrary(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

    await openSetMenu(page, CEDAR.title)
    await pick(page, 'delete')
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    await expect(matchCount(page)).toHaveText('6 个匹配')

    await openSetMenu(page, CEDAR.title)
    await pick(page, 'delete')
    await holdConfirm(page)
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
    await expect(setPanel(page, CEDAR.title)).toHaveCount(0)
    await expect(matchCount(page)).toHaveText('5 个匹配')
    expect(errors).toEqual([])
  })

  test('难度菜单「开始游玩」：开局的是被右键的这一行，不是当前选中的那一行', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPanelLibrary(page)
    await expect(difficultyRow(page, 'Ash-E')).toHaveClass(ACTIVE)
    await openRowMenu(page, 'Ash-H')
    await pick(page, 'play')
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
    expect(errors).toEqual([])
  })
})
