// 43p（DEBTS D80）：选歌页排行榜的外观——官方 `BeatmapLeaderboardWedge` 的斜切滚动列表 + `BeatmapLeaderboardScore` 成绩卡。
//
// 本 spec 钉的是**版面性质**（几何、斜切、留白、动效数值、四档响应、状态机），不是「元素存在」。每条用例读计算样式或
// 包围盒，拿去和官方数字比（官方出处见 `src/scores/leaderboardCardLayout.ts` 头注释与
// `.scratch/rebuild/lane-reports-2026-10-01/43p-evidence/official-rules.md`）。语义（排序、过滤）的权威 spec 仍是
// `local-scores.spec.ts`、`43d-songselect-details.spec.ts`、`43i-songselect-mod-star-rating.spec.ts`，这里只在它们与外观相交处补断言。
//
// 夹具：ppy 自造的 MIT 谱面 `src/difficulty/osu/fixtures/diffcalc-test.osu`（只补打包要的 `AudioFilename` 与 `[Metadata]`）。
// 成绩直接写进 IndexedDB（形状与 `src/scores/scoreStore.ts` 一致，做法同 `43i` spec 的 `seedModScores`）。
//
// 官方数字（u = 选歌页单位 = 页面上的 `--ss-u`）：
//   卡高 50、卡间距 4、列表上内边距 5 / 左 80 / 下 = 3 × 卡高 = 150、圆角 10、斜切 0.2、
//   进场：首张延迟 200 ms，每张 +30 ms，时长 300 ms，起点 x = −20、OutQuint；
//   四档：宽 ≥ 525 Full、≥ 485 Regular、≥ 410 Compact、其余 Minimal；Compact 统计块竖排并缩到 0.8。
//
// 返工轮（2026-10-14 裁定）新增：列表填满宿主剩余高度（左列不再溢出）、底部渐隐、离场动画、命中区外扩、名次缩写、
// COMBO 满连击（osu! 与带长条的 mania）、准确率向下取整（卡片 + 结算页 + 游玩 HUD）、标签头一行三控件的顺序与宽度。
// 数字出处同上：`official-rules.md` 的 A6 / A9 / A11 / C5 / C12 / C13 / C22 与 G 节。

// 38h：清通知的循环改点 `dismissibleButtons(page)`。进行中的进度卡现在也有关闭钮（点它是取消导入）；原来进行中的卡没有关闭钮，循环从不碰它，改后语义不变（只点已结束与非进度的卡）。
import { selectOption } from './helpers/dropdown'
import { dismissibleButtons } from './helpers/toast38b'
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { OsuRuleset } from '../src/modes/osu/OsuRuleset.ts'
import { affectsCombo } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.use({ viewport: { width: 1280, height: 720 } })

const VERSION = 'diffcalc-test'
const TITLE = '43p leaderboard look'

/** ppy 自造的 MIT 夹具，只补打包要的 `AudioFilename` 与 `[Metadata]`。 */
function fixtureOsuText(setId = 990100): string {
  const path = fileURLToPath(new URL('../src/difficulty/osu/fixtures/diffcalc-test.osu', import.meta.url))
  let text = readFileSync(path, 'utf8')
  text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  text = text.replace(/\[Difficulty\]/, `[Metadata]\nTitleUnicode:${TITLE}\nTitle:${TITLE}\nArtistUnicode:ppy (diffcalc-test)\nArtist:ppy (diffcalc-test)\nCreator:43p\nVersion:${VERSION}\nTags:\nBeatmapID:0\nBeatmapSetID:${setId}\n\n[Difficulty]`)
  if (!text.includes('[Metadata]') || !text.includes('AudioFilename: audio.wav')) throw new Error('夹具结构变了，补不上 AudioFilename / [Metadata]')
  return text
}

/** 4000 字节静音 WAV：只是让导入有一条音频。 */
function silentWav(): Uint8Array {
  const wav = Buffer.alloc(44 + 4000, 0)
  wav.write('RIFF', 0, 'ascii')
  wav.writeUInt32LE(36 + 4000, 4)
  wav.write('WAVE', 8, 'ascii')
  wav.write('fmt ', 12, 'ascii')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'ascii')
  wav.writeUInt32LE(4000, 40)
  return new Uint8Array(wav)
}

function buildOsz(setId = 990100): Buffer {
  return Buffer.from(zipSync({ '43p.osu': new TextEncoder().encode(fixtureOsuText(setId)), 'audio.wav': silentWav() }))
}

/**
 * 带长条的 mania 夹具：3 个单击 + 2 个长条。官方 `GetMaximumAchievableCombo()`（`ScoreInfoExtensions.cs:69`）是满分模拟里
 * `AffectsCombo` 的判定数之和：长条头、尾各一次 ⇒ 3 + 2 × 2 = **7**（这个数是手算的，不是调产品函数得来的）。
 * 官方 `ManiaDifficultyCalculator.cs:52,58-63` 的 `MaxCombo` 对同一份谱面是 3 + (1 + 13) + (1 + 1) = **19**——那是另一个量。
 */
const MANIA_FIXTURE_TEXT = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:43p mania
TitleUnicode:43p mania
Artist:43p
ArtistUnicode:43p
Creator:43p
Version:holds
Tags:
BeatmapID:0
BeatmapSetID:990200

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
64,192,1000,1,0,0:0:0:0:
192,192,1000,128,0,2350:0:0:0:0:
320,192,1500,1,0,0:0:0:0:
448,192,2000,128,0,2150:0:0:0:0:
64,192,3000,1,0,0:0:0:0:
`
const MANIA_ACHIEVABLE_COMBO = 3 + 2 * 2
const MANIA_DIFFICULTY_ATTRIBUTE_COMBO = 3 + (1 + 13) + (1 + 1)

/** 4 秒 440 Hz 正弦：游玩要一条 ≥ 1 s 的主音轨（trackTime 的判据），导入夹具用的 0.25 s 静音不够。 */
function playableWav(): Uint8Array {
  const dataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  return Uint8Array.from(Buffer.from(dataUri.slice('data:audio/wav;base64,'.length), 'base64'))
}

function buildManiaOsz(): Buffer {
  return Buffer.from(zipSync({ '43p-mania.osu': new TextEncoder().encode(MANIA_FIXTURE_TEXT), 'audio.wav': silentWav() }))
}

/** osu! 夹具的满分连击：用真实 ruleset 的满分模拟（与产品的 `achievableMaxCombo` 不是同一条代码路径）。 */
function osuAchievableCombo(): number {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(fixtureOsuText(), { onWarning: () => {} }))
  let combo = 0
  for (const [result, count] of ruleset.getScoreState().maximumResultCounts) if (affectsCombo(result)) combo += count
  return combo
}

async function importFixture(page: Page, osz: Buffer = buildOsz()): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: '43p.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect
    .poll(async () => Number(((await page.getByTestId('search-match-count').textContent()) ?? '').replace(/[^0-9]/g, '')), { timeout: 20_000 })
    .toBe(1)
}

interface SeedScore {
  id: string
  totalScore: number
  accuracy: number
  highestCombo: number
  /** `ScoreRank`：D 0 / C 1 / B 2 / A 3 / S 4 / SH 5 / X 6 / XH 7。 */
  rank: number
  mods: string[]
  playedAt: number
}

/** 把成绩写进 IndexedDB，全部挂在库里第一份难度上（同 `beatmapMd5`、同模式）。 */
async function seedScores(page: Page, scores: SeedScore[]): Promise<void> {
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            resolve(sets[0]?.sets[0] ?? null)
          }
        }
        request.onerror = () => resolve(null)
      }),
  )
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, scores }) => {
      const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 1)
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      for (const score of scores) {
        const record = {
          beatmapMd5: meta.beatmapMd5,
          mode: meta.mode,
          title: meta.title,
          artist: meta.artist,
          version: meta.version,
          ...score,
        }
        await put(recordsDb, 'records', record.id, record)
        await put(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: record.mods, frames: [] })
      }
      recordsDb.close()
      replaysDb.close()
    },
    { meta, scores },
  )
}

/** 进选歌页、导入夹具、写成绩、刷新、选中难度、打开排行榜标签。 */
async function openRanking(page: Page, scores: SeedScore[], osz?: Buffer): Promise<void> {
  await gotoSongSelect(page)
  await importFixture(page, osz)
  if (scores.length > 0) await seedScores(page, scores)
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：刷新后唯一的一行已被恢复为选中，再点它 = 开局
  await expect(page.getByTestId('ranking-tab')).toBeVisible()
  // 导入留下的通知托盘会盖住右上角，与本 spec 无关，但会拦截后面对排序下拉等的点击。
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
  await page.getByTestId('ranking-tab').click()
}

/** 等所有 `lb-*` 进场/占位动画落定（无限循环的 `lb-spin` 不算）。Svelte 会给 `@keyframes` 名字加 `svelte-<hash>-` 前缀，所以按后缀匹配。 */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          !(animation instanceof CSSAnimation) ||
          !/(^|-)lb-/.test(animation.animationName) ||
          animation.animationName.endsWith('lb-spin') ||
          animation.playState === 'finished',
      ),
  )
}

const NOW = Date.now()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function scoreAt(index: number, patch: Partial<SeedScore> = {}): SeedScore {
  return {
    id: `p-${String(index).padStart(2, '0')}`,
    totalScore: 1_000_000 - index * 13_337,
    accuracy: 0.99 - index * 0.004,
    highestCombo: 1200 - index * 17,
    rank: 3,
    mods: [],
    playedAt: NOW - (index + 1) * DAY,
    ...patch,
  }
}

interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

async function readWedge(page: Page): Promise<{
  u: number
  wedge: Rect
  list: Rect
  cards: Rect[]
  shearC: number
  padding: { top: number; left: number; bottom: number }
  radius: number
  listScroll: { scrollTop: number; scrollHeight: number; clientHeight: number; offsetWidth: number; clientWidth: number }
  mode: string | undefined
}> {
  return page.evaluate(() => {
    const wedge = document.querySelector<HTMLElement>('[data-testid="score-wedge"]')!
    const list = document.querySelector<HTMLElement>('[data-testid="score-list"]')!
    const scores = list.querySelector<HTMLElement>('.lb-scores')!
    const u = Number.parseFloat(getComputedStyle(wedge).getPropertyValue('--ss-u'))
    const rect = (el: Element): Rect => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const matrix = new DOMMatrix(getComputedStyle(list).transform)
    const padding = getComputedStyle(scores)
    const firstCard = document.querySelector<HTMLElement>('[data-testid="score-row"]')!
    return {
      u,
      wedge: rect(wedge),
      list: rect(list),
      cards: [...document.querySelectorAll('[data-testid="score-row"]')].map(rect),
      shearC: matrix.c,
      padding: { top: Number.parseFloat(padding.paddingTop), left: Number.parseFloat(padding.paddingLeft), bottom: Number.parseFloat(padding.paddingBottom) },
      radius: Number.parseFloat(getComputedStyle(firstCard).borderTopLeftRadius),
      listScroll: { scrollTop: list.scrollTop, scrollHeight: list.scrollHeight, clientHeight: list.clientHeight, offsetWidth: list.offsetWidth, clientWidth: list.clientWidth },
      mode: wedge.dataset.mode,
    }
  })
}

const near = (actual: number, expected: number, tolerance: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual}，期望 ${expected} ± ${tolerance}`).toBeLessThanOrEqual(tolerance)
}

