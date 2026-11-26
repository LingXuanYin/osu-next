// 35c 号追加票：选歌页「当前没有可用选中项」时的四条官方回落 + 随机的单位/历史（DEBTS D51）。
//
// 五条各一条用例，全部从真实入口操作，断言**具体**选中了哪一项（高亮行文本 + 详情面板读数）：
//   ① 隐藏当前选中的难度  ⇒ `SongSelect.cs:618-633` 同集合里第一个可选难度
//   ② 删除当前选中的集合  ⇒ `BeatmapCarousel.cs:160-234` 显示顺序上最近的一项（先向后、再向前）
//   ③ 没有任何选中项      ⇒ `SongSelect.cs:610-615` 随机（`carousel.NextRandom()`）
//   ④ 随机的单位与历史    ⇒ `BeatmapCarousel.cs:976-1000` / `:1066-1112` 先抽**集合**、
//                            `RandomPermutation` 保留已抽过的集合；且每项取该集合第一个可见难度
//   ⑤ 筛选后只剩一个集合  ⇒ `BeatmapCarousel.cs:519-565` `attemptSelectSingleFilteredResult`
//
// 随机分支的钉法：`SongSelect.svelte` 的 `randomSource()` 读 `globalThis.__ow35cRandom`
//（可注入的随机源，见该函数头注释），`addInitScript` 在页面脚本之前挂上它。
// ⚠️ 不用替换 `Math.random` 的办法（35b spec 那样）：同页还有别的随机消费者（点唱机洗牌、
//    主菜单起播），一起钉死会顺带改变与本用例无关的行为，把"钉住随机源"变成"钉住整页随机"。
//
// 修复前必红的判别点（每条都会在报告里对应一句"改前是什么"）：
//   ① 改前 `selected = null` ⇒ `.ss-row.active` 计数 0，而断言要求 1；
//   ② 改前 `selected = null` ⇒ 同上（且改前不会去取"显示顺序最近的一项"）；
//   ③ 改前保持空选 ⇒ 高亮行计数 0；
//   ④ 改前按难度行均匀抽 ⇒ 本用例的夹具（集合 A 只有 1 个难度、集合 B 有 3 个）在同一个随机值下
//      会选中 B 里的某一行，而用例要求选中 A 的唯一难度；
//   ⑤ 改前不自动选 ⇒ 高亮行计数 0。
//
// 43o 改动（原因码 C1、C2、C3、C4，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：默认结构下库里每个**集合**一个集合面板，难度面板只在选中的那个集合里。
//   - ① 的库是单个集合（自动选中并展开），`beatmap-row` 计数、按难度名取行原样成立，不改；
//   - ②③④⑤ 的多集合库：数量断言改按 `beatmap-set` 数；要点非选中集合里的某个难度走 `selectDifficulty`（点集合面板展开，再点那个难度）；
//   - 高亮行（`.ss-row.active`）现在是难度面板，文字里没有集合标题：「选中的是哪个集合」改读展开的那个集合面板（`expandedSet`），难度名与读数仍读高亮行与详情面板；
//   - ② 删除回落按官方 R23（`BeatmapCarousel.cs:160-234`）重推：在删除前的完整项列表上从选中项向后找第一个可选项，成组（默认结构）时可选项只有集合面板，
//     选中后取它的推荐难度（R22）——被删集合后面紧跟的是 `Cc 35c tail`，推荐难度 `TailDiff`，期望值与改前一致，推导路径不同；
//   - ③④ 的计数随机源 `rowsAtPick` 原先数 `beatmap-row`（导入后全部难度行都在），现在回落发生时没有任何选中项、没有展开的集合，难度面板一个也没挂载：改数 `beatmap-set`，
//     期望值是集合数（③ 3 个、④ 3 个），「导入原子性」的意图不变。
//
// 本机跑浏览器（CLAUDE.md 2026-10-12 本机执行环境裁定）：`node tools/local/e2e.mjs <槽位> <端口> --gpu tests/35c-selection-fallbacks.spec.ts`。夹具全部现场合成，
// 不含任何真实社区谱面。
import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { clickAtRest, selectAtRest } from './helpers/songSelect43v'
import { waitForConfirmDialogSettled } from './helpers/motion118'
import { deleteSetViaMenu, hideRowViaMenu } from './helpers/panelMenu293'

const ARTIST = '35c-agent'

