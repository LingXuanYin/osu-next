// 38h 号票：导入进度通知照官方——进度按已完成计、进行中可取消、结束形态、完成通知可点、关闸收走、intro 期间的托盘。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   - 计数与结束形态：`RealmArchiveModelImporter.cs:108-196`（开始 0；`Import` 返回之后才 `current++`；零成功且已取消 → 取消态、文案不改；零成功未取消 → 取消态 +「import failed!」；
//     有成功 → 完成态，`:181-189` 完成通知可点 → `PresentImport`）；
//   - 取消：`Notification.cs:235-245`（非左键按下即 `Close(true)`）、`:192-197`（关闭钮）、`ProgressNotification.cs:266-281`（进行中的 `Close` = 请求取消）、`:133-155`（取消态）；
//   - 点完成通知：`OsuGame.cs:1072` → `PresentBeatmap`（`:704-772`，经 `PerformFromScreen` 退到选歌页或主菜单）；
//   - 关闸：`NotificationOverlay.cs:132-146`（`FlushAllToasts`）；intro：`StartupScreen.cs:19`（`OverlayActivation.Disabled`）。
//
// 每条用例都从真实入口出发：选歌页的 `.osz` 文件输入（`osz-file-input`）；通知读 DOM（`notification-item` 的 `data-kind` / `data-state`、进度条的 `aria-valuenow`、图标的 `data-icon`）。
// 「撑住」导入靠 IndexedDB 事务排队（`tests/helpers/toast38b.ts`：`holdLibraryMeta` 撑第一个文件，`holdLibraryMetaAtRead` 撑第 k 个），不改产品代码。
//
// 先红后绿：纯逻辑部分（计数时机、取消检查点、结束形态、进度更新不丢取消回调、关闸收走、完成通知照发）的先红证据在单测接缝上
// （`src/storage/import.test.mts`、`importSummary.test.mts`、`src/shell/notifications.test.mts`、`presentBeatmap.test.mts`）；
// 本文件守的是接线：真实的 `handleFiles` 组合、托盘的 DOM、App 的屏幕路由。拔线对照记在每条用例的末尾注释里，由单测接缝上的拔线与本机构建副本核过，见交付报告。
import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying, seekToTrackTime } from './helpers/gameplayReady'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import {
  awaitLibraryMetaHeld,
  buildBrokenOsz,
  buildImportOsz,
  cardBodyPoint,
  holdLibraryMeta,
  holdLibraryMetaAtRead,
  importOszProgressCard,
  pageNow,
  releaseLibraryMeta,
} from './helpers/toast38b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const progressCards = (page: Page): Locator => page.locator('[data-testid="notification-item"][data-kind="progress"]')
const errorCards = (page: Page): Locator => page.locator('[data-testid="notification-item"][data-kind="error"]')

/** 进度条读数（0-100 的整数）。进度条在 `role="progressbar"` 的轨道上，读 `aria-valuenow`。 */
async function barValue(card: Locator): Promise<number> {
  return Number(await card.getByRole('progressbar').getAttribute('aria-valuenow'))
}

async function movePointerAway(page: Page): Promise<void> {
  const v = page.viewportSize()!
  await page.mouse.move(v.width * 0.3, v.height * 0.8, { steps: 4 })
}

/** 把「撑住」放行，吞掉没装钩子的情形。 */
async function release(page: Page): Promise<void> {
  await releaseLibraryMeta(page).catch(() => undefined)
}