/** 列表容器上的纵向遮罩，解析成「顶部渐隐 / 底部渐隐」两层（长度单位换成 u）。无遮罩时两层都是 null。 */
interface MaskReading {
  raw: string
  /** 顶部：从透明渐隐到不透明的长度（u）。 */
  topFadeU: number | null
  /** 底部：最后一段渐隐的长度（u）与终点不透明度。 */
  bottomFadeU: number | null
  bottomEdgeAlpha: number | null
}

async function readMask(page: Page): Promise<MaskReading> {
  const { raw, u } = await page.getByTestId('score-list').evaluate((el) => ({
    raw: getComputedStyle(el).maskImage,
    u: Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="score-wedge"]')!).getPropertyValue('--ss-u')),
  }))
  // Chrome 把 `transparent` 序列化成 `rgba(0, 0, 0, 0)`；`calc(100% - Npx)` 保持 calc 形式。
  const top = /rgba\(0, 0, 0, 0\) 0px, rgb\(0, 0, 0\) ([\d.]+)px/.exec(raw)
  const bottom = /calc\(100% - ([\d.]+)px\), rgba\(0, 0, 0, ([\d.]+)\) 100%/.exec(raw)
  return {
    raw,
    topFadeU: top ? Number(top[1]) / u : null,
    bottomFadeU: bottom ? Number(bottom[1]) / u : null,
    bottomEdgeAlpha: bottom ? Number(bottom[2]) : null,
  }
}

/** 左列：滚动溢出（scrollHeight − clientHeight）与它内容区的下沿（扣掉下内边距）。 */
async function readColumn(page: Page): Promise<{ overflowPx: number; contentBottom: number; listBottom: number; listClientHeight: number; listScrollHeight: number; u: number }> {
  return page.evaluate(() => {
    const col = document.querySelector<HTMLElement>('[data-testid="song-select-left"]')!
    const list = document.querySelector<HTMLElement>('[data-testid="score-list"]')!
    const wedge = document.querySelector<HTMLElement>('[data-testid="score-wedge"]')!
    const style = getComputedStyle(col)
    return {
      overflowPx: col.scrollHeight - col.clientHeight,
      contentBottom: col.getBoundingClientRect().bottom - Number.parseFloat(style.paddingBottom),
      listBottom: list.getBoundingClientRect().bottom,
      listClientHeight: list.clientHeight,
      listScrollHeight: list.scrollHeight,
      u: Number.parseFloat(getComputedStyle(wedge).getPropertyValue('--ss-u')),
    }
  })
}

test('斜切列表与成绩卡的几何 = 官方数字：卡高 50 / 间距 4 / 圆角 10 / 上 5 左 80 下 150 / 斜切 0.2，逐张左移 0.2 × 54', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, Array.from({ length: 8 }, (_, i) => scoreAt(i, { rank: i % 5 })))
  await expect(page.getByTestId('score-row')).toHaveCount(8)
  await settle(page)
  const g = await readWedge(page)

  // 列表本身斜切（`BeatmapLeaderboardWedge.cs:116`，因子 0.2）：矩阵 c 项 = −0.2（`x' = x − 0.2y`，DrawInfo.cs:46-49）。
  near(g.shearC, -0.2, 1e-6, '列表斜切因子')
  // 内边距（`:121-129`）。
  near(g.padding.top / g.u, 5, 0.05, '上内边距')
  near(g.padding.left / g.u, 80, 0.05, '左内边距')
  near(g.padding.bottom / g.u, 150, 0.05, '下内边距 = 3 × 卡高')
  // 卡片（`BeatmapLeaderboardScore.cs:46,91`）：高 50、圆角 10。
  near(g.radius / g.u, 10, 0.05, '卡圆角')
  for (const [index, card] of g.cards.entries()) near(card.height / g.u, 50, 0.1, `第 ${index} 张卡高`)
  // 相邻卡：顶边差 = 50 + 4（`:44,327`）；斜切 ⇒ 包围盒左沿逐张左移 0.2 × 54。
  for (let index = 1; index < g.cards.length; index++) {
    near((g.cards[index]!.top - g.cards[index - 1]!.top) / g.u, 54, 0.1, `第 ${index} 张与上一张的顶边差`)
    near((g.cards[index]!.left - g.cards[index - 1]!.left) / g.u, -0.2 * 54, 0.1, `第 ${index} 张包围盒左沿的位移`)
  }
  expect(errors).toEqual([])
})

test('列表自己滚动且不画滚动条；底部留 3 张卡高，最后一张卡完整可见；斜切后的左沿不被裁；滚动后顶部渐隐', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, Array.from({ length: 20 }, (_, i) => scoreAt(i)))
  await expect(page.getByTestId('score-row')).toHaveCount(20)
  await settle(page)
  const top = await readWedge(page)

  // 内容高于列表 ⇒ 自己滚动。
  // 原值 → 新值（43p 返工）：「列表高度上限 400 单位」→「列表填满宿主剩余高度，盒底不越过左列内容区下沿，左列不因它长出滚动」。
  // 理由：官方楔形是 `RelativeSizeAxes.Both`（Wedge `:105,114`），宿主高度 = 左列高 − 标题楔形 − 4（`SongSelect.cs:407`）；
  // 400u 上限让成绩一多整块比视口高 38 / 35 / 20 px（1280×720 / 1024×768 / 1920×1080，`colheight-final.json`）。
  expect(top.listScroll.scrollHeight).toBeGreaterThan(top.listScroll.clientHeight)
  const column = await readColumn(page)
  expect(column.listBottom, '列表盒底不应越过左列内容区下沿').toBeLessThanOrEqual(column.contentBottom + 0.5)
  expect(column.overflowPx, '左列自己不应出现纵向滚动').toBeLessThanOrEqual(1)
  // `ScrollbarVisible = false`（`:115`）：不画滚动条。无头 Chromium 本身带 `--hide-scrollbars`，量不出槽宽，所以直接读计算样式。
  const scrollbarWidth = await page.getByTestId('score-list').evaluate((el) => getComputedStyle(el).scrollbarWidth)
  expect(scrollbarWidth).toBe('none')
  // 滚动量为 0：顶部不渐隐（官方 `fadeTop` 取决于滚动量，`:462-464`），但列表装不下，最后一张卡的下沿越过视口下沿 ⇒ 底部渐隐已在
  // （`:471` `requireBottomFade = bottomY >= fadeBottom`）。
  // 原值 → 新值：「`scrollTop = 0` 时 `mask-image: none`」→「只有底部那一层」。理由：N2（底部渐隐）上线后，长列表在顶端就有一张卡被视口下沿截断。
  const mask0 = await readMask(page)
  expect(mask0.topFadeU, '滚动量为 0 时没有顶部渐隐').toBeNull()
  expect(mask0.bottomFadeU, '长列表在顶端就有底部渐隐').not.toBeNull()
  // scrollTop = 0 时第 1 张卡的左下角落在容器左沿之内（80 的内边距就是为抵消斜切）。
  expect(top.cards[0]!.left, '第 1 张卡的包围盒左沿不应越过楔形左沿').toBeGreaterThanOrEqual(top.wedge.left - 0.5)

  await page.getByTestId('score-list').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => page.getByTestId('score-list').evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
  // 滚动过之后顶部一格渐隐（官方 `UpdateAfterChildren`，`:455-503`；这里是静态近似的遮罩）。
  await expect.poll(() => page.getByTestId('score-list').evaluate((el) => getComputedStyle(el).maskImage)).toContain('linear-gradient')
  // 滚到底、最后一张卡完整进入视口 ⇒ 底部渐隐撤掉，只剩顶部那一层。
  await expect.poll(async () => (await readMask(page)).bottomFadeU).toBeNull()
  expect((await readMask(page)).topFadeU, '滚到底后顶部渐隐在').not.toBeNull()
  const bottom = await readWedge(page)
  const last = bottom.cards[bottom.cards.length - 1]!
  // 最后一张卡在视口内，且它下面还有 150 单位的留白。
  expect(last.bottom).toBeLessThanOrEqual(bottom.list.bottom + 0.5)
  // 容差 1.5 单位：`scrollHeight` / `scrollTop` 是取整的整数像素，最多让末端差出一个像素。
  near((bottom.list.bottom - last.bottom) / bottom.u, 150, 1.5, '最后一张卡下方的留白 = 3 × 卡高')
  expect(last.left, '最后一张卡的包围盒左沿不应越过楔形左沿').toBeGreaterThanOrEqual(bottom.wedge.left - 0.5)
  expect(last.right, '最后一张卡的右沿不应被列表裁掉').toBeLessThanOrEqual(bottom.list.right + 0.5)
  expect(errors).toEqual([])
})

