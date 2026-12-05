// 30 号票：成绩详情页（重放驱动）。从排行榜点开一条历史成绩，看判定分布 / UR / mods / 回放入口。
//
// 覆盖票面验收：点进详情页后判定分布 / UR / mods 正确，统计由回放重新算出（重模拟的单测在 `src/replay/resimulate.test.mts`）。
//
// 期望值的来源（不从被测代码推）：
//   - 谱面是三个圆圈（1000 / 1500 / 2000 ms），OD5；回放是手写的三次按下，偏差 +12 / −9 / +4 ms，全在 Great 窗内 ⇒ 判定 Great ×3、最大连击 3、
//     标准化计分满分 1,000,000、准确率 100.00%、评级 SS；UR = 10 × 偏差的总体标准差 = 10 × √(((12−7/3)² + (−9−7/3)² + (4−7/3)²)/3) = 86.54，平均偏差 7/3 = 2.33 ms。
//   - 存档里的数（总分 123,456、准确率 50%、连击 1、评级 D）故意与重新模拟的不同：页面若读了存档，断言就红。
//
// 种子直接写 IndexedDB（与生产相同的 idb-keyval 无 keyPath 约定，`src/storage/kvStore.ts`），同 `tests/local-scores.spec.ts` 的排序用例：
// 这样回放的内容是手写的，期望值才独立于「打一局」的计时抖动。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { ScoreRank } from '../src/scoring/rank.ts'
import zhScores from '../src/i18n/locales/zh/scores.ts'

const CIRCLES = [
  { x: 256, y: 192, t: 1000 },
  { x: 100, y: 100, t: 1500 },
  { x: 300, y: 300, t: 2000 },
]
const OFFSETS = [12, -9, 4]

function buildOsu(version: string, setId: number): string {
  const objects = CIRCLES.map((c, i) => `${c.x},${c.y},${c.t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:30 score detail
TitleUnicode:30 score detail
Artist:30-agent
ArtistUnicode:30-agent
Creator:30-creator
Version:${version}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${objects}
`
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'song.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 手写的回放：三个圆圈各按在 +12 / −9 / +4 ms，每次按下 1 ms 后松开。 */
function buildReplay(mods: readonly string[]) {
  const frames = CIRCLES.flatMap((c, i) => {
    const t = c.t + OFFSETS[i]!
    return [
      { timeMs: t, action: { kind: 'down', x: c.x, y: c.y, timeMs: t } },
      { timeMs: t + 1, action: { kind: 'up', x: c.x, y: c.y, timeMs: t + 1 } },
    ]
  })
  return { formatVersion: 1, mode: 'osu', mods, frames }
}

interface SeedScore {
  id: string
  mods?: readonly string[]
  /** `false` = 只有记录、没有回放数据。 */
  withReplay?: boolean
  playedAt: number
}

/** 导入谱面、选中难度、写入种子成绩、重新进选歌页、选中难度、切到排行榜。 */
async function openRankingWith(page: Page, name: string, setId: number, seeds: readonly SeedScore[]): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: buildOsz(buildOsu(name, setId)) })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })

  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string }>((resolve) => {
        const req = indexedDB.open('osu-web-library-meta')
        req.onsuccess = () => {
          const tx = req.result.transaction('meta', 'readonly')
          tx.objectStore('meta').getAll().onsuccess = (e) => {
            const sets = (e.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
            resolve(sets[0]!.sets[0]!)
          }
        }
      }),
  )

  await page.evaluate(
    async ({ meta, seeds, replays }) => {
      const openWithStore = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1)
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
          }
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const putKv = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await openWithStore('osu-web-scores', 'records')
      const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
      for (const seed of seeds) {
        // 存档里的数故意与重新模拟的不同：总分 123,456、准确率 50%、连击 1、评级 D。
        await putKv(recordsDb, 'records', seed.id, {
          id: seed.id,
          beatmapMd5: meta.beatmapMd5,
          mode: 'osu',
          title: meta.title,
          artist: meta.artist,
          version: meta.version,
          totalScore: 123_456,
          accuracy: 0.5,
          highestCombo: 1,
          rank: replays.rankD,
          mods: seed.mods ?? [],
          playedAt: seed.playedAt,
        })
        if (seed.withReplay !== false) await putKv(replaysDb, 'replays', seed.id, replays.byMods[(seed.mods ?? []).join('+')] ?? replays.byMods[''])
      }
    },
    {
      meta,
      seeds,
      replays: {
        rankD: ScoreRank.D,
        byMods: { '': buildReplay([]) } as Record<string, unknown>,
      },
    },
  )

  await reloadToSongSelect(page)
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(seeds.length)
}

