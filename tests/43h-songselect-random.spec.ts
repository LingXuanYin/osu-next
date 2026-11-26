// 43h：选歌页随机选择照官方 `BeatmapCarousel.NextRandom()` / `PreviousRandom()` 与 `FooterButtonRandom`
// （`pinned-b11b274d`；规则表在 `src/screens/songSelectRandom.ts` 文件头与 `SongSelect.svelte` 的 43h 一节）。
//
// 每条用例从空库进选歌页、一次批量导入三个集合（各三个难度），所以起点固定：
//   - 曲名排序（`songSelectFilter.ts` `SORT_KEY.title`）下显示顺序是
//     Aa(First, Second, Third) · Bb(First, Second, Third) · Cc(First, Second, Third)，集合内按 zip 条目顺序；
//   - 导入完成时没有选中项 ⇒ 35c 的空选随机（`SongSelect.cs:610-615`）调用随机源 1 次，钉成 0 ⇒ 集合池首 Aa ⇒ AaFirst。
//     这一次之前没有选中项，什么都不记（`BeatmapCarousel.cs:983-995`）。
//
// 43o 改动（原因码 C2、C3，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：默认结构下难度面板只在选中的那个集合里，库里没选中的集合只有集合面板。
//   - 「点某个难度」走 `selectDifficulty`（点集合面板展开、再点那一行；选中的集合本来就展开时直接点）；
//   - 「某个集合在不在列表里」改数 `beatmap-set`（筛选、重导入替换这两处原先数难度行）；
//   - 隐藏、删除要操作的不是选中项（「选中项不变」是这两条用例的前提）：先切成「按星级分组」（九个难度星级都 < 1 ⇒ 只有一个分组「低于 1 星」；R1：分组为难度时每个难度单独成行、组展开），九行都在，再从那一行的右键菜单隐藏、删除。340 第 5 项起分组照官方 (int) 截断，原注释写的是 1.25 的六档边界。
//     随机取样轴已经在此之前由前面的步骤断言过；切分组之后只用回退（不读随机源）。
//   `expectPick` 读 `.ss-row.active` 的文字：高亮行是难度面板，文字里有难度名（`AaFirst`），没有集合标题——断言只用难度名，不变。
//
// 随机源：`SongSelect.svelte` 的 `randomSource()` 读 `globalThis.__ow35cRandom`。这里挂一个**带队列与计数**的源：
// 测试每一步先把要用的值推进队列，再操作，然后断言调用次数与选中项。计数证明产品真的读了这颗源；
// 队列用完还被调用就落到 `FALLBACK`，下一步的计数断言会把它抓出来。
//
// 期望值都在本文件里按官方规则独立推（注释写推导），不 import 产品代码。夹具全部现场合成，不含社区谱面。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { selectDifficulty } from './helpers/songSelect43o'
import { filterDebounced, globalSettled } from './helpers/songSelect43m'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu, hideRowViaMenu } from './helpers/panelMenu293'
import { setPanelIds, waitForSetPanelReplaced } from './helpers/libraryFacts'

const ARTIST = '43h-agent'
const FALLBACK = 0

type SetKey = 'Aa' | 'Bb' | 'Cc'
const SET_IDS: Record<SetKey, number> = { Aa: 843101, Bb: 843102, Cc: 843103 }
const ORDINALS = ['First', 'Second', 'Third'] as const

