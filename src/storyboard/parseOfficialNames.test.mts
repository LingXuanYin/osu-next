// 36d：故事板解析器的非数值项照官方（D372）。
// - 图层、原点、循环类型的名字：官方 Enum.Parse 认不出就抛错，整行由逐行 catch 丢掉（LegacyStoryboardDecoder.cs:344-348、:384-386；LegacyDecoder.cs:66-73）。
// - 格式版本 < 6 的动画帧延迟换算（LegacyStoryboardDecoder.cs:176-178），版本取自谱面的 .osu 头行（WorkingBeatmapCache.cs:302，.osb 共用同一个解码器实例 :322）。
// - 帧数照官方：0 与负数保留（LegacyStoryboardDecoder.cs:173）。
// 测试只写在导出入口 parseStoryboard 与 loadStoryboard 上（tdd skill，派发要求）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { parseStoryboard } from './parser.ts'
import { loadStoryboard } from './index.ts'
import type { Storyboard, StoryboardSprite } from './types.ts'

const ANIMATION_120 = 'Animation,Foreground,Centre,"anim.png",0,0,4,120,LoopForever'

function events(...lines: string[]): string {
  return ['osu file format v14', '', '[General]', 'AudioFilename: a.mp3', '', '[Events]', ...lines].join('\n')
}

function osuWithVersion(version: number, ...lines: string[]): string {
  return [`osu file format v${version}`, '', '[General]', 'AudioFilename: a.mp3', '', '[Events]', ...lines].join('\n')
}

function collectWarnings(): { warnings: string[]; onWarning: (message: string) => void } {
  const warnings: string[] = []
  return { warnings, onWarning: (message) => void warnings.push(message) }
}

function spritesOf(sb: Storyboard): StoryboardSprite[] {
  return sb.layers.flatMap((l) => l.elements).filter((e): e is StoryboardSprite => e.kind === 'sprite' || e.kind === 'animation')
}

// ---------------------------------------------------------------------------
// 认不出的名字：整行丢掉并报一条警告，其余行照常。
// ---------------------------------------------------------------------------

test('图层名：拼错或大小写不对的整行丢掉并报警告，正常行照常（Enum.Parse<LegacyStoryLayer>，LegacyStoryboardDecoder.cs:156、:344）', () => {
  const { warnings, onWarning } = collectWarnings()
  const sb = parseStoryboard(
    events(
      'Sprite,Foregrond,Centre,"typo.png",320,240',
      ' F,0,0,1000,0,1',
      'Sprite,foreground,Centre,"lower.png",320,240',
      ' F,0,0,1000,0,1',
      'Sprite,Foreground,Centre,"good.png",320,240',
      ' F,0,0,1000,0,1',
    ),
    null,
    { onWarning },
  )
  const sprites = spritesOf(sb)
  assert.deepEqual(
    sprites.map((s) => s.path),
    ['good.png'],
  )
  assert.equal(sprites[0].commands.alpha.length, 1)
  assert.equal(warnings.length, 2)
})

test('原点名：拼错或大小写不对的整行丢掉并报警告，不再退回 TopLeft（Enum.Parse<LegacyOrigins>，LegacyStoryboardDecoder.cs:348）', () => {
  const { warnings, onWarning } = collectWarnings()
  const sb = parseStoryboard(
    events(
      'Sprite,Foreground,Middle,"typo.png",320,240',
      ' F,0,0,1000,0,1',
      'Sprite,Foreground,centre,"lower.png",320,240',
      ' F,0,0,1000,0,1',
      'Sprite,Foreground,Centre,"good.png",320,240',
      ' F,0,0,1000,0,1',
    ),
    null,
    { onWarning },
  )
  const sprites = spritesOf(sb)
  assert.deepEqual(
    sprites.map((s) => s.path),
    ['good.png'],
  )
  assert.equal(sprites[0].origin, 'Centre')
  assert.equal(warnings.length, 2)
})

test('循环类型名：拼错或大小写不对的动画行整行丢掉并报警告（Enum.Parse<AnimationLoopType>，LegacyStoryboardDecoder.cs:180、:386）', () => {
  const { warnings, onWarning } = collectWarnings()
  const sb = parseStoryboard(
    events(
      'Animation,Foreground,Centre,"typo.png",320,240,4,50,LoopTwice',
      'Animation,Foreground,Centre,"lower.png",320,240,4,50,looponce',
      'Animation,Foreground,Centre,"good.png",320,240,4,50,LoopOnce',
    ),
    null,
    { onWarning },
  )
  const sprites = spritesOf(sb)
  assert.deepEqual(
    sprites.map((s) => s.path),
    ['good.png'],
  )
  assert.equal(sprites[0].loopType, 'LoopOnce')
  assert.equal(warnings.length, 2)
})

// ---------------------------------------------------------------------------
// 接受的写法：首尾空白、数字形式（含枚举里没有的数字，Enum.Parse 不抛错）、Custom。
// 出处：LegacyStoryboardDecoder.cs:344-388 的 Enum.Parse 与 switch；Learn Enum.Parse Remarks（名字与数字都可以带前后空白，数字不在枚举里时返回该数值）。
// ---------------------------------------------------------------------------