test('卡片字段：名次 #N（列表位置）、相对日期、COMBO、ACCURACY（满分点亮）、评级字母、总分、mods；悬停提示带绝对日期', async ({ page }) => {
  const errors = collectPageErrors(page)
  const now = Date.now()
  const scores: SeedScore[] = [
    // playedAt 取桶中间值（第一条只离 now 5 秒，到渲染时仍 < 30 秒），测试期间标签不会跨档。
    { id: 'f-1', totalScore: 1_000_000, accuracy: 1, highestCombo: 1200, rank: 6, mods: [], playedAt: now - 5_000 },
    { id: 'f-2', totalScore: 987_654, accuracy: 0.9876, highestCombo: 1180, rank: 5, mods: ['HD'], playedAt: now - 5.5 * MIN },
    { id: 'f-3', totalScore: 943_210, accuracy: 0.9612, highestCombo: 903, rank: 4, mods: ['HR', 'DT'], playedAt: now - 3.5 * HOUR },
    { id: 'f-4', totalScore: 876_543, accuracy: 0.9301, highestCombo: 701, rank: 3, mods: ['DT'], playedAt: now - 2.5 * DAY },
  ]
  await openRanking(page, scores)
  await expect(page.getByTestId('score-row')).toHaveCount(4)
  await settle(page)
  const cards = page.getByTestId('score-row')

  const expected = [
    { pos: '#1', date: '刚刚', combo: '1200x', acc: '100.00%', rank: 'SS', total: '1,000,000', mods: [] as string[] },
    { pos: '#2', date: '5 分钟前', combo: '1180x', acc: '98.76%', rank: 'S', total: '987,654', mods: ['HD'] },
    { pos: '#3', date: '3 小时前', combo: '903x', acc: '96.12%', rank: 'S', total: '943,210', mods: ['HR', 'DT'] },
    { pos: '#4', date: '2 天前', combo: '701x', acc: '93.01%', rank: 'A', total: '876,543', mods: ['DT'] },
  ]
  for (const [index, want] of expected.entries()) {
    const card = cards.nth(index)
    await expect(card.getByTestId('score-position'), `卡 ${index} 名次`).toHaveText(want.pos)
    await expect(card.getByTestId('score-date'), `卡 ${index} 相对日期`).toHaveText(want.date)
    await expect(card.getByTestId('score-combo'), `卡 ${index} COMBO`).toHaveText(want.combo)
    await expect(card.getByTestId('score-accuracy'), `卡 ${index} ACCURACY`).toHaveText(want.acc)
    await expect(card.getByTestId('score-rank'), `卡 ${index} 评级`).toHaveText(want.rank)
    await expect(card.getByTestId('score-total'), `卡 ${index} 总分`).toHaveText(want.total)
    expect(await card.getByTestId('score-mod').allTextContents(), `卡 ${index} mods`).toEqual(want.mods)
  }

  // 满分（`Score.Accuracy == 1`，`BeatmapLeaderboardScore.cs:329-330,703`）才点亮：绿色通道占优；其余是浅色文字。
  const channels = await page.evaluate(() => {
    const read = (el: Element): number[] => (getComputedStyle(el).color.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number)
    const values = [...document.querySelectorAll('[data-testid="score-accuracy"]')].map(read)
    return values
  })
  const [perfect, other] = [channels[0]!, channels[1]!]
  expect(perfect[1]!, '满分的 ACCURACY 应偏绿').toBeGreaterThan(perfect[0]! + 30)
  expect(perfect[1]!).toBeGreaterThan(perfect[2]! + 60)
  expect(Math.abs(other[0]! - other[1]!), '非满分是中性浅色').toBeLessThan(30)

  // 绝对日期放在悬停提示（官方 `BeatmapLeaderboardScore.Tooltip.cs:229-230`）：本站落在 `title`，24 小时制、本机时区。
  const title = await cards.nth(1).getAttribute('title')
  const d = new Date(scores[1]!.playedAt)
  const pad = (n: number): string => String(n).padStart(2, '0')
  expect(title).toBe(`${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())} · 点击查看这条成绩的详情`)
  expect(errors).toEqual([])
})

test('进场动效：每张 300 ms OutQuint 淡入 + 从 x = −20 单位滑入，首张延迟 200 ms、逐张 +30 ms；换排序重放', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 6 条成绩，日期与分数的顺序相反（便于排序切换有可见效果）。
  await openRanking(
    page,
    Array.from({ length: 6 }, (_, i) => scoreAt(i, { totalScore: 900_000 - i * 50_000, playedAt: NOW - (6 - i) * DAY })),
  )

  // 进场动画只活 200 + 30·n + 300 ms：点开标签后立刻读；读不到（机器太慢）就切走再切回重试。
  type Entrance = { delay: number; duration: number; easing: string; fill: string; fromTranslate: string; u: number }
  const read = (): Promise<Entrance[]> =>
    page.evaluate(() => {
      const u = Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="score-wedge"]')!).getPropertyValue('--ss-u'))
      return [...document.querySelectorAll('[data-testid="score-row"]')].map((row) => {
        const animation = row.getAnimations().find((a) => a instanceof CSSAnimation && a.animationName.endsWith('lb-card-in'))
        if (!animation) return { delay: -1, duration: -1, easing: '', fill: '', fromTranslate: '', u }
        const timing = animation.effect!.getTiming()
        const keyframes = (animation.effect as KeyframeEffect).getKeyframes()
        return {
          delay: Number(timing.delay),
          duration: Number(timing.duration),
          // CSS 动画的缓动是挂在关键帧上的（效果自身的 easing 恒为 linear）。
          easing: String((keyframes[0] as Keyframe).easing),
          fill: String(timing.fill),
          fromTranslate: String((keyframes[0] as Keyframe & { translate?: string }).translate ?? ''),
          u,
        }
      })
    })
  let entrances: Entrance[] = []
  for (let attempt = 0; attempt < 4; attempt++) {
    entrances = await read()
    if (entrances.length === 6 && entrances.every((e) => e.delay >= 0)) break
    await page.getByTestId('details-tab').click()
    await page.getByTestId('ranking-tab').click()
    await page.getByTestId('score-row').first().waitFor({ state: 'attached' })
  }
  expect(entrances.length).toBe(6)
  for (const [index, e] of entrances.entries()) {
    expect(e.delay, `第 ${index} 张的延迟`).toBeCloseTo(200 + 30 * index, 3)
    expect(e.duration, `第 ${index} 张的时长`).toBe(300)
    expect(e.fill, '只在延迟期保持起点（不用 forwards，卡片自己的样式才不被终点值盖掉）').toBe('backwards')
    // OutQuint 在本仓是 `--ease-out-quint`（`design/_tokens.css`：cubic-bezier(0.23, 1, 0.32, 1)）。
    expect(e.easing).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
    const px = Number.parseFloat(e.fromTranslate)
    near(px / e.u, -20, 0.1, `第 ${index} 张的起点 x（单位）`)
  }

  // 换排序 ⇒ 官方整张列表清掉再进场（`RefetchScores` → `SetScores`）：所有卡重新起一遍进场动画。
  await settle(page)
  const before = await page.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSAnimation && a.animationName.endsWith('lb-card-in')).length)
  expect(before).toBe(0)
  await selectOption(page.getByTestId('score-sort'), 'date')
  const replayed = await page.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSAnimation && a.animationName.endsWith('lb-card-in')).length)
  expect(replayed, '换排序后每张卡都重新起进场动画').toBe(6)
  expect(errors).toEqual([])
})

test('四档宽度响应：按卡片自身宽度分 Full / Compact / Minimal；Compact 统计块竖排并缩到 0.8 且落在卡内，Minimal 不占位', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, Array.from({ length: 4 }, (_, i) => scoreAt(i, { mods: i === 1 ? ['HD'] : [] })))
  await expect(page.getByTestId('score-row')).toHaveCount(4)

  const probe = (): Promise<{
    mode: string | undefined
    cardWidthU: number
    stats: { display: string; direction: string; scale: string; topGap: number | null; bottomGap: number | null }
  }> =>
    page.evaluate(() => {
      const wedge = document.querySelector<HTMLElement>('[data-testid="score-wedge"]')!
      const u = Number.parseFloat(getComputedStyle(wedge).getPropertyValue('--ss-u'))
      const card = document.querySelector<HTMLElement>('[data-testid="score-row"]')!
      const stats = card.querySelector<HTMLElement>('.lb-stats')!
      const style = getComputedStyle(stats)
      const statsRect = stats.getBoundingClientRect()
      const cardRect = card.getBoundingClientRect()
      return {
        mode: wedge.dataset.mode,
        cardWidthU: card.offsetWidth / u,
        stats: {
          display: style.display,
          direction: style.flexDirection,
          scale: style.scale,
          topGap: statsRect.height === 0 ? null : statsRect.top - cardRect.top,
          bottomGap: statsRect.height === 0 ? null : cardRect.bottom - statsRect.bottom,
        },
      }
    })

  // 官方 `getCurrentDisplayMode`（`BeatmapLeaderboardScore.cs:596-608`）：常数相加的结果是 525 / 485 / 410。
  const officialMode = (widthU: number): string => (widthU >= 120 + 165 + 200 + 40 ? 'full' : widthU >= 120 + 165 + 200 ? 'regular' : widthU >= 120 + 90 + 200 ? 'compact' : 'minimal')

  await settle(page)
  await expect.poll(async () => (await probe()).mode).toBe('full')
  let p = await probe()
  expect(officialMode(p.cardWidthU), `1280×720 卡宽 ${p.cardWidthU.toFixed(1)}u`).toBe('full')
  expect(p.stats.display).toBe('flex')
  expect(p.stats.direction).toBe('row')
  expect(p.stats.scale).toBe('none')

  await page.setViewportSize({ width: 1024, height: 768 })
  await expect.poll(async () => (await probe()).mode, { timeout: 10_000 }).toBe('compact')
  p = await probe()
  expect(officialMode(p.cardWidthU), `1024×768 卡宽 ${p.cardWidthU.toFixed(1)}u`).toBe('compact')
  expect(p.stats.direction).toBe('column')
  expect(Number(p.stats.scale)).toBeCloseTo(0.8, 5)
  expect(p.stats.topGap, 'Compact 统计块不能顶出卡片上沿').toBeGreaterThanOrEqual(0)
  expect(p.stats.bottomGap, 'Compact 统计块不能压出卡片下沿').toBeGreaterThanOrEqual(0)

  await page.setViewportSize({ width: 1024, height: 1024 })
  await expect.poll(async () => (await probe()).mode, { timeout: 10_000 }).toBe('minimal')
  p = await probe()
  expect(officialMode(p.cardWidthU), `1024×1024 卡宽 ${p.cardWidthU.toFixed(1)}u`).toBe('minimal')
  expect(p.stats.display, 'Minimal 不显示统计块，也不占宽度').toBe('none')
  expect(errors).toEqual([])
})