function buildOsu(opts: { title: string; version: string; setId: number; x: number }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${opts.title}
TitleUnicode:${opts.title}
Artist:${ARTIST}
ArtistUnicode:${ARTIST}
Creator:${ARTIST}
Version:${opts.version}
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${opts.x},100,300,5,0,0:0:0:0:
`
}

/** 0.5 秒静音 WAV（与 35b / 35c spec 同一份夹具）。 */
function silentWav(): Uint8Array {
  const dataBytes = 22050 * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true)
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true)
  view.setUint32(12, 0x20746d66, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 44100 * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x61746164, true)
  view.setUint32(40, dataBytes, true)
  return bytes
}

/** 一个集合三个难度；`versionPrefix` 默认就是集合名（Aa → AaFirst / AaSecond / AaThird）。 */
function setOsz(key: SetKey, versionPrefix: string = key): { name: string; mimeType: string; buffer: Buffer } {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  ORDINALS.forEach((ord, i) => {
    const osu = buildOsu({ title: `${key} 43h`, version: `${versionPrefix}${ord}`, setId: SET_IDS[key], x: 100 + 40 * i })
    files[`${versionPrefix.toLowerCase()}${i + 1}.osu`] = new TextEncoder().encode(osu)
  })
  return { name: `43h-${versionPrefix}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 带队列与计数的随机源（`addInitScript`：先于页面脚本挂上）。 */
async function pinRandomQueue(page: Page): Promise<void> {
  await page.addInitScript((fallback) => {
    const w = globalThis as { __ow35cRandom?: () => number; __ow43hCalls?: number; __ow43hQueue?: number[] }
    w.__ow43hCalls = 0
    w.__ow43hQueue = []
    w.__ow35cRandom = () => {
      w.__ow43hCalls = (w.__ow43hCalls ?? 0) + 1
      const next = w.__ow43hQueue?.shift()
      return next ?? fallback
    }
  }, FALLBACK)
}

async function queueRandom(page: Page, ...values: number[]): Promise<void> {
  await page.evaluate((vs) => {
    ;(globalThis as { __ow43hQueue?: number[] }).__ow43hQueue!.push(...vs)
  }, values)
}

async function randomCalls(page: Page): Promise<number> {
  return page.evaluate(() => (globalThis as { __ow43hCalls?: number }).__ow43hCalls ?? 0)
}

/** 等两帧：让一次输入之后 Svelte 的更新与渲染都落地，再断言「没有变化」类的结果。 */
async function settleFrames(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

function activeRow(page: Page): Locator {
  return page.locator('.ss-row.active')
}

/** 难度面板（集内或单独成行）。只在它所在的集合展开、或每难度单独成行时挂载；要点它请用 `selectDifficulty`。 */
function rowByVersion(page: Page, version: string): Locator {
  return page.getByTestId('beatmap-row').filter({ hasText: version })
}

/** 43o：点某个难度。`AaFirst` → 集合 `Aa 43h`（每个集合的标题是 `<集合名> 43h`）。 */
async function pickDifficulty(page: Page, version: string): Promise<void> {
  await selectDifficulty(page, { set: `${version.slice(0, 2)} 43h`, version })
}

/** 43o：切成「按星级分组」让九个难度各成一行（见文件头）。 */
async function groupByDifficulty(page: Page): Promise<void> {
  await expectAllInFirstStarBucket(page)
  await selectOption(page.getByTestId('group-select'), 'difficulty')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
}

/** 断言随机源累计被调了 `calls` 次、且唯一的高亮行是 `version`（行里带「集合名 43h」与难度名）。 */
async function expectPick(page: Page, calls: number, version: string): Promise<void> {
  await expect.poll(() => randomCalls(page)).toBe(calls)
  await settleFrames(page)
  await expect(activeRow(page)).toHaveCount(1)
  await expect(activeRow(page)).toContainText(version)
  expect(await randomCalls(page), '选中项落地后随机源没有再被调用').toBe(calls)
}

/** 从现在起记下「高亮行」的每一次变化：MutationObserver 的回调在 DOM 变化的同一轮微任务里读，
 *  所以抓得到终态看不出来的变化——选中项落到列表外（没有高亮行），随后又被点唱机的异步通知按
 *  `syncSelectedFromJukebox` 拉回正在播的那一行。只记难度名（`AaFirst` 这类），行里别的文字变了不算。 */
async function watchActiveRow(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as { __ow43hActiveLog?: string[]; __ow43hActiveObserver?: MutationObserver }
    const read = () =>
      [...document.querySelectorAll('.ss-row.active')]
        .map((el) => (el.textContent ?? '').match(/[A-Z][a-z]+(?:New)?(?:First|Second|Third)/g)?.join('+') ?? '?')
        .join(',')
    g.__ow43hActiveObserver?.disconnect()
    let last = read()
    g.__ow43hActiveLog = []
    g.__ow43hActiveObserver = new MutationObserver(() => {
      const now = read()
      if (now === last) return
      last = now
      g.__ow43hActiveLog!.push(now === '' ? '（无高亮行）' : now)
    })
    g.__ow43hActiveObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
}

/** `watchActiveRow` 之后高亮行变过哪些值（按时间顺序），并停止记录。 */
async function activeRowChanges(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const g = globalThis as { __ow43hActiveLog?: string[]; __ow43hActiveObserver?: MutationObserver }
    g.__ow43hActiveObserver?.disconnect()
    return g.__ow43hActiveLog ?? []
  })
}

/** 点唱机正在放哪个集合（浮层里的标题 = 集合标题，如 `Cc 43h`）。打开浮层读完就关。 */
async function expectJukeboxPlaying(page: Page, title: string): Promise<void> {
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-current-title')).toHaveText(title)
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
}