const PLAYED_AT = Date.parse('2026-03-15T12:34:00')

test('点进详情页：统计由回放重新算出（存档里写错的数不影响页面），判定分布 / UR / 平均偏差 / mods 正确，没有「重试」，没有游玩屏', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openRankingWith(page, 'detail-nomod', 930001, [{ id: 'seed-nomod', playedAt: PLAYED_AT }])

  // 排行榜上显示的是存档里的数（卡片读存档）。
  await expect(page.getByTestId('score-total')).toHaveText('123,456')

  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible()
  await expect(page.getByTestId('results-score')).toHaveText('1,000,000')
  await expect(page.getByTestId('results-accuracy')).toHaveText('100.00%')
  await expect(page.getByTestId('results-rank')).toHaveText('SS')
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '3')
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-max', '3')
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('3')
  await expect(page.getByTestId('results-breakdown-count-ok')).toHaveText('0')
  await expect(page.getByTestId('results-breakdown-count-miss')).toHaveText('0')
  // 2026-12-03：「更多统计」抽屉拿掉，UR、平均偏差与热力图直接在右半屏的「命中分析」面板里（原值：先点成绩卡展开统计面板 → 新值：随结算页出现即可见；理由：抽屉已删除）。
  // 命中时间分布直方图一并拿掉（刻度条已给出同一批命中的中心与离散度，`results-histogram` 不再存在）；UR 与平均偏差读数移到刻度条上，testid 与文本格式不变。
  await expect(page.getByTestId('results-unstable-rate')).toHaveText('86.54')
  await expect(page.getByTestId('results-average-error')).toHaveText('落后 2.33ms')
  await expect(page.getByTestId('results-deviation-gauge')).toBeVisible()
  await expect(page.getByTestId('results-histogram')).toHaveCount(0)
  await expect(page.getByTestId('results-heatmap')).toBeVisible()
  await expect(page.getByTestId('results-mods')).toHaveText('无 Mod')
  await expect(page.getByTestId('results-title')).toHaveText('30 score detail')
  await expect(page.getByTestId('results-creator')).toHaveText('30-creator')
  await expect(page.getByTestId('results-played-on')).toHaveText('游玩于 2026年3月15日 12:34')
  await expect(page.getByTestId('results-stats-unavailable')).toHaveCount(0)

  // 详情页没有「重试」（官方没有 player 就没有这个按钮），「回放」可用。
  await expect(page.getByTestId('results-retry')).toHaveCount(0)
  await expect(page.getByTestId('results-replay')).toBeEnabled()

  // 打开一条历史成绩不该启动游玩与图形引擎：没有游玩屏、没有 ruleset。
  await expect(page.getByTestId('playfield-stage')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __owGameplayRuleset?: unknown }).__owGameplayRuleset)).toBeUndefined()

  expect(errors, '页面报错').toEqual([])
})

// ---- #50 D2：选歌页官方榜（范围「全球」）。全部用路由桩：`/api/osu/*`（同源中转）、`a.ppy.sh`（头像），不碰真实的 osu!。----
// 桩的响应字段照 `SoloScoreInfo.cs` / `APIScoresCollection.cs`（`pinned-b11b274d`）写。

const STUB_ME = { id: 7, username: 'StubPlayer', avatar_url: 'https://a.ppy.sh/7?1.png', statistics: { global_rank: 1234 }, is_supporter: false }
const AVATAR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#68a"/></svg>'

function soloScore(id: number, user: { id: number; username: string }, totalScore: number, beatmapId: number) {
  return {
    id,
    user_id: user.id,
    beatmap_id: beatmapId,
    ruleset_id: 0,
    passed: true,
    total_score: totalScore,
    legacy_total_score: null,
    accuracy: 0.9876,
    max_combo: 3,
    rank: 'S',
    mods: [{ acronym: 'HD' }],
    statistics: { great: 2, ok: 1 },
    maximum_statistics: { great: 3 },
    ended_at: '2026-11-30T12:00:00Z',
    user: { id: user.id, username: user.username, avatar_url: `https://a.ppy.sh/${user.id}?1.png` },
  }
}

