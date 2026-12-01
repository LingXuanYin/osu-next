import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { parseStoryboard } from './parser.ts'
import { loadStoryboard } from './index.ts'
import type { Storyboard, StoryboardVideo } from './types.ts'

function osuWithEvents(eventsBody: string): string {
  return `osu file format v14\n\n[General]\nAudioFilename: a.mp3\n\n[Events]\n${eventsBody}\n`
}

/** Video 层里的视频元素（按出现顺序）。 */
function videosOf(sb: Storyboard): StoryboardVideo[] {
  return (sb.layers.find((l) => l.name === 'Video')?.elements ?? []).filter((e): e is StoryboardVideo => e.kind === 'video')
}

test('parser: depth-based indentation is preserved and drives command grouping', () => {
  const text = osuWithEvents(
    ['Sprite,Foreground,TopLeft,"sb/star.png",100,200', ' F,0,0,1000,0,1', ' M,0,0,1000,100,200,300,400'].join('\n'),
  )
  const sb = parseStoryboard(text, null)
  const fg = sb.layers.find((l) => l.name === 'Foreground')!
  assert.equal(fg.elements.length, 1)
  const sprite = fg.elements[0]
  assert.equal(sprite.kind, 'sprite')
  if (sprite.kind === 'sprite') {
    assert.equal(sprite.commands.alpha.length, 1)
    assert.equal(sprite.commands.x.length, 1)
    assert.equal(sprite.commands.y.length, 1)
    assert.deepEqual(sprite.commands.alpha[0], { easing: 0, startTime: 0, endTime: 1000, startValue: 0, endValue: 1 })
    assert.deepEqual(sprite.commands.x[0], { easing: 0, startTime: 0, endTime: 1000, startValue: 100, endValue: 300 })
  }
})

test('parser: a comment-only or blank line inside [Events] does not break indentation tracking of the next real line', () => {
  const text = osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', '// a comment', ' F,0,0,500,0,1'].join('\n'))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  assert.equal(sprite.kind, 'sprite')
  if (sprite.kind === 'sprite') assert.equal(sprite.commands.alpha.length, 1)
})

test('parser: loop group (L) captures relative times and a repeat count clamped to >=1', () => {
  const text = osuWithEvents(
    ['Sprite,Foreground,Centre,"a.png",0,0', ' L,500,3', '  F,0,0,100,1,0'].join('\n'),
  )
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  assert.equal(sprite.kind, 'sprite')
  if (sprite.kind !== 'sprite') return
  assert.equal(sprite.loops.length, 1)
  const loop = sprite.loops[0]
  assert.equal(loop.loopStartTime, 500)
  assert.equal(loop.totalIterations, 3)
  // 相对时间——没有加 loopStartTime。
  assert.equal(loop.commands.alpha[0].startTime, 0)
  assert.equal(loop.commands.alpha[0].endTime, 100)
})

test('parser: L with repeatCount<=0 is clamped to a single iteration, not dropped', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' L,0,0', '  F,0,0,10,1,0'].join('\n'))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.equal(sprite.loops[0].totalIterations, 1)
})

test('parser: trigger group (T) is parsed and kept on the sprite (name, window, group number, nested commands); no runtime meaning', () => {
  const text = osuWithEvents(
    ['Sprite,Foreground,Centre,"a.png",0,0', ' T,HitSoundClap,100,200,2', '  F,0,0,50,0,1', ' F,0,0,10,1,0'].join('\n'),
  )
  assert.doesNotThrow(() => parseStoryboard(text, null))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  // 官方 `LegacyStoryboardDecoder.cs:206-213` → `StoryboardSprite.AddTriggerGroup`（`StoryboardSprite.cs:17,131-134`）：
  // 触发名、时间窗、分组号（取负，`:211`）与组内命令都留在精灵上。
  assert.equal(sprite.loops.length, 0)
  assert.equal(sprite.triggers?.length, 1)
  const trigger = sprite.triggers![0]
  assert.equal(trigger.triggerName, 'HitSoundClap')
  assert.equal(trigger.triggerStartTime, 100)
  assert.equal(trigger.triggerEndTime, 200)
  assert.equal(trigger.groupNumber, -2)
  assert.deepEqual(trigger.commands.alpha, [{ easing: 0, startTime: 0, endTime: 50, startValue: 0, endValue: 1 }])
  // 紧接着的那条 depth1 F 命令不属于触发组，仍落在精灵自己的命令表上；触发组里的命令不并进去。
  assert.equal(sprite.commands.alpha.length, 1)
  assert.equal(sprite.commands.alpha[0].endTime, 10)
})