/** 空库进选歌页 → 一次批量导入 Aa / Bb / Cc ⇒ 空选随机 1 次（钉 0）⇒ AaFirst。 */
async function startWithThreeSets(page: Page): Promise<void> {
  await pinRandomQueue(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles([setOsz('Aa'), setOsz('Bb'), setOsz('Cc')])
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
  await expect(page.getByTestId('random-button')).toBeEnabled()
  await expectPick(page, 1, 'AaFirst')
}

/** 前置：九个单物件难度的星级都 < 1（`star<1` 筛出全部 9 个）⇒ 按星级分组只有一档（`songSelectFilter.ts`
 *  `difficultyGroup`：星数 0 ⇒ 「低于 1 星」一档）⇒ 分组后的行序与不分组相同。筛完清空，选中项不变。 */
async function expectAllInFirstStarBucket(page: Page): Promise<void> {
  await page.getByTestId('search-input').fill('star<1')
  await expect(page.getByTestId('search-match-count')).toHaveText('9 个匹配')
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('search-match-count')).toHaveText('9 个匹配')
}

function randomButton(page: Page): Locator {
  return page.getByTestId('random-button')
}

/** 与 35c / library-management 同一个手法：危险确认按钮要真实按住 500 ms。 */
async function holdConfirm(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const box = await page.getByTestId('confirm-dialog-confirm').boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

test('取样轴随条件切换：默认（标题排序、不分组）按集合，按星级分组按难度；产品真的读随机源', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // 默认条件：`ShouldGroupBeatmapsTogether` 为真（`BeatmapCarouselFilterGrouping.cs:165-166`）⇒ 按集合。
  // 取样前的选中项 AaFirst 记进已访问 ⇒ 集合池 [Bb, Cc]；0.5 ⇒ floor(0.5×2)=1 ⇒ Cc ⇒ 推荐难度（离线 = 第一个）CcFirst。
  //   对照：按难度取样 ⇒ 难度池 9−1=8 行（去掉 AaFirst），floor(0.5×8)=4 ⇒ BbThird；
  //         旧实现（行上均匀抽、无历史）⇒ floor(0.5×9)=4 ⇒ BbSecond。三者两两不同。
  await queueRandom(page, 0.5)
  await randomButton(page).click()
  await expectPick(page, 2, 'CcFirst')

  // 按星级分组：`criteria.Group == GroupMode.Difficulty` ⇒ 按难度（`:158-159`）。
  // 前置：九个难度星级都落在同一档 ⇒ 只有一个分组，行序与上面相同。
  await expectAllInFirstStarBucket(page)
  await selectOption(page.getByTestId('group-select'), 'difficulty')
  await filterDebounced(page) // 137：分组走 250 ms 防抖，取样轴要等它生效
  await expect(activeRow(page)).toContainText('CcFirst')
  // 已访问 {AaFirst, CcFirst}（CcFirst 是这一次取样前的选中项）⇒ 难度池 = 9 − 2 = 7 行：
  //   [AaSecond, AaThird, BbFirst, BbSecond, BbThird, CcSecond, CcThird]；0.5 ⇒ floor(0.5×7)=3 ⇒ BbSecond。
  //   对照：按集合 ⇒ 集合池 [Bb]（Aa、Cc 都有已访问难度）⇒ BbFirst。
  await queueRandom(page, 0.5)
  await randomButton(page).click()
  await expectPick(page, 3, 'BbSecond')

  expect(errors).toEqual([])
})

