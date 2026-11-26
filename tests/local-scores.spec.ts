// 29 号票：本地成绩——排行榜标签、成绩列表与清空入口。
//
// 覆盖票面 5 条验收条（第 4 条按官方口径）：
//   1. 打完一局后回到选歌页，能在排行榜标签里看到这条成绩
//   2. 点击可重放，判定结果与原局一致
//   3. 按日期与分数排序可用
//   4. 重导入同一张图、内容变了之后，旧成绩不再列出，记录仍在成绩库里（官方 `LeaderboardManager.cs:74-81`）
//   5. 清空入口（难度面板右键菜单「清空本地成绩」，官方 `SoloSongSelect.cs:88-91`）可用且有二次确认
//
// 真实点击命中的技法照抄 `tests/gameplay-osu-tracer.spec.ts`/`tests/results-screen.spec.ts`
// 已验证可行的 `installTrackTimeCapture` + rAF 轮询 pointerdown/pointerup 手法，不重新发明。
// 排序这一条与"打击是否命中"无关，直接写 IndexedDB 种子数据（与 `src/scores/scoreStore.ts` 落到
// 磁盘上的字节形状完全一致——同一套 `idb-keyval` 无 keyPath/外部键约定，见该文件头注释），
// 把断言收窄到"排序函数对这批数据的输出顺序"这个真正要测的行为，避免让判定命中的时序抖动
// 波及这条无关的断言；重导入/清空两条仍然走真实的打一局 → 落库路径，因为它们本来就要验证
// 那条落库路径本身。
//
// 重导入用例里「等替换落库」读库里难度的 md5 变了（`tests/helpers/libraryFacts.ts`），再核集合面板与难度面板各只有一个（旧版没被替换会多出来）。md5 落库先于列表刷新，
// 所以这一等不单独保证「点之前列表已换完」；后一半由 35b 的 `reacquireSelectionAfterImport` 兜底
// （导入完成后按最后选中的那一行重新认领替换版的难度），本用例随后断言「旧成绩不再列出」，仍然会撞上任何认领失败
// （认领失败时选中项停在旧难度上，旧成绩的 md5 等于它，会被列出来）。
//
// ⚠️ 本文件按 29 号票所有权约束只写、不跑（票面硬约束 3："绝不跑 npx playwright test"）——由
// leader 事后统一跑，见本票最终报告。
import { selectOption } from './helpers/dropdown'
import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { difficultyMd5s, storedScoreIds, waitForDifficultyMd5Change } from './helpers/libraryFacts'
import { openRowMenu, pick } from './helpers/panelMenu293'

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

function buildOsu(version: string, setId: number, circles: CircleFixture[] = CIRCLES): string {
  const objects = circles.map((c) => `${c.x},${c.y},${c.timeMs},${c === circles[0] ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:29 号票 本地成绩
TitleUnicode:29 号票 本地成绩
Artist:29-agent
ArtistUnicode:29-agent
Creator:29-agent
Version:${version}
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

[HitObjects]
${objects}
`
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'song.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 完美演奏一局：导入谱面 → 开始 → 精确点击全部命中圈 → 等结算页出现。
 *
 * 02b 号票收口轮（2026-09-23）：原先自己实现的"rAF 轮询 __owCurrentTrackTimeMs() 等到命名时刻
 * 再点击"手法与 `gameplay-osu-tracer.spec.ts`/`results-screen.spec.ts` 曾经的写法完全同形，
 * 本文件里跟着它的 `expect(originalRankText).toBe('SS')`（第 135 号测试）同样精确到 Great 级别，
 * 同样会在 GPU 并发争用下把点击落点判晚。改用两处已经收口的共用实现
 * `playCirclesPreciselyUntilTimedIn()`（`tests/helpers/gameplayReady.ts`，前进式确定性 seek +
 * 先证明再算数 + 经选歌页整局重开，详见该函数头注释）。 */
async function playOnePerfectRound(
  page: import('@playwright/test').Page,
  testInfo: import('@playwright/test').TestInfo,
  circles: CircleFixture[] = CIRCLES,
): Promise<void> {
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })

  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  // 与夹具 OverallDifficulty:0 一致，不手写常量——见 difficultyRanges.ts GREAT_WINDOW_RANGE。
  const greatWindowMs = odToHitWindows(0).great
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: greatWindowMs - 15 })

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
}

async function selectFirstDifficulty(page: import('@playwright/test').Page): Promise<void> {
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：导入后唯一的一行已被自动选中，再点它 = 开局
  await page.getByTestId('start-difficulty').first().waitFor({ state: 'visible' })
}