test('parser: trigger group defaults when the optional fields are absent (-double.MaxValue .. double.MaxValue, group 0)', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' T,Passing', '  F,0,0,50,0,1'].join('\n'))
  const sprite = parseStoryboard(text, null).layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  const trigger = sprite.triggers![0]
  assert.equal(trigger.triggerName, 'Passing')
  // 官方 `double.MinValue` / `double.MaxValue`（`:208-209`），分组号缺省 0（`:211`，不是 -0）。
  assert.equal(trigger.triggerStartTime, -Number.MAX_VALUE)
  assert.equal(trigger.triggerEndTime, Number.MAX_VALUE)
  assert.ok(Object.is(trigger.groupNumber, 0))
  assert.equal(trigger.commands.alpha.length, 1)
})

test('parser: a group number of 0 stays +0 after the official negation', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' T,Failing,0,10,0'].join('\n'))
  const sprite = parseStoryboard(text, null).layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.ok(Object.is(sprite.triggers![0].groupNumber, 0))
})

test('parser: trigger groups on a video are kept too, and their commands do not count as the sprite lifetime or HasCommands', () => {
  const text = osuWithEvents(['Video,0,"v.mp4"', ' T,Passing,0,100', '  F,0,0,500,0,1', 'Sprite,Foreground,Centre,"a.png",0,0', ' T,Failing,0,100', '  F,0,0,500,0,1'].join('\n'))
  const sb = parseStoryboard(text, null)
  assert.equal(videosOf(sb)[0].triggers?.length, 1)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.equal(sprite.triggers?.length, 1)
  // 官方 `StoryboardSprite.HasCommands`、`EndTime` 只看 `Commands` 与 `LoopingGroups`（`StoryboardSprite.cs:100-110,129`），不看 `TriggerGroups`。
  assert.equal(sb.latestEventTime, null)
  assert.equal(sb.earliestEventTime, Number.MAX_VALUE)
})

test('parser: Sample events are attached to their declared layer with default volume 100', () => {
  const text = osuWithEvents(['Sample,1234,Foreground,"hit.wav"'].join('\n'))
  const sb = parseStoryboard(text, null)
  const el = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  assert.equal(el.kind, 'sample')
  if (el.kind === 'sample') {
    assert.equal(el.time, 1234)
    assert.equal(el.path, 'hit.wav')
    assert.equal(el.volume, 100)
  }
})

test('parser: Sample volume field is honoured when present', () => {
  const text = osuWithEvents(['Sample,1234,Foreground,"hit.wav",40'].join('\n'))
  const sb = parseStoryboard(text, null)
  const el = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (el.kind === 'sample') assert.equal(el.volume, 40)
})

test('parser: variables ($name) are substituted before parsing, .osb [Variables] section', () => {
  const osu = osuWithEvents('')
  const osb = ['[Variables]', '$STAR=sb/star.png', '', '[Events]', 'Sprite,Foreground,Centre,$STAR,0,0'].join('\n')
  const sb = parseStoryboard(osu, osb)
  const el = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  assert.equal(el.kind, 'sprite')
  assert.equal((el as { path: string }).path, 'sb/star.png')
})

test('parser: a self-referential variable ($self=x$self) does not hang; the rest still decodes (ppy/osu 535df55, variable-with-self-reference.osb)', () => {
  const osb = [
    '[Variables]',
    '$self=x$self',
    '',
    '[Events]',
    'Sprite,Foreground,TopCentre,"selfref.jpg",$self,240',
    'Sprite,Background,TopCentre,"normal.jpg",320,240',
  ].join('\n')
  const sb = parseStoryboard(osuWithEvents(''), osb)
  const bg = sb.layers.find((l) => l.name === 'Background')!.elements
  assert.equal(bg.length, 1)
  assert.equal((bg[0] as { initialPosition: { x: number } }).initialPosition.x, 320)
})