test('RandomPermutation：一轮内不重复；用完后只重置、且重来那一次不抽回当前项（按集合与按难度各一段）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // 按集合，每次都取池首（0）：
  //   1) 记 Aa ⇒ 池 [Bb, Cc] ⇒ BbFirst；2) 记 Bb ⇒ 池 [Cc] ⇒ CcFirst。
  //   对照（没有已访问）：池恒为 [Aa, Bb, Cc]，0 ⇒ 永远 AaFirst。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 2, 'BbFirst')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 3, 'CcFirst')
  // 3) 记 Cc ⇒ 三个集合都访问过 ⇒ 重置（清掉可见集合的已访问），池 = [Aa, Bb]（去掉当前 Cc，`:1091-1092`）；
  //    0.999999 ⇒ 池尾 Bb ⇒ BbFirst。对照（重置不去掉当前）：池 [Aa, Bb, Cc] ⇒ 池尾 Cc ⇒ 抽回当前 CcFirst。
  await queueRandom(page, 0.999999)
  await randomButton(page).click()
  await expectPick(page, 4, 'BbFirst')
  // 4) 重置已清空已访问，再记 Bb ⇒ 池 [Aa, Cc] ⇒ 0 ⇒ AaFirst。对照（重置没清已访问）：池空 ⇒ 再次重置 ⇒ [Aa, Cc] ⇒ 同样 AaFirst——
  //    这一步守的是「重置后照常继续」，判别力在 3)。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 5, 'AaFirst')

  // 按难度（按星级分组，单一分组，行序不变）。从 AaFirst 起每次取池首（0）：
  //   已访问此刻含 {Bb 的 BbFirst（第 4 步记的）, AaFirst（这一步记的）}；
  //   池 = 9 行去掉 {BbFirst, AaFirst} ⇒ 首个 = AaSecond；下一次再去掉 AaSecond ⇒ AaThird；再下一次 ⇒ BbSecond（BbFirst 已访问）。
  //   对照（没有已访问）：池恒为 9 行 ⇒ 0 ⇒ 永远 AaFirst。
  await expectAllInFirstStarBucket(page)
  await selectOption(page.getByTestId('group-select'), 'difficulty')
  await filterDebounced(page) // 137：分组走 250 ms 防抖，取样轴要等它生效
  await expect(activeRow(page)).toContainText('AaFirst')
  const diffPath = ['AaSecond', 'AaThird', 'BbSecond']
  for (const [i, version] of diffPath.entries()) {
    await queueRandom(page, 0)
    await randomButton(page).click()
    await expectPick(page, 6 + i, version)
  }

  expect(errors).toEqual([])
})

test('历史：手选一项后 Next ×3，再 Shift+点击 ×3 原路倒回；历史空则不动；回退会把离开的那项移出已访问', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // 手选 AaSecond（不调随机源）。官方只在下一次 Next 时把它记进历史（`:983-995`）。
  await pickDifficulty(page, 'AaSecond')
  await settleFrames(page)
  await expect(activeRow(page)).toContainText('AaSecond')
  expect(await randomCalls(page)).toBe(1)

  // Next ×3：
  //   1) 记 AaSecond（Aa 已访问）⇒ 池 [Bb, Cc]，0 ⇒ BbFirst；
  //   2) 记 BbFirst ⇒ 池 [Cc] ⇒ CcFirst；
  //   3) 记 CcFirst ⇒ 全访问 ⇒ 重置，池 [Aa, Bb]（去掉当前 Cc），0.5 ⇒ floor(0.5×2)=1 ⇒ BbFirst。
  // 历史 = [AaSecond, BbFirst, CcFirst]。
  const forward: Array<[number, string]> = [[0, 'BbFirst'], [0, 'CcFirst'], [0.5, 'BbFirst']]
  for (const [i, [value, version]] of forward.entries()) {
    await queueRandom(page, value)
    await randomButton(page).click()
    await expectPick(page, 2 + i, version)
  }

  // Previous ×3（Shift+点击，`FooterButtonRandom.cs:109-121`）：倒着弹出 CcFirst、BbFirst、AaSecond。回退不读随机源 ⇒ 计数恒为 4。
  for (const version of ['CcFirst', 'BbFirst', 'AaSecond']) {
    await randomButton(page).click({ modifiers: ['Shift'] })
    await expectPick(page, 4, version)
  }

  // 历史已空 ⇒ 回退失败（`:1150`），选中项不动、不读随机源。
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 4, 'AaSecond')

  // 回退时把「离开的那一项」移出已访问（`:1135-1138`）。此刻已访问为空（第 3 步重置清掉了可见集合，之后回退不记）。
  //   Next ×2（0、0）：记 AaSecond ⇒ 池 [Bb, Cc] ⇒ BbFirst；记 BbFirst ⇒ 池 [Cc] ⇒ CcFirst。已访问 {AaSecond, BbFirst}。
  //   回退 ×2：离开 CcFirst（不在已访问里）⇒ BbFirst；离开 BbFirst ⇒ 把它移出已访问 ⇒ {AaSecond} ⇒ 回到 AaSecond。
  //   Next（0）：记 AaSecond ⇒ 池 [Bb, Cc] ⇒ BbFirst。对照（回退不移除）：已访问 {AaSecond, BbFirst} ⇒ 池 [Cc] ⇒ CcFirst。
  await queueRandom(page, 0, 0)
  await randomButton(page).click()
  await expectPick(page, 5, 'BbFirst')
  await randomButton(page).click()
  await expectPick(page, 6, 'CcFirst')
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 6, 'BbFirst')
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 6, 'AaSecond')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 7, 'BbFirst')

  expect(errors).toEqual([])
})

