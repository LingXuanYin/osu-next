// 43m-c（43m-c-2）：选歌页「全局选中」的防抖（票面「43m-c 设计裁定」，官方 `SongSelect.cs:63-69,427-467,577-586`）。
//
// 官方有两个选中：轮播的 `CurrentSelection`（点击、键盘遍历立即变）与全局的 `Beatmap.Value`（150 ms 之后才变，有键按住 300 ms，单帧按帧率截断）。标题楔形、详情、难度条、
// 排行榜、Mods / Options、点唱机都订阅后者。本仓：轮播选中 = `.ss-row.active` 与键盘光标（立即）；全局选中 = 楔形文字、详情、点唱机（防抖后）。
//
// 读什么（探针，规则表在 `helpers/songSelect43m.ts` 的「全局选中的探针与注入帧源」一节）：
//   · 轮播选中读 `.ss-row.active`（`data-diff-key` 是它的键）；全局选中读楔形的 `selected-version` 与 `<main>` 上的 `data-global-diff-key`；
//   · `data-global-pending`（有待决项）、`data-global-commits`（全局选中真换了身份的次数，「已等于」的到点不加）；
//   · 点唱机读浮层里的当前曲目标题（`jukebox-current-title`）；开局读 `lastplayed` 库里的键（`start()` 在 `onStart` 之前写它）。
// E2–E13 用注入帧源（`globalThis.__ow43mcFrameSource`）：用例自己推帧，边界（`>=`、×2、重置、相等）确定地可测，不靠真实时间。E1 是真实时间、真实 rAF，与 43m-a 的基线同一套测法。
//
// 每条用例在注释里写「拔哪根线必须红」；拔线都在 `.tmp/43mc2-mN-mut/` 副本里做（`tools/local/mut-copy.mjs`），工作树源码不为变异而改；变异表与结果在交付报告里。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { difficultyRow, setPanel } from './helpers/songSelect43o'
import { installJukeboxLoadWindow, jukeboxLoadWindowStatus, waitForJukeboxLoadWindowEnd, widenJukeboxLoadWindow } from './helpers/jukeboxLoadWindow'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import {
  SETS,
  armReplayReadGate,
  fixtureStars,
  frames,
  globalProbe,
  globalSettled,
  installFrameSource,
  installReplayReadGate,
  objectCountOf,
  openLibrary,
  oszOf,
  releaseReplayReadGate,
  replayReadGateStatus,
  rowDiffKey,
  seedScore,
  selectedVersion,
  settle,
  setByKey,
  type FrameSourceControl,
} from './helpers/songSelect43m'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'
import { deleteSetViaMenu, hideRowViaMenu } from './helpers/panelMenu293'
import { difficultyMd5s, waitForDifficultyMd5Change } from './helpers/libraryFacts'

test.use({ viewport: { width: 1280, height: 720 } })

// ---- 夹具与读法 -----------------------------------------------------------------------------------------------

/** E2–E13 的库：Ash（3 个难度，推荐难度 Ash-E）、Birch（2 个）、Cedar、Dogwood、Kauri（单难度）。艺术家：Ash / Birch / Kauri 是 A 组，Cedar / Dogwood 是 B 组。 */
const LIB = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Kauri'] as const
const libFiles = () => LIB.map((key) => oszOf(setByKey(key)))
const libTotal = () => LIB.reduce((n, key) => n + setByKey(key).diffs.length, 0)
const title = (key: string) => setByKey(key).title

/** 进选歌页、导入 `LIB`、装注入帧源。返回时：Ash-E 是轮播与全局选中，没有待决，没有未兑现的帧请求。 */
async function startLibrary(page: Page): Promise<FrameSourceControl> {
  await openLibrary(page, libFiles(), libTotal())
  await globalSettled(page)
  const fs = await installFrameSource(page)
  await expectIdle(page, fs, 'Ash-E')
  return fs
}

/** 没有待决、没有帧请求、轮播与全局都停在 `version`。 */
async function expectIdle(page: Page, fs: FrameSourceControl, version: string): Promise<void> {
  expect(await fs.outstanding(), '没有未兑现的帧请求').toBe(0)
  const probe = await globalProbe(page)
  expect(probe.pending, '没有待决项').toBe(false)
  await expect(selectedVersion(page), '全局选中（楔形）').toHaveText(version)
  await expect(page.locator('.ss-row.active'), '轮播选中').toContainText(version)
}

/** 轮播选中的难度键（`.ss-row.active` 上的 `data-diff-key`）。 */
async function carouselKey(page: Page): Promise<string> {
  return rowDiffKey(page.locator('.ss-row.active'))
}

/** 点一个难度行（已展开集合里的那一行）的标题区。返回这一行的全局键。 */
async function clickDifficulty(page: Page, version: string): Promise<string> {
  const row = difficultyRow(page, version)
  const key = await rowDiffKey(row)
  await row.first().locator('.ss-row-title').click()
  await expect(page.locator('.ss-row.active'), `点了 ${version}：轮播选中立即变`).toContainText(version)
  return key
}

/** 点集合面板（选推荐难度并展开它）。返回轮播选中的难度键。 */
async function clickSetPanel(page: Page, key: string): Promise<string> {
  await setPanel(page, title(key)).first().click()
  await expect(setPanel(page, title(key)).first()).toHaveAttribute('aria-expanded', 'true')
  return carouselKey(page)
}

/** 全局选中此刻的状态（读完整的探针，不只看楔形）。 */
async function expectGlobal(page: Page, what: string, want: { version: string; pending: boolean; commits?: number; diffKey?: string }): Promise<void> {
  await expect(selectedVersion(page), `${what}：楔形（全局选中）`).toHaveText(want.version)
  const probe = await globalProbe(page)
  expect(probe.pending, `${what}：待决`).toBe(want.pending)
  if (want.commits !== undefined) expect(probe.commits, `${what}：提交数`).toBe(want.commits)
  if (want.diffKey !== undefined) expect(probe.diffKey, `${what}：全局选中的键`).toBe(want.diffKey)
}

/** 点唱机浮层里的当前曲目标题。打开读完就关。 */
async function jukeboxTitle(page: Page): Promise<string> {
  await page.getByTestId('toolbar-jukebox-toggle').click()
  const text = (await page.getByTestId('jukebox-current-title').textContent()) ?? ''
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  return text
}

/** `lastplayed` 库里记着的难度版本名（`start()` 在 `onStart` 之前 `markPlayed`，所以这就是「开局的是哪一份」）。读不到的 md5 原样返回。 */
async function playedVersions(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const open = (name: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const all = <T,>(db: IDBDatabase, store: string, kind: 'getAllKeys' | 'getAll') =>
      new Promise<T[]>((resolve, reject) => {
        const req = db.transaction(store, 'readonly').objectStore(store)[kind]()
        req.onsuccess = () => resolve(req.result as T[])
        req.onerror = () => reject(req.error)
      })
    const played = await all<string>(await open('osu-web-library-lastplayed'), 'lastplayed', 'getAllKeys')
    const sets = await all<{ sets: Array<{ beatmapMd5: string; version: string }> }>(await open('osu-web-library-meta'), 'meta', 'getAll')
    const byMd5 = new Map(sets.flatMap((s) => s.sets.map((d) => [d.beatmapMd5, d.version] as const)))
    return played.map((md5) => byMd5.get(md5) ?? md5).sort()
  })
}

/** 按住确认（`ConfirmDialog` 的 `dangerous` 要真实按住 500 ms，照 `library-management.spec.ts` 的手法）。 */
async function holdConfirm(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const box = await page.getByTestId('confirm-dialog-confirm').boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

/** 高亮行（轮播选中）的版本名变化日志（照 43h 的 `watchActiveRow`；选中行被虚拟列表卸载的瞬间读到空串，不记）。 */
async function watchActiveRow(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as { __ow43mcActiveLog?: string[]; __ow43mcActiveObserver?: MutationObserver }
    const read = () => document.querySelector('.ss-row.active [data-testid="row-version"]')?.textContent?.trim() ?? ''
    g.__ow43mcActiveObserver?.disconnect()
    let last = read()
    g.__ow43mcActiveLog = []
    g.__ow43mcActiveObserver = new MutationObserver(() => {
      const now = read()
      if (now === '' || now === last) return
      last = now
      g.__ow43mcActiveLog!.push(now)
    })
    g.__ow43mcActiveObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
}

async function activeRowChanges(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const g = globalThis as { __ow43mcActiveLog?: string[]; __ow43mcActiveObserver?: MutationObserver }
    g.__ow43mcActiveObserver?.disconnect()
    return g.__ow43mcActiveLog ?? []
  })
}

// ---- E2：150 ms 的边界 ----------------------------------------------------------------------------------------