test('空状态：没有成绩时出占位（图标 + 文字，居中），不出列表；占位以 0.8 → 1 缩放 900 ms、淡入 300 ms', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, [])
  await page.getByTestId('score-empty').waitFor({ state: 'attached' })

  const read = async (): Promise<{ names: string[]; durations: number[]; scaleFrom: string; fontPx: number; u: number; centred: boolean }> =>
    page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="score-empty"]')!
      const wedge = document.querySelector<HTMLElement>('[data-testid="score-wedge"]')!
      const animations = el.getAnimations().filter((a): a is CSSAnimation => a instanceof CSSAnimation)
      const scale = animations.find((a) => a.animationName.endsWith('lb-placeholder-scale'))
      const line = el.querySelector<HTMLElement>('.lb-empty-line')!
      const lineRect = line.getBoundingClientRect()
      const elRect = el.getBoundingClientRect()
      return {
        names: animations.map((a) => a.animationName),
        durations: animations.map((a) => Number(a.effect!.getTiming().duration)),
        scaleFrom: scale ? String((scale.effect as KeyframeEffect).getKeyframes()[0]!.scale ?? '') : '',
        fontPx: Number.parseFloat(getComputedStyle(line).fontSize),
        u: Number.parseFloat(getComputedStyle(wedge).getPropertyValue('--ss-u')),
        centred: Math.abs(lineRect.left + lineRect.width / 2 - (elRect.left + elRect.width / 2)) < 2,
      }
    })
  let info = await read()
  // 占位动画只活 300 / 900 ms：读不全（机器太慢）就切走再切回重放，再马上读。
  for (let attempt = 0; attempt < 4 && info.names.length < 2; attempt++) {
    await page.getByTestId('details-tab').click()
    await page.getByTestId('ranking-tab').click()
    await page.getByTestId('score-empty').waitFor({ state: 'attached' })
    info = await read()
  }
  expect(info.names.some((n) => n.endsWith('lb-placeholder-fade'))).toBe(true)
  expect(info.names.some((n) => n.endsWith('lb-placeholder-scale'))).toBe(true)
  expect([...info.durations].sort((a, b) => a - b)).toEqual([300, 900])
  expect(Number(info.scaleFrom)).toBeCloseTo(0.8, 5)
  near(info.fontPx / info.u, 22, 0.1, '占位文字 22 号（Placeholder.TEXT_SIZE）')
  expect(info.centred, '占位的图标 + 文字整体水平居中').toBe(true)
  // 垂直居中在整个楔形里（楔形铺满宿主剩余高度，占位不再贴在顶部那一条 160u 里）。
  const vertical = await page.evaluate(() => {
    const empty = document.querySelector<HTMLElement>('[data-testid="score-empty"]')!
    const wedge = document.querySelector<HTMLElement>('[data-testid="score-wedge"]')!
    const line = empty.querySelector<HTMLElement>('.lb-empty-line')!.getBoundingClientRect()
    const caption = empty.querySelector<HTMLElement>('.lb-empty-caption')!.getBoundingClientRect()
    const w = wedge.getBoundingClientRect()
    return { blockMid: (line.top + caption.bottom) / 2, areaMid: (w.top + w.bottom) / 2, areaHeight: w.height }
  })
  near(vertical.blockMid, vertical.areaMid, 3, '占位块垂直中心 vs 楔形垂直中心')
  expect(vertical.areaHeight, '楔形铺满宿主剩余高度').toBeGreaterThan(info.u * 200)

  await expect(page.getByTestId('score-empty')).toBeVisible()
  await expect(page.getByTestId('score-empty')).toContainText('还没有本机成绩')
  await expect(page.getByTestId('score-row')).toHaveCount(0)
  await expect(page.getByTestId('score-list')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('读取中：成绩读完之前既不出列表也不出「没有成绩」；250 ms 之后才出读取指示；读完后进卡片、指示消失', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 第一步：正常导入并写成绩。
  await gotoSongSelect(page)
  await importFixture(page)
  await seedScores(page, Array.from({ length: 3 }, (_, i) => scoreAt(i)))
  // 第二步：刷新时把本机成绩库 `records` 的 `getAll` 卡住，直到页面里调 `__owReleaseScores()`——这样「读取中」可以被稳定地停在那里看。
  await page.evaluate(() => localStorage.setItem('ow-gate-scores', '1'))
  await page.addInitScript(() => {
    if (localStorage.getItem('ow-gate-scores') !== '1') return
    const waiters: Array<() => void> = []
    let released = false
    ;(window as unknown as { __owReleaseScores: () => void }).__owReleaseScores = () => {
      released = true
      waiters.splice(0).forEach((fire) => fire())
    }
    // 页内时间戳：读取区与读取指示各自「第一次出现在 DOM 里」的 performance.now()。250 ms 的判据用这两个时间之差，
    // 不依赖 Playwright 往返有多快（往返延迟随机器负载变，曾让「出现得太早」的变异也过得去）。
    const marks = { retrieving: -1, loading: -1 }
    ;(window as unknown as { __owMarks: typeof marks }).__owMarks = marks
    const scan = (): void => {
      const t = performance.now()
      if (marks.retrieving < 0 && document.querySelector('[data-testid="score-retrieving"]')) marks.retrieving = t
      if (marks.loading < 0 && document.querySelector('[data-testid="score-loading"]')) marks.loading = t
    }
    new MutationObserver(scan).observe(document, { childList: true, subtree: true })
    const original = IDBObjectStore.prototype.getAll
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['getAll']>) {
      const real = original.apply(this, args)
      if (this.name !== 'records' || this.transaction.db.name !== 'osu-web-scores') return real
      const fake = { get result() { return real.result }, get error() { return real.error }, onsuccess: null as null | (() => void), onerror: null as null | (() => void) }
      const settle = (): void => {
        const fire = (): void => (real.error ? fake.onerror?.call(fake) : fake.onsuccess?.call(fake))
        if (released) fire()
        else waiters.push(fire)
      }
      real.onsuccess = settle
      real.onerror = settle
      return fake as unknown as IDBRequest<unknown[]>
    }
  })
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：同 217
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
  await page.getByTestId('ranking-tab').click()
  // 盯住「没有成绩」占位：读取中的任何时刻它都不该出现过。
  await page.evaluate(() => {
    const w = window as unknown as { __sawEmpty: number }
    w.__sawEmpty = 0
    const watch = (): void => {
      if (document.querySelector('[data-testid="score-empty"]')) w.__sawEmpty += 1
    }
    new MutationObserver(watch).observe(document.body, { childList: true, subtree: true })
    watch()
  })

  const state = (): Promise<{ state: string | undefined; empty: number; rows: number; spinner: number; retrieving: number; sinceRetrievingMs: number }> =>
    page.evaluate(() => ({
      sinceRetrievingMs: performance.now() - (window as unknown as { __owMarks: { retrieving: number } }).__owMarks.retrieving,
      state: document.querySelector<HTMLElement>('[data-testid="score-wedge"]')?.dataset.state,
      empty: document.querySelectorAll('[data-testid="score-empty"]').length,
      rows: document.querySelectorAll('[data-testid="score-row"]').length,
      spinner: document.querySelectorAll('[data-testid="score-loading"]').length,
      retrieving: document.querySelectorAll('[data-testid="score-retrieving"]').length,
    }))

  // 刚进入读取中（< 250 ms）：占位区域在、列表/空状态/读取指示都不在。
  const early = await state()
  expect(early.state).toBe('retrieving')
  expect(early.retrieving).toBe(1)
  expect(early.empty, '读取中不能显示「没有成绩」').toBe(0)
  expect(early.rows).toBe(0)
  if (early.sinceRetrievingMs < 240) expect(early.spinner, '250 ms 之前不出读取指示（页内时钟确认还没到点才断言）').toBe(0)

  // 250 ms 之后：读取指示出现；仍然既无列表也无空状态。
  await expect(page.getByTestId('score-loading')).toBeVisible({ timeout: 3_000 })
  const marks = await page.evaluate(() => (window as unknown as { __owMarks: { retrieving: number; loading: number } }).__owMarks)
  expect(marks.retrieving, '读取区出现过').toBeGreaterThan(0)
  expect(marks.loading, '读取指示出现过').toBeGreaterThan(0)
  const gap = marks.loading - marks.retrieving
  test.info().annotations.push({ type: 'loading-indicator-delay-ms', description: gap.toFixed(1) })
  expect(gap, '读取指示在读取区出现后 250 ms 才出现（官方 BeatmapLeaderboardWedge.cs:429）').toBeGreaterThanOrEqual(245)
  expect(gap, '读取指示不会拖到 250 ms 之外太久（定时器，不依赖帧率）').toBeLessThan(1_500)
  // 盒边长 = clamp(min(读取区宽, 高) × 0.25, 20, 80)（官方 `LoadingLayer.cs:87`），圆角 = 边长 ÷ 4（`LoadingSpinner.cs:164`），居中在读取区里。
  // 原值 → 新值：首轮写死 40u 方块、圆角 10u（楔形恰好 160u 高时的特例）→ 随读取区（现在铺满楔形）按公式算。
  const spinnerBox = await page.evaluate(() => {
    const spinner = document.querySelector<HTMLElement>('[data-testid="score-loading"]')!
    const area = document.querySelector<HTMLElement>('[data-testid="score-retrieving"]')!
    const u = Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="score-wedge"]')!).getPropertyValue('--ss-u'))
    const s = spinner.getBoundingClientRect()
    const a = area.getBoundingClientRect()
    return { u, side: spinner.offsetWidth, sideH: spinner.offsetHeight, areaW: area.clientWidth, areaH: area.clientHeight, radius: Number.parseFloat(getComputedStyle(spinner).borderTopLeftRadius), dx: (s.left + s.right) / 2 - (a.left + a.right) / 2, dy: (s.top + s.bottom) / 2 - (a.top + a.bottom) / 2 }
  })
  const expectedSide = Math.min(Math.max(0.25 * Math.min(spinnerBox.areaW, spinnerBox.areaH), 20 * spinnerBox.u), 80 * spinnerBox.u)
  test.info().annotations.push({ type: 'spinner-box', description: `side=${(spinnerBox.side / spinnerBox.u).toFixed(1)}u area=${(spinnerBox.areaW / spinnerBox.u).toFixed(0)}x${(spinnerBox.areaH / spinnerBox.u).toFixed(0)}u radius=${(spinnerBox.radius / spinnerBox.u).toFixed(1)}u` })
  near(spinnerBox.side, expectedSide, 1, '读取指示方块边长（px）')
  expect(spinnerBox.sideH, '方块是正方形').toBe(spinnerBox.side)
  near(spinnerBox.radius, spinnerBox.side / 4, 0.5, '读取指示圆角 = 边长 ÷ 4（px）')
  near(spinnerBox.dx, 0, 1, '读取指示水平居中')
  near(spinnerBox.dy, 0, 1, '读取指示垂直居中')
  expect(spinnerBox.areaH, '读取区铺满楔形（高于首轮的 160u）').toBeGreaterThan(200 * spinnerBox.u)
  const late = await state()
  expect(late.state).toBe('retrieving')
  expect(late.empty).toBe(0)
  expect(late.rows).toBe(0)

  // 读完：进卡片、指示与读取区消失。
  await page.evaluate(() => (window as unknown as { __owReleaseScores: () => void }).__owReleaseScores())
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  const done = await state()
  expect(done.state).toBe('list')
  expect(done.spinner).toBe(0)
  expect(done.retrieving).toBe(0)
  expect(await page.evaluate(() => (window as unknown as { __sawEmpty: number }).__sawEmpty), '整个读取过程中「没有成绩」从未出现').toBe(0)
  expect(errors).toEqual([])
})