test.describe('38h 进度按已完成计（官方 RealmArchiveModelImporter.cs:108-140）', () => {
  test('单个文件：撑住时进度条是空的、文案 0/共 1 个，关闭钮是 times、图标区是加载指示；放行后完成（check）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await holdLibraryMeta(page)
    try {
      await importOszProgressCard(page, '38h single')
      const card = progressCards(page)
      await expect(card).toHaveCount(1, { timeout: 10_000 })
      await expect(card, '前提：进行中').toHaveAttribute('data-state', 'ongoing')
      expect(await barValue(card), '导入刚开始、一个文件都还没处理完：进度条是空的（官方 :108 `Progress = 0`，:140 处理完才加）').toBe(0)
      // 118 E-16：进度文案照官方形状改了（RealmArchiveModelImporter.cs:116 准备中、:139 已完成 k/N），原值「正在导入 k/共 N 个」。
      await expect(card.locator('.message')).toHaveText('正在导入谱面：准备中…')
      await expect(card.getByTestId('notification-state').locator('.loading-spinner'), '图标区是加载指示（官方 ProgressNotification.cs:121,130）').toHaveCount(1)
      const dismiss = card.getByTestId('notification-dismiss')
      await expect(dismiss, '进行中的进度卡也有关闭钮（官方 Notification.cs:192-197）').toHaveCount(1)
      await expect(dismiss.locator('svg[data-icon="times"]'), '进行中用 times（ProgressNotification.cs:78）').toHaveCount(1)
      await expect(dismiss, '点它是取消，名字要说清').toHaveAttribute('aria-label', '取消导入')
    } finally {
      await release(page)
    }

    const done = progressCards(page).filter({ hasText: '导入完成' })
    await expect(done, '放行后同一张卡变完成态').toHaveCount(1, { timeout: 20_000 })
    await expect(done).toHaveAttribute('data-state', 'done')
    await expect(done.getByTestId('notification-state').locator('svg[data-icon="check"]')).toHaveCount(1)
    await expect(done.getByTestId('notification-dismiss').locator('svg[data-icon="check"]'), '完成态的关闭钮是 check（Notification.cs:89）').toHaveCount(1)
    expect(errors).toEqual([])
    // 拔线：`SongSelect.svelte` 的 `onProgress` 改回开始时计数 ⇒ 撑住时 `aria-valuenow` 是 100、文案是 1/共 1 个，这一条红（单测接缝 `import.test.mts` 的 U1/U2 同时红）。
  })

  test('三个文件：撑在第 2 个文件之前时进度是 1/3（第 1 个已处理完），放行后依次到 3/3 并完成', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await holdLibraryMetaAtRead(page, 2)
    try {
      await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_201, '38h N3 one'), buildImportOsz(838_202, '38h N3 two'), buildImportOsz(838_203, '38h N3 three')])
      const card = progressCards(page)
      await expect(card.locator('.message')).toHaveText('正在导入谱面：已完成 1/3', { timeout: 15_000 })
      expect(await barValue(card), '1/3 取整 33').toBe(33)
      await awaitLibraryMetaHeld(page)
    } finally {
      await release(page)
    }
    const done = progressCards(page).filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    await expect(page.getByTestId('beatmap-set'), '三个都进了库').toHaveCount(3)
    expect(errors).toEqual([])
  })
})

