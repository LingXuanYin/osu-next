// 08e 第二段：故事板数值字段照官方 LegacyStoryboardDecoder.cs 与 Parsing.cs 的上限和写法（D368）。
// 测试只写在导出入口 parseStoryboard 上（tdd skill）：每个用例给一份最小的 [Events] 文本，断言哪些行留下、哪些丢掉。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStoryboard } from './parser.ts'
import type { Storyboard, StoryboardSample, StoryboardSprite } from './types.ts'

const SILENT = { onWarning: () => {} }

function events(...lines: string[]): string {
  return ['osu file format v14', '', '[General]', 'AudioFilename: a.mp3', '', '[Events]', ...lines].join('\n')
}

function parse(...lines: string[]): Storyboard {
  return parseStoryboard(events(...lines), null, SILENT)
}

function sprites(sb: Storyboard): StoryboardSprite[] {
  // 动画在元素表里的 kind 是 'animation'（types.ts），和静态精灵同一个类型。
  return sb.layers.flatMap((l) => l.elements).filter((e): e is StoryboardSprite => e.kind === 'sprite' || e.kind === 'animation')
}

function samples(sb: Storyboard): StoryboardSample[] {
  return sb.layers.flatMap((l) => l.elements).filter((e): e is StoryboardSample => e.kind === 'sample')
}

function spritePaths(...lines: string[]): string[] {
  return sprites(parse(...lines)).map((s) => s.path)
}

function onlySprite(...lines: string[]): StoryboardSprite {
  const list = sprites(parse(...lines))
  assert.equal(list.length, 1)
  return list[0]
}

test('精灵 x 超出 131072 整行丢弃，131072 照常保留（LegacyStoryboardDecoder.cs:159-160）', () => {
  const sb = parse(
    'Sprite,Foreground,Centre,"ok.png",320,240',
    'Sprite,Foreground,Centre,"edge.png",131072,240',
    'Sprite,Foreground,Centre,"over.png",131073,240',
  )
  assert.deepEqual(
    sprites(sb).map((s) => s.path),
    ['ok.png', 'edge.png'],
  )
  assert.equal(sprites(sb).find((s) => s.path === 'edge.png')?.initialPosition.x, 131072)
})

test('动画 x、y 超出 131072 整行丢弃（LegacyStoryboardDecoder.cs:171-172）', () => {
  const paths = spritePaths(
    'Animation,Foreground,Centre,"ok_anim.png",320,240,4,50',
    'Animation,Foreground,Centre,"over_x.png",131073,240,4,50',
    'Animation,Foreground,Centre,"over_y.png",320,-131073,4,50',
  )
  assert.deepEqual(paths, ['ok_anim.png'])
})

test('精灵 y 的非法写法整行丢弃：尾随字符、NaN、空串、溢出为无穷（官方 ParseFloat 不接受）', () => {
  const paths = spritePaths(
    'Sprite,Foreground,Centre,"tail.png",320,240abc',
    'Sprite,Foreground,Centre,"nan.png",NaN,240',
    'Sprite,Foreground,Centre,"empty.png",,240',
    'Sprite,Foreground,Centre,"huge.png",1e400,240',
    'Sprite,Foreground,Centre,"ok.png",320,240',
  )
  assert.deepEqual(paths, ['ok.png'])
})

test('精灵字段数不够（缺 y）整行丢弃（官方 split[5] 索引越界）', () => {
  const paths = spritePaths('Sprite,Foreground,Centre,"short.png",320', 'Sprite,Foreground,Centre,"ok.png",320,240')
  assert.deepEqual(paths, ['ok.png'])
})

test('动画：帧数必须是整数，帧延迟必须存在（LegacyStoryboardDecoder.cs:173-174）', () => {
  const sb = parse(
    'Animation,Foreground,Centre,"ok_anim.png",320,240,4,50',
    'Animation,Foreground,Centre,"nodelay.png",320,240,4',
    'Animation,Foreground,Centre,"badcount.png",320,240,4.5,50',
  )
  const list = sprites(sb)
  assert.deepEqual(
    list.map((s) => s.path),
    ['ok_anim.png'],
  )
  assert.equal(list[0].frameCount, 4)
  assert.equal(list[0].frameDelayMs, 50)
})

test('F 命令：非法或超出 int.MaxValue 的那一条丢弃，其余命令照常（只丢这一条）', () => {
  const sprite = onlySprite(
    'Sprite,Foreground,Centre,"s.png",320,240',
    ' F,0,0,1000,1',
    ' F,0,0,1000,x',
    ' F,0,0,1000,1e10',
    ' F,0,2000,3000,0',
  )
  assert.deepEqual(sprite.commands.alpha, [
    { easing: 0, startTime: 0, endTime: 1000, startValue: 1, endValue: 1 },
    { easing: 0, startTime: 2000, endTime: 3000, startValue: 0, endValue: 0 },
  ])
})