test('点卡片开详情：只取被点那一条的回放；悬停提亮，过渡 200 ms', async ({ page }) => {
  await page.addInitScript(() => {
    const log: string[] = []
    ;(window as unknown as { __owReplayGets: string[] }).__owReplayGets = log
    const original = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (this.name === 'replays' && this.transaction.db.name === 'osu-web-scores-replays') log.push(String(args[0]))
      return original.apply(this, args)
    }
  })
  await openRanking(page, [
    { id: 'w-1', totalScore: 900_000, accuracy: 0.95, highestCombo: 900, rank: 3, mods: [], playedAt: NOW - 3 * DAY },
    { id: 'w-2', totalScore: 800_000, accuracy: 0.9, highestCombo: 800, rank: 2, mods: [], playedAt: NOW - 2 * DAY },
    { id: 'w-3', totalScore: 700_000, accuracy: 0.85, highestCombo: 700, rank: 1, mods: [], playedAt: NOW - 40 * DAY },
  ])
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)

  const overlayOpacity = (index: number): Promise<{ opacity: number; transition: string }> =>
    page.getByTestId('score-row').nth(index).evaluate((el) => {
      const overlay = el.querySelector('.lb-card-hover')!
      return { opacity: Number(getComputedStyle(overlay).opacity), transition: getComputedStyle(overlay).transitionDuration }
    })
  // 悬停第 2 张：只有它提亮；官方 `transition_duration = 200`（`BeatmapLeaderboardScore.cs:92,541-544`）。
  await page.getByTestId('score-row').nth(1).hover()
  await expect.poll(async () => (await overlayOpacity(1)).opacity).toBeGreaterThan(0)
  expect((await overlayOpacity(1)).transition).toBe('0.2s')
  expect((await overlayOpacity(0)).opacity).toBe(0)
  // 悬停第 3 张：它提亮，上一张卡的提亮随之退去。
  await page.getByTestId('score-row').nth(2).hover()
  await expect.poll(async () => (await overlayOpacity(2)).opacity).toBeGreaterThan(0)
  await expect.poll(async () => (await overlayOpacity(1)).opacity).toBe(0)

  // 真实点击第 2 张：开它的详情页，恰好取这一条的回放。
  await page.getByTestId('score-row').nth(1).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __owReplayGets: string[] }).__owReplayGets)).toEqual(['w-2'])
})

test('键盘：聚焦卡片后按 Enter 打开该条详情，焦点环沿卡片轮廓', async ({ page }) => {
  await page.addInitScript(() => {
    const log: string[] = []
    ;(window as unknown as { __owReplayGets: string[] }).__owReplayGets = log
    const original = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (this.name === 'replays' && this.transaction.db.name === 'osu-web-scores-replays') log.push(String(args[0]))
      return original.apply(this, args)
    }
  })
  await openRanking(page, [
    { id: 'k-1', totalScore: 900_000, accuracy: 0.95, highestCombo: 900, rank: 3, mods: [], playedAt: NOW - 3 * DAY },
    { id: 'k-2', totalScore: 800_000, accuracy: 0.9, highestCombo: 800, rank: 2, mods: [], playedAt: NOW - 2 * DAY },
  ])
  await expect(page.getByTestId('score-row')).toHaveCount(2)
  await settle(page)
  const second = page.getByTestId('score-row').nth(1)
  await second.focus()
  // 46a：焦点环从卡片自己身上挪到 `.lb-card:focus-visible::after`（卡片里的子层是绝对定位的、画在父元素的 outline 之上，环原来被盖住；
  // 见 `LeaderboardPanel.svelte` 该规则的注释与 `tests/46a-a11y.spec.ts` 的成绩卡用例）。所以这里读伪元素的 outline；断言的值（solid、2px）没变。
  const ring = await second.evaluate((el) => ({ style: getComputedStyle(el, '::after').outlineStyle, width: getComputedStyle(el, '::after').outlineWidth, focusVisible: el.matches(':focus-visible') }))
  // 程序化 focus() 在没有键盘交互史的页面上不一定命中 :focus-visible，先敲一个键。
  if (!ring.focusVisible) {
    await page.keyboard.press('Shift')
    await second.focus()
  }
  const ring2 = await second.evaluate((el) => ({ style: getComputedStyle(el, '::after').outlineStyle, width: getComputedStyle(el, '::after').outlineWidth }))
  expect(ring2.style).toBe('solid')
  expect(ring2.width).toBe('2px')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __owReplayGets: string[] }).__owReplayGets)).toEqual(['k-2'])
})

test('Selected Mods 开着：名次按过滤后的列表重新编号（官方 Rank = i + 1），卡片整体重建；关掉后恢复', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, [
    { id: 'm-nomod', totalScore: 700_000, accuracy: 0.9, highestCombo: 700, rank: 2, mods: [], playedAt: NOW - 2 * DAY },
    { id: 'm-hr', totalScore: 900_000, accuracy: 0.95, highestCombo: 900, rank: 3, mods: ['HR'], playedAt: NOW - 3 * DAY },
    { id: 'm-dt', totalScore: 800_000, accuracy: 0.92, highestCombo: 800, rank: 3, mods: ['DT'], playedAt: NOW - 4 * DAY },
  ])
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  expect(await page.getByTestId('score-position').allTextContents()).toEqual(['#1', '#2', '#3'])
  expect(await page.getByTestId('score-total').allTextContents()).toEqual(['900,000', '800,000', '700,000'])

  // 开、没选 mod：只留无 mod 的那条，且它是 #1（不是 #3）。
  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  expect(await page.getByTestId('score-position').allTextContents()).toEqual(['#1'])
  expect(await page.getByTestId('score-total').allTextContents()).toEqual(['700,000'])
  // 重建 ⇒ 进场动画重新起一遍。
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSAnimation && a.animationName.endsWith('lb-card-in')).length)
  expect(running).toBe(1)

  // 选 HR：只留 HR 那条，同样是 #1。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await closeSongSelectMods(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-total')).toHaveText(['900,000'])
  expect(await page.getByTestId('score-position').allTextContents()).toEqual(['#1'])

  // 关掉：三条回来，名次 1..3。
  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  expect(await page.getByTestId('score-position').allTextContents()).toEqual(['#1', '#2', '#3'])
  expect(errors).toEqual([])
})