test('打完一局后排行榜标签能看到这条成绩，点击可重放且判定结果与原局一致', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const osz = buildOsz(buildOsu('Round1', 900101))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'round1.osz', mimeType: 'application/octet-stream', buffer: osz })
  await selectFirstDifficulty(page)

  // 打之前：排行榜标签是空态。
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-empty')).toBeVisible()
  await page.getByTestId('details-tab').click()

  await playOnePerfectRound(page, test.info())
  const originalScoreText = await page.getByTestId('results-score').textContent()
  const originalRankText = await page.getByTestId('results-rank').textContent()
  const originalAccuracyText = await page.getByTestId('results-accuracy').textContent()
  // 303：统计面板默认隐藏，先点已展开的成绩卡（原值：统计随结算页出现即可见 → 新值：先点卡；理由：官方 `StatisticsPanel.StartHidden`，`:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  // 30 号票：这些统计之后在成绩详情页由回放重新算出，必须与原局结算页逐项一致。
  const originalUrText = await page.getByTestId('results-unstable-rate').textContent()
  const originalGreatText = await page.getByTestId('results-breakdown-count-great').textContent()
  const originalAvgErrorText = await page.getByTestId('results-average-error').textContent()
  // 完美演奏——弱断言"两边一致"不足以防住"两边同时错"（CLAUDE.md 记录的教训），这里先钉死一个
  // 具体的非零下限：4 个圆圈全部 300 分内命中，总分不可能是 0 或退化值。
  expect(Number(originalScoreText!.replace(/,/g, ''))).toBeGreaterThan(100_000)
  // 结算页展示层把非银色 `ScoreRank.X` 渲染成文本 "SS"（`src/screens/resultsRank.ts`
  // `computeRankDisplay` 的 `case ScoreRank.X: return { text: 'SS', ... }`，`Results.svelte:135-137`
  // 直接渲染 `rankDisplay.text`）——这里断言的是结算页真正会显示的文本，不是内部枚举名。
  expect(originalRankText).toBe('SS')

  // 303：统计面板还开着，返回键先收面板（官方 `ResultsScreen.OnBackButton`，`:427-436`）：先收起它，再返回选歌页。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeHidden()
  await page.getByTestId('results-back').click()
  await selectFirstDifficulty(page)
  await page.getByTestId('ranking-tab').click()

  await expect(page.getByTestId('score-empty')).not.toBeVisible()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  await expect(page.getByTestId('score-total')).toHaveText(originalScoreText!)
  await expect(page.getByTestId('score-rank')).toHaveText(originalRankText!)
  await expect(page.getByTestId('score-accuracy')).toHaveText(originalAccuracyText!)

  // 点击重放：判定结果必须与原局逐字段一致，不是"看起来差不多"。
  // 第 3 次终态核实（opus，2026-09-23）K1：观看回放是另一次真正的跨局边界（新的 `Gameplay`
  // 挂载，`loadTrack()` 重新 decode 出全新的 `AudioBuffer` 对象）——`playOnePerfectRound` 那一局
  // 的主音轨此刻已经 stop() 过，这里不先 reset 的话 `trackTime.ts` 现在会显式抛错（见该文件
  // 「第 3 次终态核实」K1 段），不是像旧版本那样静默给错数字。本用例不读 `__owCurrentTrackTimeMs()`，
  // 之前能侥幸不报错纯属旧实现的静默容忍，不是真的不需要跨这道边界。
  // 30 号票：点卡片先进成绩详情页，统计由回放重新算出，与原局结算页逐项一致（总分 / 评级 / 准确率 / 最大连击 / 判定计数 / UR / 平均偏差）。
  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('results-score')).toHaveText(originalScoreText!)
  await expect(page.getByTestId('results-rank')).toHaveText(originalRankText!)
  await expect(page.getByTestId('results-accuracy')).toHaveText(originalAccuracyText!)
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '4')
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText(originalGreatText!)
  // 303：详情页是新的结算页实例，统计面板默认隐藏：先点卡展开（原值：统计随页出现即可见 → 新值：先点卡）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await expect(page.getByTestId('results-unstable-rate')).toHaveText(originalUrText!)
  await expect(page.getByTestId('results-average-error')).toHaveText(originalAvgErrorText!)

  // 从详情页的「回放」进回放，放完的结算页同样一致。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(originalScoreText!)
  await expect(page.getByTestId('results-rank')).toHaveText(originalRankText!)
  await expect(page.getByTestId('results-accuracy')).toHaveText(originalAccuracyText!)
  await expect(page.getByTestId('results-max-combo')).toHaveAttribute('data-count', '4')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

