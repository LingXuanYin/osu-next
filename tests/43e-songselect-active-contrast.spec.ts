// 43e 号票（DEBTS D63）：选歌页「选中行」与「激活标签」的文字对比度 ≥ 4.5:1（WCAG 2.x AA 正文）。
//
// 缺陷：`SongSelect.svelte` 把**文字色令牌** `--accent-subtle`（不透明的 `hsl(268 45% 88%)`）当背景用——
//   · `.ss-row.active`：近白标题压在浅紫上 1.28:1、副行 2.33:1；
//   · `.ss-tab.is-active`：渐变起点是同一个浅紫，文字矩形覆盖的那段渐变里最差 ≈1.75:1。
//
// 口径（仪器见 `tests/helpers/textContrast.mjs` 头注释，全部来自 computed style，不读像素）：
//   · 文字色 = computed `color`；背景 = 从文字元素往上逐层源顶合成，直到第一层不透明背景。
//   · 渐变背景取**文字矩形覆盖的那一段**里的最差点（WCAG 对渐变背景的读法：文字身后亮度最高处），
//     不取整块标签——激活标签右下角的终点 `--accent` 本身只有 3.82:1，但那里没有文字。
//     所以这条断言**依赖几何**：标签变窄、字号变大，文字矩形会覆盖更靠近终点的颜色，断言会先红。
//
// 覆盖：两档视口（1920×1080、1280×720）× { 选中行标题、选中行副行、「详情」激活、「排行榜」激活 }。
// 四项用 `expect.soft` 各自报告——拔线对照（把两处背景恢复原值）时能看到四项**分别**变红。
//
// 43d R6a 第 13 条：上面这条拔线对照的预期要**打对折**——激活标签在 43d R2 之后已是纯文字
// （`.ss-tab` 没有背景可恢复，详见文件末 43d R2 迁移那段），「把两处背景恢复原值」这个变异现在
// 只剩 `.ss-row.active` 那一处真的改变渲染，于是只有选中行标题/副行两项会变红，标签两项不会。
// 断言与不变量都没动，改的只是这句话对变异的描述；真要同时验证标签两项，得改成把 `.ss-tab`
// 的文字色恢复成改前的浅紫。
//
// ⚠️ 本机不跑浏览器（CLAUDE.md），本文件在云 GPU 服务器的槽位里跑。夹具现场合成，不含任何真实社区谱面。
//
// 43d R2 迁移：激活标签不再是渐变背景。leader 看图第 1 条把 `.ss-tab` 改成官方的**纯文字**形态
// （`WedgeSelector`：药丸背景、边框、固定宽全删，只剩 16px 文字），所以 `--accent-subtle` 当背景
// 的那段缺陷不再存在于标签上，仪器给出的 `gradient` 是 `null`、读数改为「文字 vs 它身后第一层
// 不透明背景」。断言本身、两个视口、四项覆盖都没动——上游的走链结果自动跟着改口径。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// C1（原因码见 phase1-design.md 5.3）：三份夹具是单难度谱面，默认结构下它们是三个集合面板，数量按 `beatmap-set` 数；
// 点第一个集合面板 = 选推荐难度并展开，选中行 `.ss-row.active` 仍是那一个难度面板，两个对比度测量点（标题行、副行）的选择器不变。
// 集合面板和分组标题的文字对比度不在本票范围（43n 的版式票里量）。
// 覆盖（leader 裁定 2026-10-16，CONTRAST-6034）：每一个带文字的元素都单独量——默认结构的选中行（难度名、谱师名、星级胶囊；静止与选中 + 悬停）、单独成行的难度面板（标题、副行文字、星级胶囊）、
// 两个激活标签；另有一条「合成色 vs 截图像素」的校准用例（三点，最大差 ≤ 2 级）证明仪器本身可信。全星级、全状态的扫描在 `src/screens/songSelectRowContrast.test.mts`。
//
// 仪器（`helpers/textContrast.mjs`）改动，原因码 C9（43o 加的新码：被测背景的写法变了，不是数量或定位变了）：选中的难度面板背景现在是两层——16% 强调色淡染（纯色渐变层）压在
// 官方的星级色水平渐变 `to right, color-mix(in srgb-linear, 星级色 25%, transparent) → transparent`（`PanelBeatmap.cs:274-275`）上，行本身没有不透明底。
// 原仪器只认单层 `<角度>deg` 渐变与 `color(srgb …)`，对这个背景直接报「仪器量不了」。契约（标题、副行的最坏点对比度 ≥ 4.5，沿祖先链找到第一层不透明底）没动，
// 仪器补了四件事：多层 background-image 逐层收集、`to right` 等四个单边关键字、`color(srgb-linear …)`、渐变按预乘 alpha 插值（两端不透明时与原来相同）。
//
// 43m-a 改动：键盘光标默认跟着选中项，它的稳态高亮层（`SongSelect.svelte` 的 `[data-keyboard-selected='true']::after`，Highlight1 渐变 + 加色混合）因此默认就盖在选中行上；
// 仪器只读 computed style、不拼伪元素，看不见这层——校准用例的「合成色 vs 截图像素」差到 24~43 级。原值 → 新值：量之前先按一下 ↑ 把光标挪到相邻面板（选中不变），仪器和像素回到同一个状态
// （三个用例各一处）；「选中行」的契约（文字对行自身背景 ≥ 4.5）一个字没改。高亮层开着的状态不归本仪器：它的真实像素对比度由 `43m-songselect-keyboard-traversal.spec.ts` 的 TR21b 量。
// 另：单独成行用例里的 `rows.first().click()` 改成 `clickUnlessSelected`——点已选中的难度面板现在是开局。
//
// 门禁修复（43q 之后，原因码 C9：被测背景的写法变了）：43q（a3348bff）在选歌页铺了整页背景层，难度面板因此自带不透明底——官方难度面板的底是
// `PanelBeatmap.cs:96-100` 的 Background3 → Background4 不透明盒子，本仓取 `--ss-row-base`（= `--surface-1`），写成背景简写的最后一层：
// `background: <淡染>, <星级色渐变>, var(--ss-row-base)`。只有颜色的那一层在 computed `background-image` 里序列化成 `none`，
// 原仪器把 `none` 当成「不认识的背景图」报错，三个用例都停在「仪器报错」。原值 → 新值：仪器遇到 `none` 层直接跳过（它不画任何东西），
// 颜色照常从 `background-color` 收集——走链现在停在行自己的不透明底上，不再上溯到 body。断言、阈值、两个视口、校准的「≤ 2 级」都没动。
//
// 102：上面两段说的 16% 强调色淡染已从选中的难度面板上去掉（官方没有这一层，理由见 `SongSelect.svelte` 里「102：选中的难度面板不再叠 `--accent` 16% 淡染」那段注释），
// 选中行的背景简写现在是 `<星级色渐变>, var(--ss-row-base)`，与未选中的行相同。仪器、断言、阈值都没动。
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { measureTextContrast } from './helpers/textContrast.mjs'
import { decodePng } from './helpers/songSelect43d'
import { clickUnlessSelected, useFlatCarousel } from './helpers/songSelect43o'

