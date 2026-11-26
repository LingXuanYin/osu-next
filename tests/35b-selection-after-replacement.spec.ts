// 35b 号追加票：重导入替换之后，选歌页按官方规则重新取选中项（DEBTS D14）。
//
// 官方规则（逐行出处见 `src/screens/songSelectReacquire.ts` 头注释）：
//   ① 替换版里按 OnlineID（> 0）→ 难度名 + 模式认领对应难度并选中它（`BeatmapCarousel.cs:240-290`）；
//   ② 认领不到时走 `SongSelect.cs:588-640` `ensureGlobalBeatmapValid`：旧难度所在集合已标删、没有
//      可选难度 ⇒ `SetDefault` → `NextRandom`，随机。
//
// 两条用例各钉一个分支，断言全是数值 / 文案：
//   1. 同名难度认领：面板 CS/OD 读数 = 替换版那份难度的值（不是旧版的、也不是替换版第一个难度的），
//      高亮行是替换版那一行；旧成绩（打在 v1 BetaDiff 上）不再列出，记录仍在成绩库里（官方 `LeaderboardManager.cs:74-81`）。
//   2. 无对应难度：`Math.random` 钉成 0.999999 ⇒ 随机落在按曲名排序的最后一行（干扰集合），面板读数
//      是干扰集合的值——既不是过期的旧难度，也不是「替换版第一个难度」。
//
// 修复前（`refresh()` 不重新绑定 `selected`）两条都红在第一个 `.ss-row.active` 断言上：选中项还指着
// 已被删除的旧集合，列表里没有任何一行是高亮的。
//
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：选歌页默认结构改成「集合面板 + 展开集合的难度面板」之后——
//   C1：导入后 `beatmap-row` 数不再等于难度总数 ⇒ 改数集合面板 `beatmap-set`；
//   C2/C3：文件名只显示在单独成行的难度面板上（R37：集内难度面板不带），未展开集合的难度行没挂载 ⇒ 选难度走 `selectDifficulty`，
//          v1/v2 不再靠文件名区分，靠集合面板个数（旧版没被替换会多出一个集合）和 CS/OD 读数；
//   C5：集合面板不用 `ss-row`，`.ss-row.active` 仍只数难度面板，不改。
// 用例 2 末尾补一段：展开替换后的集合，证明替换版的难度确实进了库（原先靠 `RenamedDiff` 行计数，现在它在未展开的集合里不挂载）。
//
// ⚠️ 本机不跑浏览器（CLAUDE.md），本文件由 leader 在云 GPU 服务器的槽位里跑。夹具全部现场合成，
// 不含任何真实社区谱面。
import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { difficultyRow, expandSet, selectDifficulty } from './helpers/songSelect43o'
import { storedScoreIds, waitForDifficultyInLibrary, waitForDifficultyMd5Change } from './helpers/libraryFacts'

const TITLE = '35b 选中项重取'
const ARTIST = '35b-agent'
/** 曲名排序（`songSelectFilter.ts` `SORT_KEY.title`：小写后逐码元比较）恒排在 `TITLE` 之后——用例 2
 *  靠这一点确定「最后一行」是谁。 */
const DISTRACTOR_TITLE = 'zz 35b distractor'

