import { test } from 'node:test'
import assert from 'node:assert/strict'
import { storyboardCanvasAspect, videoAlpha, placeVideo } from './storyboardVideo.ts'
import { cmd } from './fixtures.ts'

// 官方出处（pinned-b11b274d）：
//   DrawableStoryboardVideo.cs:56  视频初始 Alpha = 0
//   DrawableStoryboardVideo.cs:68  BeginAbsoluteSequence(Video.StartTime)
//   DrawableStoryboardVideo.cs:72  FadeIn(500)
//   DrawableStoryboardVideo.cs:74-75  BeginDelayedSequence(Duration - 500) → FadeOut(500)，即终点前 500 ms 开始淡出
//   缺省缓动 Easing.None 是线性（TransformableExtensions.cs:291、:307；DefaultEasingFunction.cs:43-44 的 default 分支返回 time）。

const FADE_MS = 500

test('videoAlpha：起点之前与起点处都是 0（Alpha = 0，淡入从 StartTime 开始）', () => {
  assert.equal(videoAlpha(999, 1000, 10_000), 0)
  assert.equal(videoAlpha(1000, 1000, 10_000), 0)
})

test('videoAlpha：淡入 500 ms 线性，满 500 ms 后为 1（DrawableStoryboardVideo.cs:72）', () => {
  assert.equal(videoAlpha(1000 + FADE_MS / 2, 1000, 10_000), 0.5)
  assert.equal(videoAlpha(1000 + FADE_MS, 1000, 10_000), 1)
  assert.equal(videoAlpha(1000 + 3000, 1000, 10_000), 1)
})

test('videoAlpha：淡出从终点前 500 ms 开始，终点时为 0，之后保持 0（DrawableStoryboardVideo.cs:74-75）', () => {
  const start = 1000
  const duration = 10_000
  const fadeOutStart = start + duration - FADE_MS // 10500
  assert.equal(videoAlpha(fadeOutStart, start, duration), 1)
  assert.equal(videoAlpha(fadeOutStart + FADE_MS / 2, start, duration), 0.5)
  assert.equal(videoAlpha(start + duration, start, duration), 0)
  assert.equal(videoAlpha(start + duration + 5000, start, duration), 0)
})

test('videoAlpha：时长未知（null）时只有淡入，没有淡出（本仓决定，官方 Duration 未知时的行为未核）', () => {
  assert.equal(videoAlpha(1000 + FADE_MS / 2, 1000, null), 0.5)
  assert.equal(videoAlpha(1000 + FADE_MS, 1000, null), 1)
  assert.equal(videoAlpha(1000 + 10_000_000, 1000, null), 1)
})

test('storyboardCanvasAspect：非宽屏且有非视频元素时 4:3（DrawableStoryboard.cs:66-70）', () => {
  assert.equal(storyboardCanvasAspect({ widescreen: false, onlyVideo: false }), 4 / 3)
})

test('storyboardCanvasAspect：WidescreenStoryboard 为真时 16:9（DrawableStoryboard.cs:70）', () => {
  assert.equal(storyboardCanvasAspect({ widescreen: true, onlyVideo: false }), 16 / 9)
})

test('storyboardCanvasAspect：只含视频元素（含空故事板）时 16:9（DrawableStoryboard.cs:68 onlyHasVideoElements）', () => {
  assert.equal(storyboardCanvasAspect({ widescreen: false, onlyVideo: true }), 16 / 9)
})

// ---------------------------------------------------------------------------
// 37b 段 B：短视频与带 Alpha 命令时的淡入淡出（规则表 C2-C5）。
// 同一属性上的多段 transform：按 (起点, 加入顺序) 排序；加入时删掉排在后面的同属性 transform；
// 后一段首次生效时前一段在它的起点处定格，它的起始值 = 此刻的属性值
// （fw TargetGroupingTransformTracker.cs:242-253、:128-157；fw Transform.cs:70-86）。
// FadeIn 在 Video.ApplyTransforms 之后加入（DrawableStoryboardVideo.cs:59 → :72 → :75）。
// ---------------------------------------------------------------------------