test('E2 点一行：轮播立即变，全局选中等 150 ms——每帧 31.25 ms，4 帧（125）还在待决，第 5 帧（156.25）落定；落定恰好一次提交', async ({ page }) => {
  // 拔线：把防抖间隔 150 改成 300（`SELECTION_DEBOUNCE_MS`）→ 第 5 帧仍是待决，红。
  //       selectRow 的防抖入队换成立即提交 → 点击之后立刻 pending=false、楔形已是 Ash-N，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  const key = await clickDifficulty(page, 'Ash-N')
  // 点击这一刻：轮播已经是 Ash-N，全局还是 Ash-E，有待决。
  await expectGlobal(page, '点击之后', { version: 'Ash-E', pending: true, commits: before.commits, diffKey: before.diffKey })
  expect(await fs.outstanding(), '循环在跑：持有一个帧请求').toBe(1)
  await fs.step(4, 31.25)
  await expectGlobal(page, '4 帧 × 31.25 = 125 ms', { version: 'Ash-E', pending: true, commits: before.commits, diffKey: before.diffKey })
  await fs.step(1, 31.25)
  await expectGlobal(page, '第 5 帧 156.25 ms', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  expect(await fs.outstanding(), '提交之后循环停下，不再请求帧').toBe(0)
  expect(errors).toEqual([])
})

test('E2b 边界是「>=」：每帧 30 ms，第 5 帧恰好累计 150.0 ms 就落定（4 帧 120 ms 不落定）', async ({ page }) => {
  // 拔线：`>=` 改 `>`（`songSelectGlobalSelection.ts` 的到点判断）→ 第 5 帧（恰好 150.0）不落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(4, 30)
  await expectGlobal(page, '4 帧 × 30 = 120 ms', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(1, 30)
  await expectGlobal(page, '第 5 帧恰好 150.0 ms', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  expect(errors).toEqual([])
})

// ---- E3：有键按住，间隔加倍 -----------------------------------------------------------------------------------

test('E3a 按住一个没有绑定的键（F8）再点行：要 10 帧（312.5 ms）才落定，9 帧（281.25）还在待决', async ({ page }) => {
  // 键位表里 F8 没有绑定（`keybinds.ts` 的默认表只有 F1–F6、F10、F12）。
  // 拔线：「有键按住」恒为假（`keyHeld` 恒返回 false）→ 第 5 帧就落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await page.keyboard.down('F8')
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(9, 31.25)
  await expectGlobal(page, '按住 F8：9 帧 281.25 ms', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(1, 31.25)
  await expectGlobal(page, '按住 F8：第 10 帧 312.5 ms', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  await page.keyboard.up('F8')
  expect(errors).toEqual([])
})

test('E3b 间隔每帧现读：按住时点行，第 3 帧后松开，第 5 帧（156.25 ms）就落定，不等 10 帧', async ({ page }) => {
  // 拔线：间隔只在入队时取一次（入队时按住 ⇒ 锁定 300）→ 松开之后第 5 帧不落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await page.keyboard.down('F8')
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(3, 31.25)
  await expectGlobal(page, '按住：3 帧 93.75 ms', { version: 'Ash-E', pending: true, commits: before.commits })
  await page.keyboard.up('F8')
  await fs.step(1, 31.25)
  await expectGlobal(page, '松开之后第 4 帧 125 ms', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(1, 31.25)
  await expectGlobal(page, '松开之后第 5 帧 156.25 ms', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  expect(errors).toEqual([])
})

test('E3c 只按住修饰键（Shift）也算「有键按住」（官方 `HasAnyButtonPressed`，修饰键同样是键）：10 帧才落定', async ({ page }) => {
  // 拔线：`keysDown` 跟踪里忽略修饰键 → 第 5 帧就落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await page.keyboard.down('Shift')
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(9, 31.25)
  await expectGlobal(page, '按住 Shift：9 帧', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(1, 31.25)
  await expectGlobal(page, '按住 Shift：第 10 帧', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  await page.keyboard.up('Shift')
  expect(errors).toEqual([])
})

test('E3d 窗口失焦清空「有键按住」：按住 F8 再点行，窗口 blur 之后第 5 帧就落定（失焦时浏览器不补发 keyup）', async ({ page }) => {
  // 拔线：`handleSongSelectWindowBlur` 里去掉 `keysDown.clear()` → 第 5 帧不落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await page.keyboard.down('F8')
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(2, 31.25)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await fs.step(3, 31.25)
  await expectGlobal(page, '失焦之后凑够 5 帧', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  await page.keyboard.up('F8')
  expect(errors).toEqual([])
})

test('E3e 标签页隐藏清空「有键按住」：按住 F8 再点行，visibilitychange 变隐藏之后第 5 帧就落定', async ({ page }) => {
  // 拔线：去掉 `visibilitychange` 监听 → 第 5 帧不落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await page.keyboard.down('F8')
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(2, 31.25)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await fs.step(3, 31.25)
  await expectGlobal(page, '隐藏之后凑够 5 帧', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  await page.keyboard.up('F8')
  expect(errors).toEqual([])
})

test('E3f 捕获监听最先注册：被页脚热键 `stopImmediatePropagation` 吃掉的键（Esc 关 Mods 面板）也算按住——之后点行要 10 帧才落定', async ({ page }) => {
  // 拔线：把 `keysDown` 的 keydown 监听挪到 `handleFooterHotkey` 之后注册 → Esc 被吃掉、跟踪里没有它 → 第 5 帧就落定，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await page.keyboard.down('Escape')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  const key = await clickDifficulty(page, 'Ash-N')
  await fs.step(9, 31.25)
  await expectGlobal(page, '按住 Esc：9 帧', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(1, 31.25)
  await expectGlobal(page, '按住 Esc：第 10 帧', { version: 'Ash-N', pending: false, commits: before.commits + 1, diffKey: key })
  await page.keyboard.up('Escape')
  expect(errors).toEqual([])
})

// ---- E4、E5：重置与「已等于」 ---------------------------------------------------------------------------------

test('E4 再点一行重置计时：点 Y，3 帧后点 Z，再 4 帧还在待决（不重置的话已累计 218 ms 早该落定），再 1 帧落定 Z；只提交一次，没有 Y 的提交', async ({ page }) => {
  // 拔线：入队不清零（`queue()` 里不重置 `elapsedMs`）→ 第二次点击之后第 2 帧就落定，红。
  //       入队不换目标（保留第一个待决项）→ 落定的是 Y 不是 Z，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await clickDifficulty(page, 'Ash-N')
  await fs.step(3, 31.25)
  const keyZ = await clickDifficulty(page, 'Ash-H')
  await fs.step(4, 31.25)
  await expectGlobal(page, '重置之后 4 帧（125 ms）', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(1, 31.25)
  await expectGlobal(page, '重置之后第 5 帧', { version: 'Ash-H', pending: false, commits: before.commits + 1, diffKey: keyZ })
  expect(errors).toEqual([])
})

test('E5 点 Y 再点回原来的 X（窗口内）：到点时已等于全局，什么都不提交——commits 不变，楔形不变，点唱机不被重新驱动', async ({ page }) => {
  // 拔线：去掉「已等于」判断（`execute()` 里照提交不误）→ commits +1，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await clickDifficulty(page, 'Ash-N')
  await fs.step(2, 31.25)
  await clickDifficulty(page, 'Ash-E')
  await expectGlobal(page, '点回 X 之后', { version: 'Ash-E', pending: true, commits: before.commits })
  await fs.step(5, 31.25)
  await expectGlobal(page, '到点之后', { version: 'Ash-E', pending: false, commits: before.commits, diffKey: before.diffKey })
  expect(await fs.outstanding()).toBe(0)
  expect(errors).toEqual([])
})

// ---- E6：开局读轮播选中 ---------------------------------------------------------------------------------------

test('E6 窗口内按 Enter 开局：开的是刚点的那份（轮播选中），不是还没落定的旧全局（官方 `SelectAndRun` 先取消待决、再强设全局，`SongSelect.cs:554-559`）', async ({ page }) => {
  // 拔线：`startSelected` 读全局选中（`globalSelected`）而不是轮播选中 → 开的是 Ash-E，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickDifficulty(page, 'Ash-H')
  expect((await globalProbe(page)).pending, '前提：点击之后全局待决').toBe(true)
  expect(await fs.outstanding(), '前提：不推帧，防抖不会自己落定').toBe(1)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('playfield-stage'), '进游玩屏').toBeVisible({ timeout: 20_000 })
  expect(await playedVersions(page), '开局的是 Ash-H').toEqual(['Ash-H'])
  expect(errors).toEqual([])
})

// ---- E7、E8、E10：防回环 --------------------------------------------------------------------------------------

test('E7 防抖落定时点唱机同步 emit 不会把选中拉回旧行：跨集合点一行、推帧提交，高亮行只变一次，commits 只加一', async ({ page }) => {
  // 提交时 `replaceQueueEntry` 先同步 emit，此刻点唱机的当前曲目还是旧集合。没有驱动守卫的话，回声被当成「用户在点唱机上换了曲」：选中被收养回 Ash，
  // 随后 `ensurePlaying` 的 emit 再收养回 Birch——终态对，DOM 上也看不到（Svelte 批处理），但 `commits` 会多 2，展开状态的序号会 +2（E10）。
  // 拔线：去掉驱动守卫（`syncJukeboxToRow` 不置 `drivingJukebox`）→ commits +3，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  await watchActiveRow(page)
  const key = await clickSetPanel(page, 'Birch')
  await expect(page.locator('.ss-row.active')).toContainText('Birch-E')
  await fs.step(5, 31.25)
  await expectGlobal(page, '提交之后', { version: 'Birch-E', pending: false, commits: before.commits + 1, diffKey: key })
  await frames(page, 3)
  expect(await activeRowChanges(page), '高亮行只变了一次，没有回跳').toEqual(['Birch-E'])
  expect(await globalProbe(page), '回声不改全局').toMatchObject({ commits: before.commits + 1, diffKey: key })
  expect(await jukeboxTitle(page), '点唱机跟着换到 Birch').toBe(title('Birch'))
  expect(errors).toEqual([])
})

test('E8 点唱机的异步回声不把选中拉回、也不 flush 掉防抖：按住 ← 走十几步，第一次提交的加载被拖到按住中段才回来，按住期间只有那 1 次提交，高亮行单调前进', async ({ page }) => {
  // 第一次提交发生在按下后约 300 ms（有键按住，间隔 300），点唱机开始加载新曲目；加载窗口（测试侧拖慢 `library.raw.get`）让它的异步回声落在按住中段，
  // 此时轮播已经走到后面的集合、全局还是第一次提交的那一首、还有待决。回声比较的对象是全局（等于点唱机当前曲目）⇒ 空操作。
  // 拔线：回声比较对象换成轮播选中（`decideJukeboxEcho` 的 `globalKey` 取 `carouselSelected`）→ 回声（点唱机 = 第一次提交的那首 ≠ 轮播）带着待决走 `flush` 分支，
  // 把按住期间的防抖提前提交：按住期间提交数变成 2，红。（只读「高亮行单调」读不出这条拔线：flush 提交的是轮播当前行，方向仍向前——第一次跑 m15 时 E8 是绿的，所以加了提交数这一读。）
  const errors = collectPageErrors(page)
  await page.addInitScript(installJukeboxLoadWindow)
  await openLibrary(page)
  await globalSettled(page)
  await page.waitForTimeout(1500)
  await watchActiveRow(page)
  // 02k 段 B：看不到的量——ArrowLeft 的 keydown（捕获阶段读那一刻的 data-global-pending）、提交与待决的变化、高亮行变化的时刻。只记录，不参与判定。
  // 装在 `widenJukeboxLoadWindow` 之前：窗口从那一调用起算 700 ms，窗口开始到第一次按键之间不能多出这里的往返（原来只隔一次 `globalProbe`）。
  await page.evaluate(() => {
    const s = { keys: [] as Array<{ t: number; repeat: boolean; pending: string }>, commits: [] as Array<{ t: number; v: string }>, pend: [] as Array<{ t: number; v: string }>, rows: [] as Array<{ t: number; v: string }> }
    ;(window as unknown as { __ow02kE8: typeof s }).__ow02kE8 = s
    const main = document.querySelector('[data-testid="song-select"]')!
    document.addEventListener('keydown', (e) => { if (e.code === 'ArrowLeft') s.keys.push({ t: performance.now(), repeat: e.repeat, pending: main.getAttribute('data-global-pending') ?? '' }) }, true)
    new MutationObserver((records) => {
      for (const r of records) {
        const v = main.getAttribute(r.attributeName!) ?? ''
        if (r.attributeName === 'data-global-commits') s.commits.push({ t: performance.now(), v })
        else s.pend.push({ t: performance.now(), v })
      }
    }).observe(main, { attributes: true, attributeFilter: ['data-global-commits', 'data-global-pending'] })
    const read = () => document.querySelector('.ss-row.active [data-testid="row-version"]')?.textContent?.trim() ?? ''
    let last = read()
    new MutationObserver(() => {
      const now = read()
      if (now === '' || now === last) return
      last = now
      s.rows.push({ t: performance.now(), v: now })
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
  // 窗口长度 = 700 ms + 2 个 CDP 往返（本次运行实测的中位数）。窗口从 `widenJukeboxLoadWindow` 那一调用起算，到第一次 keydown 之间隔着一次往返；
  // 第二次 keydown 在第一次之后 ≥ 500 ms（`waitForTimeout(500)` 外加往返），要让窗口在它**之后**才结束（回声到达时防抖待决，下面有断言），往返越慢窗口就要越长。
  // 无负载时往返 ≈ 几 ms，窗口仍是 700 ms 上下，没有放宽任何一条断言。
  // 02k 段 B（D263）的实测（`e8-02k-hold` / `e8-02k-rows` 注解）：窗口固定 700 ms、按到「读已交还」就停再补 3 下时，负载下 8 个 / 16 个忙等进程各 5 次里 1 次红在「高亮行变过 ≥ 6」（只变了 5 次）：
  //   那几次窗口在第二次 keydown 之后 23 ms 就结束（窗口起点比第一次 keydown 早 166 ms，是中间的 CDP 往返），循环第一次检查就读到「已交还」，只再按 3 下，总共 5 步；
  //   通过的几次窗口晚结束，多按了几下。步数是测试侧按键的节奏，不是产品的行为，所以补按键按到仪器断言（≥ 6 次高亮行变化）满足为止（至多 16 次，库一共 16 个集合，再多就绕一圈），断言本身不动。
  const pings: number[] = []
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now()
    await page.evaluate(() => 0)
    pings.push(Date.now() - t0)
  }
  const rtt8 = [...pings].sort((a, b) => a - b)[2]!
  const windowMs8 = 700 + 2 * rtt8
  const commitsBefore = (await globalProbe(page)).commits
  const win = await widenJukeboxLoadWindow(page, windowMs8)
  expect(win.windowMs).toBe(windowMs8)
  await page.keyboard.down('ArrowLeft')
  // 等第一次提交出现，再按第二下（287）。原来是固定等 500 ms，隐含「300 ms 的防抖在 500 ms 内必到点」，这条前提不成立：
  // 防抖的计时每帧封顶 `1000/fps`（官方 `SongSelect.cs:444-445`，帧率来自 `FramedClock` 的 250 ms 统计窗口，273 起我们读的就是它），
  // 按下 ← 后约 200 ms 处有一个 160–265 ms 的渲染长帧（轮播滚动，LoAF 归因：脚本合计约 20 ms，余下全在渲染段），
  // 此时帧率计读着 ~53，那一帧只记 ~19 ms，300 ms 要到按下后约 510–540 ms 才累计够，正好落在第二下之后；
  // 而每次选中变化都会让待决重新入队、计时清零（`SongSelect.cs:427-431`），之后每 33 ms 一次按键，防抖就一直到不了点（远端 5 次全红，按住 ~900 ms 没有提交）。
  // 273 之前帧率计在防抖循环里才喂、头几帧读 0，不截断，那一帧整段计入，382–439 ms 提交。产品与官方一致，改的是判据：提交的墙钟时刻不是前提，「有提交了」才是。
  await page.waitForFunction(
    (before) => Number(document.querySelector('[data-testid="song-select"]')?.getAttribute('data-global-commits') ?? '0') > before,
    commitsBefore,
    { timeout: 3000, polling: 'raf' },
  )
  // 一直按到「被拖住的读已经交还」（回声随后到），再多按几下让回声被处理；总共至多 16 次（库一共 16 个集合：从 Ash 起 ← 按 16 次回到 Ash，再多一次回绕到 Pine，单调判据会误红），
  // 到了说明窗口没罩住第一次提交，下面的断言会点名。
  const E8_MAX_PRESSES = 16
  const rowsSoFar = () => page.evaluate(() => (window as unknown as { __ow02kE8: { rows: unknown[] } }).__ow02kE8.rows.length)
  let presses = 1
  while (presses < E8_MAX_PRESSES) {
    await page.keyboard.down('ArrowLeft')
    await page.waitForTimeout(33)
    presses++
    if ((await jukeboxLoadWindowStatus(page)).released >= 1) break
  }
  for (let i = 0; i < 3 && presses < E8_MAX_PRESSES; i++) {
    await page.keyboard.down('ArrowLeft')
    await page.waitForTimeout(33)
    presses++
  }
  // 下面「高亮行变过 ≥ 6 次」是仪器断言（按够了步）。按键的节奏随负载变慢，窗口结束之前按得到的次数就少，所以按到够为止（只补按键，断言不动）。
  while (presses < E8_MAX_PRESSES && (await rowsSoFar()) < 6) {
    await page.keyboard.down('ArrowLeft')
    await page.waitForTimeout(33)
    presses++
  }
  const duringHold = await globalProbe(page)
  const seen8 = await page.evaluate(() => {
    const s = (window as unknown as { __ow02kE8: { keys: Array<{ t: number; repeat: boolean; pending: string }>; commits: Array<{ t: number; v: string }>; pend: Array<{ t: number; v: string }> } }).__ow02kE8
    return { keys: s.keys, commits: s.commits, pend: s.pend, now: performance.now() }
  })
  const e8Down0 = seen8.keys[0]?.t ?? 0 // 第一次 keydown 的页面时刻
  const rel8 = (t: number) => Math.round(t - e8Down0)
  const gaps8 = seen8.keys.slice(1).map((k, i) => k.t - seen8.keys[i]!.t)
  test.info().annotations.push({
    type: 'e8-02k-hold',
    description: JSON.stringify({
      windowFromDown0: [rel8(win.startedAt), rel8(win.endsAt)],
      keydowns: seen8.keys.length,
      firstKeyPending: seen8.keys[0]?.pending,
      repeatKeysPendingFalse: seen8.keys.slice(1).filter((k) => k.pending !== 'true').length,
      gapMaxMs: Math.round(Math.max(0, ...gaps8)),
      gapsOver300: gaps8.filter((g) => g >= 300).length,
      firstGapMs: Math.round(gaps8[0] ?? 0),
      lastKeyRel: rel8(seen8.keys.at(-1)?.t ?? 0),
      probeAtRel: rel8(seen8.now),
      commitsRel: seen8.commits.map((c) => rel8(c.t)),
      pendRel: seen8.pend.map((p) => `${rel8(p.t)}:${p.v}`),
      presses,
      rttMs: rtt8,
      windowMs: windowMs8,
    }),
  })
  expect((await jukeboxLoadWindowStatus(page)).released, '回声在按住期间到达（被拖住的读已交还）').toBeGreaterThanOrEqual(1)
  // 前提（本次运行实测）：第一次提交发生在窗口结束之前，且窗口结束那一刻（= 回声到达）防抖正待决——否则「回声不 flush」这一读在拔线下也读不出来。
  expect(seen8.commits[0]?.t ?? Infinity, '前提：第一次提交在窗口结束之前').toBeLessThan(win.endsAt)
  expect([...seen8.pend].reverse().find((p) => p.t <= win.endsAt)?.v, '前提：回声到达（窗口结束）时防抖待决').toBe('true')
  expect(duringHold.pending, '按住期间还有待决').toBe(true)
  expect(duringHold.commits - commitsBefore, '按住期间的提交：只有第一次那 1 次（回声没有把待决 flush 掉）').toBe(1)
  await page.keyboard.up('ArrowLeft')
  await waitForJukeboxLoadWindowEnd(page)
  expect((await jukeboxLoadWindowStatus(page)).held, '加载窗口罩住了点唱机的读').toBeGreaterThan(0)
  await globalSettled(page)
  const log = await activeRowChanges(page)
  const rows8 = await page.evaluate(() => (window as unknown as { __ow02kE8: { rows: Array<{ t: number; v: string }> } }).__ow02kE8.rows)
  test.info().annotations.push({ type: 'e8-02k-rows', description: JSON.stringify({ logLen: log.length, rows: rows8.map((r) => `${rel8(r.t)}:${r.v}`) }) })
  // ← = 上一个集合；从 Ash 回绕到最后一个（Pine），之后是 Oak、Nettle……按集合顺序严格倒退。
  const index = (version: string) => SETS.findIndex((s) => s.diffs.some((d) => d.version === version))
  expect(log.length, `高亮行变过：${log.join(' → ')}`).toBeGreaterThanOrEqual(6)
  for (let i = 1; i < log.length; i++) {
    expect(index(log[i]!), `高亮行单调前进（${log.join(' → ')}）：第 ${i} 步 ${log[i - 1]} → ${log[i]}`).toBeLessThan(index(log[i - 1]!))
  }
  // 落定之后全局 = 轮播选中。
  expect((await globalProbe(page)).diffKey).toBe(await carouselKey(page))
  expect(errors).toEqual([])
})

test('E10 提交不冲掉展开状态：分组模式下点集合面板，窗口内点另一个分组标题切换展开，推帧提交之后展开的仍是用户切换后的那一组', async ({ page }) => {
  // 回声被收养时 `advanceSelection` 把「A→B→A」算作选中变了（序号 +2），展开状态就会被「跟随选中」冲掉，用户在窗口内的切换丢了。
  // 拔线：去掉驱动守卫 → 提交之后 A 组重新展开、B 组收起，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header')).toHaveCount(2)
  await settle(page)
  const groupA = page.locator('[data-testid="group-header"][data-group-key="A"]')
  const groupB = page.locator('[data-testid="group-header"][data-group-key="B"]')
  await expect(groupA).toHaveAttribute('aria-expanded', 'true')
  await expect(groupB).toHaveAttribute('aria-expanded', 'false')
  const before = await globalProbe(page)
  const key = await clickSetPanel(page, 'Birch')
  await groupB.click()
  await expect(groupB, '窗口内切换：B 组展开').toHaveAttribute('aria-expanded', 'true')
  await expect(groupA, '窗口内切换：A 组收起').toHaveAttribute('aria-expanded', 'false')
  await fs.step(5, 31.25)
  await expectGlobal(page, '提交之后', { version: 'Birch-E', pending: false, commits: before.commits + 1, diffKey: key })
  await frames(page, 3)
  await expect(groupB, '提交之后 B 组仍展开').toHaveAttribute('aria-expanded', 'true')
  await expect(groupA, '提交之后 A 组仍收起').toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

// ---- E9：离开选歌页 -------------------------------------------------------------------------------------------

test('E9 窗口内回主菜单：待决项丢弃（点唱机仍是旧曲目），帧请求取消（未兑现的请求回到 0），不抛页面错误（官方离开屏幕不 flush，`SongSelect.cs:753-766`；票面裁定第 3 条）', async ({ page }) => {
  // 拔线：卸载时先 flush（`onDestroy` 里 `selectionLoop.flush()`）→ 点唱机被换成 Birch，红。
  //       去掉卸载时的 dispose（取消）→ 未兑现的帧请求仍是 1，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickSetPanel(page, 'Birch')
  expect(await fs.outstanding(), '前提：窗口里有一个帧请求').toBe(1)
  const countsBefore = await fs.counts()
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('song-select')).toHaveCount(0)
  expect(await fs.outstanding(), '卸载之后没有未兑现的帧请求').toBe(0)
  expect((await fs.counts()).cancelled, '那个请求是被取消的').toBe(countsBefore.cancelled + 1)
  await fs.step(10, 31.25)
  expect(await jukeboxTitle(page), '点唱机仍是旧曲目').toBe(title('Ash'))
  expect(errors).toEqual([])
})

// ---- E11：强制重选立即落定 ------------------------------------------------------------------------------------

test('E11a 窗口内删除当前集合：入口先 flush，全局不残留已删的行，详情读得出（没有「Missing local archive」）', async ({ page }) => {
  // 窗口里点了 Birch（轮播与待决都是 Birch），立刻删它。不先 flush：全局还是 Ash，认不出「删的是选中的集合」，轮播留在已删的行上，待决项随后去提交一个读不出的集合。
  // 拔线：`confirmDeleteSet` 入口去掉 `flushPending()` → 没有高亮行 / 详情读不出，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickSetPanel(page, 'Birch')
  expect((await globalProbe(page)).pending, '前提：窗口里').toBe(true)
  // 入口是集合面板右键菜单的「删除」。帧源接管了 rAF，不等列表静止（`atRest: false`），窗口仍开着。
  await deleteSetViaMenu(page, title('Birch'), { atRest: false })
  await expect(page.getByTestId('confirm-dialog')).toContainText('43m-Birch.osz')
  await holdConfirm(page)
  await expect(setPanel(page, title('Birch'))).toHaveCount(0)
  await fs.step(10, 31.25)
  await expect(page.locator('.ss-row.active'), '删除之后仍有一行高亮').toHaveCount(1)
  await expect.poll(async () => (await globalProbe(page)).pending).toBe(false)
  expect((await globalProbe(page)).diffKey, '全局选中 = 轮播选中').toBe(await carouselKey(page))
  await expect(page.getByTestId('object-stats'), '详情读得出').not.toContainText('详情暂不可用')
  await expect(page.getByTestId('selected-length')).not.toContainText('—')
  expect(errors).toEqual([])
})

test('E11b 窗口内隐藏当前难度：入口先 flush，同一集合里取第一个可选难度并立即落定', async ({ page }) => {
  // 窗口里点了 Ash-N 又隐藏它：不先 flush，全局还是 Ash-E，认不出「隐藏的是选中项」，轮播留在一个已被隐藏、看不见的难度上。
  // 拔线：`handleHideRow` 里去掉 `flushPending()` → 没有高亮行，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickDifficulty(page, 'Ash-N')
  expect((await globalProbe(page)).pending, '前提：窗口里').toBe(true)
  // 入口是难度面板右键菜单的「隐藏」（同上，不等静止）。
  await hideRowViaMenu(page, 'Ash-N', { atRest: false })
  await expect(difficultyRow(page, 'Ash-N')).toHaveCount(0)
  // 「同集合第一个可选难度」按存储顺序取（`pickFirstSelectableInSet`，与 HEAD 同一份实现）：Ash 的存储顺序是 Ash-H、Ash-E、Ash-N，所以是 Ash-H，不是推荐难度 Ash-E。
  await expect(page.locator('.ss-row.active'), '隐藏之后轮播选中落到同集合第一个可选难度（存储顺序）').toContainText('Ash-H')
  await fs.step(10, 31.25)
  await expectGlobal(page, '隐藏之后', { version: 'Ash-H', pending: false })
  expect((await globalProbe(page)).diffKey).toBe(await carouselKey(page))
  expect(errors).toEqual([])
})

const activeText = async (page: Page): Promise<string> => (await page.locator('.ss-row.active').allTextContents()).join('|')

test('E11c 窗口内重导入替换：入口先 flush，认领的是用户刚点的那一行（Ash-N）的替换版，不是旧全局（Ash-E）的', async ({ page }) => {
  // 拔线：`reacquireSelectionAfterImport` 里去掉 `flushPending()` → 认领的是旧全局 Ash-E，高亮落在 Ash-E，红。
  // 注意：导入走到 `reacquire…` 之前不能推帧——推帧会把待决项正常提交，等于替用户 flush 了，这条拔线就测不出来（第一次跑 m20 是绿的，原因就是这里先推了帧）。
  // 另外，被替换的就是选中的集合时，导入过程里点唱机队列重建会经 `syncSelectedFromJukebox` 的 `flush` 分支先把待决提交一次，与本条拔线重叠；E11d 补上「替换的是别的集合」。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickDifficulty(page, 'Ash-N')
  expect((await globalProbe(page)).pending, '前提：窗口里').toBe(true)
  const before = await activeText(page)
  // 同一个 BeatmapSetID、内容不同（物件数不同）⇒ 替换。
  await page.getByTestId('osz-file-input').setInputFiles([oszOf(setByKey('Ash'), 30)])
  // 高亮行换成替换版（行对象刷新，星级文字随物件数变）之后才算导入收尾；`reacquire…` 在这之前不会落定。
  await expect.poll(async () => { const t = await activeText(page); return t !== '' && t !== before }, { timeout: 15_000, message: '导入收尾：高亮行换成替换版' }).toBe(true)
  expect(await activeText(page), '认领的是用户刚点的 Ash-N 的替换版').toContain('Ash-N')
  await fs.step(10, 31.25)
  await expectGlobal(page, '替换之后', { version: 'Ash-N', pending: false })
  expect((await globalProbe(page)).diffKey).toBe(await carouselKey(page))
  await expect(page.getByTestId('object-stats'), '详情读的是替换版').toContainText('30')
  expect(errors).toEqual([])
})

test('E11d 窗口内重导入替换的是别的集合（Birch）：入口先 flush，选中项认领用户刚点的 Ash-N，不是旧全局的 Ash-E', async ({ page }) => {
  // 替换集合不是选中的那一份 ⇒ 点唱机的当前曲目（Ash-E）不变，队列重建那一次 `syncSelectedFromJukebox` 判 `ignore`，不会替它 flush；
  // 这条把 `reacquireSelectionAfterImport` 入口的 flush 单独露出来。
  // 拔线：去掉入口的 `flushPending()` → `previous` 取旧全局 Ash-E，走 `keep` 分支把轮播选中改回 Ash-E（用户刚点的 Ash-N 被冲掉），红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickDifficulty(page, 'Ash-N')
  expect((await globalProbe(page)).pending, '前提：窗口里').toBe(true)
  const [oldBirchMd5] = await difficultyMd5s(page, 'Birch-H')
  expect(oldBirchMd5, '前提：Birch-H 在库里').toBeTruthy()
  await page.getByTestId('osz-file-input').setInputFiles([oszOf(setByKey('Birch'), 30)])
  // 同步点：库里 Birch-H 换成了替换版的内容（它与这一刻一样早于列表刷新）。
  await waitForDifficultyMd5Change(page, 'Birch-H', oldBirchMd5!, 15_000)
  // 导入收尾没有可见变化（Ash 没被替换）：落库之后还要 `refresh()` 与 `reacquire…`，给它们一个固定的观察窗口，窗口内高亮行必须一直是 Ash-N。
  await page.waitForTimeout(1500)
  expect(await activeText(page), '高亮行仍是用户刚点的 Ash-N').toContain('Ash-N')
  await fs.step(10, 31.25)
  await expectGlobal(page, '替换之后', { version: 'Ash-N', pending: false })
  expect((await globalProbe(page)).diffKey).toBe(await carouselKey(page))
  expect(errors).toEqual([])
})

// ---- E12：点唱机自己换曲 --------------------------------------------------------------------------------------

test('E12b 待决期间在点唱机浮层上点另一首：待决的赢——选中与点唱机都停在待决项（官方 `ensureGlobalBeatmapValid` 首行 flush，`SongSelect.cs:593`）', async ({ page }) => {
  // 既有的「浮层下一首 → 选中跟到新曲」用例是 `38c-jukebox-next-plays.spec.ts`（无待决，走收养立即路径），在回归清单里。这一条补「有待决」。
  // 拔线：改成后写者胜（`decide` 的 `flush` 分支改成收养点唱机换到的那首、丢掉待决）→ 终态是 Cedar 不是 Kauri，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  const before = await globalProbe(page)
  const key = await clickSetPanel(page, 'Kauri')
  expect((await globalProbe(page)).pending, '前提：窗口里').toBe(true)
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await openJukeboxPlaylist(page.getByTestId('jukebox-popover')) // 132：列表默认收着
  await page.getByTestId('jukebox-queue-item').filter({ hasText: title('Cedar') }).click()
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  await expectGlobal(page, '点唱机换曲之后', { version: 'Kauri-S', pending: false, commits: before.commits + 1, diffKey: key })
  await expect(page.locator('.ss-row.active'), '轮播选中停在待决项').toContainText('Kauri-S')
  expect(await jukeboxTitle(page), '点唱机被拉回待决项').toBe(title('Kauri'))
  expect(await fs.outstanding(), '待决已落定，循环停下').toBe(0)
  expect(errors).toEqual([])
})

// ---- E13：Shift+Delete ----------------------------------------------------------------------------------------

test('E13 窗口内按 Shift+Delete：确认框针对全局那一份（旧的 Ash），不 flush（官方 `SongSelect.cs:1067-1071` 直接删 `Beatmap.Value` 所在的集合）；确认框里写着归档文件名，是安全网', async ({ page }) => {
  // 拔线：`handleLibraryHotkey` 里先 `flushPending()` → 确认框写的是 Birch，红。
  //       读轮播选中（`carouselSelected`）而不是全局 → 同样是 Birch，红。
  const errors = collectPageErrors(page)
  const fs = await startLibrary(page)
  await clickSetPanel(page, 'Birch')
  expect((await globalProbe(page)).pending, '前提：窗口里').toBe(true)
  await page.keyboard.press('Shift+Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog')).toContainText(setByKeyFile('Ash'))
  await expect(page.getByTestId('confirm-dialog')).not.toContainText(setByKeyFile('Birch'))
  expect((await globalProbe(page)).pending, '没有 flush：待决项还在').toBe(true)
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  void fs
  expect(errors).toEqual([])
})

/** `oszOf` 给的归档文件名（确认框里写的 `deleteTarget.filename`）。 */
function setByKeyFile(key: string): string {
  return `43m-${key}.osz`
}

// ---- E14：观看回放读取期间全局选中变了（43m-b，DEBTS D223）------------------------------------------------------
//
// `handleWatch(record)` 有三次 `await`（回放、归档、难度文件）。入口只判一次全局选中非空，之后每次 `await` 之后再读 `globalSelected`——回放还在读取时用户点了别的难度、全局落定，
// 后半段就拿新难度的归档与难度文件去配旧成绩的回放。修复：入口取一次 `const row = globalSelected`，函数体只读 `row`。
//
// 怎么让「回放还在读取」成为确定的：`installReplayReadGate`（`helpers/songSelect43m.ts`）包一层 `IDBObjectStore.prototype.get`，武装之后对回放库的读，success 回调扣下，直到测试放行。
// 怎么让「全局落定」成为确定的：E2–E13 同一套注入帧源，用例自己推帧。
// 怎么认「游玩屏里加载的是哪个难度」：夹具每个难度的物件数互不相同（`objectCountOf`），HUD 的「已判定 / 总数」里的总数就是物件数。
//
// 拔线（都在 `.tmp/43mb-m*-mut/` 副本里）：`loadArchive(row.set.id)` 改回 `loadArchive(globalSelected!.set.id)` → E14b（跨集合）加载别的集合，红；
//   `archive.difficulties.get(row.diff.difficultyFilename)` 改回读 `globalSelected` → E14a（同集合）静默播错难度，E14b 报「这份难度已经不在归档里了」，红。

async function watchWhileGlobalMoves(page: Page, other: { how: 'difficulty'; version: string } | { how: 'set'; key: string }, wantVersion: string): Promise<void> {
  const errors = collectPageErrors(page)
  await page.addInitScript(installReplayReadGate)
  await openLibrary(page, libFiles(), libTotal())
  await seedScore(page, 'Ash-E')
  await reloadToSongSelect(page)
  await expect(page.getByTestId('search-match-count')).toHaveText(`${libTotal()} 个匹配`, { timeout: 120_000 })
  // 重载之后选中是随机回落选的：点 Ash 的集合面板，选中它的推荐难度 Ash-E（集合面板只重新居中，不开局）。
  await setPanel(page, title('Ash')).first().click()
  await expect(page.locator('.ss-row.active')).toContainText('Ash-E')
  await globalSettled(page, await rowDiffKey(difficultyRow(page, 'Ash-E')))
  const fs = await installFrameSource(page)
  await expectIdle(page, fs, 'Ash-E')

  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row'), '前提：Ash-E 有那条种子成绩').toHaveCount(1)

  // 点「观看」：回放读取被扣在手里。
  await armReplayReadGate(page)
  await page.getByTestId('score-row').first().click()
  await expect.poll(() => replayReadGateStatus(page).then((s) => s.held), { message: '回放读取被扣下' }).toBe(1)

  // 回放还没读回来，用户点了别的难度，全局落定到它。
  const otherKey = other.how === 'difficulty' ? await clickDifficulty(page, other.version) : await clickSetPanel(page, other.key)
  // 261：推帧直到全局落定（至多 40 帧），不写死 5 帧。防抖每帧按 `1000 / fps` 封顶（官方 `SongSelect.cs:444-445`），帧率计在前面几轮真实 rAF 的防抖里
  // 累计满 250 ms 就算出真实帧率（远端 60）：这时一帧注入的 31.25 ms 只算 16.7 ms，5 帧不到 150 ms，全局还待决（`close-2026-11-14/c-sslayout.md`）。
  // 前面有几轮真实防抖、每轮几帧，取决于真实帧的快慢；本条要的是「读取期间全局落定到别的难度」，不在乎推了几帧。
  for (let i = 0; i < 40 && (i < 5 || (await globalProbe(page)).pending); i++) await fs.step(1, 31.25)
  await expectGlobal(page, '读取期间全局落定到别的难度', { version: other.how === 'difficulty' ? other.version : (await recommendedVersion(other.key)), pending: false, diffKey: otherKey })
  expect(await replayReadGateStatus(page), '前提：回放读取仍被扣着（一次也没放回来）').toEqual({ held: 1, released: 0 })
  await expect(page.getByTestId('playfield-stage'), '前提：还没进游玩屏').toHaveCount(0)

  // 放行：后半段读到的该是入口那一刻的行（Ash-E），不是现在的全局。
  expect(await releaseReplayReadGate(page)).toBe(1)
  // 30 号票：点卡片先进成绩详情页（`handleOpenScore` 与原来的 `handleWatch` 一样只读入口取的那一行），详情页写的是入口那一刻的难度；回放从详情页的「回放」进。
  await expect(page.getByTestId('results'), '读回来之后开成绩详情页').toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-difficulty'), '详情页写的是入口那一刻的难度，不是读取期间落定的那个').toHaveText(wantVersion)
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage'), '进游玩屏（读到的归档里有这份难度）').toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('hud-progress')).toBeAttached()
  const total = Number(((await page.getByTestId('hud-progress').textContent()) ?? '').split('/')[1])
  expect(total, `游玩屏里加载的是 ${wantVersion}（${objectCountOf(wantVersion)} 个物件），不是读取期间落定的那个难度`).toBe(objectCountOf(wantVersion))
  expect(errors).toEqual([])
}

/** 一个集合的推荐难度（显示顺序第一个）。 */
async function recommendedVersion(key: string): Promise<string> {
  const stars = await fixtureStars()
  return [...setByKey(key).diffs].sort((a, b) => stars.get(a.version)! - stars.get(b.version)!)[0]!.version
}

test('E14a 点「观看」之后、回放还在读时点同一集合里的另一个难度（Ash-H，120 个物件）并让全局落定：播的仍是那条成绩的难度 Ash-E（20 个物件）', async ({ page }) => {
  await watchWhileGlobalMoves(page, { how: 'difficulty', version: 'Ash-H' }, 'Ash-E')
})

test('E14b 同上，但点的是别的集合（Birch，推荐难度 Birch-E）：播的仍是 Ash-E，不是 Birch 的归档里的难度', async ({ page }) => {
  await watchWhileGlobalMoves(page, { how: 'set', key: 'Birch' }, 'Ash-E')
})

// ---- E1：按住 ← 走 30 步（真实时间、真实 rAF，与 43m-a 的基线同一套测法）----------------------------------------------

const E1_SETS = 34
const E1_STEPS = 30

interface LoafEntry {
  t: number
  d: number
  block: number
  script: number
  render: number
  styleLayout: number
  scripts: Array<{ inv: string; type: string; d: number }>
}

function e1Fixtures(): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  return Array.from({ length: E1_SETS }, (_, i) => {
    const n = i + 1
    const osu = buildMenuTestOsu({ setId: 877000 + n, version: `43mc-${String(n).padStart(2, '0')}`, title: `43mc ${String(n).padStart(2, '0')}`, previewTimeMs: 0, lastObjectTimeMs: 1500 + n * 10 })
    return { name: `43mc-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(2)) }
  })
}

test('E1 按住 ← 走 30 步（真实时间、真实 rAF）：按住期间点唱机几乎不起播、楔形几乎不变，松开之后全局在一个防抖间隔内落到最终那一首', async ({ page }) => {
  // 阈值的推导（读数是本段在同一台仪器上量的：`.tmp/43mc2-measure/measure-{head,wired}-run{1,2}.json`，两次读数几乎相同）：
  //   · HEAD 原样（接线之前）：按住期间 `play()` 16 次、楔形（= 全局）变 32 次、`new Audio` 17 个、IDB 原始读取 34 次；
  //   · 接线后：按住期间 `play()` 1 次、楔形变 1 次（t≈336 ms）、松开之后各再 1 次；`new Audio` 2 个、IDB 原始读取 3 次。
  // 机制推导：第一次按下入队，之后 500 ms（Windows 默认重复延迟）没有新事件、有键按住间隔 300 ms ⇒ 约 300–350 ms 落定一次；500 ms 起每 33 ms 一次重复，每次都重置计时、永不到点；
  // 松开之后 150 ms 落定第二次。所以按住期间最多 1 次提交、1 次起播，松开之后 1 次。
  // 判据按推导取（按住期间起播 ≤ 1、按住之前起播 ≤ 1、合计起播 ≤ 3、提交合计 ≤ 2），读数恰好落在推导上界，基线的 16 / 32 离判据一个数量级以上。
  // 02k 段 B（D263 / D340）：「play()」在原判据里是元素上的**每一次** play() 调用，包括点唱机 `ended` 监听里的循环重播（`src/shell/jukebox.ts`，对应官方
  //   `Track.Looping` 与 `WorkingBeatmap.PrepareTrackForPreview` 的 `RestartPoint`）。素材只有 2 s（`toneWav(2)`），一次重播的时刻取决于墙钟：原来的 ≈1.5 s 按住里碰不到，
  //   本机远程桌面下按住要 3.0–3.4 s（每一步 `keyboard.down` + 33 ms 等待实测中位 84–97 ms，不是 33 ms），那个元素在按住中段 `ended` 一次 ⇒ 按住期间 `play()` = 起播 1 + 重播 1 = 2，
  //   超过 ≤ 1 而红（负载 8 / 16 各 ×5：10 次里 10 次，读数在 `e1-02k` 注解：`playsRel` 每条带这个元素上的第几次 `n`、`endedRel` 与重播的时刻一一对应）。
  //   按住之前那 1 次「成因未单独核实的起播」同理：也是上一首的重播（`n = 3`，落在 `endedRel`），不是起播。
  //   所以判据拆成两条：**起播**（元素上的第 1 次 play()，数字与阈值不变，仍是原来推导的 ≤ 1 / ≤ 1 / ≤ 3）；**重播**（第 2 次起）按推导 = 一个元素每 2 s 至多一次 ⇒ 按住期间 ≤ ⌈按住时长 / 2 s⌉（按住时长取本次运行实测）。
  // 拔线：selectRow 的防抖入队换成立即提交 → 按住期间起播 ≈ 16（每次提交 `new Audio` + 第一次 play()，= HEAD 读数），红。
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    const m = {
      audioCreated: [] as number[],
      plays: [] as number[], // 起播：一个元素上的第 1 次 play()
      replays: [] as number[], // 重播：同一个元素上第 2 次起的 play()（点唱机 `ended` 监听里的循环）
      idbGets: [] as number[],
      longtasks: [] as Array<{ start: number; duration: number }>,
      carousel: [] as Array<{ t: number; v: string }>,
      wedge: [] as Array<{ t: number; v: string }>,
      details: [] as number[],
      // 02k 段 B：看不到的量（按键间隔、提交时刻、待决的变化、每次 play() 的元素）。只记录，不参与判定。
      keys: [] as Array<{ t: number; repeat: boolean; pending: string }>,
      commits: [] as Array<{ t: number; v: string }>,
      pend: [] as Array<{ t: number; v: string }>,
      playInfo: [] as Array<{ t: number; src: string; ct: number; paused: boolean; n: number }>,
      ended: [] as Array<{ t: number; src: string }>,
    }
    ;(window as unknown as { __m: typeof m }).__m = m
    const origPlay = HTMLMediaElement.prototype.play
    const playCalls = new WeakMap<HTMLMediaElement, number>()
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      const n = (playCalls.get(this) ?? 0) + 1 // 这个元素上的第几次 play()：n = 1 是起播一首，n ≥ 2 是同一个元素的重播（点唱机 `ended` 监听里的循环，对应官方 `Track.Looping`）
      playCalls.set(this, n)
      const src = (this.currentSrc || this.src || '').slice(-18)
      if (n === 1) this.addEventListener('ended', () => m.ended.push({ t: performance.now(), src }))
      ;(n === 1 ? m.plays : m.replays).push(performance.now())
      m.playInfo.push({ t: performance.now(), src, ct: this.currentTime, paused: this.paused, n })
      return origPlay.apply(this)
    }
    const OrigAudio = window.Audio
    window.Audio = new Proxy(OrigAudio, {
      construct(target, args) {
        m.audioCreated.push(performance.now())
        return Reflect.construct(target, args)
      },
    }) as typeof Audio
    const origGet = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      if (this.name === 'beatmapsets') m.idbGets.push(performance.now())
      return origGet.call(this, key)
    }
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) m.longtasks.push({ start: e.startTime, duration: e.duration })
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      /* 没有 Long Tasks API：校准那一步会拦住 */
    }
    // 02k 段 B：长任务由什么组成（Long Animation Frames，Chromium 的 `long-animation-frame` 条目：一帧里脚本 / 样式与布局 / 渲染各占多少、每段脚本由谁调起）。
    // 用来把「渲染循环自己的帧」（脚本只有 `FrameRequestCallback`）和别的长任务分开，见下面判据处的说明。
    ;(window as unknown as { __loaf: unknown[] }).__loaf = []
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const x = e as PerformanceEntry & { renderStart: number; styleAndLayoutStart: number; blockingDuration: number; scripts: Array<{ invoker: string; invokerType: string; duration: number }> }
          ;(window as unknown as { __loaf: unknown[] }).__loaf.push({
            t: e.startTime,
            d: e.duration,
            block: x.blockingDuration,
            script: x.scripts.reduce((a, s) => a + s.duration, 0),
            render: x.styleAndLayoutStart > 0 ? e.startTime + e.duration - x.renderStart : 0,
            styleLayout: x.styleAndLayoutStart > 0 ? e.startTime + e.duration - x.styleAndLayoutStart : 0,
            scripts: x.scripts.map((s) => ({ inv: s.invoker, type: s.invokerType, d: s.duration })),
          })
        }
      }).observe({ type: 'long-animation-frame', buffered: true })
    } catch {
      /* 没有 LoAF */
    }
  })
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(e1Fixtures())
  await expect(page.getByTestId('search-match-count')).toHaveText(`${E1_SETS} 个匹配`, { timeout: 180_000 })
  await expect(page.locator('.ss-row.active')).toHaveCount(1)
  await settle(page)
  await frames(page, 30)
  await page.evaluate(() => {
    const m = (window as unknown as { __m: { carousel: Array<{ t: number; v: string }>; wedge: Array<{ t: number; v: string }>; details: number[] } }).__m
    const list = document.querySelector('[data-testid="beatmap-sets"]')!
    const version = document.querySelector('[data-testid="selected-version"]')!
    const length = document.querySelector('[data-testid="selected-length"]')!
    const activeKey = () => list.querySelector<HTMLElement>('.ss-row.active')?.getAttribute('data-diff-key') ?? ''
    let lastActive = activeKey()
    let lastWedge = version.textContent ?? ''
    let lastLength = length.textContent ?? ''
    new MutationObserver(() => {
      const now = activeKey()
      if (now !== '' && now !== lastActive) {
        lastActive = now
        m.carousel.push({ t: performance.now(), v: now })
      }
    }).observe(list, { childList: true, attributes: true, attributeFilter: ['class'], subtree: true })
    new MutationObserver(() => {
      const now = version.textContent ?? ''
      if (now !== lastWedge) {
        lastWedge = now
        m.wedge.push({ t: performance.now(), v: now })
      }
    }).observe(version, { childList: true, characterData: true, subtree: true })
    new MutationObserver(() => {
      const now = length.textContent ?? ''
      if (now !== lastLength && !now.includes('—')) m.details.push(performance.now())
      lastLength = now
    }).observe(length, { childList: true, characterData: true, subtree: true })
  })
  // 02k 段 B：按键（捕获阶段，读 keydown 那一刻的 data-global-pending）、提交与待决的变化时刻。只记录，不参与判定。
  await page.evaluate(() => {
    const m = (window as unknown as { __m: { keys: Array<{ t: number; repeat: boolean; pending: string }>; commits: Array<{ t: number; v: string }>; pend: Array<{ t: number; v: string }> } }).__m
    const main = document.querySelector('[data-testid="song-select"]')!
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'ArrowLeft') m.keys.push({ t: performance.now(), repeat: e.repeat, pending: main.getAttribute('data-global-pending') ?? '' })
      },
      true,
    )
    new MutationObserver((records) => {
      for (const r of records) {
        const v = main.getAttribute(r.attributeName!) ?? ''
        if (r.attributeName === 'data-global-commits') m.commits.push({ t: performance.now(), v })
        else m.pend.push({ t: performance.now(), v })
      }
    }).observe(main, { attributes: true, attributeFilter: ['data-global-commits', 'data-global-pending'] })
  })
  await page.waitForTimeout(2500)
  await page.evaluate(() => {
    const m = (window as unknown as { __m: Record<string, unknown[]> }).__m
    for (const k of Object.keys(m)) m[k]!.length = 0
  })
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe('search-input')
  // 仪器校准：先占住主线程 120 ms，长任务观察者必须收到至少一条，否则下面的「0 条长任务」说明不了什么。
  const calibration = await page.evaluate(async () => {
    const m = (window as unknown as { __m: { longtasks: Array<{ start: number; duration: number }> } }).__m
    const supported = typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')
    const calStart = performance.now()
    await new Promise<void>((resolve) =>
      setTimeout(() => {
        const t0 = performance.now()
        while (performance.now() - t0 < 120) {
          /* 占线 */
        }
        resolve()
      }, 0),
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    const seen = m.longtasks.length
    m.longtasks.length = 0
    // Long Animation Frames 里最长的一段脚本：同一次占线，用同一个仪器读（判据见下面 `maxScriptMs` 那条断言前的说明）。
    const loaf = (window as unknown as { __loaf?: Array<{ t: number; d: number; scripts: Array<{ d: number }> }> }).__loaf
    const read = () => Math.max(0, ...(loaf ?? []).filter((e) => e.t + e.d >= calStart).flatMap((e) => e.scripts.map((x) => x.d))) // 帧从它的第一个任务起算，可能早于占线任务自己的开始，按结束时刻筛
    for (let i = 0; i < 20 && read() < 50; i++) await new Promise((resolve) => setTimeout(resolve, 100)) // 条目随下一帧交付，最多再等 2 s
    const maxScript = read()
    return { supported, seen, loafSupported: loaf !== undefined && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'), maxScript }
  })
  expect(calibration.supported, '浏览器支持 longtask 观察').toBe(true)
  expect(calibration.seen, '校准：占线 120 ms 被观察到').toBeGreaterThanOrEqual(1)
  expect(calibration.loafSupported, '浏览器支持 long-animation-frame 观察').toBe(true)
  expect(calibration.maxScript, '校准：占线 120 ms 在「最长单段脚本」里读得出（≥ 50 ms）').toBeGreaterThanOrEqual(50)

  const startProbe = await globalProbe(page)
  const holdStart = await page.evaluate(() => performance.now())
  await page.keyboard.down('ArrowLeft')
  await page.waitForTimeout(500)
  let iterations = 0
  while (iterations < 120) {
    const steps = await page.evaluate(() => (window as unknown as { __m: { carousel: unknown[] } }).__m.carousel.length)
    if (steps >= E1_STEPS) break
    await page.keyboard.down('ArrowLeft')
    await page.waitForTimeout(33)
    iterations++
  }
  const holdEnd = await page.evaluate(() => performance.now())
  const duringProbe = await globalProbe(page)
  await page.keyboard.up('ArrowLeft')
  // 松开到全局落定的时间：页面时钟，轮询 `data-global-pending`。
  const settledAfterRelease = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const t0 = performance.now()
        const main = document.querySelector('[data-testid="song-select"]')!
        const step = () => {
          if (main.getAttribute('data-global-pending') === 'false') resolve(performance.now() - t0)
          else if (performance.now() - t0 > 3000) resolve(-1)
          else requestAnimationFrame(step)
        }
        step()
      }),
  )
  await page.waitForTimeout(1500)
  await settle(page)
  const endProbe = await globalProbe(page)
  const data = await page.evaluate(
    () =>
      (
        window as unknown as {
          __m: { audioCreated: number[]; plays: number[]; replays: number[]; idbGets: number[]; longtasks: Array<{ start: number; duration: number }>; carousel: Array<{ t: number; v: string }>; wedge: Array<{ t: number; v: string }>; details: number[] }
        }
      ).__m,
  )
  const loafAll = await page.evaluate(() => (window as unknown as { __loaf?: LoafEntry[] }).__loaf ?? [])
  const holdFrames = loafAll.filter((e) => e.t + e.d >= holdStart)
  const blockingMs = holdFrames.reduce((a, e) => a + e.block, 0)
  const maxScriptMs = Math.max(0, ...holdFrames.flatMap((e) => e.scripts.map((x) => x.d)))
  const during = (t: number) => t >= holdStart && t <= holdEnd
  const result = {
    holdDurationMs: Math.round(holdEnd - holdStart),
    repeatsSent: iterations + 1,
    carouselChanges: data.carousel.length,
    wedgeChangesDuringHold: data.wedge.filter((e) => during(e.t)).length,
    wedgeChangesAfterHold: data.wedge.filter((e) => e.t > holdEnd).length,
    commitsDuringHold: duringProbe.commits - startProbe.commits,
    commitsTotal: endProbe.commits - startProbe.commits,
    playsBeforeHold: data.plays.filter((t) => t < holdStart).length,
    playsDuringHold: data.plays.filter(during).length,
    playsAfterHold: data.plays.filter((t) => t > holdEnd).length,
    playsTotal: data.plays.length,
    replaysDuringHold: data.replays.filter(during).length,
    replaysTotal: data.replays.length,
    audioCreated: data.audioCreated.length,
    rawGetsDuringHold: data.idbGets.filter(during).length,
    rawGetsTotal: data.idbGets.length,
    detailRendersTotal: data.details.length,
    settledAfterReleaseMs: Math.round(settledAfterRelease),
    longTasks: data.longtasks.length,
    blockingMs: Math.round(blockingMs),
    maxScriptMs: Math.round(maxScriptMs),
  }
  console.log(`E1 ${JSON.stringify(result)}`)
  test.info().annotations.push({ type: 'e1-reading', description: JSON.stringify(result) })
  // 02k 段 B：本次运行实测的按键间隔、提交与起播的时刻（相对按下那一刻 holdStart，毫秒）。
  const seen02k = await page.evaluate(() => {
    const m = (window as unknown as { __m: { keys: Array<{ t: number; repeat: boolean; pending: string }>; commits: Array<{ t: number; v: string }>; pend: Array<{ t: number; v: string }>; playInfo: Array<{ t: number; src: string; ct: number; paused: boolean; n: number }>; ended: Array<{ t: number; src: string }> } }).__m
    return { keys: m.keys, commits: m.commits, pend: m.pend, playInfo: m.playInfo, ended: m.ended }
  })
  const rel02k = (t: number) => Math.round(t - holdStart)
  test.info().annotations.push({
    type: 'e1-02k-loaf',
    description: JSON.stringify({
      calibrationMaxScriptMs: Math.round(calibration.maxScript),
      frames: loafAll
        .filter((e) => e.t + e.d >= holdStart && e.d >= 50)
        .map((e) => ({ t: rel02k(e.t), d: Math.round(e.d), block: Math.round(e.block), script: Math.round(e.script), styleLayout: Math.round(e.styleLayout), render: Math.round(e.render), inv: [...new Set(e.scripts.map((x) => x.inv))] })),
    }),
  })
  const keyGaps02k = seen02k.keys.slice(1).map((k, i) => k.t - seen02k.keys[i]!.t)
  const sortedGaps02k = [...keyGaps02k].sort((a, b) => a - b)
  test.info().annotations.push({
    type: 'e1-02k',
    description: JSON.stringify({
      startPending: startProbe.pending,
      keydowns: seen02k.keys.length,
      firstKeyPending: seen02k.keys[0]?.pending,
      repeatKeysPendingFalse: seen02k.keys.slice(1).filter((k) => k.pending !== 'true').length,
      gapMaxMs: Math.round(sortedGaps02k.at(-1) ?? 0),
      gapMedianMs: Math.round(sortedGaps02k[Math.floor(sortedGaps02k.length / 2)] ?? 0),
      gapsOver150: keyGaps02k.filter((g) => g > 150).length,
      gapsOver300: keyGaps02k.filter((g) => g >= 300).length,
      firstGapMs: Math.round(keyGaps02k[0] ?? 0),
      holdEndRel: rel02k(holdEnd),
      longRel: data.longtasks.map((l) => `${rel02k(l.start)}+${Math.round(l.duration)}`),
      commitsRel: seen02k.commits.map((c) => rel02k(c.t)),
      pendRel: seen02k.pend.map((p) => `${rel02k(p.t)}:${p.v}`),
      playsRel: seen02k.playInfo.map((p) => ({ t: rel02k(p.t), src: p.src, n: p.n, ct: Math.round(p.ct * 100) / 100 })),
      endedRel: seen02k.ended.map((e) => ({ t: rel02k(e.t), src: e.src })),
      startsDuringHold: seen02k.playInfo.filter((p) => p.n === 1 && p.t >= holdStart && p.t <= holdEnd).length,
      restartsDuringHold: seen02k.playInfo.filter((p) => p.n >= 2 && p.t >= holdStart && p.t <= holdEnd).length,
    }),
  })

  expect(result.carouselChanges, '仪器：轮播选中变化数（与基线同一读法）').toBeGreaterThanOrEqual(E1_STEPS)
  // 02k 段 B（D263 / D340）：按住期间提交数的上界取自本次运行实测的按键间隔。防抖在有键按住时是 300 ms（`SongSelect.cs:441`），每次入队重置计时，所以一次提交至少要隔 300 ms 没有新的入队；
  //   按住的重复键由测试侧的 CDP 调用发出，16 个忙等进程下偶尔一次卡住 0.5–0.7 s（`e1-02k` 注解的 `gapMaxMs`，10 次里 1 次实测：按键间隔 ≥ 300 ms 有 3 个、按住期间 2 次提交），
  //   那几个间隔里产品照官方提交一次，不是防抖失效。所以上界 = max(1, 按住期间 ≥ 300 ms 的按键间隔个数（含最后一键到按住结束那一段）)：无卡顿时就是原来的 1，拔掉防抖时 16 次远大于它。
  const gapsOver300 = keyGaps02k.filter((g) => g >= 300).length + (seen02k.keys.length > 0 && holdEnd - seen02k.keys.at(-1)!.t >= 300 ? 1 : 0)
  const allowedCommitsDuringHold = Math.max(1, gapsOver300)
  test.info().annotations.push({ type: 'e1-02k-allow', description: JSON.stringify({ gapsOver300, allowedCommitsDuringHold }) })
  expect(result.wedgeChangesDuringHold, '按住期间楔形（全局选中）变化').toBeLessThanOrEqual(allowedCommitsDuringHold)
  expect(result.commitsDuringHold, '按住期间全局提交').toBeLessThanOrEqual(allowedCommitsDuringHold)
  expect(result.playsDuringHold, '按住期间点唱机起播（新元素的第一次 play()）').toBeLessThanOrEqual(allowedCommitsDuringHold)
  expect(result.replaysDuringHold, '按住期间点唱机重播（同一元素的循环）：2 s 的素材每 2 s 至多一次').toBeLessThanOrEqual(Math.ceil((holdEnd - holdStart) / 2000))
  expect(result.playsBeforeHold, '按住之前的起播').toBeLessThanOrEqual(1)
  expect(result.commitsTotal, '全局提交合计').toBeLessThanOrEqual(allowedCommitsDuringHold + 1)
  expect(result.commitsTotal, '松开之后一定落定了最终那一首').toBeGreaterThanOrEqual(1)
  expect(result.playsTotal, '点唱机起播合计').toBeLessThanOrEqual(allowedCommitsDuringHold + 2)
  expect(result.audioCreated, 'new Audio 合计').toBeLessThanOrEqual(allowedCommitsDuringHold + 2)
  expect(settledAfterRelease, '松开到全局落定（毫秒）').toBeGreaterThanOrEqual(0)
  expect(settledAfterRelease, '松开到全局落定（毫秒）').toBeLessThanOrEqual(400)
  expect(endProbe.pending, '最后没有待决项').toBe(false)
  expect(endProbe.diffKey, '落定的是轮播选中的最后一首').toBe(await carouselKey(page))
  // 02k 段 B（D263 / D340）：「主线程长任务 = 0」的读法。Long Tasks API 把一次「更新渲染」（rAF 回调 + 样式 / 布局 / 绘制）当成一条任务，墙钟 ≥ 50 ms 就记一条；
  //   这次更新里每帧的代价（两个 rAF 回调约 20 ms 脚本 + 样式 / 布局 / 绘制约 27 ms）随机器变慢而变大：无负载时每帧 < 50 ms、一条也没有，16 个忙等进程下同样的帧是 50–59 ms，
  //   按住 3 s 里出现 3–10 条（`e1-02k-loaf` 注解的 `frames` 逐帧列出脚本 / 样式布局 / 绘制各占多少，调起者全是 `FrameRequestCallback`）。这个量随机器的快慢变，和选歌接线无关。
  //   同一次观测里更贴切的读法是 Long Animation Frames 里**最长的一段脚本**（每个回调 / 监听 / promise 各算一段，含防抖提交所在的 rAF 回调，也含提交之后的 promise、IDB 回调、解压、解析）：
  //   阈值仍是 50 ms，量的对象从「整次更新（脚本 + 浏览器自己的样式 / 布局 / 绘制）」换成「应用代码的每一段」。接线造成的主线程占用都在脚本段里，一超过 50 ms 就读得出来；
  //   浏览器自己的渲染不归接线管（Chrome 自带的 `blockingDuration` 把渲染段也算进去，16 个忙等进程下 83 帧里有 1 帧渲染段 54 ms，读成 4，所以不用它）。
  //   校准那条占线 120 ms 的任务用同一个仪器读（上面的校准断言），读不出来这条断言就说明不了什么。
  // 93：红时消息里直接带最长那一段脚本所在的帧（相对按下的时刻 t、调起者 inv、script / 样式布局 / 绘制各占多少）与提交时刻，不用回头翻注解。
  const scriptMax = (e: LoafEntry | null): number => Math.max(0, ...(e?.scripts.map((x) => x.d) ?? [0]))
  const longestFrame = holdFrames.reduce<LoafEntry | null>((best, e) => (scriptMax(e) > scriptMax(best) ? e : best), null)
  const longestDesc = longestFrame
    ? `t=${rel02k(longestFrame.t)} d=${Math.round(longestFrame.d)} script=${Math.round(longestFrame.script)} styleLayout=${Math.round(longestFrame.styleLayout)} render=${Math.round(longestFrame.render)} inv=${[...new Set(longestFrame.scripts.map((x) => x.inv))].join(' | ')}；提交时刻 commitsRel=${JSON.stringify(seen02k.commits.map((c) => rel02k(c.t)))}`
    : '（按住期间没有 Long Animation Frame）'
  expect(result.maxScriptMs, `主线程最长的一段脚本（Long Animation Frames，毫秒）；最长那一帧：${longestDesc}`).toBeLessThan(50)
  expect(errors).toEqual([])
})