const AA_NORMAL_TEXT = 4.5
const ARTIST = '43e Contrast Artist'

function buildOsu(setId: number, title: string): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:${ARTIST}
ArtistUnicode:${ARTIST}
Creator:43e
Version:Normal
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

[HitObjects]
100,100,300,5,0,0:0:0:0:
`
}

/** 0.5 秒静音 WAV（与 35b/35c 同一份夹具）。 */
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

function oszFile(setId: number, title: string): { name: string; mimeType: string; buffer: Buffer } {
  const files = { 'contrast.osu': new TextEncoder().encode(buildOsu(setId, title)), 'audio.wav': silentWav() }
  return { name: `43e-${setId}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

type Reading = Awaited<ReturnType<typeof measureTextContrast>>

async function measure(page: Page, selector: string): Promise<Reading> {
  const r = await page.evaluate(measureTextContrast, selector)
  // 读数进报告：预测与实测的对照靠它（`--reporter=list` 的输出里能直接看到算式）。
  test.info().annotations.push({ type: `contrast ${selector}`, description: JSON.stringify({ ratio: r.ratio, formula: r.formula, error: r.error, worst: r.worst, text: r.text?.rgb, textRect: r.textRect, gradient: r.gradient ? { L: r.gradient.L, tMin: r.gradient.tMin, tMax: r.gradient.tMax, box: r.gradient.box, css: r.gradient.css } : null, layers: r.layers }) })
  console.log(`[43e] ${test.info().project.name} ${JSON.stringify(page.viewportSize())} ${selector}: ${r.error ? `ERROR ${r.error}` : r.formula}`)
  return r
}