test('命令字段数不够（缺结束时间）整行丢弃；空的结束时间才退化成开始时间（LegacyStoryboardDecoder.cs:227-228）', () => {
  const sprite = onlySprite('Sprite,Foreground,Centre,"s.png",320,240', ' F,0,500', ' F,0,700,,1')
  assert.deepEqual(sprite.commands.alpha, [{ easing: 0, startTime: 700, endTime: 700, startValue: 1, endValue: 1 }])
})

test('命令的缓动不是整数时整行丢弃（LegacyStoryboardDecoder.cs:230 的 ParseInt）', () => {
  const sprite = onlySprite('Sprite,Foreground,Centre,"s.png",320,240', ' F,1.5,0,1000,1', ' F,1,0,1000,1')
  assert.deepEqual(sprite.commands.alpha, [{ easing: 1, startTime: 0, endTime: 1000, startValue: 1, endValue: 1 }])
})

test('Sample：时间非法整行丢弃；音量按 (int) 截断，缺省 100（LegacyStoryboardDecoder.cs:188、191-192）', () => {
  const sb = parse('Sample,abc,0,"bad.wav",50', 'Sample,2000,0,"ok.wav",55.9', 'Sample,3000,0,"default.wav"')
  const list = samples(sb)
  assert.deepEqual(
    list.map((s) => s.path),
    ['ok.wav', 'default.wav'],
  )
  assert.equal(list[0].time, 2000)
  assert.equal(list[0].volume, 55)
  assert.equal(list[1].volume, 100)
})

test('L 头失败：子命令挂回精灵自身的命令表，不建循环（LegacyStoryboardDecoder.cs:199、219-221）', () => {
  const sprite = onlySprite(
    'Sprite,Foreground,Centre,"s.png",320,240',
    ' F,0,0,1000,1',
    '_L,abc,2',
    '  F,0,2000,3000,0',
  )
  assert.equal(sprite.loops.length, 0)
  assert.deepEqual(sprite.commands.alpha, [
    { easing: 0, startTime: 0, endTime: 1000, startValue: 1, endValue: 1 },
    { easing: 0, startTime: 2000, endTime: 3000, startValue: 0, endValue: 0 },
  ])
})

test('T 头失败：子命令同样挂回精灵自身（LegacyStoryboardDecoder.cs:199、207-210）', () => {
  const sprite = onlySprite(
    'Sprite,Foreground,Centre,"s.png",320,240',
    ' F,0,0,1000,1',
    '_T,HitSound,abc',
    '  F,0,2000,3000,0',
  )
  assert.deepEqual(sprite.commands.alpha, [
    { easing: 0, startTime: 0, endTime: 1000, startValue: 1, endValue: 1 },
    { easing: 0, startTime: 2000, endTime: 3000, startValue: 0, endValue: 0 },
  ])
  // 头没解析成功就没有 `AddTriggerGroup`：不留空的触发组。
  assert.deepEqual(sprite.triggers, [])
})

test('头行失败：它的深度 1 命令行不接到上一个精灵上（LegacyStoryboardDecoder.cs:114、199）', () => {
  const sb = parse(
    'Sprite,Foreground,Centre,"a.png",320,240',
    ' F,0,0,1000,1',
    'Sprite,Foreground,Centre,"b.png",bad,240',
    ' F,0,2000,3000,0',
  )
  assert.deepEqual(
    sprites(sb).map((s) => s.path),
    ['a.png'],
  )
  assert.equal(sprites(sb)[0].commands.alpha.length, 1)
})

test('头行失败后，深度 2 的命令行仍落在上一个精灵的命令表上（官方只在深度 1 重置当前组，:199）', () => {
  // 照官方实现：:114 只清 storyboardSprite，不清 currentCommandsGroup；深度 2 的行不进 :199 的重置，
  // 于是接到 a.png 上。这是官方的行为，本仓照做，不是本仓的 bug。
  const sb = parse(
    'Sprite,Foreground,Centre,"a.png",320,240',
    ' F,0,0,1000,1',
    'Sprite,Foreground,Centre,"b.png",bad,240',
    '  F,0,2000,3000,0',
  )
  assert.equal(sprites(sb).length, 1)
  assert.equal(sprites(sb)[0].commands.alpha.length, 2)
})
