// 38c（DEBTS D88）：点唱机「换首照常响」端到端。
//
// 38c 修的是换首时元素释放的顺序（`src/shell/jukebox.ts` `#teardownElement`）。改动之后最容易漏掉的
// 反向风险是「换首了，但新的那一首其实没在播」——所以这里从真实入口连续切换四首，每一次都断言
// 「这一首真的在播」，而不是只看点唱机自己的 `#playing` 旗标（旗标可以为真、元素却停滞）：
//   ① 浮层：当前曲目是刚切到的那一首，`jukebox-play-pause` 读「暂停」（与 shell-toolbar-jukebox.spec.ts
//      同一判据；38e 起「暂停」＝快照 `playing`＝新元素的 `play()` 真的兑现了，不再是旗标的旧值）；
//   ② 最后一个调用过 play() 的 blob 音频元素：`src` 仍在、`!paused`；
//   ③ 它的 `currentTime` 在页面时钟 ≥300 ms 的间隔内严格增长（`expect.poll`，不用固定 sleep）；
//   ④ 它是一个新的元素对象，不是切换前那一个（同一个序号 = 同一个对象）；
//   ⑤ 更早的元素已经被释放：`src` 属性已摘掉、处于暂停——这是 38c 第 1 条释放步骤端到端的观测。
// 切换方式：选歌页点行三次（`SongSelect.svelte` `selectRow()` → `jukebox.replaceQueueEntry()` +
// `ensurePlaying()`，即 DEBTS D88 所在的那条路径），再点点唱机浮层「下一首」一次，最后再点一行一次。
//
// 观测不改产品文件：`addInitScript` 包一层 `HTMLMediaElement.prototype.play`，给每个第一次调用 play()
// 的 blob `<audio>` 打一个序号（`__38cTag`）并记进 `window.__38cPlayed`。点唱机的元素不挂 DOM，
// 只能这样看到它。另外断言零 console 错误（「选歌页零 console 错误」契约）。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// C1、C8：库里每个测试集合都是单难度；默认结构下难度面板只在集合展开后挂载，数量按集合面板 `beatmap-set` 数，
// 点集合面板 = 选推荐难度（唯一的那个）并展开，等价于原先点行；点唱机「下一首」的断言不变。
// 例外 38e（`useFlatCarousel`，leader 裁定 2026-10-16 Q6 要求写明理由）：它要点**没被选中的那份集合**自己的难度行（从那一行自己的右键菜单点「开始」，不先选中它），
// 而点集合面板会先选中它，点唱机随之改去加载这一份——那就不是「点唱机在加载另一份的窗口里进入游玩」了。
// 排序成「按星级」后每个难度单独成行、两份各有自己的一行，选中仍留在点唱机跟过去的那一份。两份只有这一个难度，点唱机队列只有两项，「下一首」落点与排序无关。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { clickUnlessSelected, useFlatCarousel } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import {
  installJukeboxAudioProbe,
  installJukeboxLoadWindow,
  jukeboxLoadWindowStatus,
  readJukeboxAudioProbe,
  waitForJukeboxLoadWindowEnd,
  widenJukeboxLoadWindow,
} from './helpers/jukeboxLoadWindow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { advanceLoaderClock, advanceToAssembled, advanceToRelease, installLoaderClock, installTrackProbe, readTrackProbe } from './helpers/loader16b'
import { startRowViaMenu } from './helpers/panelMenu293'

// 四首各一份谱面集，标题互不包含，精确文本比对不会串。音频 20 秒：本用例远短于它；播完会循环回预览
// 起点、`currentTime` 倒退，那会让「严格增长」的判据误红，所以音频要长。
const SETS = [
  { setId: 843801, title: '38c 换首 甲' },
  { setId: 843802, title: '38c 换首 乙' },
  { setId: 843803, title: '38c 换首 丙' },
  { setId: 843804, title: '38c 换首 丁' },
] as const
const TITLES: readonly string[] = SETS.map((s) => s.title)