// ======================================================================================================
// 返工轮新增（2026-10-14 裁定）。每条用例对应规则表的一行（`official-rules.md`），数字出处在用例里。
// ======================================================================================================

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`左列不溢出（${viewport.width}×${viewport.height}）：11 条成绩时列表自己滚动、填满宿主剩余高度，左列 scrollHeight == clientHeight（A6）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await openRanking(page, Array.from({ length: 11 }, (_, i) => scoreAt(i)))
    await expect(page.getByTestId('score-row')).toHaveCount(11)
    await settle(page)
    const column = await readColumn(page)
    test.info().annotations.push({
      type: 'left-column',
      description: `${viewport.width}x${viewport.height}: overflow=${column.overflowPx}px, list=${(column.listClientHeight / column.u).toFixed(1)}u, u=${column.u.toFixed(4)}`,
    })
    // 原来（首轮终稿，列表上限 400u）：1280×720 溢出 38 px、1024×768 35 px、1920×1080 20 px。
    expect(column.overflowPx, '左列不应有纵向溢出').toBeLessThanOrEqual(1)
    expect(column.listScrollHeight, '成绩多于一屏时列表自己滚动').toBeGreaterThan(column.listClientHeight)
    // 「填满剩余高度」：列表盒底与左列内容区下沿齐平（官方 `RelativeSizeAxes.Both`，宿主高 = 左列高 − 标题楔形 − 4）。
    near(column.listBottom, column.contentBottom, 1.5, '列表盒底 vs 左列内容区下沿')
    expect(errors).toEqual([])
  })
}

test('底部留白按斜切位移反算（A6）：视口比 (80 + 屏缘) ÷ 0.2 + 150 还高时留白大于 150，最后一张卡的左沿仍不越过左列', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 1024×1024：u = 1，三条成绩时列表 637u 高，20 条 ⇒ 要滚动，视口 637u > (80 + 12) ÷ 0.2 + 150 = 610。
  await page.setViewportSize({ width: 1024, height: 1024 })
  await openRanking(page, Array.from({ length: 20 }, (_, i) => scoreAt(i)))
  await expect(page.getByTestId('score-row')).toHaveCount(20)
  await settle(page)
  await page.getByTestId('score-list').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => page.getByTestId('score-list').evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
  const g = await readWedge(page)
  const column = await readColumn(page)
  const viewportU = column.listClientHeight / g.u
  const expectedPad = Math.max(150, viewportU - (80 + 12) / 0.2)
  expect(viewportU, '这个视口要真的高过 150 单位留白够用的上限，否则本用例什么也没测').toBeGreaterThan(610)
  const last = g.cards[g.cards.length - 1]!
  near((g.list.bottom - last.bottom) / g.u, expectedPad, 1.5, '末卡下方留白 = max(150, 视口 − (80 + 屏缘) ÷ 0.2)')
  expect(expectedPad, '留白确实比官方的 150 大').toBeGreaterThan(155)
  // 斜切后最后一张卡的左沿不越过左列左缘（那一刻再往左就被左列裁掉）。
  const columnLeft = await page.getByTestId('song-select-left').evaluate((el) => el.getBoundingClientRect().left)
  expect(last.left, '最后一张卡的包围盒左沿不应越过左列').toBeGreaterThanOrEqual(columnLeft - 0.5)
  expect(errors).toEqual([])
})

test('底部渐隐（N2）：最后一张卡的下沿到达视口下沿 ⇒ 底部最后 25u 渐隐到 0.75；卡完整进入视口就撤掉；中途两层并存', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, Array.from({ length: 20 }, (_, i) => scoreAt(i)))
  await expect(page.getByTestId('score-row')).toHaveCount(20)
  await settle(page)

  // 滚动量为 0：只有底部一层；数值 = 官方每卡渐变取最深处（Wedge `:486-490`：d = H/2 时视口下沿处不透明度 0.75，长度 H/2 = 25u）。
  let mask = await readMask(page)
  expect(mask.topFadeU).toBeNull()
  near(mask.bottomFadeU!, 25, 0.1, '底部渐隐长度（u）')
  near(mask.bottomEdgeAlpha!, 0.75, 1e-6, '底部渐隐终点不透明度')

  // 判据本身（Wedge `:471` `requireBottomFade = bottomY >= fadeBottom`）：把视口下沿放到最后一张卡的下沿之前 / 之后各 3 px。
  const geometry = await page.getByTestId('score-list').evaluate((list) => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="score-row"]')]
    const last = rows[rows.length - 1]!
    return {
      lastBottomInContent: last.getBoundingClientRect().bottom - list.getBoundingClientRect().top + list.scrollTop,
      viewport: list.clientHeight,
      maxScroll: list.scrollHeight - list.clientHeight,
    }
  })
  const scrollTo = async (top: number): Promise<void> => {
    await page.getByTestId('score-list').evaluate((el, value) => {
      el.scrollTop = value
    }, top)
    await expect.poll(() => page.getByTestId('score-list').evaluate((el) => el.scrollTop)).toBeCloseTo(top, 0)
  }
  const justBefore = Math.floor(geometry.lastBottomInContent - geometry.viewport) - 3
  const justAfter = Math.ceil(geometry.lastBottomInContent - geometry.viewport) + 3
  expect(justAfter, '临界点之后还要有滚动空间（150u 的留白）').toBeLessThan(geometry.maxScroll)
  // 遮罩的类跟着 scroll 事件更新，比 scrollTop 本身晚一帧：用轮询等到它跟上，而不是读一次就断言。
  await scrollTo(justBefore)
  await expect.poll(async () => (await readMask(page)).bottomFadeU !== null, { message: '最后一张卡的下沿还在视口下沿之下 3 px：渐隐在' }).toBe(true)
  await expect.poll(async () => (await readMask(page)).topFadeU !== null, { message: '滚动过之后顶部渐隐也在（中途两层并存）' }).toBe(true)
  mask = await readMask(page)
  near(mask.topFadeU!, 50, 0.1, '顶部渐隐长度（u）')
  near(mask.bottomFadeU!, 25, 0.1, '中途底部渐隐长度（u）')
  await scrollTo(justAfter)
  await expect.poll(async () => (await readMask(page)).bottomFadeU, { message: '最后一张卡的下沿已进入视口 3 px：底部渐隐撤掉' }).toBeNull()
  expect((await readMask(page)).topFadeU).not.toBeNull()

  // 滚到底：只剩顶部一层。
  await scrollTo(geometry.maxScroll)
  await expect.poll(async () => (await readMask(page)).bottomFadeU).toBeNull()
  expect((await readMask(page)).topFadeU).not.toBeNull()
  expect(errors).toEqual([])
})

test('底部渐隐（N2）：列表一屏装得下时没有任何遮罩', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(page, Array.from({ length: 3 }, (_, i) => scoreAt(i)))
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  expect(await page.getByTestId('score-list').evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  expect((await readMask(page)).raw).toBe('none')
  expect(errors).toEqual([])
})

test('离场动画（N1）：换排序时旧卡以浮层副本再留 120 ms（左移 10u + 淡出，逐张错开 20 ms），不计入成绩卡、不可点；滚动时只给视口内的卡错开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRanking(
    page,
    Array.from({ length: 20 }, (_, i) => scoreAt(i, { totalScore: 900_000 - i * 10_000, playedAt: NOW - (20 - i) * DAY })),
  )
  await expect(page.getByTestId('score-row')).toHaveCount(20)
  await settle(page)

  // 一次 evaluate 里：记旧卡位置 → 改排序 → 下一帧读浮层。Playwright 往返的延迟比 120 ms 的离场还长，不能在外面读。
  const swap = (scrollTopU: number) =>
    page.evaluate(async (scrollU) => {
      const trigger = document.querySelector<HTMLElement>('[data-testid="score-sort"]')!
      const list = document.querySelector<HTMLElement>('[data-testid="score-list"]')!
      const u = Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="score-wedge"]')!).getPropertyValue('--ss-u'))
      list.scrollTop = scrollU * u
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      trigger.click()
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const next = trigger.dataset.value === 'date' ? 'score' : 'date'
      const listRect = list.getBoundingClientRect()
      const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="score-row"]')]
      const before = rows.map((row) => {
        const r = row.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, left: r.left }
      })
      const t0 = performance.now()
      document.querySelector<HTMLElement>(`[role="option"][data-value="${next}"]`)!.click()
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const ghosts = [...document.querySelectorAll<HTMLElement>('.lb-ghosts [data-exiting]')].map((ghost) => {
        const animation = ghost.getAnimations().find((a) => a instanceof CSSAnimation && a.animationName.endsWith('lb-card-out'))
        const keyframes = animation ? (animation.effect as KeyframeEffect).getKeyframes() : []
        const toKeyframe = (keyframes[keyframes.length - 1] ?? {}) as Keyframe & { translate?: string }
        const rect = ghost.querySelector('.lb-card')!.getBoundingClientRect()
        return {
          ariaHidden: ghost.getAttribute('aria-hidden'),
          leaksTestId: ghost.hasAttribute('data-testid') || ghost.querySelector('[data-testid]') !== null,
          leaksInteractive: ghost.hasAttribute('role') || ghost.hasAttribute('tabindex') || ghost.hasAttribute('title') || ghost.querySelector('[role],[tabindex],[title]') !== null,
          pointerEvents: getComputedStyle(ghost).pointerEvents,
          opacity: Number(getComputedStyle(ghost).opacity),
          duration: animation ? Number((animation.effect as KeyframeEffect).getTiming().duration) : -1,
          delay: animation ? Number((animation.effect as KeyframeEffect).getTiming().delay) : -1,
          easing: String((keyframes[0] as Keyframe | undefined)?.easing ?? ''),
          toTranslate: String(toKeyframe.translate ?? ''),
          toOpacity: String(toKeyframe.opacity ?? ''),
          top: rect.top,
          left: rect.left,
        }
      })
      const liveRows = [...document.querySelectorAll<HTMLElement>('[data-testid="score-row"]')]
      const live = { count: liveRows.length, maxOpacity: Math.max(...liveRows.map((row) => Number(getComputedStyle(row).opacity))) }
      const lifetimeMs = await new Promise<number>((resolve) => {
        const check = (): void => {
          if (document.querySelector('.lb-ghosts [data-exiting]') === null) resolve(performance.now() - t0)
          else requestAnimationFrame(check)
        }
        check()
      })
      return { u, listTop: listRect.top, listBottom: listRect.bottom, before, ghosts, live, lifetimeMs }
    }, scrollTopU)

  for (const scrollTopU of [0, 700]) {
    await settle(page)
    const s = await swap(scrollTopU)
    const label = `滚动 ${scrollTopU}u`
    // 在场的新卡数没有翻倍（浮层副本不带 score-* 测试 id）。
    expect(s.live.count, `${label}：成绩卡数不翻倍`).toBe(20)
    // 视口内的旧卡各留一份：严格相交是下限，再算上官方 slot 外扩的 2u 是上限。
    const slop = 2 * s.u + 1
    const strict = s.before.filter((card) => card.bottom > s.listTop && card.top < s.listBottom).length
    const loose = s.before.filter((card) => card.bottom > s.listTop - slop && card.top < s.listBottom + slop).length
    expect(s.ghosts.length, `${label}：离场副本只给视口内的卡（视口内 ${strict}–${loose} 张，共 20 张）`).toBeGreaterThanOrEqual(strict)
    expect(s.ghosts.length).toBeLessThanOrEqual(loose)
    expect(s.ghosts.length).toBeLessThan(20)
    for (const [index, ghost] of s.ghosts.entries()) {
      expect(ghost.ariaHidden, `${label}：副本 ${index} aria-hidden`).toBe('true')
      expect(ghost.leaksTestId, `${label}：副本 ${index} 不带 data-testid`).toBe(false)
      expect(ghost.leaksInteractive, `${label}：副本 ${index} 不带 role / tabindex / title`).toBe(false)
      expect(ghost.pointerEvents, `${label}：副本 ${index} 不接收指针`).toBe('none')
      // 官方 `:395-396`：MoveToX(-10, 120, Easing.Out) + FadeOut(120, Easing.Out)；`:401-402`：只给视口内的卡累加 20 ms。
      expect(ghost.duration, `${label}：副本 ${index} 时长`).toBe(120)
      expect(ghost.delay, `${label}：副本 ${index} 延迟 = 20 ms × 视口内序号`).toBeCloseTo(20 * index, 3)
      expect(ghost.easing, `${label}：Easing.Out = 二次缓出`).toBe('cubic-bezier(0.5, 1, 0.89, 1)')
      near(Number.parseFloat(ghost.toTranslate) / s.u, -10, 0.1, `${label}：副本 ${index} 终点 x（u）`)
      expect(ghost.toOpacity).toBe('0')
      // 留在原处：纵向不动（只向左挪最多 10u），换列表那一帧相对旧卡不错位（容差 1 px 是 rAF 取样时副本已动了一小段）。
      const original = s.before.find((card) => Math.abs(card.top - ghost.top) <= 1)
      expect(original, `${label}：副本 ${index} 纵向留在旧卡原处（副本 top ${ghost.top}）`).toBeDefined()
      expect(ghost.left, `${label}：副本 ${index} 只向左挪、不超过 10u`).toBeLessThanOrEqual(original!.left + 1)
      expect(ghost.left).toBeGreaterThanOrEqual(original!.left - 10 * s.u - 1)
    }
    // 交接而不是空拍：旧卡的第一张可见，新卡还在 200 ms 的进场延迟里（opacity 0）。
    expect(s.ghosts[0]!.opacity, `${label}：第一张副本此刻可见`).toBeGreaterThan(0.5)
    expect(s.live.maxOpacity, `${label}：新卡此刻都还在进场延迟里`).toBe(0)
    // 末张副本走完：120 ms + 20 ms × (n − 1)，再加兜底的 100 ms；不会无限留着。
    expect(s.lifetimeMs, `${label}：副本留存时间`).toBeGreaterThanOrEqual(120)
    expect(s.lifetimeMs).toBeLessThan(1_500)
  }
  expect(errors).toEqual([])
})

test('名次缩写（N4）：rank ≥ 1000 时 #1k / #1.2k，悬停给完整名次 #1,250（FormatRank 的 ToMetric，银行家舍入）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openRanking(
    page,
    Array.from({ length: 1250 }, (_, i) => ({ id: `r-${String(i).padStart(4, '0')}`, totalScore: 2_000_000 - i * 1000, accuracy: 0.9, highestCombo: 100, rank: 3, mods: [], playedAt: NOW - (i + 1) * MIN })),
  )
  await expect(page.getByTestId('score-position')).toHaveCount(1250, { timeout: 60_000 })
  const labels = await page.getByTestId('score-position').evaluateAll((els) => els.map((el) => ({ text: el.textContent, title: el.getAttribute('title') })))
  expect(labels).toHaveLength(1250)
  // < 1000：原样，没有悬停提示。
  expect(labels[0]).toEqual({ text: '#1', title: null })
  expect(labels[998]).toEqual({ text: '#999', title: null })
  // 官方 `FormatRank`（`FormatUtils.cs:40`）：rank < 10000 保留 1 位小数；1000 → 1k，1250 → 1.25 取偶 → 1.2k。
  expect(labels[999]).toEqual({ text: '#1k', title: '#1,000' })
  expect(labels[1233]).toEqual({ text: '#1.2k', title: '#1,234' })
  expect(labels[1249]).toEqual({ text: '#1.2k', title: '#1,250' })
  // 文字要落在 40u 的排名列里：修复前（固定 18u 字号）`#1.2k` 实测 49.6u 宽，居中后左边的 `#` 被卡的圆角裁掉一半、右边被暗底条盖住。
  // 文字没有横向的 transform（外层斜切与 .lb-upright 的反向斜切抵消），包围盒宽度就是文字宽度。
  const fit = await page.getByTestId('score-position').evaluateAll((els) =>
    [0, 98, 99, 998, 999, 1233, 1249].map((index) => {
      const el = els[index] as HTMLElement
      const column = el.closest('.lb-rank-col') as HTMLElement
      return { text: el.textContent, textWidth: el.getBoundingClientRect().width, columnWidth: column.offsetWidth, fontPx: Number.parseFloat(getComputedStyle(el).fontSize) }
    }),
  )
  const u = await page.getByTestId('score-wedge').evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
  for (const entry of fit) expect(entry.textWidth, `名次 ${entry.text} 的文字宽 ${entry.textWidth.toFixed(1)} px 要落在排名列宽 ${entry.columnWidth} px 内`).toBeLessThanOrEqual(entry.columnWidth)
  // 短的（≤ 3 个字符）仍是官方 Heading2 的 18u，只有放不下的才缩。
  expect(fit.find((entry) => entry.text === '#1')!.fontPx / u).toBeCloseTo(18, 1)
  expect(fit.find((entry) => entry.text === '#1k')!.fontPx / u).toBeCloseTo(18, 1)
  expect(fit.find((entry) => entry.text === '#1.2k')!.fontPx / u, '5 个字符缩小').toBeLessThan(18)
  expect(errors).toEqual([])
})