test('parser: layer depth ordering matches official Storyboard() construction (Video back-most, Foreground front-most)', () => {
  const sb = parseStoryboard(osuWithEvents(''), null)
  const byName = new Map(sb.layers.map((l) => [l.name, l.depth]))
  assert.ok(byName.get('Video')! > byName.get('Background')!)
  assert.ok(byName.get('Background')! > byName.get('Fail')!)
  assert.ok(byName.get('Fail')! > byName.get('Pass')!)
  assert.ok(byName.get('Pass')! > byName.get('Foreground')!)
})

test('parser: Fail/Pass visibility flags match official VisibleWhenPassing/VisibleWhenFailing', () => {
  const sb = parseStoryboard(osuWithEvents(''), null)
  const fail = sb.layers.find((l) => l.name === 'Fail')!
  const pass = sb.layers.find((l) => l.name === 'Pass')!
  assert.equal(fail.visibleWhenPassing, false)
  assert.equal(fail.visibleWhenFailing, true)
  assert.equal(pass.visibleWhenPassing, true)
  assert.equal(pass.visibleWhenFailing, false)
})

test('parser: rotation is stored in degrees (R command is authored in radians)', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ` R,0,0,1000,${Math.PI}`].join('\n'))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.ok(Math.abs(sprite.commands.rotation[0].startValue - 180) < 1e-9)
})

test('parser: P,A (additive) with equal start/end time stays additive going forward (instant toggle)', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' P,0,500,500,A'].join('\n'))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.equal(sprite.commands.additive[0].startValue, true)
  assert.equal(sprite.commands.additive[0].endValue, true)
})

test('parser: P,A with distinct start/end reverts to non-additive at end', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' P,0,0,500,A'].join('\n'))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.equal(sprite.commands.additive[0].startValue, true)
  assert.equal(sprite.commands.additive[0].endValue, false)
})

test('parser: F,S with an omitted end value reuses the start value (shorthand for "no change")', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,0,500,0.5'].join('\n'))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  assert.equal(sprite.commands.alpha[0].startValue, 0.5)
  assert.equal(sprite.commands.alpha[0].endValue, 0.5)
})

test('parser: latestEventTime is the maximum end time across all elements, null when the storyboard is empty', () => {
  const empty = parseStoryboard(osuWithEvents(''), null)
  assert.equal(empty.latestEventTime, null)

  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,0,5000,0,1'].join('\n'))
  const sb = parseStoryboard(text, null)
  assert.equal(sb.latestEventTime, 5000)
})

test('parser: latestEventTime for a loop group accounts for the loop body\'s own earliest relative start (matches official EndTimeForDisplay = l.StartTime + l.Duration*l.TotalIterations)', () => {
  // 循环体唯一命令相对时间 [200,300]（不是从 0 开始）；L,1000,2 → totalIterations=2。
  // l.StartTime = 1000+200 = 1200，Duration = 300-200 = 100，
  // EndTimeForDisplay = 1200 + 100*2 = 1400 —— 如果误把 loopStartTime(1000) 当作 l.StartTime、
  // 或者把 loopLocalEnd(300) 直接乘迭代数(1000+300*2=1600)，都会算出错误的收尾时间。
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' L,1000,2', '  F,0,200,300,1,1'].join('\n'))
  const sb = parseStoryboard(text, null)
  assert.equal(sb.latestEventTime, 1400)
})

test('parser: latestEventTime for a sample uses its trigger time (matches official "sample events use start time as end time")', () => {
  const text = osuWithEvents(['Sample,9999,Foreground,"hit.wav"'].join('\n'))
  const sb = parseStoryboard(text, null)
  assert.equal(sb.latestEventTime, 9999)
})

test('parser: Animation frame count/delay/loop type are parsed', () => {
  const text = osuWithEvents(['Animation,Foreground,Centre,"a.png",0,0,8,50,LoopOnce'].join('\n'))
  const sb = parseStoryboard(text, null)
  const el = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  assert.equal(el.kind, 'animation')
  if (el.kind === 'animation') {
    assert.equal(el.frameCount, 8)
    assert.equal(el.frameDelayMs, 50)
    assert.equal(el.loopType, 'LoopOnce')
  }
})