// 导入四份谱面、四次切换、每次切换都有等待（最长 10 s）：在 43c 那种负载下会超过默认的 30 s，这里给本用例自己的时间预算；断言不变。
test.setTimeout(90_000)

/** 与 `addInitScript` 一起注入页面：只记录 blob 音频元素，序号按元素对象第一次 play() 时分配。 */
function recordBlobAudioPlays(): void {
  const w = window as unknown as { __38cPlayed: Array<HTMLAudioElement & { __38cTag?: number }>; __38cSeq: number }
  w.__38cPlayed = []
  w.__38cSeq = 0
  const orig = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    const el = this as HTMLAudioElement & { __38cTag?: number }
    if (el instanceof HTMLAudioElement && el.src.startsWith('blob:') && el.__38cTag === undefined) {
      el.__38cTag = ++w.__38cSeq
      w.__38cPlayed.push(el)
    }
    return orig.call(this)
  }
}

interface Seen {
  readonly seq: number
  readonly src: string | null
  readonly paused: boolean
  readonly currentTime: number
  /** 页面时钟（`performance.now()`，毫秒）——同一次快照里所有元素共用一个读数。 */
  readonly at: number
}

async function seenElements(page: Page): Promise<Seen[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __38cPlayed: Array<HTMLAudioElement & { __38cTag?: number }> }
    const at = performance.now()
    return w.__38cPlayed.map((el) => ({
      seq: el.__38cTag ?? -1,
      src: el.getAttribute('src'),
      paused: el.paused,
      currentTime: el.currentTime,
      at,
    }))
  })
}

/** 打开点唱机浮层（已经开着就不再点，避免把它关掉）。 */
async function openJukebox(page: Page) {
  const popover = page.getByTestId('jukebox-popover')
  if (!(await popover.isVisible())) await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(popover).toBeVisible()
  return popover
}

/**
 * 点选歌页的一行，返回真正选中那一下的时间戳。浮层开着时，第一次点外面只会关浮层：
 * `Toolbar.svelte` 的 `handleClickCapture` 对外部点击 `preventDefault` + `stopPropagation`，行的
 * `onclick` 收不到这次点击（选中不发生）。所以先在同一行上点一次把浮层关掉（这一次被吞掉），再点一次真正选中。
 */
async function clickRow(page: Page, row: Locator): Promise<number> {
  const popover = page.getByTestId('jukebox-popover')
  if (await popover.isVisible()) {
    await row.click()
    await expect(popover).toBeHidden()
  }
  const at = Date.now()
  await row.click()
  return at
}

/**
 * 断言「刚切到的这一首真的在播」，返回它的元素序号（给下一次切换做「换了对象」的比对）。
 * `previousSeq` 为 `null` 表示没有可比对的前一个元素（第一次切换）。
 */