test('videoAlpha：时长 750 ms（500..1000 之间，淡入淡出重叠）：FadeIn 在 F=S+250 被 FadeOut 截断，值 0.5，再线性降到 S+750 的 0', () => {
  const S = 1000
  const D = 750
  assert.equal(videoAlpha(S + 125, S, D), 0.25) // 淡入还在走
  assert.equal(videoAlpha(S + 250, S, D), 0.5) // F：FadeOut 以淡入当时的值起步
  assert.equal(videoAlpha(S + 500, S, D), 0.25)
  assert.equal(videoAlpha(S + 750, S, D), 0)
  assert.equal(videoAlpha(S + 5000, S, D), 0)
})

test('videoAlpha：时长刚好 1000 ms：S+500 处淡入到 1，同一时刻开始淡出（两段不重叠）', () => {
  const S = 0
  assert.equal(videoAlpha(500, S, 1000), 1)
  assert.equal(videoAlpha(750, S, 1000), 0.5)
  assert.equal(videoAlpha(1000, S, 1000), 0)
})

test('videoAlpha：时长刚好 500 ms：FadeOut 与 FadeIn 同起点，后加入的排后面，FadeIn 在起点被截断，全程 0', () => {
  for (const t of [-100, 0, 100, 250, 499, 500, 2000]) assert.equal(videoAlpha(t, 0, 500), 0, `t=${t}`)
})

test('videoAlpha：时长不到 500 ms：FadeOut 排在 FadeIn 之前开始，FadeIn 被删，FadeOut 从初值 0 到 0，全程 0（视频永远不可见）', () => {
  for (const D of [0, 1, 300, 499]) for (const t of [-1000, 0, 100, 250, 400, 2000]) assert.equal(videoAlpha(1000 + t, 1000, D), 0, `D=${D} t=${t}`)
})

test('videoAlpha：有 Alpha 命令，命令在起点之前结束：初值取它的 StartValue，视频起点之前保持命令的终值，FadeIn 从这个值起', () => {
  const S = 1000
  const commands = [cmd(-1000, -500, 0, 0.5)] // 0 -> 0.5，-500 之后保持 0.5
  assert.equal(videoAlpha(-2000, S, 10_000, commands), 0)
  assert.equal(videoAlpha(0, S, 10_000, commands), 0.5) // 起点之前就是 0.5，不是 0
  assert.equal(videoAlpha(S, S, 10_000, commands), 0.5)
  assert.equal(videoAlpha(S + 250, S, 10_000, commands), 0.75) // 0.5 -> 1 的一半
  assert.equal(videoAlpha(S + 500, S, 10_000, commands), 1)
})

test('videoAlpha：Alpha 命令起点晚于视频起点 S：被 FadeIn 删掉，但初值仍是它的 StartValue（ApplyInitialValue 在删除之前）', () => {
  const S = 1000
  const commands = [cmd(S + 2000, S + 3000, 1, 0)] // 想在视频中途淡出，官方里不生效
  assert.equal(videoAlpha(500, S, 10_000, commands), 1) // 初值 1：起点之前就可见
  assert.equal(videoAlpha(S + 250, S, 10_000, commands), 1) // FadeIn 1 -> 1
  assert.equal(videoAlpha(S + 2500, S, 10_000, commands), 1) // 命令已被删除
  assert.equal(videoAlpha(S + 5000, S, 10_000, commands), 1)
})

test('videoAlpha：Alpha 命令起点恰好等于 S：保留并排在 FadeIn 前面，FadeIn 从命令留下的值起', () => {
  const S = 1000
  const commands = [cmd(S, S, 0.2, 0.2)]
  assert.equal(videoAlpha(500, S, 10_000, commands), 0.2)
  assert.ok(Math.abs(videoAlpha(S + 250, S, 10_000, commands) - 0.6) < 1e-12) // 0.2 + 0.8 * 0.5
  assert.equal(videoAlpha(S + 500, S, 10_000, commands), 1)
})