test('parser: unknown top-level event type (Background/Break) does not create a sprite/sample element', () => {
  const text = osuWithEvents(['0,0,"bg.jpg",0,0', '2,1000,2000'].join('\n'))
  const sb = parseStoryboard(text, null)
  const totalElements = sb.layers.reduce((n, l) => n + l.elements.length, 0)
  assert.equal(totalElements, 0)
})

// ---------------------------------------------------------------------------
// earliestEventTime：官方 Storyboard.EarliestEventTime（Storyboard.cs:40-42）。
// 期望值对官方 StoryboardSprite.StartTime（StoryboardSprite.cs:28-71）与 StoryboardSample（StoryboardSample.cs:17）手算，不复用 evaluate.ts。
// ---------------------------------------------------------------------------

test('earliestEventTime: 没有任何元素时为 null', () => {
  assert.equal(parseStoryboard(osuWithEvents(''), null).earliestEventTime, null)
})

test('earliestEventTime: 视频元素不计入（官方 Storyboard.cs:40-42 过滤 StoryboardVideo 类型）', () => {
  // 只有视频：视频不计入，所以是 null。Video 写法 `Video,` 与数字 `1,` 都一样。
  assert.equal(parseStoryboard(osuWithEvents('Video,-5000,"v.mp4"'), null).earliestEventTime, null)
  assert.equal(parseStoryboard(osuWithEvents('1,-5000,"v.mp4"'), null).earliestEventTime, null)
  // 与一个晚开始的精灵并存：视频的 -5000 不计入，结果是精灵的 500。
  const text = osuWithEvents(['Video,-5000,"v.mp4"', 'Sprite,Foreground,Centre,"a.png",0,0', ' F,0,500,1000,0,1'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, 500)
})

test('earliestEventTime: 显式写在 Video 图层里的精灵是普通元素，照常计入（官方只过滤 StoryboardVideo 类型，不按图层名过滤）', () => {
  const text = osuWithEvents(['Sprite,Video,Centre,"bg.png",320,240', ' F,0,-2000,-1000,0,1'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -2000)
})

test('earliestEventTime: 采样取触发时刻（StoryboardSample.cs:17）', () => {
  assert.equal(parseStoryboard(osuWithEvents('Sample,-800,Foreground,"s.wav",80'), null).earliestEventTime, -800)
})

test('earliestEventTime: alpha 起点为 0 时取第一条可见命令的开始（StoryboardSprite.cs:55-64）', () => {
  // F,0,-3000,-2000,0,1：起点 0、终点 1，自身就是可见命令，开始 -3000。
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,-3000,-2000,0,1'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -3000)
})

test('earliestEventTime: 前面的 0→0 空操作 alpha 被跳过，取第一条可见命令', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,-3000,-2500,0,0', ' F,0,-1000,0,0,1'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -1000)
})

test('earliestEventTime: alpha 按官方 StoryboardCommand.CompareTo 先按开始排序，文件里的先后不影响结果（StoryboardCommand.cs:42-51）', () => {
  // 文件先写 -1000 的淡入（起点 0），后写 -3000 的起点非 0 的可见命令。
  // 排序后第一条 alpha 的起点是 1（非 0），不走"第一条可见命令"分支，取全部命令的最早开始 -3000。
  // 不排序的话第一条是淡入，会错误地得到 -1000。
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,-1000,-900,0,1', ' F,0,-3000,-2900,1,1'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -3000)
})

test('earliestEventTime: alpha 起点非 0 时不推迟，取全部命令（含 M）的最早开始（StoryboardSprite.cs:73-84）', () => {
  // F 的起点 1 是可见的，首条 alpha 不是"从透明淡入"；EarliestTransformTime = min(F −1000, M −2000) = −2000。
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,-1000,-500,1,1', ' M,0,-2000,-1500,0,0,10,10'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -2000)
})

test('earliestEventTime: 只有平移命令（M）的精灵取 M 的开始时刻', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' M,0,-4000,-3000,100,200,300,400'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -4000)
})

