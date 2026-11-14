// 27-3a-1：watchBanner.ts 的单测。端点、速率、回绕点。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerBeatmapTitle, bannerFadeInAlpha, bannerFrame, bannerScrollStep, bannerSpawn } from './watchBanner.ts'

test('27-3b bannerBeatmapTitle：官方 GetDisplayTitleRomanisable 的结构「艺术家 - 标题 (作者) [难度]」；「优先显示原始语言元数据」为真取 Unicode 字段，为假取拉丁版（BeatmapInfoExtensions.cs:34-44、BeatmapMetadataInfoExtensions.cs:70-77）', () => {
  const meta = { artist: 'Romaji', artistUnicode: '歌手', title: 'Song', titleUnicode: '歌', creator: 'mapper', version: 'Insane' }
  assert.equal(bannerBeatmapTitle(meta, true), '歌手 - 歌 (mapper) [Insane]')
  assert.equal(bannerBeatmapTitle(meta, false), 'Romaji - Song (mapper) [Insane]')
  // Unicode 字段为空时回落到罗马化字段；作者、难度名为空时不带括号。
  assert.equal(bannerBeatmapTitle({ artist: 'A', artistUnicode: '', title: 'T', titleUnicode: '', creator: '', version: '' }, true), 'A - T')
})

test('bannerFadeInAlpha：淡入端点（ScrollingMessage.cs:25，2000 ms OutQuint）', () => {
  assert.equal(bannerFadeInAlpha(0), 0)
  assert.equal(bannerFadeInAlpha(2000), 1)
  assert.equal(bannerFadeInAlpha(3000), 1) // 超过时长保持 1
})

test('bannerFadeInAlpha：中间值。OutQuint 在 t = 0.5 为 1 − 0.5^5 = 0.96875；在 t = 0.25 为 1 − 0.75^5 = 0.7626953125', () => {
  assert.ok(Math.abs(bannerFadeInAlpha(1000) - 0.96875) < 1e-12)
  assert.ok(Math.abs(bannerFadeInAlpha(500) - 0.7626953125) < 1e-12)
})

test('bannerScrollStep：速率 50 px/s（1000 ms 移动 50；ScrollingMessage.cs:34）', () => {
  assert.equal(bannerScrollStep(100, 1000, 640, 300), 50)
})

test('bannerScrollStep：回绕点。x + textWidth 不大于 0 时回到 drawWidth + 10（:36、:41）', () => {
  assert.equal(bannerScrollStep(-300, 16, 640, 300), 650) // 恰为 0：不再移动，回绕
  assert.equal(bannerScrollStep(-500, 16, 640, 300), 650)
})

test('bannerScrollStep：判断在前。x + textWidth > 0 时先移动，越过左缘后的下一帧才回绕', () => {
  // 手算：fround(16 × fround(0.05)) = 0.800000011920928955078125；-299.5 − 0.8000000119… = -300.3000000119…，float 舍入为 -300.29998779296875
  const x1 = bannerScrollStep(-299.5, 16, 640, 300)
  assert.ok(Math.abs(x1 - -300.29998779296875) < 1e-9)
  assert.equal(bannerScrollStep(x1, 16, 640, 300), 650)
})

// 61：X、速度、出生偏移都是官方单位（屏幕层单位，一个单位 = u 个屏幕像素，u = min(宽 / 1024, 高 / 768)，与 CSS 的 `--hud-u` 同一个量）。
// 下面的期望值都是手算的字面量：u = 1.875 时 2560 px 宽 = 1365.333… 单位；u = 1.40625 时 1920 px 宽 = 1365.333… 单位，一帧 1000 ms 走 50 单位 = 70.3125 px。

test('61 bannerSpawn：出生位置 = 横幅宽（官方单位）+ 10，屏幕值 = X × u（ScrollingMessage.cs:41）', () => {
  // u = 1：宽 + 10 个像素。
  const base = bannerSpawn(1024, 1)
  assert.equal(base.x, 1034)
  assert.equal(base.screenX, 1034)
  // u = 1.875、横幅宽 2560 px：屏幕值 = 2560 + 10 × 1.875 = 2578.75（不是 2570）。
  const big = bannerSpawn(2560, 1.875)
  assert.ok(Math.abs(big.screenX - 2578.75) < 1e-2, `屏幕值 ${big.screenX}`)
  assert.ok(Math.abs(big.x - 1375.3333333) < 1e-3, `官方单位 ${big.x}`)
})

test('61 bannerFrame：1000 ms 走 50 个官方单位，屏幕位移 = 50 × u（ScrollingMessage.cs:34）', () => {
  // 1920 × 1080：u = 1.40625。文字宽 600 px = 426.67 单位，x = 1000 单位，远离回绕点。
  const u = 1.40625
  const f = bannerFrame(1000, 1000, 1920, 600, u)
  assert.ok(Math.abs(f.x - 950) < 1e-3, `官方单位 ${f.x}`)
  assert.ok(Math.abs(f.screenX - 950 * u) < 1e-2, `屏幕值 ${f.screenX}`)
  // 同一步在 1024 × 768（u = 1）下的屏幕位移是 50 px：换算后「屏幕位移 ÷ u」恒为 50。
  const g = bannerFrame(1000, 1000, 1024, 600, 1)
  assert.equal(g.x, 950)
  assert.equal(g.screenX, 950)
})

test('61 bannerFrame：回绕点按官方单位判断，回到 横幅宽（单位）+ 10', () => {
  // u = 2：横幅宽 2048 px = 1024 单位，文字宽 600 px = 300 单位。x = -300 恰好不大于 0：回绕到 1034 单位 = 2068 px。
  const w = bannerFrame(-300, 16, 2048, 600, 2)
  assert.equal(w.x, 1034)
  assert.equal(w.screenX, 2068)
  // x = -299 单位仍在 > 0 一侧：先移动一步（16 ms × 0.05 = 0.8 单位）。
  const m = bannerFrame(-299, 16, 2048, 600, 2)
  assert.ok(Math.abs(m.x - -299.8) < 1e-4, `官方单位 ${m.x}`)
})

test('61 bannerFrame：游玩中换视口，X 按官方单位保留，下一帧起按新的 u 走（位置不跳）', () => {
  // 同一个 x（单位）在 u = 1 与 u = 1.875 下，下一帧的官方单位位置相同，只有屏幕值乘不同的 u。
  const a = bannerFrame(500, 16, 1024, 400, 1)
  const b = bannerFrame(500, 16, 1920, 400, 1.875)
  assert.ok(Math.abs(a.x - b.x) < 1e-4)
  assert.ok(Math.abs(b.screenX / a.screenX - 1.875) < 1e-6)
})

test('61 bannerFrame / bannerSpawn：u 不是正数（浮层还没布局）时不产生 NaN / Infinity', () => {
  const s = bannerSpawn(0, 0)
  assert.ok(Number.isFinite(s.x) && Number.isFinite(s.screenX))
  const f = bannerFrame(100, 16, 0, 0, 0)
  assert.ok(Number.isFinite(f.x) && Number.isFinite(f.screenX))
  assert.equal(f.x, 100)
})