test('排序：日期/分数两档都能按预期顺序展示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const osz = buildOsz(buildOsu('SortFixture', 900102))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'sort.osz', mimeType: 'application/octet-stream', buffer: osz })
  await selectFirstDifficulty(page)

  const meta = await page.evaluate(async () => {
    return new Promise<{ title: string; artist: string; version: string; beatmapMd5: string }>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (e) => {
          const sets = (e.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
          resolve(sets[0].sets[0])
        }
      }
    })
  })

  // 种子三条记录——直接写 IndexedDB（与生产环境相同的 `idb-keyval` 无 keyPath、外部键约定，
  // 见 `src/storage/kvStore.ts` 头注释），跳过"必须真的打一局"这个与排序逻辑本身无关的前置条件，
  // 断言收窄到"排序函数对这批数据的输出顺序"这个真正要测的行为。
  await page.evaluate(async ({ meta }) => {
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
    const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
    const replay = { formatVersion: 1, mode: 'osu', mods: [], frames: [] }
    // 分数排名与日期排名故意错开（最高分是最旧的一局，最低分是最新的一局）——种子数据的两种排序
    // 顺序必须不同，否则"排序下拉框什么都不做也照样绿"（上一轮核实方证伪 #4）。
    const records = [
      { id: 'seed-low', beatmapMd5: meta.beatmapMd5, mode: 'osu', title: meta.title, artist: meta.artist, version: meta.version,
        totalScore: 500_000, accuracy: 0.8, highestCombo: 50, rank: 1, mods: [], playedAt: Date.parse('2026-03-01') },
      { id: 'seed-high', beatmapMd5: meta.beatmapMd5, mode: 'osu', title: meta.title, artist: meta.artist, version: meta.version,
        totalScore: 900_000, accuracy: 0.95, highestCombo: 90, rank: 3, mods: [], playedAt: Date.parse('2026-01-01') },
      { id: 'seed-mid', beatmapMd5: meta.beatmapMd5, mode: 'osu', title: meta.title, artist: meta.artist, version: meta.version,
        totalScore: 700_000, accuracy: 0.88, highestCombo: 70, rank: 2, mods: [], playedAt: Date.parse('2026-02-01') },
    ]
    for (const r of records) {
      await putKv(recordsDb, 'records', r.id, r)
      await putKv(replaysDb, 'replays', r.id, replay)
    }
  }, { meta })

  await reloadToSongSelect(page)
  await selectFirstDifficulty(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(3)

  // 默认排序是「分数」——官方 `OsuConfigManager.cs:45`
  // `SetDefault(OsuSetting.BeatmapLeaderboardSortMode, LeaderboardSortMode.Score)`，
  // 不是日期（leader 裁定按官方改，见 `src/scores/LeaderboardPanel.svelte` 头注释）。
  // 最高分（900000，playedAt 最旧）必须排最前，证明默认真的是按分数而不是按日期。
  await expect(page.getByTestId('score-sort')).toHaveAttribute('data-value', 'score')
  const scoreOrder = await page.getByTestId('score-total').allTextContents()
  expect(scoreOrder).toEqual(['900,000', '700,000', '500,000'])

  // 切到日期：最近的一局（2026-03-01，500000）必须排最前——这条顺序与按分数排序时完全相反，
  // 如果排序下拉框是摆设，这个断言会红。
  await selectOption(page.getByTestId('score-sort'), 'date')
  const dateOrder = await page.getByTestId('score-total').allTextContents()
  expect(dateOrder).toEqual(['500,000', '700,000', '900,000'])

  expect(errors).toEqual([])
})