test('earliestEventTime: 循环组的时刻 = 循环起点 + 循环体内相对开始，迭代数不影响起点（StoryboardLoopingGroup.cs:48）', () => {
  // L,-2000,3，循环体内相对开始 0 → -2000。
  const looseOrigin = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' L,-2000,3', '  F,0,0,100,0,1'].join('\n'))
  assert.equal(parseStoryboard(looseOrigin, null).earliestEventTime, -2000)
  // 循环体内相对开始 200 → -2000 + 200 = -1800（不能只取循环起点）。
  const offsetBody = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' L,-2000,3', '  F,0,200,300,0,1'].join('\n'))
  assert.equal(parseStoryboard(offsetBody, null).earliestEventTime, -1800)
})

test('earliestEventTime: 一个命令都没有的精灵，官方 StartTime 为 double.MaxValue，只在全部元素都是这种精灵时才会返回它', () => {
  const onlyEmpty = osuWithEvents(['Sprite,Background,Centre,"bg.png",320,240'].join('\n'))
  assert.equal(parseStoryboard(onlyEmpty, null).earliestEventTime, Number.MAX_VALUE)
  // 与采样并存：采样 300 胜出，空精灵不影响。
  const withSample = osuWithEvents(['Sprite,Background,Centre,"bg.png",320,240', 'Sample,300,Foreground,"s.wav"'].join('\n'))
  assert.equal(parseStoryboard(withSample, null).earliestEventTime, 300)
})

test('earliestEventTime: 精灵与采样同时存在时取最小值（官方 MinBy）', () => {
  const text = osuWithEvents(['Sample,-800,Foreground,"s.wav",80', 'Sprite,Foreground,Centre,"a.png",0,0', ' F,0,-3000,-2000,0,1'].join('\n'))
  assert.equal(parseStoryboard(text, null).earliestEventTime, -3000)
})

test('earliestEventTime: .osb 里的元素与 .osu 内联事件一起参与比较（官方两份文件写进同一个 Storyboard）', () => {
  const osb = ['[Events]', 'Sprite,Foreground,Centre,"a.png",0,0', ' F,0,-1500,-1000,0,1'].join('\n')
  assert.equal(parseStoryboard(osuWithEvents(''), osb).earliestEventTime, -1500)
})

// ---------------------------------------------------------------------------
// 视频元素（37b 段 A）。出处（pinned-b11b274d）：LegacyStoryboardDecoder.cs:137-151（Video 事件）、
// :197-200（命令行挂到 storyboardSprite 上）；StoryboardVideo.cs:12-22；Storyboard.cs:40-55（起止时刻排除视频）。游玩里不挑「主视频」：Video 层每个可画元素都建 drawable。
// ---------------------------------------------------------------------------

test('video: Video 行建成视频元素放进 Video 层，偏移取原始值、不加 24 ms（LegacyStoryboardDecoder.cs:139）', () => {
  const sb = parseStoryboard(osuWithEvents('Video,-5000,"v.mp4"'), null)
  const layer = sb.layers.find((l) => l.name === 'Video')!
  assert.equal(layer.elements.length, 1)
  const video = layer.elements[0]
  assert.equal(video.kind, 'video')
  if (video.kind !== 'video') return
  assert.equal(video.startTime, -5000)
  assert.equal(video.path, 'v.mp4')
})

test('video: Video 行后面的命令行挂到视频元素上（LegacyStoryboardDecoder.cs:197-200）', () => {
  const sb = parseStoryboard(osuWithEvents(['Video,1000,"v.mp4"', ' F,0,1000,2000,0,1'].join('\n')), null)
  const video = videosOf(sb)[0]
  assert.ok(video)
  assert.deepEqual(video.commands.alpha, [{ easing: 0, startTime: 1000, endTime: 2000, startValue: 0, endValue: 1 }])
})

test('video: 两条 Video 事件逐条保留、命令各挂各的，逐条保留不挑主视频（LegacyStoryboardDecoder.cs:150；游玩里 Video 层每个可画元素都建 drawable）', () => {
  const text = osuWithEvents(['Video,0,"a.mp4"', 'Video,500,"b.mp4"', ' F,0,500,1000,0,1'].join('\n'))
  const sb = parseStoryboard(text, null)
  const videos = sb.layers.find((l) => l.name === 'Video')!.elements
  assert.equal(videos.length, 2)
  const [a, b] = videos
  if (a.kind !== 'video' || b.kind !== 'video') throw new Error('unexpected')
  assert.equal(a.path, 'a.mp4')
  assert.equal(a.commands.alpha.length, 0)
  assert.equal(b.path, 'b.mp4')
  assert.equal(b.startTime, 500)
  assert.equal(b.commands.alpha.length, 1)
  assert.deepEqual(videos.map((v) => (v.kind === 'video' ? v.path : '')), ['a.mp4', 'b.mp4'])
})

