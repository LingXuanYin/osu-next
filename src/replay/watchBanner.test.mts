// 27-3a-1：watchBanner.ts 的单测。端点、速率、回绕点。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerBeatmapTitle, bannerFadeInAlpha, bannerScrollStep } from './watchBanner.ts'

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