test('筛选：被筛掉的选中项不记历史；已访问跨筛选保留；历史项被筛掉时回退失败并消耗这一条', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // Next：记 AaFirst ⇒ 池 [Bb, Cc]，0 ⇒ BbFirst。历史 [AaFirst]，已访问 {AaFirst}。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 2, 'BbFirst')

  // 筛掉 Bb（选中项 BbFirst 还是选中项，只是不在列表里了；两个集合可见 ⇒ 不触发单结果自动选）。
  await page.getByTestId('search-input').fill('title!=bb')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2) // Aa、Cc
  await expect(rowByVersion(page, 'BbFirst')).toHaveCount(0)
  await expect(activeRow(page)).toHaveCount(0)

  // Next：选中项不在列表里 ⇒ 不记（`CurrentSelectionItem` 为空）；已访问 {AaFirst} 保留 ⇒ 可见集合池 [Cc] ⇒ CcFirst。
  //   对照（筛选清空已访问 / 没有已访问）：池 [Aa, Cc]，0 ⇒ AaFirst。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 3, 'CcFirst')

  // 回退：历史只有 [AaFirst] ⇒ AaFirst。对照（被筛掉的选中项也记了）：历史 [AaFirst, BbFirst] ⇒ 弹出 BbFirst、不在列表里 ⇒ 失败，停在 CcFirst。
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 3, 'AaFirst')

  // 再造一条会被筛掉的历史：清空筛选，Next ×2：
  //   1) 记 AaFirst（已访问仍是 {AaFirst}）⇒ 池 [Bb, Cc]，0 ⇒ BbFirst；
  //   2) 记 BbFirst ⇒ 池 [Cc] ⇒ CcFirst。历史 [AaFirst, BbFirst]。
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 4, 'BbFirst')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 5, 'CcFirst')

  // 再筛掉 Bb：回退弹出 BbFirst ⇒ 不在列表里 ⇒ 失败（`:1132-1133`），选中项一刻都没离开 CcFirst；这一条已消耗 ⇒ 再回退 ⇒ AaFirst。
  //   对照（找不到就跳过、继续往前找）：第一次回退直接到 AaFirst，第二次历史空 ⇒ 停在 AaFirst——第一次断言 CcFirst 即红。
  //   对照（回退不看是否还在列表里）：选中被筛掉的 BbFirst ⇒ 高亮行消失；Bb 不在点唱机队列里（队列只收可见集合），
  //   要等点唱机下一次异步通知才被拉回 CcFirst，终态可能看不出来 ⇒ 用 `watchActiveRow` 记下中间那次「无高亮行」。
  await page.getByTestId('search-input').fill('title!=bb')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  await expect(rowByVersion(page, 'BbFirst')).toHaveCount(0)
  await settleFrames(page)
  await watchActiveRow(page)
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 5, 'CcFirst')
  expect(await activeRowChanges(page), '回退失败时高亮行一刻都没变').toEqual([])
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 5, 'AaFirst')

  expect(errors).toEqual([])
})

test('隐藏：历史项被隐藏后回退失败并消耗这一条，再回退到更早的一条', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // Next ×2（0、0）⇒ BbFirst、CcFirst；历史 [AaFirst, BbFirst]。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 2, 'BbFirst')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 3, 'CcFirst')

  // 隐藏 BbFirst（不是选中项 ⇒ 选中项不变）。隐藏的难度不在列表里（`BeatmapCarouselFilterMatching.cs:41-42`）。
  // 43o：Bb 没展开、BbFirst 没有难度面板 ⇒ 先按星级分组，九个难度各一行，选中项仍是 CcFirst。
  await groupByDifficulty(page)
  await expect(activeRow(page)).toContainText('CcFirst')
  await hideRowViaMenu(page, rowByVersion(page, 'BbFirst')) // 难度面板右键菜单的「隐藏」
  await expect(rowByVersion(page, 'BbFirst')).toHaveCount(0)
  await expect(activeRow(page)).toContainText('CcFirst')

  // 回退：弹出 BbFirst ⇒ 已隐藏 ⇒ 失败，停在 CcFirst，点唱机也还在放 Cc；再回退 ⇒ AaFirst。
  //   对照（回退不看是否还在列表里）：选中已隐藏的 BbFirst ⇒ `selectRow` 把它推给点唱机。Bb 还有可见难度、仍在队列里，
  //   `replaceQueueEntry` 同步通知 ⇒ `syncSelectedFromJukebox` 当场把选中项拉回正在放的 CcFirst（高亮行看不出变化），
  //   接着 `ensurePlaying` 换去放 Bb ⇒ 浮层标题变成「Bb 43h」。选中项与点唱机是官方同一个 `Beatmap.Value` 的两半，
  //   回退失败时两半都不该动。
  await expectJukeboxPlaying(page, 'Cc 43h')
  await settleFrames(page)
  await watchActiveRow(page)
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 3, 'CcFirst')
  expect(await activeRowChanges(page), '回退失败时高亮行一刻都没变').toEqual([])
  await expectJukeboxPlaying(page, 'Cc 43h')
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 3, 'AaFirst')

  expect(errors).toEqual([])
})