test('video: 白名单与官方 VIDEO_EXTENSIONS 相同，扩展名大小写不敏感（SupportedExtensions.cs:8、LegacyStoryboardDecoder.cs:147）', () => {
  for (const ext of ['.mp4', '.mov', '.avi', '.flv', '.mpg', '.wmv', '.m4v']) {
    assert.equal(videosOf(parseStoryboard(osuWithEvents(`Video,0,"v${ext}"`), null))[0]?.path, `v${ext}`, ext)
  }
  assert.equal(videosOf(parseStoryboard(osuWithEvents('Video,0,"V.MP4"'), null))[0]?.path, 'V.MP4')
})

test('video: 扩展名不在白名单（.webm、无扩展名）时不建元素（LegacyStoryboardDecoder.cs:147-148）', () => {
  for (const name of ['v.webm', 'v.mkv', 'v.ogv', 'v']) {
    assert.equal(videosOf(parseStoryboard(osuWithEvents(`Video,0,"${name}"`), null)).length, 0, name)
  }
})

test('video: 扩展名不在白名单时，后面的命令行不挂到前面的精灵上（LegacyStoryboardDecoder.cs:114、:148）', () => {
  const text = osuWithEvents(['Sprite,Foreground,Centre,"a.png",0,0', 'Video,0,"v.webm"', ' F,0,0,1000,0,1'].join('\n'))
  const sprite = parseStoryboard(text, null).layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind !== 'sprite') throw new Error('unexpected')
  assert.equal(sprite.commands.alpha.length, 0)
})

test('video: 只有视频的故事板起止时刻都是 null，即便视频带命令（Storyboard.cs:40-55）', () => {
  const sb = parseStoryboard(osuWithEvents(['Video,-5000,"v.mp4"', ' F,0,0,5000,0,1'].join('\n')), null)
  assert.equal(sb.earliestEventTime, null)
  assert.equal(sb.latestEventTime, null)
})

test('video: Video 图层里的普通精灵照旧计入起止时刻（只过滤 StoryboardVideo 类型）', () => {
  const sb = parseStoryboard(osuWithEvents(['Sprite,Video,Centre,"bg.png",320,240', ' F,0,-2000,3000,0,1'].join('\n')), null)
  assert.equal(sb.earliestEventTime, -2000)
  assert.equal(sb.latestEventTime, 3000)
})

test('video: 没有 Video 事件时 Video 层里没有视频元素', () => {
  assert.equal(videosOf(parseStoryboard(osuWithEvents(''), null)).length, 0)
})

test('loadStoryboard: 视频元素原样透传，WidescreenStoryboard 从谱面 [General] 并入', () => {
  const osu = 'osu file format v14\n\n[General]\nMode: 0\nWidescreenStoryboard: 1\n\n[Events]\nVideo,0,"v.mp4"\n'
  const sb = loadStoryboard(osu, null, parseBeatmap(osu))
  assert.equal(sb.widescreenStoryboard, true)
  assert.equal(videosOf(sb)[0]?.path, 'v.mp4')
})

// Video 偏移的严格整数解析（官方 LegacyStoryboardDecoder.cs:139：Parsing.ParseInt(split[1])）。
// 不合格的 Video 行抛错，由逐行 catch 丢掉这一行（官方 LegacyDecoder.cs:66-72）。
test('video offset: 小数的 Video 行不建元素，整行丢掉并报一条警告（Parsing.ParseInt 只收整数，LegacyStoryboardDecoder.cs:139）', () => {
  const warnings: string[] = []
  const sb = parseStoryboard(osuWithEvents('Video,1000.5,"a.mp4"'), null, { onWarning: (m) => warnings.push(m) })
  assert.equal(videosOf(sb).length, 0)
  assert.equal(sb.layers.find((l) => l.name === 'Video')!.elements.length, 0)
  assert.equal(warnings.length, 1)
})