function buildOsu(opts: { title: string; version: string; setId: number; cs: number; od: number; x?: number }): string {
  const x = opts.x ?? 100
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
CircleSize:${opts.cs}
OverallDifficulty:${opts.od}
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${x},100,300,5,0,0:0:0:0:
`
}

/** 0.5 秒静音 WAV——够 `loadOszNarrow` 解析出音频文件；与 35b spec 同一份夹具。 */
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

/** 条目顺序 = zip 中央目录顺序 = 集合内难度的存储顺序（`osz.ts` 按解压顺序建 `difficulties`）。 */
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
function statValue(page: Page, label: 'CS' | 'OD' | 'HP'): Locator {
  return page.getByTestId('difficulty-stats').locator(`[data-stat="${label}"] strong`)
}

/** 唯一的高亮行——五条用例都用它断言"具体选中了哪一项"。43o：高亮行是难度面板，文字里没有集合标题，集合读 `expandedSet`。 */
function activeRow(page: Page): Locator {
  return page.locator('.ss-row.active')
}

/** 43o：展开的那个集合面板（选中项所在的集合；同一时刻只有一个）。 */
function expandedSet(page: Page): Locator {
  return page.locator('[data-testid="beatmap-set"][aria-expanded="true"]')
}

/** 把 35c 的随机源钉成一个常数（`addInitScript`：先于页面脚本执行）。 */
async function pinRandom(page: Page, value: number): Promise<void> {
  await page.addInitScript((v) => {
    ;(globalThis as { __ow35cRandom?: () => number }).__ow35cRandom = () => v
  }, value)
}

/** ③④ 用的**计数**版随机源：钉死返回值，同时记录产品调用了几次、每次调用时列表里有几行。
 *
 *  两条都是"产品真的用了这颗源"的证据，而不是「测试自己的函数返回 0.999999」那种假前置——
 *  35c 的三轮红/绿/红就是被后者放过去的（前置每次都过，用例却不确定）：
 *   - `calls`：③ 的回落是产品里**唯一**读这颗源的地方 ⇒ `calls===0` 就说明回落压根没跑到
 *     （实测抓到这个数正是上一轮定位真因的钥匙）。
 *   - `rowsAtPick`：调用发生在产品内部，那一刻列表里已有几行是**原子性**的观测证据。
 *     批量导入后若只有部分集合就绪，回落会在"池还没满"时被用掉（例如只剩 1 个集合 ⇒ 走
 *     单集合自动选、随机根本没跑，或池只有 2 个集合 ⇒ 抽到别的集合）——那时 `rowsAtPick`
 *     会小于夹具总行数。断言它等于总行数，才能排除"确定性但证明不了 ③"的绿。 */
async function pinCountedRandom(page: Page, value: number): Promise<void> {
  await page.addInitScript((v) => {
    const w = globalThis as {
      __ow35cRandom?: () => number
      __ow35cCalls?: number
      __ow35cRowsAtPick?: number[]
    }
    w.__ow35cCalls = 0
    w.__ow35cRowsAtPick = []
    w.__ow35cRandom = () => {
      w.__ow35cCalls = (w.__ow35cCalls ?? 0) + 1
      w.__ow35cRowsAtPick!.push(document.querySelectorAll('[data-testid="beatmap-set"]').length) // 43o：回落时没有选中项，难度面板未挂载，数集合面板
      return v
    }
  }, value)
}

async function randomProbe(page: Page): Promise<{ calls: number; rowsAtPick: number[] }> {
  return page.evaluate(() => {
    const w = globalThis as { __ow35cCalls?: number; __ow35cRowsAtPick?: number[] }
    return { calls: w.__ow35cCalls ?? 0, rowsAtPick: w.__ow35cRowsAtPick ?? [] }
  })
}

async function importOsz(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(oszFile(name, buffer))
}

/** **一次** `setInputFiles` 传多个文件 ⇒ `handleFiles` 里只有一次 `importOszFiles` + 一次 `refresh()`
 *  （`SongSelect.svelte` 的 `handleFiles`），所以这些集合是**同一批**进入 `sortedRows` 的。
 *  ③④ 靠它构造"库里一下就有多个集合、且从没有过选中项"的可达初态。 */
async function importOszBatch(page: Page, files: Array<{ name: string; buffer: Buffer }>): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(files.map((f) => oszFile(f.name, f.buffer)))
}

/** 与 `library-management.spec.ts` 同一个手法：`ConfirmDialog` 的 dangerous 按钮要真实按住 500ms。 */
async function holdConfirm(page: Page): Promise<void> {
  await waitForConfirmDialogSettled(page) // 118：确认框 PopIn 750 ms 期间按钮在动（缩放 0.7 → 1），按着时会被动移出按钮；等它停稳再取包围盒
  const confirmBtn = page.getByTestId('confirm-dialog-confirm')
  const box = await confirmBtn.boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

// 标题都取 ASCII：曲名排序（`songSelectFilter.ts` `SORT_KEY.title` 小写后逐码元比较）下顺序确定，
// 用例里"第一个/最后一个集合是谁"不靠猜。
const SET_SINGLE = { title: 'Aa 35c single', setId: 835201 }
const SET_MULTI = { title: 'Bb 35c multi', setId: 835202 }

const singleOsz = buildOsz([
  ['only.osu', buildOsu({ title: SET_SINGLE.title, version: 'SingleDiff', setId: SET_SINGLE.setId, cs: 4, od: 3, x: 120 })],
])

const multiOsz = buildOsz([
  ['m1.osu', buildOsu({ title: SET_MULTI.title, version: 'MultiFirst', setId: SET_MULTI.setId, cs: 6, od: 6, x: 200 })],
  ['m2.osu', buildOsu({ title: SET_MULTI.title, version: 'MultiSecond', setId: SET_MULTI.setId, cs: 7, od: 8, x: 240 })],
  ['m3.osu', buildOsu({ title: SET_MULTI.title, version: 'MultiThird', setId: SET_MULTI.setId, cs: 8, od: 9, x: 280 })],
])

// ③ 的第三个集合：**单难度**，只用来让"池"有 3 个集合可抽（0.999999 ⇒ 池尾 = 它）。
const SET_TAIL = { title: 'Cc 35c tail', setId: 835203 }
const tailOsz = buildOsz([
  ['z1.osu', buildOsu({ title: SET_TAIL.title, version: 'TailDiff', setId: SET_TAIL.setId, cs: 5, od: 5, x: 320 })],
])

// ④ 专用的第三个集合：**三难度**，用来把"按集合抽"与"按难度行抽"分开。
//   7 行夹具（Aa 1 + Bb 3 + Cc 3）、0.999999：
//     按集合抽（官方）      ⇒ 池 [Aa,Bb,Cc] 池尾 = Cc ⇒ 取它的**首份**难度 `TailFirst`（OD 5.00）
//     按难度行均匀抽（旧）  ⇒ 下标 floor(0.999999×7)=6 ⇒ 最后一行 = `TailThird`（OD 9.00）
//   ⚠️ 原来的 5 行夹具（Cc 只有 1 份难度）下这两个模型**给出同一行** ⇒ 即使绿了也守不住粒度主张
//      （判别力空洞，leader 2026-10-05 单独记录）。首份与末份的 OD 必须不同才判别得出来。
const tailMultiOsz = buildOsz([
  ['z1.osu', buildOsu({ title: SET_TAIL.title, version: 'TailFirst', setId: SET_TAIL.setId, cs: 5, od: 5, x: 320 })],
  ['z2.osu', buildOsu({ title: SET_TAIL.title, version: 'TailSecond', setId: SET_TAIL.setId, cs: 6, od: 6, x: 340 })],
  ['z3.osu', buildOsu({ title: SET_TAIL.title, version: 'TailThird', setId: SET_TAIL.setId, cs: 9, od: 9, x: 360 })],
])

test('① 隐藏当前选中的难度：选中同集合里的第一个可选难度（不是清空选中、也不是随机）', async ({ page }) => {
  // 65 (b)：这条守的是端到端结果，守不住 `handleHideRow` 里「被隐藏的是选中项 ⇒ 重选同集合第一档」那个分支本身。库里只有一个集合：隐藏之后列表重算，
  // ⑤ 单集合自动选中（`runEmptySelectionFallback` → `pickSingleSetResult`）先把选中换成同集合第一档，`handleHideRow` 里「被隐藏的是选中项」的比较已经不成立，
  // 分支没有走。所以把那处重选改成取同集合最后一个难度、或者隐藏之后不重选，这条都是绿的（c-ins1 在产品变异副本里试过）。
  // 那个分支由 43m-c 的「E11b 窗口内隐藏当前难度」守：5 个集合的库，⑤ 看到多个集合不动手，选中只能由 `handleHideRow` 重选；
  // 两个变异（重选取最后一个可选难度、隐藏之后不重选）下 E11b 都红（65 号票 (b) 在变异副本里核实过）。规则本身另由 `songSelectReacquire.test.mts` 里 `reacquireAfterHide` 的单测守。
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await importOsz(page, '35c-multi.osz', multiOsz)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(3)

  // 选中**第二份**难度（MultiSecond, OD 8）：这样"同集合第一个可选难度"（MultiFirst, OD 6）
  // 与"原来的选中项"不同，能区分"回落"与"没动"。
  //
  // 55 号票（b）：原来是 `second.click()`（点整行盒的几何中心）。导入后列表还在滑入、整行盒向右伸出裁剪边，中心落在当时行上的其他元素上——远端负载下列表滑入拖得更久，中心落到别的元素上的概率更高，选中仍是 MultiFirst（本机 16 个忙等进程下取证：
  // 5 次里 3 次点击落在别的元素上（红），2 次落在 `DIV.ss-row-title`（过）；行都是 MultiSecond 对的、被点的元素错了，选中没有被改回，不是产品缺陷）。
  // 与 43n 的 `rowBody`、43v 的 `selectAtRest` 同一个教训：等列表静止，再点行的标题文字。
  const second = page.getByTestId('beatmap-row').filter({ hasText: 'MultiSecond' }).first()
  await selectAtRest(page, 'MultiSecond')
  await expect(activeRow(page)).toHaveCount(1)
  await expect(activeRow(page)).toContainText('MultiSecond')
  await expect(statValue(page, 'OD')).toHaveText('8')

  // 隐藏它（不是删除整份集合——本用例只走 `SongSelect.cs:618-633` 那条同集合回落）。入口是难度面板右键菜单的「隐藏」。
  await hideRowViaMenu(page, second)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(2)

  // 官方：同一集合里第一个可选难度。`allRows` 的存储顺序 = `MultiFirst, MultiThird`（第二份被隐藏）。
  await expect(activeRow(page)).toHaveCount(1)
  await expect(activeRow(page)).toContainText('MultiFirst')
  await expect(statValue(page, 'CS')).toHaveText('6')
  await expect(statValue(page, 'OD')).toHaveText('6')

  expect(errors).toEqual([])
})

test('② 删除当前选中的集合：显示顺序上最近的一项（向后优先），不是清空选中', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 三个集合，删除中间那个。⭐ 被删集合有**两份**难度、且选中第二份——这正是"删除前下标"与
  // "删除后下标"会给出不同答案的形状（选第一份时两边重合，缺陷会被藏住；单测里也有对应的
  // 判别性用例）。
  await importOsz(page, '35c-single.osz', singleOsz)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await importOsz(page, '35c-multi.osz', multiOsz)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
  const thirdOsz = buildOsz([
    ['z1.osu', buildOsu({ title: 'Cc 35c tail', version: 'TailDiff', setId: 835203, cs: 5, od: 5, x: 320 })],
  ])
  await importOsz(page, '35c-tail.osz', thirdOsz)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

  await selectDifficulty(page, { set: 'Bb 35c multi', version: 'MultiSecond' })
  const second = difficultyRow(page, 'MultiSecond').first()
  await expect(activeRow(page)).toContainText('MultiSecond')
  await expect(statValue(page, 'OD')).toHaveText('8')

  // 通过集合面板右键菜单的「删除」删掉整份 `Bb 35c multi`（293；与 Delete 键同一个 `requestDeleteSet` 流程）。
  await deleteSetViaMenu(page, 'Bb 35c multi')
  await holdConfirm(page)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  // 显示顺序 = [Aa single, Cc tail]（被删的 Bb 整份消失）——2 行：singleOsz 的 1 行 + thirdOsz 的 1 行。
  // 官方扫描：旧表 [Aa, MultiFirst, MultiSecond, MultiThird, Cc]，选中 MultiSecond（下标 2），
  // 从 3 起向后 → MultiThird 已随集合删除被跳过 → Cc ⇒ 选中 `Cc 35c tail / TailDiff`。
  // ⚠️ 本用例守的是两件事：**不是空选**（`activeRow` 计数 1）与**不是选中 Aa**（文本是 Cc）。
  //    它**守不住**"用删除前 vs 删除后下标"这条轴：删掉 Bb 之后显示列表只剩 2 行
  //    （`[Aa single, Cc tail]`），`oldIndex = 2` 在删后列表里已经越界——按删后下标取值的实现要么
  //    越界、要么被夹到 `min(1, 2) = 1` 得到 `Cc`，**正好等于正确答案**。那条轴由单测守：
  //    `songSelectReacquire.test.mts` 里同形状的用例（B 两行、选中第二行、传删除前的列表 +
  //    `oldIndex = 2` ⇒ C）。不为了让它在本文件里也守得住而加长夹具：这条轴单测已经守着，端到端不重复。
  //    （写这句时的另一个理由是「加长夹具要重跑云轮，不值」；2026-10-12 起改为本机跑，这个理由已不适用，所以只留上面那一条。）
  await expect(activeRow(page)).toHaveCount(1)
  await expect(expandedSet(page)).toHaveCount(1)
  await expect(expandedSet(page)).toContainText('Cc 35c tail')
  await expect(activeRow(page)).toContainText('TailDiff')
  await expect(statValue(page, 'CS')).toHaveText('5')
  await expect(statValue(page, 'OD')).toHaveText('5')

  expect(errors).toEqual([])
})

test('③ 没有任何选中项时随机选一个（`SongSelect.cs:610-615`），不再停在空选', async ({ page }) => {
  // 钉死 + 计数（见 `pinCountedRandom` 头注释：调用次数与"调用时列表里已有几行"都是产品侧的证据）。
  // 池的构成（曲名排序）：[Aa 35c single, Bb 35c multi, Cc 35c tail] ⇒ 0.999999 落在池尾 = Cc。
  await pinCountedRandom(page, 0.999999)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // **"进入选歌页时没有任何选中项"的可达构造**（这是本用例第二版，第一版构造错了）：
  //   第一版用「整页刷新」回到选歌页，以为 `selected` 随刷新归零就复现了官方的 `Beatmap.IsDefault`。
  //   **实测证否**：刷新后主菜单必然 bootstrap 起播一首（`MainMenu.svelte:398-415` 的
  //   `bootstrapJukeboxFromLibrary()`，`tracks[Math.floor(Math.random()*n)]` + `jukebox.play()`），
  //   SongSelect 一挂载就被 `syncSelectedFromJukebox` 同步成那首（槽位副本 trace 实测：
  //   `sync-enter idx=0 rows=5` → `sync-rowLookup found=...` → `sync-ASSIGNED`，且那时 `rows` 已是 5、
  //   赋值成功）⇒ 回落看到 `selected` 非空、正确什么都不做 ⇒ 选中项由**主菜单那次未钉住的 Math.random**
  //   决定，三轮红/绿/红即由此而来，用例证明不了 ③。
  //   ⇒ 改用**空库进选歌页 → 一次批量导入多个集合**：空库时 bootstrap 无曲可播（`tracks.length===0`
  //   直接 return），`selected` 真的是 null，这才是本 app 里可达的 `IsDefault` 初态。
  await expect(page.getByTestId('empty-library')).toBeVisible() // 前置：进页面时库真的是空的
  await importOszBatch(page, [
    { name: '35c-single.osz', buffer: singleOsz },
    { name: '35c-multi.osz', buffer: multiOsz },
    { name: '35c-tail.osz', buffer: tailOsz },
  ])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3) // Aa、Bb、Cc 三个集合

  // **前置（产品侧，替换掉原来那句"测试自己的函数返回 0.999999"的假前置）**：
  //   - `calls === 1`：产品确实读了这颗源 ⇒ ③ 的回落跑到过。`calls === 0` 就说明没跑到
  //     （上一轮定位真因抓到的正是这个数），那时下面的绿是假的。
  //   - `rowsAtPick === [3]`（43o：数集合面板，原先数 5 个难度行）：回落**只有一次**、且那一次列表里 3 个集合全在 ⇒ 三个集合是**同一批**
  //     就绪的。若导入非原子（中途只有 1 个集合），池会偏小或走单集合分支 ⇒ 排除"绿得没意义"。
  const probe = await randomProbe(page)
  expect(probe.calls, '回落必须恰好调用一次（产品读过这颗源）').toBe(1)
  expect(probe.rowsAtPick, '回落调用时 3 个集合必须全部就绪（导入原子性）').toEqual([3])

  // 官方：`Beatmap.IsDefault` ⇒ `carousel.NextRandom()`。三个集合里选池尾那个（Cc）。
  await expect(activeRow(page)).toHaveCount(1)
  await expect(expandedSet(page)).toContainText('Cc 35c tail')
  await expect(activeRow(page)).toContainText('TailDiff')
  await expect(statValue(page, 'OD')).toHaveText('5')

  expect(errors).toEqual([])
})

test('④ 随机抽的是集合、不是难度行（`BeatmapCarousel.cs:976-1000` / `:1066-1112`）', async ({ page }) => {
  // 判别性夹具（第三版；前两版的判别力空洞见下）：7 行 = Aa 1 份 + Bb 3 份 + **Cc 3 份**。
  // 随机值 0.999999：
  //   按集合抽（官方，`nextRandomSet()` → `selectRecommendedDifficultyForBeatmapSet`）⇒ 池 [Aa,Bb,Cc]
  //     池尾 = Cc ⇒ 取 Cc 的**首份**难度 `TailFirst`（OD 5.00）
  //   按难度行均匀抽（旧口径 `pickRandomRow`）⇒ 下标 floor(0.999999×7)=6 ⇒ **最后一行** = `TailThird`（OD 9.00）
  // ⚠️ 关键：前两版夹具（Cc 只有一份难度、共 5 行）下，"集合池尾"与"难度行尾"**恰好是同一行**
  //   ⇒ 那条用例即使绿了也守不住粒度主张（判别力空洞）。必须让 Cc 的首份与末份读数不同。
  await pinCountedRandom(page, 0.999999)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 与 ③ 同一个可达初态（空库 → 批量导入），理由见 ③ 的头注释。
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await importOszBatch(page, [
    { name: '35c-single.osz', buffer: singleOsz },
    { name: '35c-multi.osz', buffer: multiOsz },
    { name: '35c-tail3.osz', buffer: tailMultiOsz },
  ])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3) // Aa（1 个难度）、Bb（3）、Cc（3）

  const probe = await randomProbe(page)
  expect(probe.calls, '回落必须恰好调用一次（产品读过这颗源）').toBe(1)
  expect(probe.rowsAtPick, '回落调用时 3 个集合必须全部就绪（导入原子性；43o：数集合面板，原先数 7 个难度行）').toEqual([3])

  await expect(activeRow(page)).toHaveCount(1)
  await expect(expandedSet(page)).toContainText('Cc 35c tail')
  // 关键判别：抽中的集合里取的是**首个可见难度**，不是它的末份（末份是行均匀抽才会给的结果）。
  await expect(activeRow(page)).toContainText('TailFirst')
  await expect(statValue(page, 'CS')).toHaveText('5')
  await expect(statValue(page, 'OD')).toHaveText('5')

  expect(errors).toEqual([])
})

test('⑤ 筛选后只剩一个集合时自动选中它（`BeatmapCarousel.cs:519-565`）', async ({ page }) => {
  // 与 ③④ 的差别：这里**有**可见行、只是筛选把其它集合滤掉了，走的是
  // `attemptSelectSingleFilteredResult()` 而不是随机——所以随机源钉成一个会选中别的集合的值也
  // 不该影响结果（随机那条路径根本不该被走到）。夹具里两个集合都存在，钉 0 ⇒ 池首 = Aa。
  await pinRandom(page, 0)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await importOsz(page, '35c-single.osz', singleOsz)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await importOsz(page, '35c-multi.osz', multiOsz)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

  // 筛选到只剩 `Bb 35c multi` 那一份集合：从真实入口操作（搜索框输入）。
  await page.getByTestId('search-input').fill('Bb 35c multi')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(3) // 只剩一个集合 ⇒ 自动选中并展开：它的 3 个难度面板

  // 官方：只剩一个集合 ⇒ 自动选中它（离线推荐器恒 null ⇒ 该集合第一个可见难度 = MultiFirst）。
  // ⑤ 守的正是"selected 非空但**已不在可见行里**"这条路径（`BeatmapCarousel.cs:550-561`
  // 的 `preexistingSelection` 找不到时的重选），所以这里**不依赖**随机源：
  //   - 筛选前选中的行若在 Bb 里（例如 MultiSecond），筛完仍在 ⇒ 保持；本用例随后断言的
  //     MultiFirst 由 `pickSingleSetResult` 的 `preexistingSelection` 分支把选中项捞回首个可见难度；
  //   - 筛选前选中的行若在别的集合（例如 Aa），筛完已不可见 ⇒ 走"只剩一个集合就选它"⇒ MultiFirst。
  //   两条路都给 MultiFirst，所以这条用例对本轮那个"主菜单随机"的变量免疫（不与 ③④ 同源）。
  await expect(activeRow(page)).toHaveCount(1)
  await expect(activeRow(page)).toContainText('MultiFirst')
  await expect(statValue(page, 'OD')).toHaveText('6')

  expect(errors).toEqual([])
})
