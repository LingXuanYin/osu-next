// 37c：故事板精灵「用哪些帧、从哪取」的规则——官方 `DrawableStoryboardSprite.load` / `DrawableStoryboardAnimation.load`（`UseSkinSprites` 与帧数 ≤ 0，D374）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SKIN_KEY_PREFIX, StoryboardFramePlan, spriteFrameKeys, stripExtension } from './spriteFrames.ts'
import { makeSprite } from '../engine/storyboardStage/fixtures.ts'

const skinWith = (...names: string[]) => ({ has: (name: string) => names.includes(name) })

test('stripExtension = Path.ChangeExtension(path, null)：去掉最后一段文件名的扩展名，目录里的点不算', () => {
  assert.equal(stripExtension('hit300.png'), 'hit300')
  assert.equal(stripExtension('sb/anim.png'), 'sb/anim')
  assert.equal(stripExtension('noext'), 'noext')
  assert.equal(stripExtension('dir.v2/noext'), 'dir.v2/noext')
  assert.equal(stripExtension('a.b.png'), 'a.b')
})

test('不用皮肤：普通精灵一帧 = 自己的路径；动画 FrameCount 帧，每一帧都带序号（含第 0 帧，`getFramePath`）', () => {
  assert.deepEqual(spriteFrameKeys(makeSprite({ path: 'sb/a.png' }), null), ['sb/a.png'])
  assert.deepEqual(spriteFrameKeys(makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: 3 }), null), ['sb/boom0.png', 'sb/boom1.png', 'sb/boom2.png'])
})

test('D374：帧数 ≤ 0 的动画没有帧（官方 `TextureAnimation` 没有帧、精灵没有贴图，不画）', () => {
  assert.deepEqual(spriteFrameKeys(makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: 0 }), null), [])
  assert.deepEqual(spriteFrameKeys(makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: -4 }), null), [])
})

test('UseSkinSprites 普通精灵：皮肤里有同名图就用皮肤的（键带 skin: 前缀、名字去掉扩展名），没有才用故事板自己的文件（`DrawableStoryboardSprite.cs:108-131`）', () => {
  assert.deepEqual(spriteFrameKeys(makeSprite({ path: 'hit300.png' }), skinWith('hit300')), [`${SKIN_KEY_PREFIX}hit300`])
  assert.deepEqual(spriteFrameKeys(makeSprite({ path: 'other.png' }), skinWith('hit300')), ['other.png'])
})

test('UseSkinSprites 带目录的路径整条拿去问皮肤：皮肤里只有同名的根目录文件不算命中（官方按完整路径匹配皮肤文件）', () => {
  assert.deepEqual(spriteFrameKeys(makeSprite({ path: 'sb/hit300.png' }), skinWith('hit300')), ['sb/hit300.png'])
  assert.deepEqual(spriteFrameKeys(makeSprite({ path: 'sb/hit300.png' }), skinWith('sb/hit300')), [`${SKIN_KEY_PREFIX}sb/hit300`])
})

test('UseSkinSprites 动画：皮肤里 {名}0、{名}1… 连续有几张就是几帧，忽略 FrameCount（`DrawableStoryboardAnimation.cs:142-159` 照 stable：资源取到没有为止）', () => {
  const sprite = makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: 9 })
  assert.deepEqual(spriteFrameKeys(sprite, skinWith('sb/boom0', 'sb/boom1', 'sb/boom2')), [`${SKIN_KEY_PREFIX}sb/boom0`, `${SKIN_KEY_PREFIX}sb/boom1`, `${SKIN_KEY_PREFIX}sb/boom2`])
  // 中间有空洞就停在空洞前。
  assert.deepEqual(spriteFrameKeys(sprite, skinWith('sb/boom0', 'sb/boom2')), [`${SKIN_KEY_PREFIX}sb/boom0`])
  // FrameCount 为 0 也照样取皮肤的帧（官方走的是皮肤那一支，不看 FrameCount）。
  assert.equal(spriteFrameKeys(makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: 0 }), skinWith('sb/boom0')).length, 1)
})

test('UseSkinSprites 动画：没有帧序列但有单张 {名} 就是一帧（`GetTextures` 的单张回落，`LegacySkinExtensions.cs:58-109`）；皮肤里什么都没有就回落到故事板自己的 FrameCount 帧', () => {
  const sprite = makeSprite({ kind: 'animation', path: 'boom.png', frameCount: 2 })
  assert.deepEqual(spriteFrameKeys(sprite, skinWith('boom')), [`${SKIN_KEY_PREFIX}boom`])
  assert.deepEqual(spriteFrameKeys(sprite, skinWith('unrelated')), ['boom0.png', 'boom1.png'])
})

test('StoryboardFramePlan：同一个精灵对象反复问得到同一份（每帧热路径不重算、不分配）', () => {
  const plan = new StoryboardFramePlan(null)
  const sprite = makeSprite({ kind: 'animation', path: 'a.png', frameCount: 2 })
  assert.equal(plan.framesOf(sprite), plan.framesOf(sprite))
})