function buildOsu(opts: { title?: string; version: string; setId: number; cs: number; od: number; x?: number }): string {
  const title = opts.title ?? TITLE
  const x = opts.x ?? 100
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:${ARTIST}
ArtistUnicode:${ARTIST}
Creator:${ARTIST}
Version:${opts.version}
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:${opts.cs}
OverallDifficulty:${opts.od}
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${x},100,300,5,0,0:0:0:0:
`
}

/** 0.5 秒静音 WAV——够 `loadOszNarrow` 解析出音频文件；比 1ms 的版本少一些预览循环空转。 */
function silentWav(): Uint8Array {
  const dataBytes = 22050 * 2
  const bytes = new Uint8Array(44 + dataBytes)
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
  view.setUint32(40, dataBytes, true)
  return bytes
}

/** 条目顺序 = zip 中央目录顺序 = 集合内难度的存储顺序（`osz.ts` 按解压顺序建 `difficulties`），
 *  用例 1 靠它把「替换版第一个难度」安排成不是被认领的那个。 */
function buildOsz(entries: Array<[filename: string, osuText: string]>): Buffer {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  for (const [filename, osuText] of entries) files[filename] = new TextEncoder().encode(osuText)
  return Buffer.from(zipSync(files))
}

function oszFile(name: string, buffer: Buffer): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: 'application/octet-stream', buffer }
}

/** 详情面板某一项的读数（`SongSelect.svelte` `.ss-stat-block`：`<div class="ss-stat" data-stat="OD">…<strong>8</strong></div>`）。
 *  43d 起改用 `data-stat` 钩子，不再按文字前缀匹配（读数前多了装饰条元素 `span.ss-stat-bar`）。
 *  43d R2：读数改成官方的 `"0.##"`（`BeatmapTitleWedge.StatisticDifficulty.cs:158`），整数不再补两位小数。 */
function statValue(page: Page, label: 'CS' | 'OD'): Locator {
  return page.getByTestId('difficulty-stats').locator(`[data-stat="${label}"] strong`)
}

const distractorOsz = buildOsz([
  ['distractor.osu', buildOsu({ title: DISTRACTOR_TITLE, version: 'DistractorDiff', setId: 835099, cs: 7, od: 9, x: 300 })],
])

test('同名难度认领：替换后面板指向替换版的同名难度，旧版本的成绩不再列出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const SET_ID = 835001
  const v1 = buildOsz([
    ['alpha.osu', buildOsu({ version: 'AlphaDiff', setId: SET_ID, cs: 4, od: 1 })],
    ['beta.osu', buildOsu({ version: 'BetaDiff', setId: SET_ID, cs: 3, od: 2 })],
  ])
  await page.getByTestId('osz-file-input').setInputFiles([oszFile('35b-distractor.osz', distractorOsz), oszFile('35b-a-v1.osz', v1)])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  // 种一条绑在 v1 BetaDiff 上的本地成绩（手法同 `library-management.spec.ts` 删除用例）：读出真实
  // beatmapMd5 再直接写 `osu-web-scores`。`allScores` 只在挂载时读，所以种完要刷新一次。
  const betaV1Md5 = await page.evaluate(async () => {
    return new Promise<string>((resolve, reject) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (e) => {
          const sets = (e.target as IDBRequest).result as Array<{ filename: string; sets: Array<{ version: string; beatmapMd5: string }> }>
          const md5 = sets.find((s) => s.filename === '35b-a-v1.osz')?.sets.find((d) => d.version === 'BetaDiff')?.beatmapMd5
          if (md5) resolve(md5)
          else reject(new Error('库里找不到 35b-a-v1.osz 的 BetaDiff'))
        }
      }
    })
  })
  expect(betaV1Md5).toMatch(/^[0-9a-f]{32}$/)
  await page.evaluate(
    async ({ beatmapMd5, title, artist }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('osu-web-scores', 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('records')) req.result.createObjectStore('records')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      const record = {
        id: 'seed-35b-beta-v1',
        beatmapMd5,
        mode: 'osu',
        title,
        artist,
        version: 'BetaDiff',
        totalScore: 765_432,
        accuracy: 0.9,
        highestCombo: 1,
        rank: 3,
        mods: [],
        playedAt: Date.now(),
      }
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('records', 'readwrite')
        tx.objectStore('records').put(record, record.id)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    },
    { beatmapMd5: betaV1Md5, title: TITLE, artist: ARTIST },
  )
  await reloadToSongSelect(page)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  // 选中 v1 的 BetaDiff，先钉住「替换前」的读数与成绩归属，作为对照。
  await selectDifficulty(page, { set: TITLE, version: 'BetaDiff' })
  const active = page.locator('.ss-row.active')
  await expect(active).toHaveCount(1)
  await expect(active).toContainText('BetaDiff')
  await expect(statValue(page, 'CS')).toHaveText('3')
  await expect(statValue(page, 'OD')).toHaveText('2')
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  await expect(page.getByTestId('score-total')).toHaveText('765,432')
  await page.getByTestId('details-tab').click()

  // v2：同一 BeatmapSetID，两个难度内容都变了；AlphaDiff 排在第一个——「替换版第一个难度」这种错误
  // 回落会选到它（CS 6 / OD 4），而官方规则认领的是同名的 BetaDiff（CS 5 / OD 8）。
  const v2 = buildOsz([
    ['alpha.osu', buildOsu({ version: 'AlphaDiff', setId: SET_ID, cs: 6, od: 4, x: 200 })],
    ['beta.osu', buildOsu({ version: 'BetaDiff', setId: SET_ID, cs: 5, od: 8, x: 250 })],
  ])
  await page.getByTestId('osz-file-input').setInputFiles(oszFile('35b-a-v2.osz', v2))
  // 同步点：库里 BetaDiff 的 md5 换成了 v2 的。
  await waitForDifficultyMd5Change(page, 'BetaDiff', betaV1Md5)
  // 旧版被替换（不是并存）：库里仍是两个集合（干扰集合 + 替换后的那个）；替换版的集合因为选中项回到了它的 BetaDiff 而展开，两个难度面板。
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(2)

  // 选中项已经重新取到替换版的 BetaDiff——没有再点任何一行。
  await expect(active).toHaveCount(1)
  await expect(active).toContainText('BetaDiff')
  await expect(statValue(page, 'CS')).toHaveText('5')
  await expect(statValue(page, 'OD')).toHaveText('8')

  // 旧成绩：难度名照旧是 BetaDiff，但 md5 已不是这份难度现在的 ⇒ 不再列出（官方旧难度软删除、成绩跟着它走，`BeatmapImporter.cs:117-120`）。
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-empty')).toBeVisible()
  await expect(page.getByTestId('score-row')).toHaveCount(0)
  // 记录本身没删，还在成绩库里。
  expect(await storedScoreIds(page)).toContain('seed-35b-beta-v1')

  expect(errors).toEqual([])
})

test('无对应难度：替换版里找不到同名难度时按官方回落随机重选，不停在已删除的旧难度上', async ({ page }) => {
  const errors = collectPageErrors(page)
  // ⚠️ 随机源**从第一次导入之前就钉**（`addInitScript` 先于页面脚本）：
  //   35c 之后本用例会走**两次**随机回落——① 首次导入完成时的"无选中 ⇒ 随机"（`SongSelect.cs:610-615`
  //   那条，35c 之前不存在），② v2 替换之后的回落。两次读的是同一颗随机源、同一份随机状态（43h），
  //   每一次都要钉死，否则用例不确定（43h 起①的结果不再进 ②的池，见下面断言处的推导；钉法保留）。
  //   （35c 时期的记录，那时①的结果会进 ②的池：第一次跑（stage 2b）正是漏了这一点：①用了真随机、恰好抽中干扰集合 ⇒ ②的池只剩替换集合 ⇒
  //    期望 `RenamedDiff` 通过；stage 2c 那次①抽中了替换集合 ⇒ ②的池只剩干扰集合 ⇒ 实得
  //    `DistractorDiff`，红。同一份代码两种结果 ⇒ 这就是"用例不确定"的又一个实例。）
  await page.addInitScript(() => {
    const w = globalThis as { __ow35cRandom?: () => number }
    w.__ow35cRandom = () => 0.999999
  })
  await gotoSongSelect(page)

  const SET_ID = 835002
  const v1 = buildOsz([['gone.osu', buildOsu({ version: 'GoneDiff', setId: SET_ID, cs: 2, od: 1 })]])
  await page.getByTestId('osz-file-input').setInputFiles([oszFile('35b-distractor.osz', distractorOsz), oszFile('35b-b-v1.osz', v1)])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  await selectDifficulty(page, { set: TITLE, version: 'GoneDiff' })
  const active = page.locator('.ss-row.active')
  await expect(active).toHaveCount(1)
  await expect(active).toContainText('GoneDiff')
  await expect(statValue(page, 'OD')).toHaveText('1')

  // `Math.random` 也钉上：喂给**点唱机洗牌**与主菜单起播（与 35c 的回落无关，但同样会让用例漂）。
  await page.evaluate(() => {
    const w = window as unknown as { __ow35bRandom?: () => number }
    w.__ow35bRandom = Math.random
    Math.random = () => 0.999999
  })

  // v2：同一 BeatmapSetID，唯一的难度改了名（BeatmapID 为 0，难度名也对不上）⇒ 认领不到。
  const v2 = buildOsz([['renamed.osu', buildOsu({ version: 'RenamedDiff', setId: SET_ID, cs: 6, od: 6, x: 260 })]])
  await page.getByTestId('osz-file-input').setInputFiles(oszFile('35b-b-v2.osz', v2))
  // 同步点：库里出现了 v2 的 RenamedDiff。
  await waitForDifficultyInLibrary(page, 'RenamedDiff')
  // 旧版被替换：仍是两个集合；回落选中的是干扰集合，替换后的集合没展开，它的难度面板不挂载（下面末尾展开它再核）。
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  await expect(difficultyRow(page, 'GoneDiff')).toHaveCount(0)

  // ⚠️ **43h 改动**（35c 时期这里期望 `RenamedDiff`，那个期望编码的是 35c 自己的历史口径「抽中的集合记进已访问」）。
  // 官方 `NextRandom()` 记进已访问与历史的是**取样前的选中项**、且只在它还在列表里时记
  // （`BeatmapCarousel.cs:983-995`，`pinned-b11b274d`；43h 起三个随机入口共用 `src/screens/songSelectRandom.ts`）：
  //   1) 首次导入完成、无选中 ⇒ 随机第 1 次：取样前没有选中项 ⇒ 什么都不记；集合池 [替换集合 v1, 干扰集合]，
  //      0.999999 ⇒ 池尾 = 干扰集合 ⇒ `DistractorDiff`。
  //   2) 手点 v1 的 `GoneDiff`（不调随机源；官方要到下一次 `NextRandom` 才把它记进去）。
  //   3) v2 替换后认领不到 ⇒ `SetDefault` → `NextRandom()`（随机第 2 次）。此时 `GoneDiff` 已不在列表里
  //      （`CurrentSelectionItem` 为空）⇒ 不记 ⇒ 已访问仍为空 ⇒ 集合池 [替换集合 v2, 干扰集合]（曲名排序，
  //      `zz` 在后）⇒ 0.999999 ⇒ 池尾 = 干扰集合 ⇒ `DistractorDiff`（CS 7 / OD 9，见本文件 `distractorOsz`）。
  // 「回落没有停在已删除的旧难度上」由下面的高亮行 + 读数证明：`GoneDiff` 的读数是 CS 2 / OD 1。
  await expect(active).toHaveCount(1)
  await expect(active).toContainText('DistractorDiff')
  await expect(statValue(page, 'CS')).toHaveText('7')
  await expect(statValue(page, 'OD')).toHaveText('9')

  // 替换版的难度确实进了库：展开替换后的集合（点集合面板 = 选推荐难度并展开，R15），难度面板是 `RenamedDiff`，读数是 v2 的 CS 6 / OD 6，没有 `GoneDiff`。
  await expandSet(page, TITLE)
  await expect(difficultyRow(page, 'RenamedDiff')).toHaveCount(1)
  await expect(difficultyRow(page, 'GoneDiff')).toHaveCount(0)
  await expect(active).toContainText('RenamedDiff')
  await expect(statValue(page, 'CS')).toHaveText('6')
  await expect(statValue(page, 'OD')).toHaveText('6')

  await page.evaluate(() => {
    const w = window as unknown as { __ow35bRandom?: () => number }
    if (w.__ow35bRandom) Math.random = w.__ow35bRandom
    delete w.__ow35bRandom
  })

  expect(errors).toEqual([])
})