/** 43o PILLTONE-6035：胶囊 / 图标的字色是纯黑或纯白（`--star-text-dark` / `--star-text-light`），夹具的星级（单个圆圈的谱面，约 0.3★，落在 [0, 3.06) 的深档）⇒ 纯黑。 */
function expectPillText(r: Reading, label: string, expected: 'black' | 'white'): void {
  // 比 computed color 的原文（`rgb(0, 0, 0)` 不带 alpha 的写法）：半透明的黑（`rgb(0, 0, 0, 0.75)`）的 rgb 通道也是 0,0,0，只比通道会放过它。
  expect.soft(r.text?.css, `${label}：字色应是不透明的纯${expected === 'black' ? '黑' : '白'}（读到 ${r.text?.css}）`).toBe(expected === 'black' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)')
}

function expectAA(r: Reading, label: string): void {
  // 仪器量不了（例如链上出现 opacity/滤镜、未知颜色序列化）⇒ 直接红，不当作通过。
  expect.soft(r.error, `${label}：仪器报错`).toBeUndefined()
  expect.soft(r.ratio ?? 0, `${label}：对比度 ${r.formula ?? '(无读数)'} 应 ≥ ${AA_NORMAL_TEXT}`).toBeGreaterThanOrEqual(AA_NORMAL_TEXT)
}