async function expectNowPlaying(
  page: Page,
  title: string,
  previousSeq: number | null,
  clickedAt: number,
): Promise<number> {
  const popover = await openJukebox(page)

  // ① 浮层：当前曲目 + 「暂停」（＝点唱机报告播放中）。
  // 38e 之前这一行换首后立刻成立：`#teardownElement` 不复位 `#playing`，换首的加载窗口里浮层一直误报「暂停」。
  // 38e 起窗口里读「播放」，要等新元素 `play()` 兑现才翻成「暂停」，所以这一行等于一次「真的在播」的断言，
  // 要和下面 ② 的轮询给同一份 10 s 预算（原来是默认的 5 s；38c 实测负载下点击到开播 1.0–3.2 s）。
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(title)
  await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停', { timeout: 10_000 })
  await expect(popover.getByTestId('jukebox-play-pause')).toBeEnabled()

  // ② ④ 最后一个调用过 play() 的 blob 元素：是新对象、仍持有 src、没有处于暂停。
  // 必须轮询：点唱机换首时标题先切（`#selectAndStart` 马上 `#emit()`），而新元素要等
  // `track.load()`（读归档、解析谱面）完成后才 `createElement` + `play()`。这段时间旧元素已经被
  // `#teardownElement` 释放，所以浮层只会「标题对、显示播放」（38e 之前 `#teardownElement` 不复位 `#playing`，
  // 会是「标题对、显示暂停」而没有任何在播的元素，那是误报，已修）。
  // 等待时长记进日志，供票面的「换首到开始出声」数据使用。
  let last: Seen | undefined
  await expect
    .poll(
      async () => {
        last = (await seenElements(page)).at(-1)
        if (last === undefined) return false
        if (previousSeq !== null && last.seq === previousSeq) return false
        return /^blob:/.test(last.src ?? '') && !last.paused
      },
      { message: '点唱机换首后，最后一个 blob 音频元素应当是新对象、仍持有 src、且没有处于暂停', timeout: 10_000 },
    )
    .toBe(true)
  console.log(`[38c next] 切到「${title}」：点击到新元素开始播放 ${Date.now() - clickedAt} ms`)
  expect(last!.src, '正在播的元素必须仍持有它的 blob src').toMatch(/^blob:/)
  expect(last!.paused, '正在播的元素不应处于暂停').toBe(false)

  // ④ 新的元素对象（同一个对象的序号不变）
  if (previousSeq !== null) {
    expect(last!.seq, '换首必须换成新的元素对象，不能继续用切换前那一个').not.toBe(previousSeq)
  }

  // ③ currentTime 在 ≥300 ms 的页面时钟间隔内严格增长（元素停滞时这里超时红）
  await expect
    .poll(
      async () => {
        const now = (await seenElements(page)).find((s) => s.seq === last!.seq)
        return now !== undefined && now.currentTime > last!.currentTime && now.at - last!.at >= 300
      },
      { message: '正在播的元素 currentTime 应在 ≥300 ms 内严格增长', timeout: 10_000 },
    )
    .toBe(true)

  // ⑤ 更早的元素已经被释放：src 摘掉、处于暂停（38c 第 1 条的端到端观测）
  for (const old of (await seenElements(page)).filter((s) => s.seq !== last!.seq)) {
    expect(old.src, `更早的元素 #${old.seq} 的 src 应已被摘掉（释放步骤 removeAttribute('src')）`).toBeNull()
    expect(old.paused, `更早的元素 #${old.seq} 应已暂停`).toBe(true)
  }
  return last!.seq
}