test('三个名字的接受写法：首尾空白照收；数字照收，枚举外的图层数字成为同名的自定义图层；Custom 与枚举外的原点数字落到 TopLeft；枚举外的循环类型数字落到 LoopForever', () => {
  const { warnings, onWarning } = collectWarnings()
  const sb = parseStoryboard(
    events(
      'Sprite, Foreground ,Centre,"pad.png",0,0',
      'Sprite,3,1,"numeric.png",0,0',
      'Sprite,6,Custom,"custom-layer.png",0,0',
      'Sprite,-1,42,"neg-layer.png",0,0',
      'Animation,Foreground,Centre,"loop1.png",0,0,2,50,1',
      'Animation,Foreground,Centre,"loop7.png",0,0,2,50,7',
    ),
    null,
    { onWarning },
  )
  assert.equal(warnings.length, 0)
  const byPath = new Map(spritesOf(sb).map((s): [string, StoryboardSprite] => [s.path, s]))
  assert.equal(byPath.get('pad.png')?.layer, 'Foreground')
  assert.equal(byPath.get('pad.png')?.origin, 'Centre')
  assert.equal(byPath.get('numeric.png')?.layer, 'Foreground')
  assert.equal(byPath.get('numeric.png')?.origin, 'Centre')
  assert.equal(byPath.get('custom-layer.png')?.layer, '6')
  assert.equal(byPath.get('custom-layer.png')?.origin, 'TopLeft')
  assert.equal(byPath.get('neg-layer.png')?.layer, '-1')
  assert.equal(byPath.get('neg-layer.png')?.origin, 'TopLeft')
  assert.equal(byPath.get('loop1.png')?.loopType, 'LoopOnce')
  assert.equal(byPath.get('loop7.png')?.loopType, 'LoopForever')
  assert.equal(sb.layers.find((l) => l.name === '6')?.elements.length, 1)
  assert.equal(sb.layers.find((l) => l.name === '-1')?.elements.length, 1)
})

// ---------------------------------------------------------------------------
// 格式版本 5 与 6 的动画帧延迟（LegacyStoryboardDecoder.cs:176-178）。
// 换算 Math.Round(0.015 × d) × 1.186 × (1000 / 60f)：1000/60f 是 float，先舍入到 float 再参与 double 乘法。
// ---------------------------------------------------------------------------

test('格式版本 5：动画帧延迟照官方换算，0.015×120 = 1.8 → 2，结果 2 × 1.186 × fround(1000/60)（LegacyStoryboardDecoder.cs:176-178）', () => {
  const osu = osuWithVersion(5, ANIMATION_120)
  const sb = loadStoryboard(osu, null, parseBeatmap(osu))
  assert.equal(spritesOf(sb)[0].frameDelayMs, 2 * 1.186 * Math.fround(1000 / 60))
})

test('格式版本 6：不换算，帧延迟原样保留 120（LegacyStoryboardDecoder.cs:176，FormatVersion < 6 不成立）', () => {
  const osu = osuWithVersion(6, ANIMATION_120)
  const sb = loadStoryboard(osu, null, parseBeatmap(osu))
  assert.equal(spritesOf(sb)[0].frameDelayMs, 120)
})

test('格式版本 5 的中点：0.015×300 = 4.5，按 Math.Round 默认的 ToEven 得 4，不是 5（.NET 默认行为，Learn 原句本次未截到，见报告）', () => {
  const osu = osuWithVersion(5, 'Animation,Foreground,Centre,"anim.png",0,0,4,300,LoopForever')
  const sb = loadStoryboard(osu, null, parseBeatmap(osu))
  assert.equal(spritesOf(sb)[0].frameDelayMs, 4 * 1.186 * Math.fround(1000 / 60))
})

test('格式版本 5：.osb 里的动画行与 .osu 共用同一个版本换算（WorkingBeatmapCache.cs:302、:322，.osb 自己的头行不参与）', () => {
  const osu = osuWithVersion(5)
  const osb = ['[Events]', ANIMATION_120].join('\n')
  const sb = loadStoryboard(osu, osb, parseBeatmap(osu))
  assert.equal(spritesOf(sb)[0].frameDelayMs, 2 * 1.186 * Math.fround(1000 / 60))
})

// ---------------------------------------------------------------------------
// 帧数边界（LegacyStoryboardDecoder.cs:173 的 Parsing.ParseInt；Parsing.cs:42-50）：
// 0 与负数照收（官方 :165 的 for 循环对它们一帧都不加，渲染侧的处理不在本票）；int.MinValue 超下界，整行丢掉。
// ---------------------------------------------------------------------------

test('帧数边界：0 与负数保留官方原值；-2147483647 与 2147483647 在 int32 上下界内照收；-2147483648 超下界丢掉并报一条警告（Parsing.cs:46-47）', () => {
  const { warnings, onWarning } = collectWarnings()
  const sb = parseStoryboard(
    events(
      'Animation,Foreground,Centre,"zero.png",0,0,0,50',
      'Animation,Foreground,Centre,"neg.png",0,0,-3,50',
      'Animation,Foreground,Centre,"min.png",0,0,-2147483648,50',
      'Animation,Foreground,Centre,"minok.png",0,0,-2147483647,50',
      'Animation,Foreground,Centre,"max.png",0,0,2147483647,50',
    ),
    null,
    { onWarning },
  )
  const byPath = new Map(spritesOf(sb).map((s): [string, number] => [s.path, s.frameCount]))
  assert.equal(byPath.get('zero.png'), 0)
  assert.equal(byPath.get('neg.png'), -3)
  assert.equal(byPath.has('min.png'), false)
  assert.equal(byPath.get('minok.png'), -2147483647)
  assert.equal(byPath.get('max.png'), 2147483647)
  assert.equal(warnings.length, 1)
})