test.describe('38h 取消：右键、中键、关闭钮都是请求取消（官方 Notification.cs:235-245、:192-197；ProgressNotification.cs:266-281）', () => {
  const ways: Array<{ name: string; act: (card: Locator, page: Page) => Promise<void> }> = [
    {
      name: '右键',
      act: async (card, page) => {
        const p = await cardBodyPoint(card)
        await page.mouse.click(p.x, p.y, { button: 'right' })
      },
    },
    {
      name: '中键',
      act: async (card, page) => {
        const p = await cardBodyPoint(card)
        await page.mouse.click(p.x, p.y, { button: 'middle' })
      },
    },
    {
      name: '关闭钮',
      act: async (card) => {
        await card.getByTestId('notification-dismiss').click()
      },
    },
  ]

  for (const way of ways) {
    // 真实的 `handleFiles` 组合：第 1 个文件处理完之后（进度更新已经推过一次，且不带取消回调）取消——后面的文件不再进库、已导入的保留；
    // 卡进入取消态（外观与「请求被接受」的瞬间），放行后以「有成功的取消」结束：完成态、文案写已导入个数。
    test(`${way.name}：第 1 个文件处理完之后取消，后面的文件不再进库，已导入的保留，卡以「已导入 1 个（共 3 个）」结束`, async ({ page }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await holdLibraryMetaAtRead(page, 2)
      try {
        await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_211, '38h cancel one'), buildImportOsz(838_212, '38h cancel two'), buildImportOsz(838_213, '38h cancel three')])
        const card = progressCards(page)
        await expect(card.locator('.message')).toHaveText('正在导入谱面：已完成 1/3', { timeout: 15_000 })
        await expect(card).toHaveAttribute('data-state', 'ongoing')
        await awaitLibraryMetaHeld(page)

        await way.act(card, page)

        await expect(card, '请求被接受：取消态').toHaveAttribute('data-state', 'cancelled', { timeout: 3000 })
        await expect(card.locator('.message'), '文案原样（官方取消不改文案）').toHaveText('正在导入谱面：已完成 1/3')
        await expect(card.getByTestId('notification-state').locator('svg[data-icon="ban"]'), '图标区是 ban（ProgressNotification.cs:140-148）').toHaveCount(1)
        await expect(card.getByTestId('notification-state').locator('.loading-spinner')).toHaveCount(0)
        await expect(card.getByRole('progressbar'), '进度条留着、停在 1/3').toBeVisible()
        expect(await barValue(card)).toBe(33)
        await expect(card.getByTestId('notification-dismiss').locator('svg[data-icon="times"]'), '取消态的关闭钮仍是 times').toHaveCount(1)
        await expect(card.getByTestId('notification-dismiss')).toHaveAttribute('aria-label', '关闭通知')
        await expect(card, '取消态的卡不是「已取消」就读不出来的：aria-label 写明').toHaveAttribute('aria-label', '已取消的进度通知')
      } finally {
        await release(page)
      }

      const card = progressCards(page)
      // 118 E-16：完成卡可点（跳到导入的谱面集）时文案末尾加「，点击查看」（官方 `CompletionText += " Click to view."`，`RealmArchiveModelImporter.cs:181-183`，部分成功同样加）。原值「…」→ 新值「…，点击查看」。
      await expect(card.locator('.message'), '放行后：第 1 个已进库，其余不处理，有成功 ⇒ 完成态').toHaveText('已导入 1 个（共 3 个），点击查看', { timeout: 20_000 })
      await expect(card).toHaveAttribute('data-state', 'done')
      await expect(card.getByTestId('notification-state').locator('svg[data-icon="check"]')).toHaveCount(1)
      const sets = page.getByTestId('beatmap-set')
      await expect(sets, '库里只有第 1 个').toHaveCount(1)
      await expect(sets.first()).toContainText('38h cancel one')
      expect(errors).toEqual([])
      // 拔线：去掉 `handleFiles` 里 `pushProgress(..., () => controller.abort())` 的回调 ⇒ 卡变成取消态，但导入照常跑完（库里 3 个、文案「导入完成」），这一条红；
      // 把 `pushProgress` 改回「没传回调就删掉已有回调」（A3 的缺陷）⇒ 第 1 个文件之后的进度更新抹掉回调，同样红（单测 `notifications.test.mts` 的 M11 同时红）。
    })
  }

  test('取消之后再按一次非左键把卡移出；导入随后以有成功结束，完成通知照发（官方 ProgressNotification.cs:169-185 与进度卡在不在无关）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await holdLibraryMetaAtRead(page, 2)
    try {
      await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_221, '38h reclose one'), buildImportOsz(838_222, '38h reclose two')])
      const card = progressCards(page)
      await expect(card.locator('.message')).toHaveText('正在导入谱面：已完成 1/2', { timeout: 15_000 })
      await awaitLibraryMetaHeld(page)
      const p = await cardBodyPoint(card)
      await page.mouse.click(p.x, p.y, { button: 'right' })
      await expect(card).toHaveAttribute('data-state', 'cancelled', { timeout: 3000 })
      await page.mouse.click(p.x, p.y, { button: 'right' })
      await expect(card, '取消态再按一次非左键：移出（ProgressNotification.cs:270-272）').toHaveCount(0, { timeout: 3000 })
    } finally {
      await release(page)
    }
    const completion = progressCards(page)
    await expect(completion, '导入以有成功结束：完成通知照发').toHaveCount(1, { timeout: 20_000 })
    // 118 E-16：完成卡可点（跳到导入的谱面集）时文案末尾加「，点击查看」（官方 `CompletionText += " Click to view."`，`RealmArchiveModelImporter.cs:181-183`，部分成功同样加）。原值「…」→ 新值「…，点击查看」。
    await expect(completion.locator('.message')).toHaveText('已导入 1 个（共 2 个），点击查看')
    await expect(completion).toHaveAttribute('data-state', 'done')
    expect(errors).toEqual([])
    // 拔线：`completeProgress` 改回「卡不在就直接返回」⇒ 完成通知丢了，这一条红（单测 M10）。
  })

  test('取消态的卡左键点不动（官方 Activated = () => false）；12 秒后自己消失', async ({ page }) => {
    test.setTimeout(90_000)
    await gotoSongSelect(page)
    await holdLibraryMetaAtRead(page, 1)
    let appearedAt = 0
    try {
      await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_231, '38h cancel zero one'), buildImportOsz(838_232, '38h cancel zero two')])
      const card = progressCards(page)
      await expect(card).toHaveCount(1, { timeout: 15_000 })
      await awaitLibraryMetaHeld(page)
      const p = await cardBodyPoint(card)
      await page.mouse.click(p.x, p.y, { button: 'right' })
      await expect(card).toHaveAttribute('data-state', 'cancelled', { timeout: 3000 })
      await page.mouse.click(p.x, p.y)
      await page.waitForTimeout(400)
      await expect(card, '取消态左键不响应').toHaveCount(1)
      await movePointerAway(page) // 到期检查那一刻指针还压在卡上会一再顺延（38b 到期律），量寿命前先移开
    } finally {
      await release(page)
    }
    // 零成功的取消：卡以取消态外观结束，文案保留最后的进度文字（官方 :162-165），库里什么也没有进。
    const card = progressCards(page)
    await expect(card).toHaveAttribute('data-state', 'cancelled')
    // 118 E-16：进度文案照官方形状改了（RealmArchiveModelImporter.cs:116 准备中、:139 已完成 k/N），原值「正在导入 k/共 N 个」。
    await expect(card.locator('.message')).toHaveText('正在导入谱面：准备中…')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
    appearedAt = await pageNow(page)
    await expect(card, '取消态的卡寿命 12 秒（裁定 R4）').toHaveCount(0, { timeout: 20_000 })
    const lived = (await pageNow(page)) - appearedAt
    console.log(`[38h] 零成功取消的卡：放行之后又留了 ${Math.round(lived)} ms`)
    expect(lived).toBeGreaterThanOrEqual(9000)
    expect(lived).toBeLessThanOrEqual(14_000)
  })
})