test('video offset: 负整数照常读入，startTime 为 -500', () => {
  const sb = parseStoryboard(osuWithEvents('Video,-500,"a.mp4"'), null)
  assert.equal(videosOf(sb)[0]?.startTime, -500)
})

test('video offset: 与 int.Parse（NumberStyles.Integer）加 Parsing.cs:46-47 的 ±int.MaxValue 上限一致（首尾 ASCII 空白与正号可以；空串、非数字、科学计数法、超限、NBSP 等非 ASCII 空白都丢行）', () => {
  const accepted: [string, number][] = [
    ['Video, 1000 ,"a.mp4"', 1000],
    ['Video,+7,"a.mp4"', 7],
    ['Video,2147483647,"a.mp4"', 2147483647],
    ['Video,-2147483647,"a.mp4"', -2147483647],
  ]
  for (const [line, offset] of accepted) {
    assert.equal(videosOf(parseStoryboard(osuWithEvents(line), null))[0]?.startTime, offset, line)
  }
  const rejected = ['Video,,"a.mp4"', 'Video,1e3,"a.mp4"', 'Video,0x10,"a.mp4"', 'Video,abc,"a.mp4"', 'Video,2147483648,"a.mp4"', 'Video,-2147483648,"a.mp4"', 'Video,\u00A01000,"a.mp4"']
  for (const line of rejected) {
    const warnings: string[] = []
    const sb = parseStoryboard(osuWithEvents(line), null, { onWarning: (m) => warnings.push(m) })
    assert.equal(videosOf(sb).length, 0, line)
    assert.equal(warnings.length, 1, line)
  }
})

// 37c：`UseSkinSprites`（官方 `LegacyStoryboardDecoder.handleGeneral`，`LegacyStoryboardDecoder.cs:80-86`）：`.osu` 与独立的 `.osb` 两份文本都走同一个解码器、
// 都读 `[General]`；值恰为 "1" 才为真；两份里后读到的行覆盖先读到的（`storyboard.UseSkinSprites = pair.Value == "1"`，逐行赋值）。
function osuWithGeneral(generalBody: string): string {
  return `osu file format v14\n\n[General]\nAudioFilename: a.mp3\n${generalBody}\n\n[Events]\nSprite,Foreground,Centre,"a.png",320,240\n F,0,0,1000,0,1\n`
}

test('UseSkinSprites: 声明在 .osu 的 [General] 里也生效（此前只读 .osb，.osu 里声明的故事板拿不到皮肤优先）', () => {
  assert.equal(parseStoryboard(osuWithGeneral('UseSkinSprites: 1'), null).useSkinSprites, true)
  assert.equal(parseStoryboard(osuWithGeneral('UseSkinSprites:1'), null).useSkinSprites, true)
  assert.equal(parseStoryboard(osuWithGeneral('UseSkinSprites: 0'), null).useSkinSprites, false)
  assert.equal(parseStoryboard(osuWithGeneral('UseSkinSprites: true'), null).useSkinSprites, false)
  assert.equal(parseStoryboard(osuWithGeneral(''), null).useSkinSprites, false)
})

test('UseSkinSprites: 声明在 .osb 里生效；两份文本里后读到的（.osb）覆盖先读到的（.osu）', () => {
  const osb1 = 'osu file format v14\n\n[General]\nUseSkinSprites: 1\n\n[Events]\n'
  const osb0 = 'osu file format v14\n\n[General]\nUseSkinSprites: 0\n\n[Events]\n'
  assert.equal(parseStoryboard(osuWithGeneral(''), osb1).useSkinSprites, true)
  assert.equal(parseStoryboard(osuWithGeneral('UseSkinSprites: 1'), osb0).useSkinSprites, false)
  assert.equal(parseStoryboard(osuWithGeneral('UseSkinSprites: 0'), osb1).useSkinSprites, true)
})

test('UseSkinSprites: 只认 [General] 段里的行（[Events] 里碰巧以这个词开头的行不算）', () => {
  const text = `osu file format v14\n\n[General]\nAudioFilename: a.mp3\n\n[Events]\n//UseSkinSprites: 1\nSprite,Foreground,Centre,"a.png",320,240\n F,0,0,1000,0,1\n\n[Metadata]\nUseSkinSprites: 1\n`
  assert.equal(parseStoryboard(text, null).useSkinSprites, false)
})