test('COMBO 满连击点亮（N5，osu!）：highestCombo == 满分模拟里影响连击的判定数才点亮；带 mod 的满连击也亮', async ({ page }) => {
  const errors = collectPageErrors(page)
  const max = osuAchievableCombo()
  expect(max, '夹具要有足够连击，否则「少一连击」没有意义').toBeGreaterThan(10)
  await openRanking(page, [
    { id: 'n5-full', totalScore: 900_000, accuracy: 1, highestCombo: max, rank: 6, mods: [], playedAt: NOW - 1 * DAY },
    { id: 'n5-full-hd', totalScore: 800_000, accuracy: 0.99, highestCombo: max, rank: 5, mods: ['HD'], playedAt: NOW - 2 * DAY },
    { id: 'n5-short', totalScore: 700_000, accuracy: 0.98, highestCombo: max - 1, rank: 4, mods: [], playedAt: NOW - 3 * DAY },
  ])
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  const read = (): Promise<Array<{ text: string | null; perfect: boolean; green: number; red: number }>> =>
    page.getByTestId('score-combo').evaluateAll((els) =>
      els.map((el) => {
        const [r, g] = (getComputedStyle(el).color.match(/\d+(\.\d+)?/g) ?? []).map(Number)
        return { text: el.textContent, perfect: el.classList.contains('is-perfect'), red: r!, green: g! }
      }),
    )
  // 满连击数是异步算出来的（读原始谱面 + 难度属性），等它落地。
  await expect.poll(async () => (await read()).map((c) => c.perfect)).toEqual([true, true, false])
  const combos = await read()
  expect(combos.map((c) => c.text)).toEqual([`${max}x`, `${max}x`, `${max - 1}x`])
  // 点亮 = 黄绿（绿通道占优）；没点亮是中性浅色。
  for (const index of [0, 1]) expect(combos[index]!.green, `卡 ${index} COMBO 偏绿`).toBeGreaterThan(combos[index]!.red + 30)
  expect(Math.abs(combos[2]!.green - combos[2]!.red), '卡 2 COMBO 是中性色').toBeLessThan(30)
  expect(errors).toEqual([])
})

test('COMBO 满连击点亮（N5，mania 带长条）：按判定数数（长条头尾各一次 = 7），不是难度属性的 19', async ({ page }) => {
  const errors = collectPageErrors(page)
  expect(MANIA_ACHIEVABLE_COMBO).toBe(7)
  expect(MANIA_DIFFICULTY_ATTRIBUTE_COMBO).toBe(19)
  await openRanking(
    page,
    [
      { id: 'mn-full', totalScore: 900_000, accuracy: 0.99, highestCombo: MANIA_ACHIEVABLE_COMBO, rank: 4, mods: [], playedAt: NOW - 1 * DAY },
      { id: 'mn-short', totalScore: 800_000, accuracy: 0.95, highestCombo: MANIA_ACHIEVABLE_COMBO - 1, rank: 4, mods: [], playedAt: NOW - 2 * DAY },
      // 难度属性口径的 19：玩不出来的数字；产品若误用难度属性，它会亮、真正的满连击 7 反而不亮。
      { id: 'mn-attr', totalScore: 700_000, accuracy: 0.9, highestCombo: MANIA_DIFFICULTY_ATTRIBUTE_COMBO, rank: 3, mods: [], playedAt: NOW - 3 * DAY },
    ],
    buildManiaOsz(),
  )
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  await expect
    .poll(async () => page.getByTestId('score-combo').evaluateAll((els) => els.map((el) => el.classList.contains('is-perfect'))))
    .toEqual([true, false, false])
  expect(await page.getByTestId('score-combo').allTextContents()).toEqual(['7x', '6x', '19x'])
  expect(errors).toEqual([])
})

test('准确率向下取整（N6，卡片）：永不进位——89.9999% 显示 89.99%，99.9951% 显示 99.99%（官方 FormatAccuracy）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const seeds = [
    { accuracy: 1, text: '100.00%' },
    { accuracy: 0.999951, text: '99.99%' },
    { accuracy: 0.9876, text: '98.76%' },
    { accuracy: 0.9599999, text: '95.99%' },
    { accuracy: 0.899999, text: '89.99%' },
    { accuracy: 0.57, text: '56.99%' },
  ]
  await openRanking(
    page,
    seeds.map((seed, i) => ({ id: `n6-${i}`, totalScore: 900_000 - i * 10_000, accuracy: seed.accuracy, highestCombo: 100, rank: 3, mods: [], playedAt: NOW - (i + 1) * DAY })),
  )
  await expect(page.getByTestId('score-row')).toHaveCount(seeds.length)
  // 旧写法 `(x * 100).toFixed(2)` 在后四个值上给出 100.00 / 96.00 / 90.00 / 57.00；0.57 是官方自己的浮点尾巴
  // （0.57 × 10000 = 5699.999999999999，C# 与 JS 的 double 乘法逐位相同，官方也显示 56.99%）。
  expect(await page.getByTestId('score-accuracy').allTextContents()).toEqual(seeds.map((seed) => seed.text))
  expect(errors).toEqual([])
})