test.describe('38h 全部失败（官方 RealmArchiveModelImporter.cs:166-170）', () => {
  test('两个都不是合法 .osz：进度卡变取消态外观 +「导入失败」，原因卡照出；左键点不动；两张卡 12 秒后都消失', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([buildBrokenOsz('broken-a.osz'), buildBrokenOsz('broken-b.osz')])

    const card = progressCards(page)
    await expect(card.locator('.message')).toHaveText('导入失败', { timeout: 15_000 })
    await expect(card, '失败用取消态外观（官方 :168-169 State = Cancelled）').toHaveAttribute('data-state', 'cancelled')
    await expect(card.getByTestId('notification-state').locator('svg[data-icon="ban"]')).toHaveCount(1)
    await expect(card.getByTestId('notification-dismiss').locator('svg[data-icon="times"]')).toHaveCount(1)
    expect(await barValue(card), '两个文件都处理过了（坏 .osz 计入进度），进度条停在 2/2').toBe(100)
    const reason = errorCards(page).filter({ hasText: '2 个文件导入失败' })
    await expect(reason, '10b 的原因卡照出').toHaveCount(1)

    const p = await cardBodyPoint(card)
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(400)
    await expect(card, '失败态左键不响应').toHaveCount(1)
    await movePointerAway(page)

    const t0 = await pageNow(page)
    await expect(card, '失败态的卡寿命 12 秒（裁定 R4）').toHaveCount(0, { timeout: 20_000 })
    const lived = (await pageNow(page)) - t0
    console.log(`[38h] 失败态的卡：观测之后又留了 ${Math.round(lived)} ms`)
    expect(lived).toBeGreaterThanOrEqual(9000)
    expect(lived).toBeLessThanOrEqual(14_000)
    expect(errors).toEqual([])
    // 拔线：`handleFiles` 的失败分支改回 `completeProgress(..., '导入完成，2 个失败')` ⇒ 卡是 done 态、文案不是「导入失败」，这一条红（单测 importSummary 的全部失败用例同时红）。
  })
})

