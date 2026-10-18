// 05b 号追加票 · 验收 7 后半句：「点唱机切到下一首后（主菜单曲名跑马灯）更新」。
//
// 2026-10-04 只读审计（`audit-05b`，DEBTS D46）发现这半句在测试与报告里都没有任何证据——实现方报告的
// 第 7 条写的是「背景」，`05b-menu-kiai-visualiser.spec.ts` 里唯一碰到 `menu-ticker` 的用例只断言了
// 「刷新后从曲库垫底起播时显示那一首」（前半句），没有任何用例在**切歌之后**再看一次跑马灯。
//
// 官方行为（`osu.Game/Screens/Menu/SongTicker.cs` @ pinned-b11b274d）：
//   `beatmap.BindValueChanged(_ => Scheduler.AddOnce(show), true)`——全局当前谱面每变一次就 `show()`
//   一次：把标题/艺术家换成新谱面的元数据，并重新 `FadeInFromZero(400).Delay(4000).Then().FadeOut(800)`。
// 本移植（`src/screens/menu/MainMenu.svelte` 的 `checkTicker()`）：订阅点唱机单例，`currentTrack.id`
// 变化时写 `tickerTitle`/`tickerArtist` 并重新挂 `is-visible`（4400 ms 后撤掉）。
//
// 本用例只走真实 UI：选歌页导入两份谱面集 → 工具栏「首页」回主菜单 → 打开工具栏点唱机浮层 →
// 点「下一首」。断言全部是**精确文本**（期望值来自本文件自己造的夹具元数据），不是「变了」：
//   ① 切歌前：跑马灯 = 点唱机当前曲目（X）的标题与艺术家（验收 7 前半句，顺带守住）；
//   ② 切歌后：点唱机浮层的当前曲目 = 另一首（Y）——区分「下一首没生效」与「跑马灯没跟上」两种红；
//   ③ 切歌后：跑马灯 = Y 的标题与 Y 的艺术家，且重新显现（`is-visible`）。
// 只有两首曲目时 `next()` 必落到另一首（与洗牌与否无关，推导见 `jukebox.ts` `#step()` 的重洗
// 换位分支与 `shell-toolbar-jukebox.spec.ts`「点唱机里点"下一首"换曲」那条用例的同一前提）。
//
// ③ 的「重新显现」为什么要先等跑马灯自己隐去：进主菜单那一刻跑马灯已经因为 X 显现、4400 ms 后才撤；
// 若不等它撤掉就切歌，`is-visible` 可能只是 X 那次还没过期——那条断言就会「怎么错都是绿」。
// 先断言它确实撤掉了，再切歌，`is-visible` 才只可能来自 Y 那一次 `show()`。
//
// 拔线证据（服务器槽位副本，不改本机源码）：`.tmp/05b-close/mut-marquee.sh`。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// C1（原因码见 phase1-design.md 5.3）：两份单难度谱面在默认结构下是两个集合面板，数量按 `beatmap-set` 数，
// 「点第一首」改点第一个集合面板（点集合面板 = 选推荐难度并展开，走的仍是 `selectRow()` → `jukebox.ensurePlaying()`）。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsz, toneWav } from './helpers/menu05b'

interface TickerFixture {
  readonly setId: number
  readonly title: string
  readonly artist: string
}

// 两份夹具的标题与艺术家**彼此不同、也互不包含**：任何「标题与艺术家串位」「只换了标题没换艺术家」
// 的实现都会在精确比对上红。纯 ASCII，避开 Title/TitleUnicode 取舍（两者写成同一个值）。
const FIXTURES: readonly [TickerFixture, TickerFixture] = [
  { setId: 850101, title: 'Ticker Fixture Alpha', artist: 'Alpha Artist 05b' },
  { setId: 850102, title: 'Ticker Fixture Beta', artist: 'Beta Artist 05b' },
]

/** `tests/helpers/menu05b.ts` 的 `buildMenuTestOsu()` 把 Artist 写死成 `05b-agent`——本用例要两首
 *  艺术家不同才能断言「艺术家也跟着换了」，所以就地搭一份同格式的最小 `.osu`（本仓惯例：每份 spec
 *  按需现搭夹具，见 `menu05b.ts` 头注释）。60 BPM、无 kiai，预览从 500 ms 起播。 */