test('videoAlpha：时长 300 ms + 起点很早的 Alpha 命令：FadeIn 被删，FadeOut 从命令留下的 1 起步（F=S-200），视频起点处已降到 0.6', () => {
  const S = 1000
  const commands = [cmd(-5000, -5000, 1, 1)]
  assert.equal(videoAlpha(700, S, 300, commands), 1) // F=800 之前保持命令的 1
  assert.equal(videoAlpha(800, S, 300, commands), 1)
  assert.ok(Math.abs(videoAlpha(900, S, 300, commands) - 0.8) < 1e-12)
  assert.ok(Math.abs(videoAlpha(S, S, 300, commands) - 0.6) < 1e-12)
  assert.equal(videoAlpha(S + 300, S, 300, commands), 0)
})

test('videoAlpha：时长 300 ms：起点落在 (F, S] 的 Alpha 命令被 FadeOut 删掉（排在 FadeOut 后面的同属性 transform 全删）', () => {
  const S = 1000
  const commands = [cmd(-5000, -5000, 1, 1), cmd(900, 900, 0, 0)] // 第二条在 F=800 之后，被删；留下的话 900 处会是 0
  assert.ok(Math.abs(videoAlpha(900, S, 300, commands) - 0.8) < 1e-12)
})

test('videoAlpha：Alpha 命令的缓动用命令自己的 easing，FadeIn 与 FadeOut 恒为线性', () => {
  const S = 1000
  // easing 1 = EaseOut（二次，0.5 处约 0.75）；命令在 S 之前走完，之后 FadeIn 线性
  const commands = [cmd(0, 400, 0, 1, 1)]
  const mid = videoAlpha(200, S, 10_000, commands)
  assert.ok(mid > 0.7 && mid < 0.8, `缓动中点应在 0.75 附近，实际 ${mid}`)
  assert.equal(videoAlpha(S + 250, S, 10_000, commands), 1) // 命令把值留在 1，FadeIn 是 1 -> 1
})

// ---------------------------------------------------------------------------
// 摆放（规则表 A1-A7）。画布矩形 = `StoryboardStage.getCanvasRect()`（视口坐标）；1 个故事板单位 = rect.height / 480。
// 官方：Video 层的元素容器是整个画布（StoryboardVideoLayer.cs:25-28）；无缩放命令时 FillMode.Fill（DrawableStoryboardVideo.cs:33-36、:54），
// 有缩放命令时按视频像素尺寸（fw CustomisableSizeCompositeDrawable.cs:53-66）；锚点与原点都是 Centre，初始位置 (0,0)（StoryboardVideo.cs:13）。
// ---------------------------------------------------------------------------

const NEUTRAL = { x: 0, y: 0, scale: 1, vectorScale: { x: 1, y: 1 }, rotation: 0, flipH: false, flipV: false } as const

test('placeVideo：无缩放命令 + 16:9 画布 + 16:9 视频：恰好铺满，中心在画布中心', () => {
  const p = placeVideo({ canvas: { x: 0, y: 0, width: 1920, height: 1080 }, videoWidth: 1280, videoHeight: 720, hasScaleCommand: false, state: NEUTRAL })
  assert.ok(p)
  assert.deepEqual([p.centerX, p.centerY, p.width, p.height], [960, 540, 1920, 1080])
  assert.deepEqual([p.flipX, p.flipY, p.rotation], [false, false, 0])
})

test('placeVideo：无缩放命令 + 4:3 画布（1440x1080，居中）+ 16:9 视频：Fill 取 max(宽, 高*ar)，宽 1920，两侧溢出到信箱区（Video 层不遮罩）', () => {
  const p = placeVideo({ canvas: { x: 240, y: 0, width: 1440, height: 1080 }, videoWidth: 1280, videoHeight: 720, hasScaleCommand: false, state: NEUTRAL })
  assert.ok(p)
  assert.deepEqual([p.centerX, p.centerY, p.width, p.height], [960, 540, 1920, 1080])
})