test.describe('38h 完成通知可点（官方 RealmArchiveModelImporter.cs:181-189 → OsuGame.cs:1072 PresentBeatmap）', () => {
  /** 先导入一个，让它成为选中项；再一次导入两个新的（P、Q），等完成卡出现。 */
  async function importThenPending(page: Page): Promise<Locator> {
    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_300, '38h Existing')])
    await expect(progressCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    await expect(page.getByTestId('selected-title')).toHaveText('38h Existing')
    await page.getByTestId('notification-dismiss').first().click()
    await expect(page.getByTestId('notification-item')).toHaveCount(0)

    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(838_301, '38h Present P'), buildImportOsz(838_302, '38h Present Q')])
    const done = progressCards(page).filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    await expect(done).toHaveAttribute('data-state', 'done')
    // 导入完成之后选中不变（官方只在玩家点了完成通知时才跳到导入的谱面，`:181-189`；`reacquireSelectionAfterImport` 按原选中项认领）。
    await expect(page.getByTestId('selected-title')).toHaveText('38h Existing')
    return done
  }

  test('在选歌页点完成卡：选中导入的第一张谱面集（P，不是 Q），卡关掉', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const done = await importThenPending(page)
    const p = await cardBodyPoint(done)
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('selected-title'), '选中跳到导入的第一张').toHaveText('38h Present P', { timeout: 5000 })
    await expect(done, '点了之后卡关掉（官方 `CompletionClickAction` 返回 true）').toHaveCount(0, { timeout: 3000 })
    expect(errors).toEqual([])
    // 拔线：去掉 `completeProgress` 的 `onActivate`（`presentActivation`）⇒ 点了只是把卡关掉，选中仍是「38h Existing」，这一条红。
  })

  test('人在主菜单时点完成卡：切到选歌页并选中导入的第一张谱面集（官方 MainMenu.PresentBeatmap → loadSongSelect）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const done = await importThenPending(page)
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
    await expect(done, '完成卡跟着人走（托盘是壳层的一部分）').toHaveCount(1)
    const p = await cardBodyPoint(done)
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('selected-title')).toHaveText('38h Present P', { timeout: 10_000 })
    expect(errors).toEqual([])
    // 拔线：`App.svelte` 去掉 `routePresentRequest` 的订阅 ⇒ 人还停在主菜单，这一条红。
  })
})

// ---- D251：关闸收走（官方 NotificationOverlay.cs:132-146 `FlushAllToasts`；进行中的进度卡留下，裁定 R1）----------------------------------------------