test('重导入替换与删除：历史里旧集合的项回退失败并消耗；随后回退到仍在的项', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // Next ×2 ⇒ BbFirst、CcFirst；历史 [AaFirst, BbFirst]。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 2, 'BbFirst')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 3, 'CcFirst')

  // 重导入 Bb（同一 BeatmapSetID、难度改名 ⇒ 替换成新集合，新集合 id）。选中项在 Cc，不受影响、不走随机。
  const [oldBbId] = await setPanelIds(page, 'Bb 43h')
  expect(oldBbId, '前提：Bb 的集合面板在').toBeTruthy()
  await page.getByTestId('osz-file-input').setInputFiles(setOsz('Bb', 'BbNew'))
  // 同步点：选歌页已按替换后的库刷新（Bb 的集合面板换成了新集合）；
  // Bb 没展开，`BbFirst` 行在替换前后都不挂载，下面那条计数 0 不能当同步点。下面的回退依赖列表已经刷新，所以等界面一侧的事实。
  await waitForSetPanelReplaced(page, 'Bb 43h', oldBbId!)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3) // 旧 Bb 被新 Bb 替换，不是多出一个（BbNewFirst 是否在新集合里由下面的随机取样证明）
  await expect(rowByVersion(page, 'BbFirst')).toHaveCount(0)
  await expect(activeRow(page)).toContainText('CcFirst')
  expect(await randomCalls(page)).toBe(3)

  // 回退：弹出旧 BbFirst ⇒ 旧集合已不在库里 ⇒ 失败，停在 CcFirst；再回退 ⇒ AaFirst。
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 3, 'CcFirst')
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 3, 'AaFirst')

  // 删除：Next ×2 ⇒ 记 AaFirst ⇒ 池 [BbNew, Cc]（曲名排序：Bb 43h 在 Cc 43h 前），0 ⇒ BbNewFirst；记 BbNewFirst ⇒ 池 [Cc] ⇒ CcFirst。
  // 历史 [AaFirst, BbNewFirst]。删掉 BbNew 整个集合（不是选中项 ⇒ 选中项不变）。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 4, 'BbNewFirst')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 5, 'CcFirst')
  // 删除走 Bb 集合面板右键菜单的「删除」（官方 `PanelBeatmapSet.cs:281`），默认结构下集合面板在、没展开也点得到，选中项仍是 CcFirst。
  await expect(activeRow(page)).toContainText('CcFirst')
  await deleteSetViaMenu(page, 'Bb 43h')
  await holdConfirm(page)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(rowByVersion(page, 'BbNewFirst')).toHaveCount(0)
  await expect(activeRow(page)).toContainText('CcFirst')

  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 5, 'CcFirst')
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 5, 'AaFirst')

  expect(errors).toEqual([])
})

test('35c 的「重导入后无对应 ⇒ 随机」与页脚共用同一份已访问与历史', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // 页脚 Next ×2 ⇒ BbFirst、CcFirst；已访问 {AaFirst, BbFirst}，历史 [AaFirst, BbFirst]。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 2, 'BbFirst')
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 3, 'CcFirst')

  // 重导入 Cc（同一 BeatmapSetID、难度全改名 ⇒ 认领不到对应难度）⇒ 35b / 35c 的回落：`SetDefault` → `NextRandom()`
  // （`SongSelect.cs:610-616,635-637`）。旧选中项已不在列表里 ⇒ 不记。已访问 {AaFirst, BbFirst} ⇒ 集合池 [CcNew] ⇒ CcNewFirst。
  //   对照（回落用一份独立的、空的状态）：池 [Aa, Bb, CcNew]，0 ⇒ AaFirst。
  await queueRandom(page, 0)
  await page.getByTestId('osz-file-input').setInputFiles(setOsz('Cc', 'CcNew'))
  // 同步点：随机源被调第 4 次（替换后认领不到才会回落随机），只在替换完成后成立。
  await expectPick(page, 4, 'CcNewFirst')

  // 历史也是同一份：回退 ⇒ BbFirst ⇒ AaFirst。
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 4, 'BbFirst')
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectPick(page, 4, 'AaFirst')

  expect(errors).toEqual([])
})