function boardBody(beatmapId: number) {
  return {
    scores: [
      soloScore(5001, { id: 11, username: 'TopPlayer' }, 1_000_000, beatmapId),
      soloScore(5002, { id: 12, username: 'Second' }, 950_000, beatmapId),
      soloScore(5003, { id: 13, username: 'Third' }, 900_000, beatmapId),
    ],
    score_count: 321,
    user_score: { position: 57, score: soloScore(5999, { id: 7, username: 'StubPlayer' }, 812_345, beatmapId) },
  }
}

interface BoardLog {
  boardCalls: string[]
}

/** 启用态的假中转。`board` 决定谱面榜回什么（缺省照 `boardBody`）。 */
async function installOnlineRelay(page: Page, board: (beatmapId: number) => { status: number; body: unknown } = (id) => ({ status: 200, body: boardBody(id) })): Promise<BoardLog> {
  const log: BoardLog = { boardCalls: [] }
  await page.route('**/api/osu/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/osu/status') return route.fulfill({ json: { enabled: true, clientId: '4242' } })
    if (url.pathname === '/api/osu/v2/me') return route.fulfill({ json: STUB_ME })
    const m = /^\/api\/osu\/v2\/beatmaps\/(\d+)\/scores$/.exec(url.pathname)
    if (m) {
      log.boardCalls.push(`${url.pathname}${url.search}`)
      const reply = board(Number(m[1]))
      return route.fulfill({ status: reply.status, json: reply.body })
    }
    return route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  await page.route('https://a.ppy.sh/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: AVATAR_SVG }))
  return log
}

/** 一个谱面集，每个难度一个 `BeatmapID`（0 = 本地导入、没有在线 id）。 */
function buildOnlineOsz(ids: readonly number[]): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const files: Record<string, Uint8Array> = { 'audio.wav': Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64')) }
  ids.forEach((id, i) => {
    const osu = buildOsu(`online-${i + 1}`, 930050).replace('BeatmapID:0', `BeatmapID:${id}`)
    files[`d${i + 1}.osu`] = new TextEncoder().encode(osu)
  })
  return Buffer.from(zipSync(files))
}

/** 导入谱面；`signedIn` 时往账号库写一份已登录的会话（令牌与资料，同 `osuAccount.ts` 的存储形状），再刷新进选歌页、切到排行榜。 */
async function openOnlineRanking(page: Page, ids: readonly number[], opts: { signedIn: boolean }): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'online.osz', mimeType: 'application/octet-stream', buffer: buildOnlineOsz(ids) })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  if (opts.signedIn) {
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('osu-web-account', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('auth')) req.result.createObjectStore('auth')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      const put = (key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction('auth', 'readwrite')
          tx.objectStore('auth').put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      await put('token', { accessToken: 'acc-e2e', refreshToken: 'ref-e2e', expiresAt: Date.now() + 86_400_000 })
      await put('me', { user: { id: 7, username: 'StubPlayer', avatarUrl: 'https://a.ppy.sh/7?1.png', globalRank: 1234, isSupporter: false }, fetchedAt: Date.now() })
      db.close()
    })
  }
  await reloadToSongSelect(page)
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('ranking-tab').click()
}

async function chooseGlobal(page: Page): Promise<void> {
  await page.getByTestId('ranking-scope-dropdown').click()
  await page.getByTestId('ranking-scope-dropdown-option-global').click()
}