function buildTickerOsu(f: TickerFixture): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 500
Mode: 0

[Metadata]
Title:${f.title}
TitleUnicode:${f.title}
Artist:${f.artist}
ArtistUnicode:${f.artist}
Creator:05b-agent
Version:Ticker
Tags:
BeatmapID:0
BeatmapSetID:${f.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,2,0,50,1,0

[HitObjects]
100,100,6000,5,0,0:0:0:0:
`
}

/** `MainMenu.svelte` `checkTicker()`：`setTimeout(() => tickerVisible = false, 400 + 4000)`（官方
 *  `FadeInFromZero(fade_duration / 2f).Delay(4000)`，`fade_duration = 800`）。等它撤掉的上限再多给
 *  2 s 余量——这一步只是前置条件，超时会以「前置条件不成立」红，而不是让后面的断言变弱。 */
const TICKER_SHOWN_MS = 400 + 4000
const IS_VISIBLE = /(^|\s)is-visible(\s|$)/

test('05b 验收 7 后半句：点唱机点「下一首」后，主菜单跑马灯换成新曲目的标题与艺术家并重新显现', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(
    FIXTURES.map((f) => ({
      name: `ticker-${f.setId}.osz`,
      mimeType: 'application/octet-stream',
      buffer: buildMenuTestOsz({ 'ticker.osu': buildTickerOsu(f) }, toneWav(8)),
    })),
  )
  const rows = page.getByTestId('beatmap-set')
  await expect(rows).toHaveCount(2, { timeout: 10000 })
  await rows.first().click() // `selectRow()` → `jukebox.ensurePlaying()`：让点唱机确有当前曲目
  // 43m-c（R3）：`ensurePlaying` 现在在防抖提交时才发生，离开选歌页会丢弃待决项；等落定，上面这条注释的前提才成立。
  await globalSettled(page)

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  const ticker = page.getByTestId('menu-ticker')
  const tickerTitle = ticker.locator('.mm-ticker-title')
  const tickerArtist = ticker.locator('.mm-ticker-artist')

  // 当前曲目以点唱机自己的视图为准（与跑马灯是两条独立的渲染路径，同订 `jukebox` 单例）。
  await page.getByTestId('toolbar-jukebox-toggle').click()
  const popover = page.getByTestId('jukebox-popover')
  await expect(popover).toBeVisible()
  const popoverTitle = popover.getByTestId('jukebox-current-title')
  await expect(popoverTitle).toHaveText(new RegExp(`^(${FIXTURES.map((f) => f.title).join('|')})$`))
  const currentTitle = (await popoverTitle.textContent())?.trim() ?? ''
  const current = FIXTURES.find((f) => f.title === currentTitle)
  expect(current, `点唱机当前曲目「${currentTitle}」不是本用例导入的两首之一`).toBeDefined()
  const next = FIXTURES.find((f) => f !== current)!

  // ① 切歌前：跑马灯显示当前曲目（验收 7 前半句）。
  await expect(tickerTitle).toHaveText(current!.title)
  await expect(tickerArtist).toHaveText(current!.artist)

  // 前置条件：进主菜单时那一次显现已经自然撤掉（理由见文件头）。
  await expect(ticker).not.toHaveClass(IS_VISIBLE, { timeout: TICKER_SHOWN_MS + 2000 })

  await popover.getByTestId('jukebox-next').click()

  // ② 点唱机确实换到了另一首（否则下面的红是「下一首没生效」，不是跑马灯的问题）。
  await expect(popoverTitle).toHaveText(next.title)

  // ③ 跑马灯跟上：精确等于另一首的标题与艺术家，并因这次换曲重新显现。
  await expect(tickerTitle).toHaveText(next.title)
  await expect(tickerArtist).toHaveText(next.artist)
  await expect(ticker).toHaveClass(IS_VISIBLE)

  expect(errors).toEqual([])
})
