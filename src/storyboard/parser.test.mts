import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStoryboard } from './parser.ts'

function osuWithEvents(eventsBody: string): string {
  return `osu file format v14\n\n[General]\nAudioFilename: a.mp3\n\n[Events]\n${eventsBody}\n`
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

test('parser: trigger group (T) and everything nested under it is silently ignored, not thrown', () => {
  const text = osuWithEvents(
    ['Sprite,Foreground,Centre,"a.png",0,0', ' T,HitSoundClap,100,200', '  F,0,0,50,0,1', ' F,0,0,10,1,0'].join('\n'),
  )
  assert.doesNotThrow(() => parseStoryboard(text, null))
  const sb = parseStoryboard(text, null)
  const sprite = sb.layers.find((l) => l.name === 'Foreground')!.elements[0]
  if (sprite.kind === 'sample') throw new Error('unexpected')
  // 触发组本身与它名下的命令行都不建模——只有紧接着的那条 depth1 F 命令(不属于触发组)落地。
  assert.equal(sprite.loops.length, 0)
  assert.equal(sprite.commands.alpha.length, 1)
  assert.equal(sprite.commands.alpha[0].endTime, 10)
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

test('parser: unknown top-level event type (Background/Video/Break/Colour) does not create a sprite/sample element', () => {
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

test('earliestEventTime: Video 事件行不建元素，视频的时刻不计入（官方过滤 StoryboardVideo；本仓从不建这种元素）', () => {
  // 只有视频：没有任何元素，所以是 null。Video 写法 `Video,` 与数字 `1,` 都一样。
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