/** 一首 12 秒的合成歌，1 个圆，1000–3000 ms 一段休息（同 `32b-settings-reach-game.spec.ts` 的夹具写法）。 */
function buildGateOsz(setId: number): { name: string; mimeType: string; buffer: Buffer } {
  const wavDataUri = synthSoundDataUri({ durationMs: 12_000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:38h gate set
TitleUnicode:38h gate set
Artist:38h-agent
ArtistUnicode:38h-agent
Creator:38h-agent
Version:gate
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,1000,3000

[HitObjects]
200,150,4000,5,0,0:0:0:0:
`
  return { name: 'gate.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync({ 'gate.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes })) }
}

const pushTestNotification = (page: Page, message: string): Promise<string> =>
  page.evaluate((m) => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification(m), message)

test.describe('38h D251：进判定时收走正在显示的通知', () => {
  test('选歌页触发的通知在进判定时被收走：休息段与暂停时托盘挂回来，它不在；进行中的进度卡留下', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles([buildGateOsz(838_400)])
    await expect(progressCards(page).filter({ hasText: '导入完成' })).toHaveCount(1, { timeout: 20_000 })
    await page.getByTestId('notification-dismiss').first().click()
    await expect(page.getByTestId('notification-item')).toHaveCount(0)

    // 进判定之前：一条已经显示的错误卡，和一张撑住的进行中的进度卡。
    await pushTestNotification(page, '38h 进判定之前显示过的通知')
    await expect(errorCards(page)).toHaveCount(1)
    await holdLibraryMeta(page)
    try {
      await importOszProgressCard(page, '38h gate pending')
      await expect(progressCards(page)).toHaveCount(1, { timeout: 10_000 })
      await expect(progressCards(page)).toHaveAttribute('data-state', 'ongoing')

      await page.getByText('38h gate set').first().click()
      await closeSongSelectMods(page)
      await page.getByTestId('start-difficulty').click()
      await parkPointerOffLoaderColumn(page)
      await expect(page.getByTestId('playfield-stage')).toBeVisible()
      await waitForGameplayPlaying(page)

      // 57：开场时刻（首物件 4000 − 2000 = 2000）之前也是休息，闸门这时还开着、卡片还在。先 seek 进判定区间（开场之后、休息段 [1000, 2675] 之外）：
      // 进判定的这一刻闸关上、卡片被收走（`FlushAllToasts`）。
      await seekToTrackTime(page, 3000)
      await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'playing')

      // 休息段：闸门开了（250 ms 之后），托盘挂回来。进判定之前显示过的错误卡不在；进行中的进度卡还在。
      await seekToTrackTime(page, 1500)
      await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
      await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 5000 })
      await page.waitForTimeout(800)
      await expect(errorCards(page), '休息段：进判定之前显示过的通知已被收走').toHaveCount(0)
      await expect(progressCards(page), '进行中的进度卡留下（裁定 R1）').toHaveCount(1)
      await expect(progressCards(page)).toHaveAttribute('data-state', 'ongoing')

      // 暂停时同理。
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      await expect(page.getByTestId('notification-tray')).toBeVisible({ timeout: 5000 })
      await page.waitForTimeout(800)
      await expect(errorCards(page), '暂停：同样不在').toHaveCount(0)
      await expect(progressCards(page)).toHaveCount(1)
    } finally {
      await release(page)
    }
    expect(errors).toEqual([])
    // 拔线：`notifications.ts` 的 `setNotificationsProcessing(false)` 去掉 `flushToasts()` ⇒ 休息段托盘一挂回来，错误卡就在，这一条红（单测 notifications.test.mts 的收走用例同时红）。
  })
})

// ---- D391：intro 期间的托盘（官方 StartupScreen.cs:19 `OverlayActivation.Disabled`）----------------------------------------------------------------

test.describe('38h D391：intro 期间通知不处理', () => {
  test('intro 播放时发的通知不显示（托盘不挂），intro 结束之后补出来', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('intro-screen')).toBeVisible()
    await page.waitForFunction(() => typeof (window as unknown as { __owPushTestNotification?: unknown }).__owPushTestNotification === 'function')
    await pushTestNotification(page, '38h intro 期间发的通知')
    await page.waitForTimeout(500)
    await expect(page.getByTestId('intro-screen'), '前提：这时还在 intro').toBeVisible()
    await expect(page.getByTestId('notification-item'), 'intro 期间一张卡都不显示（官方这时 OverlayActivation.Disabled，不处理 Post）').toHaveCount(0)
    await expect(page.getByTestId('notification-tray'), 'intro 期间托盘不挂').toHaveCount(0)

    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
    await expect(errorCards(page).filter({ hasText: '38h intro 期间发的通知' }), '离开 intro 之后补出来').toHaveCount(1, { timeout: 5000 })
    expect(errors).toEqual([])
    // 拔线：`App.svelte` 的 `notificationsEnabled` 去掉 intro 的条件 ⇒ intro 期间卡就已经显示，这一条红。
  })
})
