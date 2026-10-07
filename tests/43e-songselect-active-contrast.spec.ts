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
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { measureTextContrast } from './helpers/textContrast.mjs'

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
      await expect(page.getByTestId('beatmap-row')).toHaveCount(3, { timeout: 30_000 })

      await page.getByTestId('beatmap-row').first().click()
      await expect(page.locator('.ss-row.active')).toHaveCount(1)
      await expect(page.getByTestId('details-tab')).toHaveClass(/\bis-active\b/)
      // 指针移开：选中行在 hover 时背景规则不同（`.ss-row:hover`），测的是静止态。
      await page.mouse.move(viewport.width - 2, viewport.height - 2)

      expectAA(await measure(page, '.ss-row.active .ss-row-title'), '选中行标题')
      expectAA(await measure(page, '.ss-row.active .ss-row-sub'), '选中行副行')
      expectAA(await measure(page, '[data-testid="details-tab"]'), '「详情」激活')

      await page.getByTestId('ranking-tab').click()
      await expect(page.getByTestId('ranking-tab')).toHaveClass(/\bis-active\b/)
      await page.mouse.move(viewport.width - 2, viewport.height - 2)
      expectAA(await measure(page, '[data-testid="ranking-tab"]'), '「排行榜」激活')

      expect(errors).toEqual([])
    })
  })
}
