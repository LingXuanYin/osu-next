// #198「对齐 stable」：游玩元素素材的查找链（`stablePlayKit.ts`）。皮肤层是假的（文件名 → URL），量尺寸的函数注入。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadStablePlayKit, type StableKitLayer } from './stablePlayKit.ts'

interface FakeSkin {
  textures?: Record<string, { url: string; scale?: number }>
  frames?: Record<string, readonly string[]>
  samples?: Record<string, string>
  framerate?: string
}

function fakeLayer(skin: FakeSkin): StableKitLayer {
  return {
    getTextureUrl: (name) => skin.textures?.[name]?.url ?? null,
    getTextureScale: (name) => skin.textures?.[name]?.scale ?? (skin.textures?.[name] ? 1 : undefined),
    getAnimationFrameUrls: (name) => skin.frames?.[name] ?? [],
    getSampleUrl: (name) => (typeof name === 'string' ? (skin.samples?.[name] ?? null) : null),
    getConfig: <T,>(key: string) => (key === 'AnimationFramerate' ? (skin.framerate as T | undefined) : undefined),
  }
}

/** 假的量尺寸：URL 里写着原生像素 `宽x高`；`bad` 开头的 URL 解码失败。 */
async function measure(url: string): Promise<{ width: number; height: number }> {
  if (url.startsWith('bad')) throw new Error(`cannot decode ${url}`)
  const [w, h] = url.split(':')[1]!.split('x').map(Number)
  return { width: w!, height: h! }
}

test('皮肤里有的贴图：URL 与显示尺寸（@2x 折半）；没有的是 null', async () => {
  const kit = await loadStablePlayKit(
    fakeLayer({
      textures: {
        'pause-overlay': { url: 'img:1366x768' },
        'pause-continue': { url: 'img:600x200', scale: 2 },
        'section-pass': { url: 'img:300x100' },
        count3: { url: 'img:200x200' },
      },
    }),
    measure,
  )
  assert.deepEqual(kit.pauseOverlay, { url: 'img:1366x768', width: 1366, height: 768 })
  assert.deepEqual(kit.menuButtons.continue, { url: 'img:600x200', width: 300, height: 100 })
  assert.equal(kit.menuButtons.retry, null)
  assert.equal(kit.menuButtons.quit, null)
  assert.equal(kit.failBackground, null)
  assert.deepEqual(kit.section.pass, { url: 'img:300x100', width: 300, height: 100 })
  assert.equal(kit.section.fail, null)
  assert.deepEqual(kit.countdown.count3, { url: 'img:200x200', width: 200, height: 200 })
  assert.equal(kit.countdown.ready, null)
  assert.equal(kit.skip, null)
})

test('按钮名：继续 = pause-continue，重试 = pause-retry，退出 = pause-back', async () => {
  const kit = await loadStablePlayKit(
    fakeLayer({ textures: { 'pause-continue': { url: 'c:1x1' }, 'pause-retry': { url: 'r:2x2' }, 'pause-back': { url: 'b:3x3' } } }),
    measure,
  )
  assert.equal(kit.menuButtons.continue?.url, 'c:1x1')
  assert.equal(kit.menuButtons.retry?.url, 'r:2x2')
  assert.equal(kit.menuButtons.quit?.url, 'b:3x3')
})

test('解码失败的贴图当作没有（回退原生），并 console.error', async () => {
  const errors: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args)
  try {
    const kit = await loadStablePlayKit(fakeLayer({ textures: { 'pause-overlay': { url: 'bad:1x1' }, 'pause-back': { url: 'b:3x3' } } }), measure)
    assert.equal(kit.pauseOverlay, null)
    assert.equal(kit.menuButtons.quit?.url, 'b:3x3', '别的贴图不受影响')
  } finally {
    console.error = original
  }
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]![0]), /pause-overlay/)
})

test('play-skip：有帧序列时用帧（帧长按 AnimationFramerate；缺省一秒放完所有帧），没有时用单张', async () => {
  const animated = await loadStablePlayKit(fakeLayer({ frames: { 'play-skip': ['f0:100x50', 'f1:100x50', 'f2:100x50', 'f3:100x50'] }, textures: { 'play-skip-0': { url: 'f0:100x50', scale: 2 } } }), measure)
  assert.equal(animated.skip?.frames.length, 4)
  assert.deepEqual(animated.skip?.frames[1], { url: 'f1:100x50', width: 50, height: 25 }, '帧的倍率取第 0 帧')
  assert.equal(animated.skip?.frameMs, 250, '4 帧一秒')
  const rated = await loadStablePlayKit(fakeLayer({ frames: { 'play-skip': ['f0:10x10', 'f1:10x10'] }, framerate: '20' }), measure)
  assert.equal(rated.skip?.frameMs, 50)
  const still = await loadStablePlayKit(fakeLayer({ textures: { 'play-skip': { url: 's:80x40' } } }), measure)
  assert.deepEqual(still.skip?.frames, [{ url: 's:80x40', width: 80, height: 40 }])
})

test('play-skip 的帧里有解不开的：退回单张；单张也没有就是 null', async () => {
  const original = console.error
  console.error = () => {}
  try {
    const fallback = await loadStablePlayKit(fakeLayer({ frames: { 'play-skip': ['f0:10x10', 'bad:1'] }, textures: { 'play-skip': { url: 's:80x40' } } }), measure)
    assert.deepEqual(fallback.skip?.frames, [{ url: 's:80x40', width: 80, height: 40 }])
    const none = await loadStablePlayKit(fakeLayer({ frames: { 'play-skip': ['bad:1'] } }), measure)
    assert.equal(none.skip, null)
  } finally {
    console.error = original
  }
})

test('音效：倒数按 count3s / count 的查找链；section 两个各查各的；没有的是 null', async () => {
  const kit = await loadStablePlayKit(fakeLayer({ samples: { readys: 'a:r', count: 'a:c', sectionpass: 'a:p' } }), measure)
  assert.deepEqual(kit.countdownSamples, { ready: 'a:r', count3: 'a:c', count2: 'a:c', count1: 'a:c', go: 'a:c' })
  assert.deepEqual(kit.sectionSamples, { pass: 'a:p', fail: null })
})