test('命中区外扩（N7）：卡缝里点也落在相邻那张上（垂直各外扩 SPACING / 2 = 2u）', async ({ page }) => {
  await page.addInitScript(() => {
    const log: string[] = []
    ;(window as unknown as { __owReplayGets: string[] }).__owReplayGets = log
    const original = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (this.name === 'replays' && this.transaction.db.name === 'osu-web-scores-replays') log.push(String(args[0]))
      return original.apply(this, args)
    }
  })
  const scores: SeedScore[] = [
    { id: 'n7-a', totalScore: 900_000, accuracy: 0.95, highestCombo: 900, rank: 3, mods: [], playedAt: NOW - 3 * DAY },
    { id: 'n7-mid', totalScore: 800_000, accuracy: 0.9, highestCombo: 800, rank: 2, mods: [], playedAt: NOW - 40 * DAY },
    { id: 'n7-b', totalScore: 700_000, accuracy: 0.85, highestCombo: 700, rank: 1, mods: [], playedAt: NOW - 2 * DAY },
  ]
  const geometry = async (): Promise<{ u: number; cards: Array<{ cx: number; top: number; bottom: number }> }> =>
    page.evaluate(() => {
      const u = Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="score-wedge"]')!).getPropertyValue('--ss-u'))
      const cards = [...document.querySelectorAll<HTMLElement>('[data-testid="score-row"]')].map((row) => {
        const r = row.getBoundingClientRect()
        return { cx: (r.left + r.right) / 2, top: r.top, bottom: r.bottom }
      })
      return { u, cards }
    })
  const replayGets = (): Promise<string[]> => page.evaluate(() => [...(window as unknown as { __owReplayGets: string[] }).__owReplayGets])
  await openRanking(page, scores)
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  let g = await geometry()
  near((g.cards[1]!.top - g.cards[0]!.bottom) / g.u, 4, 0.1, '卡间距 4u（点击要落在这条缝里）')

  // 点在距卡沿 0.4 px 处。为什么不是 1u：Chromium 对带变换的祖先（这里是 0.2 斜切）里的内容做命中测试时，把点当成
  // 一个 1×1 的盒去相交，所以每个槽的命中区都向上多出约 1 px，相邻两槽重叠区由后面那张赢——A 卡独占的只有卡沿下 (0, 2u − 1) px。
  // 0.4 px 在 A 的独占区里（u ≥ 0.9 时），又足够小，不依赖这点浏览器细节；没有外扩时，这里什么也点不到（落在列表背景上）。
  // A 卡下沿之下：缝的上半 ⇒ 属于 A（官方 `Score.cs:126` 垂直 Inflate(SPACING / 2)）。
  // 120 原值 → 新值 + 理由：原值固定点在卡沿下 0.4 px。新值：先用浏览器自己的命中测试在缝里（0, 2u）逐 0.05 px 找出落在 A 卡槽上的那一段，
  // 要求它存在（没有外扩就是空的，拔线照样红），再点它的中点。理由：A 的独占段宽度与位置随卡片纵坐标的小数部分变（上面那条「1×1 盒」的取整），
  // 120 / B-06 改了左列标题楔形的结构（推断卡片纵坐标的小数部分随之变了），本机实测独占段只剩卡沿下 (0, 0.3) px（u = 0.889），0.4 px 已经落在第 2 张卡上。
  const band = await page.evaluate(([x, bottom, span]) => {
    const slots = [...document.querySelectorAll('[data-testid="score-slot"]')]
    const own: number[] = []
    for (let d = 0.05; d < span!; d += 0.05) {
      const hit = document.elementFromPoint(x!, bottom! + d)?.closest('[data-testid="score-slot"]')
      if (hit && slots.indexOf(hit) === 0) own.push(d)
    }
    return own
  }, [g.cards[0]!.cx, g.cards[0]!.bottom, 2 * g.u])
  expect(band.length, '卡沿下的缝里有一段命中 A 卡（垂直外扩）').toBeGreaterThan(0)
  await page.mouse.click(g.cards[0]!.cx, g.cards[0]!.bottom + band[Math.floor(band.length / 2)]!)
  await expect.poll(replayGets).toEqual(['n7-a'])

  // 重新进选歌页（回放读取记录随页面重载清零）：第 2 张卡上缘之上（= A 卡下沿之下 3.2 px）落在它的外扩区里 ⇒ 点中第 2 张，开它的详情页。
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：同 217
  for (let i = 0; i < 20 && (await dismissibleButtons(page).count()) > 0; i++) await dismissibleButtons(page).first().click()
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  g = await geometry()
  await page.mouse.click(g.cards[1]!.cx, g.cards[1]!.top - 0.4)
  await expect.poll(replayGets, '卡缝点中第 2 张，开它的详情页').toEqual(['n7-mid'])
  await expect(page.getByTestId('results-back')).toBeVisible()
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3)
  await settle(page)
  g = await geometry()
  // B 卡上缘之上：缝的下半 ⇒ 属于 B。
  await page.mouse.click(g.cards[2]!.cx, g.cards[2]!.top - 0.4)
  await expect.poll(replayGets).toEqual(['n7-mid', 'n7-b'])
})

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`标签头一行（${viewport.width}×${viewport.height}）：自左向右 范围 / 排序 / Selected Mods，排序下拉宽 = 官方 0.4 基准（不被挤）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await openRanking(page, [scoreAt(0), scoreAt(1), scoreAt(2)])
    await expect(page.getByTestId('score-row')).toHaveCount(3)
    await settle(page)
    const read = (): Promise<{ u: number; scope: Rect; sort: Rect; select: Rect; toggle: Rect; controls: Rect; header: Rect }> =>
      page.evaluate(() => {
        const rect = (el: Element): Rect => {
          const r = el.getBoundingClientRect()
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
        }
        const q = (selector: string): Element => document.querySelector(selector)!
        return {
          u: Number.parseFloat(getComputedStyle(q('[data-testid="score-wedge"]')).getPropertyValue('--ss-u')),
          scope: rect(q('[data-testid="ranking-scope"]')),
          sort: rect(q('.ss-ranking-sort')),
          select: rect(q('[data-testid="score-sort"]')),
          toggle: rect(q('[data-testid="selected-mods-filter"]')),
          controls: rect(q('.ss-ranking-controls')),
          header: rect(q('.ss-details-header')),
        }
      })
    // 控件行有 300 ms 的淡入、尺寸来自视口，等到几何稳定再读。
    await expect.poll(async () => (await read()).controls.width).toBeGreaterThan(0)
    const a = await read()
    await page.waitForTimeout(400)
    const c = await read()
    expect(Math.abs(c.sort.width - a.sort.width)).toBeLessThan(0.5)
    const u = c.u
    // 顺序：官方三个子项都是右锚点，从右向左排（`Header.cs:75,85,93`；framework `FillFlowContainer.cs:273-278`）。
    expect(c.scope.left, '范围在排序左边').toBeLessThan(c.sort.left)
    expect(c.sort.left, '排序在 Selected Mods 左边').toBeLessThan(c.toggle.left)
    // 间距 5u（`Header.cs:69`），Selected Mods 贴右。
    near((c.sort.left - c.scope.right) / u, 5, 0.2, '范围与排序的间距')
    near((c.toggle.left - c.sort.right) / u, 5, 0.2, '排序与 Selected Mods 的间距')
    expect(c.toggle.right, '开关不越出标签头').toBeLessThanOrEqual(c.header.right + 0.5)
    near(c.toggle.right, c.controls.right, 0.5, 'Selected Mods 贴控件行右缘')
    // 宽度：排序 = 官方 `Width = 0.4`（`Header.cs:90`）× 内容盒（控件行 − 58u，`:72` 的 258 里属于本行的那部分），下限 96u。
    const controlsU = c.controls.width / u
    // 49g：下限不再是写死的 96u，而是下拉自己内容的最大宽度（标签块 + 最宽选项 + 箭头 + 内边距，`min-width: max-content`）；
    // 窄视口下基准比内容宽小，排序控件由内容宽顶上，所以只要求不小于基准；视口够宽时仍等于基准。完整显示的逐项判据在 49g 的 spec 里。
    const basisU = 0.4 * (controlsU - 58)
    test.info().annotations.push({
      type: 'control-row',
      description: `${viewport.width}x${viewport.height}: controls=${controlsU.toFixed(1)}u sort=${(c.sort.width / u).toFixed(1)}u select=${(c.select.width / u).toFixed(1)}u scope=${(c.scope.width / u).toFixed(1)}u toggle=${(c.toggle.width / u).toFixed(1)}u`,
    })
    // 原值 → 新值：首轮终稿 1024×768 排序 56.1u（下拉 22.1u）、1280×720 / 1920×1080 136.1u（官方基准 170u）→ 都等于基准。
    if (viewport.width >= 1280) near(c.sort.width / u, basisU, 1, '排序控件宽（u）')
    else expect(c.sort.width / u, '排序控件宽（u）不小于官方 0.4 基准').toBeGreaterThanOrEqual(basisU - 1)
    expect(c.select.width / u, '排序下拉放得下「日期」「分数」').toBeGreaterThanOrEqual(60)
    // 可交互的两个（排序、开关）不被挤，吸收不足的是不可交互的范围标签。
    expect(c.scope.width, '范围标签不宽过排序').toBeLessThanOrEqual(c.sort.width + 0.5)
    expect(errors).toEqual([])
  })
}

test('准确率向下取整（N6，结算页与游玩 HUD）：2 命中 1 漏掉 = 66.6667% 显示 66.66%（不是 66.67%）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  // 页内记录 HUD 准确率文本的每一次变化：结算页一出现 HUD 就没了，不能事后再读。
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __owHudAccuracy: string[] }).__owHudAccuracy = seen
    const scan = (): void => {
      const el = document.querySelector('[data-testid="hud-accuracy"]')
      const text = el?.textContent ?? null
      if (text !== null && seen[seen.length - 1] !== text) seen.push(text)
    }
    new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true })
  })
  await gotoSongSelect(page)
  const circles = [
    { x: 100, y: 100, timeMs: 300 },
    { x: 400, y: 100, timeMs: 900 },
    { x: 100, y: 300, timeMs: 1500 },
  ]
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:43p accuracy floor
TitleUnicode:43p accuracy floor
Artist:43p
ArtistUnicode:43p
Creator:43p
Version:Floor
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')}
`
  const osz = Buffer.from(zipSync({ 'floor.osu': new TextEncoder().encode(osu), 'audio.wav': playableWav() }))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'floor.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty')).toBeVisible()
  await page.getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  // 前两个圆圈精确命中，第三个不点（等它超时算 Miss）。
  const targets = circles.slice(0, 2).map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, test.info(), { maxOvershootMs: odToHitWindows(0).great - 15 })

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  // 结算页（官方 `AccuracyStatistic.cs:50` → FormatAccuracy）：向下取整。
  await expect(page.getByTestId('results-accuracy')).toHaveText('66.66%')
  // 游玩 HUD（官方 `PercentageCounter.cs:31`）：漏掉第三个之后的读数同样是 66.66%，而且从没出现过 66.67%。
  const hud = await page.evaluate(() => (window as unknown as { __owHudAccuracy: string[] }).__owHudAccuracy)
  test.info().annotations.push({ type: 'hud-accuracy-sequence', description: hud.join(' → ') })
  expect(hud, 'HUD 先后读数').toContain('66.66%')
  expect(hud).not.toContain('66.67%')
  expect(errors).toEqual([])
})