test('重导入后旧成绩不再列出；右键菜单清空本地成绩要二次确认', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  const SET_ID = 900103
  const oszA = buildOsz(buildOsu('Replaceable', SET_ID, CIRCLES))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'a.osz', mimeType: 'application/octet-stream', buffer: oszA })
  await selectFirstDifficulty(page)
  await playOnePerfectRound(page, test.info())
  await page.getByTestId('results-back').click()
  // 02b 收口重做（诊断 `.tmp/diag-39b-s2/report-s2b.md`，2026-09-23）：这条用例本来就要在同一个
  // 页面会话里打第二局（下面重导入之后的 CIRCLES_B）——跨局边界必须先重新武装起播捕获闩锁，见
  // `tests/helpers/trackTime.ts` `__owResetTrackTimeCapture()` 头注释「只在真正的跨局边界调用」段。
  // 第 3 次终态核实（opus，2026-09-23）K1：如果漏调这一步，`trackTime.ts` 现在会在"当前追踪的
  // 主音轨已经 stop() 过，又冒出一个不同的、时长像主音轨的 buffer"时显式抛错（不再是旧版"按第一局
  // 旧锚点静默外推出错误数字"，也不是本文件曾经写过的"已知的非主音轨 buffer 黑名单"——那套黑名单
  // 设计已在收口第 3 轮整个删掉，换成时长判据，见 `trackTime.ts` 头注释「第 2 次终态核实」第 1 条）
  // ——这正是"先证明再算数"要的效果：错误从"悄悄给错数字"变成"响亮地抛错"，而不是本函数新引入
  // 的问题。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())

  // 同一个 BeatmapSetID + 同一个 Version，但内容变了（物件坐标/数量不同）——触发"替换"而不是
  // "独立导入"（`storage/import.ts` 头注释裁定的路径）。
  const CIRCLES_B: CircleFixture[] = [
    { x: 150, y: 120, timeMs: 300 },
    { x: 420, y: 130, timeMs: 900 },
  ]
  const oszB = buildOsz(buildOsu('Replaceable', SET_ID, CIRCLES_B))
  const [oldMd5] = await difficultyMd5s(page, 'Replaceable')
  expect(oldMd5, '前提：a.osz 的难度已在库里').toMatch(/^[0-9a-f]{32}$/)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'b.osz', mimeType: 'application/octet-stream', buffer: oszB })
  // 第 3 次终态核实（opus，2026-09-23）的顺序竞态：`selectFirstDifficulty` 等的是"第一行可见"，但旧的 a.osz 那一行本来就可见——
  // 如果在 `handleFiles()`/`refresh()`（`SongSelect.svelte`）真正把 `sets` 换成含 b.osz 的新内容**之前**就点了下去，
  // 选中项会指向旧内容（核实方 mL 构造：`handleFiles` 里人为插入 1500ms 延迟，超时设多长都没用）。所以先等替换真的落库
  // （库里这个难度的 md5 换成了新内容的），再核列表只剩一个集合 / 一个难度，再选难度；之后的列表刷新与选中项认领见文件头注释。
  await waitForDifficultyMd5Change(page, 'Replaceable', oldMd5!)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await selectFirstDifficulty(page)
  await page.getByTestId('ranking-tab').click()

  // 旧成绩打在 a.osz 的内容上，md5 不是这份难度现在的 ⇒ 不再列出（这份新内容还没打过，排行榜是空的）。
  await expect(page.getByTestId('score-empty')).toBeVisible()
  await expect(page.getByTestId('score-row')).toHaveCount(0)
  // 记录本身没删：成绩库里仍是那一条（官方旧难度软删除、成绩跟着它走，`BeatmapImporter.cs:117-120`）。
  expect(await storedScoreIds(page)).toHaveLength(1)

  // 现在打新版本一局，验证清空入口的二次确认：取消不删，按住 500ms 才真正删除。
  await page.getByTestId('details-tab').click()
  await playOnePerfectRound(page, test.info(), CIRCLES_B)
  await page.getByTestId('results-back').click()
  await selectFirstDifficulty(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)

  // 清空入口：难度面板右键菜单的「清空本地成绩」。
  await openRowMenu(page, page.getByTestId('beatmap-row').first())
  await pick(page, 'clear-scores')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).not.toBeVisible()
  await expect(page.getByTestId('score-row')).toHaveCount(1) // 取消不删

  await openRowMenu(page, page.getByTestId('beatmap-row').first())
  await pick(page, 'clear-scores')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const confirmBtn = page.getByTestId('confirm-dialog-confirm')
  const box = await confirmBtn.boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  // 点一下立即松开不应该触发删除——必须按住满 500ms。快速 down/up 只重置按住进度，
  // 不关闭对话框（`ConfirmDialog.svelte` 的 `stopHold` 只清 `holdProgress`，不调用 `onCancel`）
  // ——这与官方 `HoldToConfirmContainer` 的行为一致：松早了允许原地重试，不强制回到取消态。
  // 因此这里不重新走一遍右键菜单（它此刻被打开的 `.cd-overlay` 盖住，点下去会被 Playwright 判定为遮罩拦截并超时——见证伪 #3），
  // 而是在同一个仍然打开的对话框上直接补一次完整的 500ms 按住。
  await page.mouse.up()
  await page.waitForTimeout(100)
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()

  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
  await expect(page.getByTestId('score-empty')).toBeVisible()
  // 清的是这份难度（新内容）的成绩；旧版本那条不属于它，照官方 `ScoreManager.Delete(beatmapInfo)`（`ScoreManager.cs:183-190`）留在库里。
  expect(await storedScoreIds(page)).toHaveLength(1)

  expect(errors).toEqual([])
})