test('placeVideo：无缩放命令 + 16:9 画布 + 4:3 视频：宽按画布宽，高按比例溢出画布上下', () => {
  const p = placeVideo({ canvas: { x: 0, y: 0, width: 1920, height: 1080 }, videoWidth: 640, videoHeight: 480, hasScaleCommand: false, state: NEUTRAL })
  assert.ok(p)
  assert.deepEqual([p.width, p.height], [1920, 1440])
})

test('placeVideo：有缩放命令：不 Fill，按视频像素 * 单位(=高/480) * 缩放；1280x720 视频、画布高 1080、scale 0.5 → 1440x810', () => {
  const p = placeVideo({ canvas: { x: 0, y: 0, width: 1920, height: 1080 }, videoWidth: 1280, videoHeight: 720, hasScaleCommand: true, state: { ...NEUTRAL, scale: 0.5 } })
  assert.ok(p)
  assert.deepEqual([p.width, p.height], [1440, 810])
})

test('placeVideo：缩放只写在循环组里时顶层没有 Scale 命令 → 仍是相对模式（Fill），缩放值照样乘上去', () => {
  const p = placeVideo({ canvas: { x: 0, y: 0, width: 1920, height: 1080 }, videoWidth: 1280, videoHeight: 720, hasScaleCommand: false, state: { ...NEUTRAL, scale: 0.5 } })
  assert.ok(p)
  assert.deepEqual([p.width, p.height], [960, 540])
})

test('placeVideo：位置命令是相对画布中心的偏移（锚点 Centre，初始 (0,0)），单位 = 高/480', () => {
  const p = placeVideo({ canvas: { x: 0, y: 0, width: 1920, height: 1080 }, videoWidth: 1280, videoHeight: 720, hasScaleCommand: false, state: { ...NEUTRAL, x: 100, y: -50 } })
  assert.ok(p)
  assert.deepEqual([p.centerX, p.centerY], [960 + 225, 540 - 112.5])
})

test('placeVideo：翻转与矢量缩放：FlipH 取负不改尺寸；VectorScale 分量乘宽高；FlipH 与负的 VectorScale.x 抵消', () => {
  const base = { canvas: { x: 0, y: 0, width: 1920, height: 1080 }, videoWidth: 1280, videoHeight: 720, hasScaleCommand: false } as const
  const flipped = placeVideo({ ...base, state: { ...NEUTRAL, flipH: true } })
  assert.ok(flipped)
  assert.deepEqual([flipped.width, flipped.height, flipped.flipX, flipped.flipY], [1920, 1080, true, false])
  const vector = placeVideo({ ...base, state: { ...NEUTRAL, vectorScale: { x: 0.5, y: -2 } } })
  assert.ok(vector)
  assert.deepEqual([vector.width, vector.height, vector.flipX, vector.flipY], [960, 2160, false, true])
  const cancel = placeVideo({ ...base, state: { ...NEUTRAL, flipH: true, vectorScale: { x: -1, y: 1 } } })
  assert.ok(cancel)
  assert.equal(cancel.flipX, false)
})

test('placeVideo：旋转原样带出（度）；视频尺寸未知或画布为空时返回 null', () => {
  const ok = placeVideo({ canvas: { x: 0, y: 0, width: 100, height: 100 }, videoWidth: 10, videoHeight: 10, hasScaleCommand: false, state: { ...NEUTRAL, rotation: 30 } })
  assert.equal(ok?.rotation, 30)
  assert.equal(placeVideo({ canvas: { x: 0, y: 0, width: 100, height: 100 }, videoWidth: 0, videoHeight: 10, hasScaleCommand: false, state: NEUTRAL }), null)
  assert.equal(placeVideo({ canvas: { x: 0, y: 0, width: 0, height: 0 }, videoWidth: 10, videoHeight: 10, hasScaleCommand: false, state: NEUTRAL }), null)
})