test('输入：右键在按钮上按下并松开 ⇒ 回退；在别处松开 ⇒ 不动；F2 / Shift+F2 与焦点无关地触发', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // F2（无焦点）⇒ Next：记 AaFirst ⇒ 池 [Bb, Cc]，0 ⇒ BbFirst。
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await queueRandom(page, 0)
  await page.keyboard.press('F2')
  await expectPick(page, 2, 'BbFirst')

  // 焦点在搜索框 ⇒ F2 照样触发（`GlobalActionContainer.cs:17` Prioritised）：记 BbFirst ⇒ 池 [Cc] ⇒ CcFirst。
  await page.getByTestId('search-input').focus()
  await queueRandom(page, 0)
  await page.keyboard.press('F2')
  await expectPick(page, 3, 'CcFirst')
  await expect(page.getByTestId('search-input')).toHaveValue('')

  // 焦点在筛选下拉 ⇒ Shift+F2 ⇒ 回退到 BbFirst。
  await page.getByTestId('sort-select').focus()
  await page.keyboard.press('Shift+F2')
  await expectPick(page, 3, 'BbFirst')

  // 焦点在列表行 ⇒ Shift+F2 ⇒ 回退到 AaFirst。
  await rowByVersion(page, 'BbFirst').focus()
  await page.keyboard.press('Shift+F2')
  await expectPick(page, 3, 'AaFirst')

  // 再前进两步攒历史：F2 ⇒ 记 AaFirst（已访问 {AaFirst}）⇒ 池 [Bb, Cc]，0 ⇒ BbFirst；F2 ⇒ 记 BbFirst ⇒ 池 [Cc] ⇒ CcFirst。
  await queueRandom(page, 0, 0)
  await page.keyboard.press('F2')
  await expectPick(page, 4, 'BbFirst')
  await page.keyboard.press('F2')
  await expectPick(page, 5, 'CcFirst')

  // 右键：在按钮上按下、移到别处再松开 ⇒ 不回退（官方 `OnMouseUp` 要求 `IsHovered`，`FooterButtonRandom.cs:123-133`）。
  const box = await randomButton(page).boundingBox()
  if (!box) throw new Error('random-button 没有 bounding box')
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(cx, cy - 3 * box.height)
  await page.mouse.up({ button: 'right' })
  await expectPick(page, 5, 'CcFirst')

  // 在别处按下、移到按钮上松开 ⇒ 也不回退（MouseUp 只发给按下时在指针下的控件）。
  await page.mouse.move(cx, cy - 3 * box.height)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(cx, cy)
  await page.mouse.up({ button: 'right' })
  await expectPick(page, 5, 'CcFirst')

  // 在按钮上右键单击 ⇒ 回退到 BbFirst。
  await randomButton(page).click({ button: 'right' })
  await expectPick(page, 5, 'BbFirst')

  expect(errors).toEqual([])
})