for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport })

    test('选中行标题/副行与「详情」「排行榜」激活态文字对比度 ≥ 4.5:1', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)

      await page.getByTestId('osz-file-input').setInputFiles([oszFile(860501, '43e Fixture A'), oszFile(860502, '43e Fixture B'), oszFile(860503, '43e Fixture C')])
      await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 30_000 })

      await page.getByTestId('beatmap-set').first().click()
      await expect(page.locator('.ss-row.active')).toHaveCount(1)
      await expect(page.getByTestId('details-tab')).toHaveClass(/\bis-active\b/)
      // 43m-a：同校准用例——键盘光标挪走，选中行没有高亮层，仪器量的就是行自己的背景（高亮层开着的真实像素对比度见 43m 的 TR21b）。
      await page.getByTestId('search-input').focus()
      await page.keyboard.press('ArrowUp')
      await expect(page.locator('.ss-row.active[data-keyboard-selected="true"]')).toHaveCount(0)
      await page.waitForTimeout(600)
      // 指针移开：量的是静止态（没有悬停）。悬停不在行自己的背景上：43n 之后行上没有 `.ss-row:hover` 背景规则，悬停是行的子元素 `.pl-hover` 的加色层（`Panel.cs:136-142`）。
      // 下面「选中 + 悬停」那一段的读数仍是行自己的背景——仪器只读 computed style，看不见子元素上的加色层（详见那一段的注释）。
      await page.mouse.move(viewport.width - 2, viewport.height - 2)

      // 43o（CONTRAST-6034）逐元素量：夹具是三个单难度集合，点第一个集合面板后展开的那张难度面板就是选中行，
      // 行内的元素是「难度名（row-version，谱师名 row-mapper 是它的兄弟节点）」与「副行的星级胶囊」。
      // 原值 → 新值 + 理由：原值量整条 `.ss-row-sub`（当时副行只有文字）；43o 起集内难度面板的副行只有星级胶囊与星星计数，
      // 文字挪到了标题行（R37），整条量会把胶囊自己的底色当成文字背景 ⇒ 按元素量：难度名、谱师名、胶囊的字对胶囊底色。
      expectAA(await measure(page, '.ss-row.active [data-testid="row-version"]'), '选中行难度名')
      expectAA(await measure(page, '.ss-row.active [data-testid="row-mapper"]'), '选中行谱师名')
      // 原值 → 新值 + 理由：原预期只有「≥ 4.5」；新增字色预期纯黑——原先深档是黑 75%（`rgb(0 0 0 / 0.75)`），按 leader 裁定 PILLTONE-6035 两档改成纯黑 / 纯白、每个星级取对比度高的一档，
      // 夹具星级在深档。字色是半透明（黑 75%）还是纯黑，在这里直接读 computed color 就分得出来。
      const pill = await measure(page, '.ss-row.active .ss-star-pill')
      expectAA(pill, '选中行星级胶囊（字对胶囊底色）')
      expectPillText(pill, '选中行星级胶囊', 'black')
      expectAA(await measure(page, '[data-testid="details-tab"]'), '「详情」激活')

      // 选中 + 悬停：用真鼠标悬停到选中行上，再量一遍（73 改写这条注释：原先写的是「`.ss-row.active` 排在 `.ss-row:hover` 之后、选中态的背景盖过悬停层」，那条 CSS 规则 43n 之后已不存在）。
      // **这一段的读数不含悬停层**：悬停层 `.pl-hover`、选中层 `.pl-selection`、激活闪光 `.pl-flash` 是行的子元素，键盘光标层是行的 `::after`，全是 `mix-blend-mode: plus-lighter` 的加色层，
      // 画在文字之上（`Panel.cs:136-165`）；仪器只读行与祖先的 computed style、不拼子元素和伪元素，所以悬停时读到的与静止时读到的是同一份行底背景，
      // 这里只能证明「行自己的背景在悬停下没变」，不能证明「悬停时文字对真实像素 ≥ 4.5」。加色层叠在一起时文字对真实像素的对比度由
      // `73-songselect-layers-contrast.spec.ts`（星级 × 状态 × 文字位置的网格；干净树上有读数 < 4.5:1，按票 73 没有并入集成分支，等产品票修好后并入）与 `43n-songselect-panel-motion.spec.ts` 的对比度用例（短名字、指针移开）量。
      // 43n：选中的难度面板整块右移（`Panel.updateXOffset`，选中且不是键盘选中 = 95u 加弧形偏移），右侧超出列表的部分被裁掉（官方面板也伸出屏幕右缘）。
      // 行宽的 90% 处在窄视口下落到列表外面（命中的是列表右侧的别的东西）：取「行内、列表内」的那一段的 90% 处。
      const activeBox = (await page.locator('.ss-row.active').boundingBox())!
      const listBox = (await page.getByTestId('beatmap-sets').boundingBox())!
      const visibleWidth = Math.min(activeBox.x + activeBox.width, listBox.x + listBox.width) - activeBox.x
      await page.mouse.move(activeBox.x + visibleWidth * 0.9, activeBox.y + activeBox.height / 2)
      await expect(page.locator('.ss-row.active:hover')).toHaveCount(1)
      expectAA(await measure(page, '.ss-row.active [data-testid="row-version"]'), '选中 + 悬停：难度名')
      expectAA(await measure(page, '.ss-row.active [data-testid="row-mapper"]'), '选中 + 悬停：谱师名')
      const hoverPill = await measure(page, '.ss-row.active .ss-star-pill')
      expectAA(hoverPill, '选中 + 悬停：星级胶囊')
      expectPillText(hoverPill, '选中 + 悬停：星级胶囊', 'black')
      await page.mouse.move(viewport.width - 2, viewport.height - 2)

      await page.getByTestId('ranking-tab').click()
      await expect(page.getByTestId('ranking-tab')).toHaveClass(/\bis-active\b/)
      await page.mouse.move(viewport.width - 2, viewport.height - 2)
      expectAA(await measure(page, '[data-testid="ranking-tab"]'), '「排行榜」激活')

      expect(errors).toEqual([])
    })

    test('单独成行的难度面板（按星级排序）标题 / 副行文字 ≥ 4.5:1；星级胶囊在夹具星级上同量', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)

      await page.getByTestId('osz-file-input').setInputFiles([oszFile(860511, '43e Standalone A'), oszFile(860512, '43e Standalone B')])
      // 43o：排序为「按星级」时每个难度单独成行（官方 R1），行内文字是「艺术家 — 标题」与副行的「文件名 · 难度 · 谱师 · 模式」。
      // 这里用 `useFlatCarousel` 的理由：被测对象就是单独成行的那套文字（只在这种结构里存在），不是借它当「每难度一行」的便利。
      await useFlatCarousel(page)
      const rows = page.getByTestId('beatmap-row')
      await expect(rows.first()).toBeVisible({ timeout: 20_000 })
      await clickUnlessSelected(rows.first())
      await expect(page.locator('.ss-row.active')).toHaveCount(1)
      // 43m-a：同校准用例——键盘光标挪走（平铺列表里 ↑ 只移光标、不改选中）。
      await page.getByTestId('search-input').focus()
      await page.keyboard.press('ArrowUp')
      await expect(page.locator('.ss-row.active[data-keyboard-selected="true"]')).toHaveCount(0)
      await page.waitForTimeout(600)
      await page.mouse.move(viewport.width - 2, viewport.height - 2)

      // 原值 → 新值 + 理由：43e 原来只在默认结构（集合面板 + 集内难度）下量；单独成行的难度面板用的是另一套文字
      // （标题 = 艺术家 — 标题、副行 = 文件名 · 难度 · 谱师 · 模式），同样坐在星级色渐变上 ⇒ 单独补一组测点。
      expectAA(await measure(page, '.ss-row.active .ss-row-title'), '单独成行：标题')
      expectAA(await measure(page, '.ss-row.active .ss-row-sub-text'), '单独成行：副行文字')
      const standalonePill = await measure(page, '.ss-row.active .ss-star-pill')
      expectAA(standalonePill, '单独成行：星级胶囊（字对胶囊底色）')
      expectPillText(standalonePill, '单独成行：星级胶囊', 'black')

      expect(errors).toEqual([])
    })

    test('仪器校准：合成色与截图像素一致（选中行背景上取三点，最大差 ≤ 2 级）', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)

      await page.getByTestId('osz-file-input').setInputFiles([oszFile(860521, '43e Calibration A')])
      await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 30_000 })
      await page.getByTestId('beatmap-set').first().click()
      const active = page.locator('.ss-row.active')
      await expect(active).toHaveCount(1)
      // 43m-a：键盘光标的稳态高亮层（面板上的 `::after`，加色混合）落在选中行上时，**仪器看不见它**——它只读 computed style、不拼伪元素，
      // 真实像素会比它算出的亮（同一屏实测差值 24~43 级，见证据目录 `contrast-pixels-*.json`）。这里量的是文字对「行自身背景」的对比度，
      // 契约不变。高亮层开着时文字对**真实像素**的对比度另用像素法量过：1280×720 难度名 6.79、谱师名 5.80，均 ≥ 4.5（同目录）。
      await page.getByTestId('search-input').focus()
      await page.keyboard.press('ArrowUp') // 光标挪到集合面板（选中行不变）⇒ 选中行没有高亮层，校准与仪器同处一个状态
      await page.mouse.move(viewport.width - 2, viewport.height - 2)
      // 43n：面板上还有三层加色层（悬停层、选中层的脉动盒、激活闪光，`Panel.cs:136-162,171-206`）与键盘选中层（`::after`），都是加色混合——仪器只读
      // computed style、不拼加色层，真实像素会比它算出的亮。这里校准的是「仪器对 CSS 背景的合成」，所以让加色层不参与（`display: none`）；
      // 加色层开着时文字对**真实像素**的对比度由 43n 的对比度用例（`43n-songselect-panel-motion.spec.ts`，难度名 / 谱师名 ≥ 4.5）量。
      // 三角纹层（`.ss-row-tri`，官方 `PanelBeatmap.cs:105-111` 的 `TrianglesV2`）同理：它是随机排布、循环移动的装饰，取点落在三角的边上会亮十几级。
      await page.addStyleTag({ content: '[data-panel-kind] .pl-hover, [data-panel-kind] .pl-selection, [data-panel-kind] .pl-flash, [data-panel-kind] .ss-row-tri { display: none !important } [data-panel-kind]::after { display: none !important }' })
      // 落定之后再截图，避免读到过渡中间帧。
      await page.waitForTimeout(600)

      const box = (await active.boundingBox())!
      // 三个取点：行靠上的一条带（文字都在行的竖直中部，这条带没有字形）上，行宽的 30% / 55% / 80% 处（渐变由浓到淡）。
      const y = box.y + Math.max(2, box.height * 0.12)
      const points = [
        { x: box.x + box.width * 0.3, y, what: '30%（渐变较浓）' },
        { x: box.x + box.width * 0.55, y, what: '55%（中段）' },
        { x: box.x + box.width * 0.8, y, what: '80%（渐变很淡）' },
      ]

      const expected: Array<number[]> = []
      for (const point of points) {
        const reading = await page.evaluate(measureTextContrast, { selector: '.ss-row.active', probe: { x: point.x, y: point.y } })
        expect(reading.error, `${point.what}：仪器报错`).toBeUndefined()
        expected.push(reading.worst!.rgb)
      }

      // 真实像素：每点截 1×1，手工解 PNG（不依赖图片库）。
      const measured: Array<number[]> = []
      for (const point of points) {
        const png = await page.screenshot({ clip: { x: point.x, y: point.y, width: 1, height: 1 } })
        const image = await decodePng(png)
        measured.push([image.pixels[0]!, image.pixels[1]!, image.pixels[2]!])
      }

      const deltas = expected.map((rgb, i) => Math.max(...rgb.map((v, k) => Math.abs(v - measured[i]![k]!))))
      const worstDelta = Math.max(...deltas)
      const summary = points.map((p, i) => ({ what: p.what, instrument: expected[i], pixel: measured[i], delta: deltas[i] }))
      test.info().annotations.push({ type: 'contrast calibration', description: JSON.stringify(summary) })
      console.log(`[43e] 校准 ${JSON.stringify(summary)}`)
      // 截图是 8 位整数，仪器给的是浮点：差在 1 级内是量化，超过 2 级说明仪器把背景算错了（插值空间 / 层序 / 透明度）。
      expect(worstDelta, `合成色与截图像素最大差 ${worstDelta} 级（允许 ≤ 2）`).toBeLessThanOrEqual(2)

      expect(errors).toEqual([])
    })
  })
}
