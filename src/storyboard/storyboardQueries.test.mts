import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStoryboard } from './parser.ts'
import { storyboardHasDrawable, storyboardMustAlwaysBePresent, storyboardOnlyHasVideo, storyboardReplacesBackground } from './storyboardQueries.ts'

function parseEvents(lines: string[]) {
  return parseStoryboard(`osu file format v14\n\n[General]\nAudioFilename: a.mp3\n\n[Events]\n${lines.join('\n')}\n`, null)
}

// 期望值来自官方：
//   Storyboard.cs:29        HasDrawable => Layers.Any(l => l.Elements.Any(e => e.IsDrawable))
//   StoryboardSample.cs:15  IsDrawable => true
//   StoryboardVideo.cs:22   IsDrawable => true（不管有没有命令）
//   StoryboardSprite.cs:21  IsDrawable => HasCommands（含循环组，:112）
//   DrawableStoryboard.cs:68  onlyHasVideoElements = Layers.SelectMany(Elements).All(e is StoryboardVideo)（空集为真）

test('storyboardHasDrawable：空故事板为 false', () => {
  assert.equal(storyboardHasDrawable(parseEvents([])), false)
})

test('storyboardHasDrawable：只有采样也为 true（StoryboardSample.cs:15）', () => {
  assert.equal(storyboardHasDrawable(parseEvents(['Sample,1000,Foreground,"s.wav"'])), true)
})

test('storyboardHasDrawable：没有任何命令的精灵为 false（StoryboardSprite.cs:21）', () => {
  assert.equal(storyboardHasDrawable(parseEvents(['Sprite,Foreground,Centre,"a.png",0,0'])), false)
})

test('storyboardHasDrawable：只有循环组里有命令的精灵为 true（HasCommands 含 LoopingGroups，StoryboardSprite.cs:112）', () => {
  const sb = parseEvents(['Sprite,Foreground,Centre,"a.png",0,0', ' L,0,2', '  F,0,0,100,0,1'])
  assert.equal(storyboardHasDrawable(sb), true)
})

test('storyboardHasDrawable：没有任何命令的视频也为 true（StoryboardVideo.cs:22）', () => {
  assert.equal(storyboardHasDrawable(parseEvents(['Video,0,"v.mp4"'])), true)
})

test('storyboardOnlyHasVideo：空故事板为 true（All() 对空集为真）', () => {
  assert.equal(storyboardOnlyHasVideo(parseEvents([])), true)
})

test('storyboardOnlyHasVideo：只有视频为 true', () => {
  assert.equal(storyboardOnlyHasVideo(parseEvents(['Video,-5000,"v.mp4"'])), true)
})

test('storyboardOnlyHasVideo：视频与精灵并存为 false', () => {
  assert.equal(storyboardOnlyHasVideo(parseEvents(['Video,0,"v.mp4"', 'Sprite,Foreground,Centre,"a.png",0,0'])), false)
})

test('storyboardOnlyHasVideo：视频与采样并存为 false', () => {
  assert.equal(storyboardOnlyHasVideo(parseEvents(['Video,0,"v.mp4"', 'Sample,0,Foreground,"s.wav"'])), false)
})

test('storyboardOnlyHasVideo：Video 图层里的普通精灵不是 StoryboardVideo，为 false', () => {
  assert.equal(storyboardOnlyHasVideo(parseEvents(['Video,0,"v.mp4"', 'Sprite,Video,Centre,"a.png",0,0'])), false)
})

test('storyboardReplacesBackground：谱面背景文件为 null 或空串时为 false（Storyboard.cs:92-93）', () => {
  const sb = parseEvents(['Sprite,Background,Centre,"bg.jpg",320,240'])
  assert.equal(storyboardReplacesBackground(sb, null), false)
  assert.equal(storyboardReplacesBackground(sb, undefined), false)
  assert.equal(storyboardReplacesBackground(sb, ''), false)
})

test('storyboardReplacesBackground：故事板 Background 层有同名元素时为 true，大小写不敏感（Storyboard.cs:96-98）', () => {
  const sb = parseEvents(['Sprite,Background,Centre,"BG.jpg",320,240'])
  assert.equal(storyboardReplacesBackground(sb, 'bg.jpg'), true)
  assert.equal(storyboardReplacesBackground(sb, 'BG.JPG'), true)
})

test('storyboardReplacesBackground：同名元素只在 Foreground 层时为 false（只看 Background 层，Storyboard.cs:98）', () => {
  const sb = parseEvents(['Sprite,Foreground,Centre,"bg.jpg",320,240'])
  assert.equal(storyboardReplacesBackground(sb, 'bg.jpg'), false)
})

test('storyboardReplacesBackground：同名视频在 Video 层时为 false（视频不在 Background 层）', () => {
  const sb = parseEvents(['Video,0,"bg.mp4"'])
  assert.equal(storyboardReplacesBackground(sb, 'bg.mp4'), false)
})

test('storyboardReplacesBackground：Background 层里没有同名元素时为 false', () => {
  const sb = parseEvents(['Sprite,Background,Centre,"other.jpg",320,240'])
  assert.equal(storyboardReplacesBackground(sb, 'bg.jpg'), false)
})

// DimmableStoryboard.cs:59：storyboardMustAlwaysBePresent = Overlay 层有任何元素 || 任一层有采样元素。
test('storyboardMustAlwaysBePresent：空故事板为 false', () => {
  assert.equal(storyboardMustAlwaysBePresent(parseEvents([])), false)
})

test('storyboardMustAlwaysBePresent：Overlay 层有元素（哪怕没有命令）为 true', () => {
  assert.equal(storyboardMustAlwaysBePresent(parseEvents(['Sprite,Overlay,Centre,"a.png",0,0'])), true)
})

test('storyboardMustAlwaysBePresent：只有 Foreground 精灵为 false；任一层有采样为 true', () => {
  const fg = ['Sprite,Foreground,Centre,"a.png",0,0', ' F,0,0,100,0,1']
  assert.equal(storyboardMustAlwaysBePresent(parseEvents(fg)), false)
  assert.equal(storyboardMustAlwaysBePresent(parseEvents([...fg, 'Sample,1000,Background,"s.wav"'])), true)
})

test('storyboardMustAlwaysBePresent：Video 层的视频不算', () => {
  assert.equal(storyboardMustAlwaysBePresent(parseEvents(['Video,0,"v.mp4"'])), false)
})