test.describe('#50 D2 选歌页官方榜（路由桩）', () => {
  test('中转未启用：排行榜没有范围切换，仍是静态的「本地」', async ({ page }) => {
    const errors = collectPageErrors(page)
    // 不拦 `/api/osu/*`：纯静态托管上探测拿到构建里的 `{"enabled":false}`。
    await openOnlineRanking(page, [75], { signedIn: false })
    await expect(page.getByTestId('ranking-scope')).toBeVisible()
    await page.waitForTimeout(2500) // 探测在空闲时发（最多等 2 s）
    await expect(page.getByTestId('ranking-scope-dropdown')).toHaveCount(0)
    await expect(page.getByTestId('ranking-scope')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('启用但未登录：选「全球」显示登录提示，点它打开登录浮层；不发榜请求', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installOnlineRelay(page)
    await openOnlineRanking(page, [75], { signedIn: false })
    await chooseGlobal(page)
    const prompt = page.getByTestId('score-online-sign-in')
    await expect(prompt).toBeVisible()
    await expect(prompt).toContainText(zhScores['scores.online.sign_in'])
    await expect(page.getByTestId('score-sort')).toBeDisabled()
    await prompt.click()
    await expect(page.getByTestId('login-overlay')).toHaveAttribute('data-open', 'true')
    expect(log.boardCalls).toEqual([])
    expect(errors).toEqual([])
  })

  test('登录后：全球榜列出条目（名次、头像、玩家名、分数、准确率、连击、mods、评级）与「个人最好」；点官方条目打开详情页不崩、没有「回放」', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installOnlineRelay(page)
    await openOnlineRanking(page, [75], { signedIn: true })
    await chooseGlobal(page)
    const list = page.getByTestId('score-list')
    await expect(list.getByTestId('score-row')).toHaveCount(3)
    await expect(list.getByTestId('score-username')).toHaveText(['TopPlayer', 'Second', 'Third'])
    await expect(list.getByTestId('score-position')).toHaveText(['#1', '#2', '#3'])
    await expect(list.getByTestId('score-total').first()).toHaveText('1,000,000')
    await expect(list.getByTestId('score-accuracy').first()).toHaveText('98.76%')
    await expect(list.getByTestId('score-combo').first()).toHaveText('3x')
    await expect(list.getByTestId('score-mod').first()).toHaveText('HD')
    await expect(list.getByTestId('score-rank').first()).toHaveAttribute('data-rank', 'SH')
    await expect(list.locator('[data-testid="osu-avatar-img"]').first()).toHaveAttribute('src', 'https://a.ppy.sh/11?1.png')
    const pb = page.getByTestId('score-personal-best')
    await expect(pb).toBeVisible()
    await expect(pb).toContainText('个人最好（第 57 名，共 321）')
    await expect(pb.getByTestId('score-username')).toHaveText('StubPlayer')
    await expect(pb.getByTestId('score-total')).toHaveText('812,345')
    expect(log.boardCalls).toEqual(['/api/osu/v2/beatmaps/75/scores?type=global&mode=osu'])

    // 右键官方条目：只有「Use these mods」（没有观看回放、删除）。
    await list.getByTestId('score-row').first().click({ button: 'right' })
    await expect(page.getByRole('menuitem')).toHaveText([zhScores['scores.menu.use_mods']])
    await page.keyboard.press('Escape')

    await list.getByTestId('score-row').first().click()
    await expect(page.getByTestId('results')).toBeVisible()
    await expect(page.getByTestId('results-score')).toHaveText('1,000,000')
    await expect(page.getByTestId('results-replay')).toHaveCount(0)
    await expect(page.getByTestId('results-band-unavailable')).toContainText(zhScores['scores.detail.reason_online_score'])
    // 判定计数读官方的 statistics（great 2、ok 1）。
    await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('2')
    await expect(page.getByTestId('results-breakdown-count-ok')).toHaveText('1')
    await expect(page.getByTestId('playfield-stage')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('没有 beatmapId 的难度（本地导入、未上架）：明确提示，不发请求', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installOnlineRelay(page)
    await openOnlineRanking(page, [0], { signedIn: true })
    await chooseGlobal(page)
    const state = page.getByTestId('score-online-state')
    await expect(state).toHaveAttribute('data-online-state', 'beatmapUnavailable')
    await expect(state).toContainText(zhScores['scores.online.beatmap_unavailable_caption'])
    await page.waitForTimeout(800)
    expect(log.boardCalls).toEqual([])
    expect(errors).toEqual([])
  })

  test('429：显示「暂时不可用」，不自动重试', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installOnlineRelay(page, () => ({ status: 429, body: { error: 'too_many_requests' } }))
    await openOnlineRanking(page, [75], { signedIn: true })
    await chooseGlobal(page)
    const state = page.getByTestId('score-online-state')
    await expect(state).toHaveAttribute('data-online-state', 'unavailable')
    await expect(state).toContainText(zhScores['scores.online.unavailable'])
    await page.waitForTimeout(3000)
    expect(log.boardCalls.length).toBe(1)
    // 429 那一下浏览器自己会记一条资源加载失败（不是产品代码写的）；其余一律不许有。
    const networkLine = /Failed to load resource: the server responded with a status of 429/
    expect(errors.filter((e) => !networkLine.test(e))).toEqual([])
  })

  test('快速翻谱面：全局选中停留不满 500 ms 的谱面一律不发榜请求，只有停下来的那张发一次', async ({ page }) => {
    const errors = collectPageErrors(page)
    const log = await installOnlineRelay(page)
    // 在页面里按同一个时钟（`performance.now()`）记两件事：发出的榜请求、全局选中换成了谁（`data-global-diff-key`）。
    // 「停留」量的是全局选中（官方在线榜跟的是全局谱面，`BeatmapLeaderboardWedge.cs:241-264`），它本身有选歌防抖（150 ms，`SongSelect.cs:63-69`）；
    // 机器忙时全局选中可能在某一张上停满 500 ms，那一张发请求是对的，所以按停留时长判，不按次数硬卡。
    await page.addInitScript(() => {
      const g = globalThis as { __owD2Log?: { t: number; what: string }[] }
      g.__owD2Log = []
      const orig = window.fetch.bind(window)
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const m = /\/api\/osu\/v2\/beatmaps\/(\d+)\/scores/.exec(url)
        if (m) g.__owD2Log!.push({ t: performance.now(), what: `req:${m[1]}` })
        return orig(input, init)
      }
    })
    await openOnlineRanking(page, [101, 102, 103, 104, 105, 106], { signedIn: true })
    await chooseGlobal(page)
    await expect(page.getByTestId('score-list').getByTestId('score-row')).toHaveCount(3)
    expect(log.boardCalls.length).toBe(1)
    await page.evaluate(() => {
      const g = globalThis as { __owD2Log?: { t: number; what: string }[] }
      const main = document.querySelector('[data-testid="song-select"]')!
      g.__owD2Log!.push({ t: performance.now(), what: `sel:${main.getAttribute('data-global-diff-key')}` })
      new MutationObserver(() => g.__owD2Log!.push({ t: performance.now(), what: `sel:${main.getAttribute('data-global-diff-key')}` })).observe(main, { attributes: true, attributeFilter: ['data-global-diff-key'] })
    })
    // 焦点离开范围下拉（↓ 在下拉上是展开菜单），交给选歌页的全局键位；再连按 5 次 ↓，每次间隔 250 ms：
    // 长过选歌防抖（150 ms，每一下都落成全局选中），短过榜的停留门槛（500 ms）。间隔再短，选歌防抖自己就把 5 下并成一次，测不到榜的停留。
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const firstVersion = await page.getByTestId('selected-version').textContent()
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('ArrowDown')
      await page.waitForTimeout(250)
    }
    await expect(page.getByTestId('selected-version')).not.toHaveText(firstVersion ?? '')
    await page.waitForTimeout(1500)

    const entries = await page.evaluate(() => (globalThis as { __owD2Log?: { t: number; what: string }[] }).__owD2Log!)
    const start = entries.findIndex((e) => e.what.startsWith('sel:'))
    const tail = entries.slice(start)
    // 难度文件 dN.osu 的 BeatmapID 是 100 + N（`buildOnlineOsz`）。
    const idOf = (key: string): string => String(100 + Number(/d(\d+)\.osu$/.exec(key)?.[1] ?? Number.NaN))
    const spans: { id: string; from: number; to: number }[] = []
    for (const e of tail) {
      if (!e.what.startsWith('sel:')) continue
      if (spans.length > 0) spans[spans.length - 1]!.to = e.t
      spans.push({ id: idOf(e.what.slice(4)), from: e.t, to: Number.POSITIVE_INFINITY })
    }
    const requests = tail.filter((e) => e.what.startsWith('req:')).map((e) => ({ id: e.what.slice(4), t: e.t }))
    const trace = `选中：${spans.map((s) => `${s.id}@${Math.round(s.from)}`).join(' ')}；请求：${requests.map((r) => `${r.id}@${Math.round(r.t)}`).join(' ')}`
    expect(spans.length, `翻歌期间全局选中至少换了两次（否则没测到「快速翻」）。${trace}`).toBeGreaterThanOrEqual(3)
    for (const r of requests) {
      const span = spans.find((s) => s.from <= r.t && r.t < s.to)
      expect(span?.id, `请求的就是当时的全局选中。${trace}`).toBe(r.id)
      expect(r.t - span!.from, `请求前全局选中已停留 ≥ 500 ms（计时器容差 10 ms）。${trace}`).toBeGreaterThanOrEqual(490)
    }
    const passedQuickly = spans.slice(1, -1).filter((s) => s.to - s.from < 500).map((s) => s.id)
    expect(requests.filter((r) => passedQuickly.includes(r.id)), `停留不满 500 ms 的谱面不发请求。${trace}`).toEqual([])
    const last = spans[spans.length - 1]!
    expect(requests.filter((r) => r.id === last.id), `停下来的那张发且只发一次。${trace}`).toHaveLength(1)
    expect(errors).toEqual([])
  })
})