test('输入：自动重复、输入法组合、修饰键不符、对话框 / Mods 面板打开时不触发；Options 打开时照官方触发', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // 自动重复：按住 F2（Playwright 第二次 `down` 发 `repeat: true`）⇒ 只有第一下触发（`FooterButtonRandom.cs:144-146`）。
  // 第一下：记 AaFirst ⇒ 池 [Bb, Cc]，0 ⇒ BbFirst。
  await queueRandom(page, 0)
  await page.keyboard.down('F2')
  await expectPick(page, 2, 'BbFirst')
  await page.keyboard.down('F2')
  await page.keyboard.down('F2')
  await page.keyboard.up('F2')
  await expectPick(page, 2, 'BbFirst')

  // 输入法组合中的 F2（搜索框里拼音组字）：不触发。同一个合成事件把 `isComposing` 换成 false 作对照 ⇒ 触发。
  const dispatchF2 = (isComposing: boolean) =>
    page.getByTestId('search-input').evaluate((el, composing) => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', code: 'F2', isComposing: composing, bubbles: true, cancelable: true }))
    }, isComposing)
  await page.getByTestId('search-input').focus()
  await dispatchF2(true)
  await expectPick(page, 2, 'BbFirst')
  // 对照：记 BbFirst ⇒ 池 [Cc] ⇒ CcFirst。
  await queueRandom(page, 0)
  await dispatchF2(false)
  await expectPick(page, 3, 'CcFirst')

  // 修饰键必须完全一致（`GlobalActionContainer.cs:22` Modifiers）：Ctrl+F2、Alt+Shift+F2 都不触发。
  await page.keyboard.press('Control+F2')
  await page.keyboard.press('Alt+Shift+F2')
  await expectPick(page, 3, 'CcFirst')

  // 确认对话框打开（删除确认，从集合面板右键菜单进）：F2 / Shift+F2 都不触发（`DialogOverlay.cs:114`）。
  await deleteSetViaMenu(page, 'Cc 43h')
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('F2')
  await page.keyboard.press('Shift+F2')
  await expectPick(page, 3, 'CcFirst')
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  // Mods 面板打开：不触发（官方 Random 按钮被藏起，`ScreenFooter.cs:256-266` + `ScreenFooterButton.cs:79-83`）。
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await page.keyboard.press('F2')
  await page.keyboard.press('Shift+F2')
  await expectPick(page, 3, 'CcFirst')
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)

  // 43m-c：前面的 F2 随机选中是防抖入口，全局选中要等 150 ms 才落定；Options 随全局选中关闭（官方 FooterButtonOptions.cs:56-65），先等落定再开。
  await globalSettled(page)

  // Options 面板打开：触发（官方 Options 是不挡键盘的 popover），选中项一变面板就关（`FooterButtonOptions.cs:59-62`）。
  // 回退：历史 [AaFirst, BbFirst] ⇒ BbFirst。
  await page.getByTestId('footer-options').click()
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await page.keyboard.press('Shift+F2')
  await expectPick(page, 3, 'BbFirst')
  await expect(page.getByTestId('options-panel')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('按住 Shift 时文字换成「回退」、松开换回，按钮内容宽度不跳；回退时一份「回退」500 ms 内下落淡出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const labels = page.getByTestId('random-button-labels')
  const randomLabel = page.getByTestId('random-label-random')
  const rewindLabel = page.getByTestId('random-label-rewind')

  await expect(randomLabel).toBeVisible()
  await expect(rewindLabel).toBeHidden()
  const widthIdle = (await labels.boundingBox())?.width

  await page.keyboard.down('Shift')
  await expect(rewindLabel).toBeVisible()
  await expect(randomLabel).toBeHidden()
  await expect(randomButton(page)).toHaveAccessibleName('回退')
  // 两份文字叠在同一格（官方两份都 `AlwaysPresent`）⇒ 格宽两态相同，按 1/64 px（LayoutUnit）比。
  const widthShift = (await labels.boundingBox())?.width
  expect(widthIdle).toBeDefined()
  expect(Math.abs((widthShift ?? NaN) - (widthIdle ?? NaN))).toBeLessThanOrEqual(1 / 64)
  await page.keyboard.up('Shift')
  await expect(randomLabel).toBeVisible()
  await expect(rewindLabel).toBeHidden()
  await expect(randomButton(page)).toHaveAccessibleName('随机选图')

  // 先前进一步攒一条历史，再右键回退：一份「回退」下落淡出，常驻文字重新淡入（`FooterButtonRandom.cs:64-89`）。
  await queueRandom(page, 0)
  await randomButton(page).click()
  await expectPick(page, 2, 'BbFirst')
  await randomButton(page).click({ button: 'right' })
  const falling = page.getByTestId('random-falling-rewind')
  await expect(falling).toHaveCount(1)
  const anim = await falling.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { name: cs.animationName, duration: cs.animationDuration, easing: cs.animationTimingFunction, text: el.textContent }
  })
  // 500 ms、`Easing.In` = InQuad（`app.css` `--ease-in-quad`）。关键帧名被 Svelte 加了作用域前缀，只比后缀。
  expect(anim.name).toMatch(/ss-random-fall$/)
  expect({ duration: anim.duration, easing: anim.easing, text: anim.text }).toEqual({ duration: '0.5s', easing: 'cubic-bezier(0.11, 0, 0.5, 0)', text: '回退' })
  const fadeIn = await labels.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { name: cs.animationName, duration: cs.animationDuration, easing: cs.animationTimingFunction }
  })
  expect(fadeIn.name).toMatch(/ss-random-fade-in$/)
  expect({ duration: fadeIn.duration, easing: fadeIn.easing }).toEqual({ duration: '0.5s', easing: 'cubic-bezier(0.11, 0, 0.5, 0)' })
  // 动画结束（500 ms）后移除；上限 = 500 ms + 10 个 rAF 帧 × 31.3 ms（本机 --gpu 下的帧间隔，见 CLAUDE.md）。
  await expect(falling).toHaveCount(0, { timeout: 500 + 10 * 31.3 })
  await expectPick(page, 2, 'AaFirst')

  expect(errors).toEqual([])
})