test('38c：点唱机换首照常响——选歌页点行三次、浮层「下一首」一次、再点一行一次，每一次切换后新曲目都真的在播', async ({
  page,
}) => {
  await page.addInitScript(recordBlobAudioPlays)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(
    SETS.map((s) => ({
      name: `38c-next-${s.setId}.osz`,
      mimeType: 'application/octet-stream',
      buffer: buildMenuTestOsz(
        {
          'next.osu': buildMenuTestOsu({
            setId: s.setId,
            title: s.title,
            version: 'Normal',
            previewTimeMs: 0,
            lastObjectTimeMs: 1500,
          }),
        },
        toneWav(20),
      ),
    })),
  )
  const rows = page.getByTestId('beatmap-set') // 43o（C1、C8）：每个集合单难度，点集合面板 = 选推荐难度（唯一的那个）并展开
  await expect(rows).toHaveCount(SETS.length, { timeout: 15000 })
  const rowOf = (title: string) => rows.filter({ hasText: title })

  // 第一次：点第一行（真实入口）
  let seq = await expectNowPlaying(page, SETS[0].title, null, await clickRow(page, rowOf(SETS[0].title)))

  // 换首 1、2：再点两行
  seq = await expectNowPlaying(page, SETS[1].title, seq, await clickRow(page, rowOf(SETS[1].title)))
  seq = await expectNowPlaying(page, SETS[2].title, seq, await clickRow(page, rowOf(SETS[2].title)))

  // 换首 3：点唱机浮层「下一首」（不经过选歌页）
  const popover = await openJukebox(page)
  const currentTitle = popover.getByTestId('jukebox-current-title')
  const t = Date.now()
  await popover.getByTestId('jukebox-next').click()
  await expect.poll(async () => ((await currentTitle.textContent()) ?? '').trim()).not.toBe(SETS[2].title)
  const nextTitle = ((await currentTitle.textContent()) ?? '').trim()
  expect(TITLES, '「下一首」落到的曲目必须是本用例导入的四首之一').toContain(nextTitle)
  seq = await expectNowPlaying(page, nextTitle, seq, t)

  // 换首 4：再点一行（挑一个不是当前这首的）
  const other = SETS.find((s) => s.title !== nextTitle)!
  seq = await expectNowPlaying(page, other.title, seq, await clickRow(page, rowOf(other.title)))

  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 38e（DEBTS D100）：换首的**加载窗口**里点唱机报告的状态。
//
// 窗口 = `#teardownElement()` 之后、`track.load()` 完成之前：旧元素已释放，新元素还没建。38e 之前 `#playing` 不复位，
// 浮层在这段里一直显示「暂停」（报告在播）而没有任何元素在播；窗口在空闲时只有 150–250 ms（38c 实测），
// 要稳定观测就得放宽它。放宽只在测试侧做：`tests/helpers/jukeboxLoadWindow.ts` 在页面里把谱面集原始字节库
// （`osu-web-library`）的读推迟到一个由测试给定的时刻，产品代码一个字节不改。
// -------------------------------------------------------------------------------------------

const WINDOW_SETS = [
  { setId: 843811, title: '38e 窗口 甲' },
  { setId: 843812, title: '38e 窗口 乙' },
] as const

/** 导入两份谱面集。音频 40 秒、最后一个物件在 30 秒：点唱机和游玩都要比任何一次窗口长。 */
async function importWindowSets(page: Page): Promise<Locator> {
  await page.getByTestId('osz-file-input').setInputFiles(
    WINDOW_SETS.map((s) => ({
      name: `38e-window-${s.setId}.osz`,
      mimeType: 'application/octet-stream',
      buffer: buildMenuTestOsz(
        {
          'window.osu': buildMenuTestOsu({
            setId: s.setId,
            title: s.title,
            version: 'Normal',
            previewTimeMs: 0,
            lastObjectTimeMs: 30_000,
          }),
        },
        toneWav(40),
      ),
    })),
  )
  const rows = page.getByTestId('beatmap-set') // 43o（C1、C8）：同上
  await expect(rows).toHaveCount(WINDOW_SETS.length, { timeout: 15000 })
  return rows
}

test('38e：换首的加载窗口里浮层不报「暂停」——窗口里标签读「播放」且没有元素在播；窗口结束、新元素开播之后才翻成「暂停」', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.addInitScript(recordBlobAudioPlays)
  await page.addInitScript(installJukeboxLoadWindow)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const rows = await importWindowSets(page)
  const rowOf = (title: string) => rows.filter({ hasText: title })

  // 前置：甲 稳定在播（标签「暂停」、有一个 blob 元素在走）。
  const seq = await expectNowPlaying(page, WINDOW_SETS[0].title, null, await clickRow(page, rowOf(WINDOW_SETS[0].title)))
  const popover = await openJukebox(page)
  await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停')
  const playedBefore = (await seenElements(page)).length

  // 把窗口放宽到 3 s，点「下一首」（乙 的归档不在选歌页的单份缓存里，一定要读库，于是被拖住）。
  const win = await widenJukeboxLoadWindow(page, 3_000)
  const clickedAt = Date.now()
  await popover.getByTestId('jukebox-next').click()
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(WINDOW_SETS[1].title)

  // 窗口里（到结束前 500 ms 为止，避开边界）在页面内每 25 ms 采一次：标签文字、正在走的 blob 元素数、
  // 到目前为止 play() 过的元素数。三者必须一直是「播放 / 0 / 不变」。
  const samples = await page.evaluate(
    async ({ until }) => {
      const w = window as unknown as { __38cPlayed: Array<HTMLAudioElement> }
      const out: Array<{ t: number; label: string; playingNow: number; recorded: number }> = []
      while (performance.now() < until) {
        const btn = document.querySelector('[data-testid="jukebox-play-pause"]')
        out.push({
          t: performance.now(),
          label: (btn?.textContent ?? '').trim(),
          playingNow: w.__38cPlayed.filter((el) => !el.paused && el.getAttribute('src') !== null).length,
          recorded: w.__38cPlayed.length,
        })
        await new Promise((r) => setTimeout(r, 25))
      }
      return out
    },
    { until: win.endsAt - 500 },
  )
  const status = await jukeboxLoadWindowStatus(page)
  console.log(
    `[38e 窗口] 采样 ${samples.length} 次，窗口 ${win.windowMs} ms，被拖住的读 ${status.held} 次；标签集合 ${JSON.stringify([...new Set(samples.map((x) => x.label))])}`,
  )
  expect(samples.length, '窗口里要采到足够多的样本，否则这次观测没有意义').toBeGreaterThanOrEqual(20)
  const wrongLabel = samples.filter((x) => x.label !== '播放')
  expect(
    wrongLabel,
    `加载窗口里没有任何元素在播，浮层不许显示「暂停」（38e 之前一直显示）；第一次出错的样本：${JSON.stringify(wrongLabel[0])}`,
  ).toEqual([])
  expect(samples.filter((x) => x.playingNow !== 0 || x.recorded !== playedBefore), '窗口里不应有任何新的 blob 元素开播').toEqual([])

  // 窗口结束、被拖住的读交还之后，新元素照常开播，标签才翻成「暂停」。
  const { held } = await waitForJukeboxLoadWindowEnd(page)
  expect(held, '窗口里至少拖住了点唱机的那一次读').toBeGreaterThanOrEqual(1)
  await expectNowPlaying(page, WINDOW_SETS[1].title, seq, clickedAt)
  expect(errors).toEqual([])
})

test('38e：点唱机换首的加载窗口里进入游玩——系统让位（App 的 jukebox.pause()）发生在放行时：过渡屏期间新元素照常在响，游玩期间它已暂停、从不与游玩曲目同时在响；回到选歌页后点唱机在选中谱面上重新开播', async ({
  page,
}) => {
  // 界面按钮在加载窗口里显示「播放」，驱动不到 `pause()`；真实入口只有 `App.svelte` 的系统让位：
  // 16b S3 改写前它在点「开始」时（`handleStart` 里的 `jukebox.pause()`），16b 裁定 R5 起挪到过渡屏放行时（`handleLoaderRelease`，官方 `PlayerLoader.OnSuspending`）。
  // 所以这里用它：点唱机换首 → 窗口里进入游玩 → 过渡屏停在放行之前（手动时钟）→ 放行。
  // 窗口放宽只在测试侧（`tests/helpers/jukeboxLoadWindow.ts`），产品代码不改。
  //
  // 16b S3 改写（38e）：
  //   原值：游玩期间新元素 `playCalls === 0`、`paused === true`、`playedRanges === 0`（点击时就让位，建好之后不许 play()）。
  //   新值：放行之前（过渡屏期间）新元素已经 `play()` 过、正在响（`playCalls ≥ 1 && !paused`）；游玩时刻 `paused === true`；
  //        整个过程里任何时刻在响的音轨数 ≤ 1，且该元素的暂停先于游玩曲目起播。
  //   理由：官方 `PlayerLoader` 期间音轨照常在播，让位发生在 `OnSuspending`（`PlayerLoader.cs:411-427`，裁定 R5）；不变量「游玩期间点唱机不响、
  //        不与游玩曲目叠音」没变，变的是它不再等价于「从没 play() 过」。`playCalls ≥ 1` 正是区分「让位在放行」与「让位在点击」的判据。
  //   拔线（`.tmp/16b3-m*-mut/` 副本）：`beginPlay` 里点击时就 `jukebox.pause()`（让位挪回点击）→ 「过渡屏期间新元素在响」红。
  test.setTimeout(120_000)
  await installLoaderClock(page) // 手动时钟：过渡屏停在放行之前，读数不靠碰运气
  await page.addInitScript(installTrackProbe)
  await page.addInitScript(installJukeboxAudioProbe)
  await page.addInitScript(installJukeboxLoadWindow)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importWindowSets(page)
  await useFlatCarousel(page) // 43o：见文件头，38e 例外
  const rows = page.getByTestId('beatmap-row')
  await expect(rows).toHaveCount(WINDOW_SETS.length)
  const rowOf = (title: string) => rows.filter({ hasText: title })

  // 前置：点唱机稳定在播第一份（探针里有一个元素真的在走）。
  await clickUnlessSelected(rowOf(WINDOW_SETS[0].title)) // 43m-a：导入时可能已自动选中第一份，再点它 = 开局
  const jukeboxToggle = page.getByTestId('toolbar-jukebox-toggle')
  await jukeboxToggle.click()
  const popover = page.getByTestId('jukebox-popover')
  await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停', { timeout: 10_000 })
  await expect
    .poll(async () => (await readJukeboxAudioProbe(page)).filter((e) => e.playCalls >= 1 && !e.paused).length, { timeout: 10_000 })
    .toBe(1)
  // 此前建过几个元素取决于导入时自动选中的行是不是被点的这一行（1 或 2 个，先前的会被释放），所以用相对计数。
  const elementsBefore = (await readJukeboxAudioProbe(page)).length

  // 进窗口：放宽 6 s，点「下一首」→ 点唱机去加载第二份（被拖住），选歌页的选中也跟到第二份。
  // 然后收起浮层，从**第一份那一行自己**的右键菜单点「开始」（菜单的 Play 走同一个 `start()`，官方 `SoloSongSelect.cs:63-95`）——
  // `start()` 读第一份的归档不被窗口拖住，于是游玩在点唱机的加载窗口里开始。
  // 147 改写：原值 `widenJukeboxLoadWindow(page, 6_000)`（窗口拦所有集合的读，靠「第一份的归档在选歌页单份缓存里，`start()` 不读库」）
  //   → 新值 `{ onlyTitle: 第二份 }`（窗口只拦第二份的读）。理由：124（36b20d87）起点唱机试听走 `loadPreviewArchive`，只解音频与这一份难度、
  //   不再填单份整归档缓存，`start()` 要读库，被同一个窗口拖到结束，游玩挂载时窗口已过（远端 15628be4 上 10/10 红，「已交还 3 次」）。
  //   要证明的事（游玩在点唱机加载乙的窗口里开始）不依赖缓存策略，只依赖乙被拖住、甲不被拖住。
  const win = await widenJukeboxLoadWindow(page, 6_000, { onlyTitle: WINDOW_SETS[1].title })
  await popover.getByTestId('jukebox-next').click()
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(WINDOW_SETS[1].title)
  await jukeboxToggle.click()
  await expect(popover).toBeHidden()
  await startRowViaMenu(page, rowOf(WINDOW_SETS[0].title))
  // 16b S3 改写：原值 `await expect(gameplay).toBeAttached()`（点开始即挂游玩屏）→ 新值：过渡屏要走满进场 650 ms 才挂游玩屏，
  // 手动时钟推到 700 ms 并等装配完成（过渡屏停在放行之前）。
  await advanceToAssembled(page)
  await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
  const atGameplay = await jukeboxLoadWindowStatus(page)
  console.log(`[38e 游玩] 游玩挂载时窗口还剩 ${Math.round(atGameplay.remainingMs)} ms（共 ${win.windowMs} ms），被拖住的读 ${atGameplay.held} 次、已交还 ${atGameplay.released} 次`)
  expect(
    atGameplay.held >= 1 && atGameplay.released === 0,
    '前置：进入游玩（App 的 jukebox.pause() 在挂载之前调用）时点唱机的加载必须还被拖在窗口里，否则这次观测测的不是加载窗口',
  ).toBe(true)
  // 16b S3 新增：过渡屏期间（装配已完成、放行之前）点唱机照常在响——选歌页的「开始」先选中甲，点唱机去播甲（新元素），让位要到放行才发生。
  await expect
    .poll(async () => (await readJukeboxAudioProbe(page)).slice(elementsBefore).filter((e) => e.src !== null && e.playCalls >= 1 && !e.paused).length, {
      message: '过渡屏期间（放行之前）点唱机的新元素已经在响（让位在放行时，不在点击时）',
      timeout: 10_000,
    })
    .toBe(1)
  await advanceToRelease(page)
  await waitForGameplayPlaying(page)
  await advanceLoaderClock(page, 1400) // 过渡屏退场 + Player 入场走完

  // 窗口结束、点唱机的加载完成、新元素建好之后：游玩还在进行，新元素不许在响。
  await waitForJukeboxLoadWindowEnd(page)
  await expect.poll(async () => (await readJukeboxAudioProbe(page)).length, { timeout: 10_000 }).toBe(elementsBefore + 1)
  const duringGameplay = await readJukeboxAudioProbe(page)
  const held = duringGameplay[elementsBefore]!
  console.log(`[38e 游玩] 窗口结束后点唱机的新元素：${JSON.stringify(held)}`)
  // 原值 `playCalls === 0` / `playedRanges === 0` → 新值 `playCalls >= 1`（过渡屏期间它响过）+ 下面的探针（游玩曲目起播之前它已暂停、从不同时在响）。理由见本用例头注释。
  expect(held.playCalls, '过渡屏期间点唱机照常在播：新元素在放行之前 play() 过').toBeGreaterThanOrEqual(1)
  expect(held.paused, '游玩期间点唱机已让位：新元素是暂停的').toBe(true)
  const trackProbe = await readTrackProbe(page)
  expect(trackProbe.max, `任何事件之后同时在响的音轨数的最大值（事件：${JSON.stringify(trackProbe.events.map((e) => [e.type, e.soundingAfter]))}）`).toBeLessThanOrEqual(1)
  const firstTrackStart = trackProbe.events.findIndex((e) => e.type === 'track-start')
  expect(firstTrackStart, '游玩曲目起播过').toBeGreaterThan(-1)
  expect(trackProbe.events.slice(0, firstTrackStart).some((e) => e.type === 'media-pause'), '游玩曲目起播之前点唱机已经暂停（让位在放行，先于起播）').toBe(true)
  expect(
    duringGameplay.slice(0, elementsBefore).filter((e) => e.src !== null),
    '换首之前的元素都已经释放（src 摘掉）',
  ).toEqual([])
  await expect(page.getByTestId('gameplay'), '游玩此刻仍在进行，上面的观测才是「游玩期间」').toBeVisible()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')

  // 退出游玩回到选歌页：系统让位不是用户暂停，点唱机应当重新开播，且官方 `ensurePlayingSelected()`
  // （`osu.Game/Screens/Select/SongSelect.cs:489-508`，读的是 `music.CurrentTrack`，即选中谱面的曲目）
  // 作用在**选中谱面**上——选中的是 甲（点的「开始」那一行），所以终态是
  // 当前曲目为 甲、标签「暂停」。两者都是最终一致量（先 `toHaveText` 带超时），不对回来之后 乙 的元素断言任何事：
  // `SongSelect.svelte` 的 `onMount` 在选中恢复前就调无参 `jukebox.ensurePlaying()`，会让 乙 的元素先响一瞬再换到
  // 甲，那是预先存在的缺陷（DEBTS D166 / 43s），**已在 43s 修复**（开始先选中；断言「回来后 乙 的元素 0 次 play()」在
  // `tests/43s-songselect-return-jukebox.spec.ts` 的 ①a / ①b）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await jukeboxToggle.click()
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(WINDOW_SETS[0].title, { timeout: 10_000 })
  await expect(popover.getByTestId('jukebox-play-pause')).toHaveText('暂停', { timeout: 10_000 })
  expect(errors).toEqual([])
})
