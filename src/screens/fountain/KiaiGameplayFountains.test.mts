// 05c：游玩内 kiai 星幕喷泉的 Pixi 外壳。真实的 Pixi 容器与精灵（node 里没有渲染器，不画，只看场景树里精灵的状态），假的纹理加载器与假的发射音输出。
// 逻辑本身（触发、粒子运动学、发射音规则）在 `gameplayFountain.test.mts`、`starFountainSounds.test.mts` 里有独立的单测；这里只验外壳的接线：
// 精灵的位置 / 缩放 / 混合、贴图来源、设置开关、发射音、暂停、销毁。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite, type Texture } from 'pixi.js'
import { ControlPointInfo, type EffectControlPoint, type TimingControlPoint } from '../../beatmap/controlPoints.ts'
import { makeTexture } from '../../engine/storyboardStage/fixtures.ts'
import type { StarFountainSoundOutput } from '../../audio/starFountainSounds.ts'
import { selfDrawnFountainStarUri } from './fountainTexture.ts'
import { KiaiGameplayFountains } from './KiaiGameplayFountains.ts'

const timing: TimingControlPoint = { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false }
const kiaiAt10s: EffectControlPoint = { kind: 'effect', time: 10000, kiaiMode: true, scrollSpeed: 1 }

function controlPoints(effects: readonly EffectControlPoint[] = [kiaiAt10s]): ControlPointInfo {
  const cpi = new ControlPointInfo()
  cpi.add(0, timing)
  for (const e of effects) cpi.add(e.time, e)
  return cpi
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

function setup(
  options: {
    enabled?: () => boolean
    skin?: { url?: string; scale?: number }
    loader?: (url: string) => Promise<Texture>
    size?: { width: number; height: number }
    effects?: readonly EffectControlPoint[]
  } = {},
) {
  const root = new Container()
  const soundLog: string[] = []
  const soundOutput: StarFountainSoundOutput = {
    playShoot: () => soundLog.push('shoot'),
    startLoop: () => soundLog.push('loop+'),
    stopLoop: () => soundLog.push('loop-'),
    setLoopVolume: (v) => soundLog.push(`vol=${v}`),
    setLoopPaused: (p) => soundLog.push(p ? 'pause' : 'resume'),
    dispose: () => {},
  }
  const loaded: string[] = []
  const loader =
    options.loader ??
    (async (url: string) => {
      loaded.push(url)
      return makeTexture(url === selfDrawnFountainStarUri() ? 42 : 64, url === selfDrawnFountainStarUri() ? 42 : 64)
    })
  const fountains = new KiaiGameplayFountains({
    root,
    size: () => options.size ?? { width: 1000, height: 600 },
    controlPoints: controlPoints(options.effects),
    isEnabled: options.enabled ?? (() => true),
    skin: {
      getTextureUrl: (name) => (name === 'star2' ? (options.skin?.url ?? null) : null),
      getTextureScale: () => options.skin?.scale,
    },
    loadTexture: loader,
    soundOutput,
    rng: () => 0.5,
  })
  return { root, fountains, soundLog, loaded }
}
const spritesOf = (root: Container): Sprite[] => root.children as Sprite[]
const shown = (root: Container): Sprite[] => spritesOf(root).filter((s) => s.visible)

test('kiai 起点：左右各一座，原点 (75, H) 与 (W − 75, H)，粒子起点再往下 50；加法混合；锚点在中心；自绘粒子按 14 px 显示（纹理 42 px → 缩放 1/3）', async () => {
  const { root, fountains } = setup()
  await settle()
  fountains.update(9990, true)
  fountains.update(10000, true)
  const sprites = shown(root)
  assert.equal(sprites.length, 2, '左右各一颗（发射那一帧各生成第一颗）')
  const [left, right] = [sprites.find((s) => s.x === 75)!, sprites.find((s) => s.x === 925)!]
  assert.ok(left && right)
  assert.equal(left.y, 650)
  assert.equal(right.y, 650)
  for (const s of sprites) {
    assert.equal(s.blendMode, 'add')
    assert.deepEqual([s.anchor.x, s.anchor.y], [0.5, 0.5])
    assert.ok(Math.abs(s.scale.x - 14 / 42) < 1e-9 && Math.abs(s.scale.y - 14 / 42) < 1e-9, `缩放 ${s.scale.x}（起点缩放 1）`)
    assert.equal(s.alpha, 1)
  }
})

test('画布大小每帧现取：窗口变了喷泉原点跟着变', async () => {
  const size = { width: 1000, height: 600 }
  const root = new Container()
  const fountains = new KiaiGameplayFountains({
    root,
    size: () => size,
    controlPoints: controlPoints(),
    isEnabled: () => true,
    skin: { getTextureUrl: () => null },
    loadTexture: async () => makeTexture(42, 42),
    soundOutput: { playShoot() {}, startLoop() {}, stopLoop() {}, setLoopVolume() {}, setLoopPaused() {}, dispose() {} },
    rng: () => 0.5,
  })
  await settle()
  fountains.update(10000, true)
  size.width = 2000
  size.height = 900
  fountains.update(10000, true)
  const xs = shown(root).map((s) => s.x).sort((a, b) => a - b)
  assert.deepEqual(xs, [75, 1925])
  assert.equal(shown(root)[0]!.y, 950)
})

test('starFountains 关闭：不发射（没有精灵、没有声音）；打开后发射', async () => {
  let enabled = false
  const { root, fountains, soundLog } = setup({ enabled: () => enabled })
  await settle()
  fountains.update(9990, true)
  fountains.update(10000, true)
  fountains.update(10100, true)
  assert.equal(shown(root).length, 0)
  assert.deepEqual(soundLog, [])
  enabled = true
  fountains.update(10200, true)
  assert.ok(shown(root).length >= 2)
  assert.deepEqual(soundLog, ['loop-', 'shoot'])
})

test('发射音：发射一次触发一次发射音逻辑（左右同时算一次）；暂停时循环音暂停、继续时恢复', async () => {
  const { fountains, soundLog } = setup()
  await settle()
  fountains.update(9990, true)
  fountains.update(10000, true)
  assert.deepEqual(soundLog, ['loop-', 'shoot'])
  soundLog.length = 0
  fountains.update(10600, true) // 离 kiai 起点已超过 500 ms：暂停再恢复不会重新发射
  fountains.update(10600, false)
  assert.deepEqual(soundLog, ['pause'])
  fountains.update(10600, false)
  assert.deepEqual(soundLog, ['pause'], '状态没变不重复通知')
  fountains.update(10600, true)
  assert.deepEqual(soundLog, ['pause', 'resume'])
})

test('连续发射的发射音走谱面时钟：500 ms 内第二次发射起循环音，最后一次发射 500 ms 后循环音线性淡出并停止（每帧 update 推进）', async () => {
  const { fountains, soundLog } = setup({
    effects: [kiaiAt10s, { kind: 'effect', time: 10100, kiaiMode: false, scrollSpeed: 1 }, { kind: 'effect', time: 10300, kiaiMode: true, scrollSpeed: 1 }],
  })
  await settle()
  for (const t of [9990, 10000, 10100]) fountains.update(t, true)
  assert.deepEqual(soundLog.splice(0), ['loop-', 'shoot'])
  fountains.update(10300, true) // 距上一次发射 300 ms：连续发射
  assert.deepEqual(soundLog.splice(0), ['vol=1', 'loop+'])
  fountains.update(10799, true)
  assert.deepEqual(soundLog.splice(0), [], '淡出要到 10300 + 500 = 10800 才开始')
  fountains.update(11050, true)
  assert.deepEqual(soundLog.splice(0), ['vol=0.5'])
  fountains.update(11300, true)
  assert.deepEqual(soundLog.splice(0), ['vol=0', 'loop-'])
})

test('粒子随谱面时钟走：暂停（时间不变）时精灵定格；寿命结束后精灵隐藏（不销毁，下次复用）', async () => {
  const { root, fountains } = setup()
  await settle()
  fountains.update(9990, true)
  fountains.update(10000, true)
  fountains.update(10200, true)
  const snapshot = shown(root).map((s) => [s.x, s.y, s.alpha])
  assert.ok(snapshot.length > 4)
  for (let i = 0; i < 5; i++) fountains.update(10200, false)
  assert.deepEqual(shown(root).map((s) => [s.x, s.y, s.alpha]), snapshot, '定格')
  // 发射窗口 400 ms + 最长寿命 1000 ms 之后：全部不画。
  fountains.update(11500, true)
  assert.equal(shown(root).length, 0)
  const pooled = spritesOf(root).length
  assert.ok(pooled > 4, '精灵留在池里复用')
})

test('皮肤里有 star2：用它，显示尺寸 = 原生像素 / ScaleAdjust；加载的是皮肤给的地址', async () => {
  const { root, fountains, loaded } = setup({ skin: { url: 'data:image/png;base64,SKIN', scale: 2 } })
  await settle()
  assert.deepEqual(loaded, ['data:image/png;base64,SKIN'])
  fountains.update(9990, true)
  fountains.update(10000, true)
  const s = shown(root)[0]!
  // 纹理 64 px、@2x：显示 32 px → 缩放 32/64 = 0.5（起点缩放 1）。
  assert.ok(Math.abs(s.scale.x - 0.5) < 1e-9, String(s.scale.x))
})

test('没有 star2：加载的是自绘粒子', async () => {
  const { loaded } = setup()
  await settle()
  assert.deepEqual(loaded, [selfDrawnFountainStarUri()])
})

test('皮肤里的 star2 解码失败：回到自绘粒子，喷泉照常', async () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    const loaded: string[] = []
    const { root, fountains } = setup({
      skin: { url: 'data:image/png;base64,BROKEN' },
      loader: async (url) => {
        loaded.push(url)
        if (url.startsWith('data:image/png')) throw new Error('decode failed')
        return makeTexture(42, 42)
      },
    })
    await settle()
    assert.deepEqual(loaded, ['data:image/png;base64,BROKEN', selfDrawnFountainStarUri()])
    fountains.update(9990, true)
    fountains.update(10000, true)
    assert.equal(shown(root).length, 2)
  } finally {
    console.warn = warn
  }
})

test('纹理还没加载完就有发射：不抛、不画；加载完之后的帧开始画', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const { root, fountains } = setup({
    loader: async () => {
      await gate
      return makeTexture(42, 42)
    },
  })
  fountains.update(9990, true)
  fountains.update(10000, true)
  assert.equal(spritesOf(root).length, 0)
  release()
  await settle()
  fountains.update(10016, true)
  assert.ok(shown(root).length > 0)
})

test('dispose：精灵全部销毁；之后 update 是空操作（不再画、不再出声）；可重复调用', async () => {
  const { root, fountains, soundLog } = setup()
  await settle()
  fountains.update(9990, true)
  fountains.update(10000, true)
  assert.ok(root.children.length > 0)
  fountains.dispose()
  assert.equal(root.children.length, 0)
  const before = soundLog.length
  fountains.update(10400, true)
  assert.equal(soundLog.length, before)
  assert.equal(root.children.length, 0)
  fountains.dispose()
})

test('加载完成之前就销毁：晚到的纹理当场销毁，不进精灵', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  let produced: Texture | null = null
  const { root, fountains } = setup({
    loader: async () => {
      await gate
      produced = makeTexture(42, 42)
      return produced
    },
  })
  fountains.dispose()
  release()
  await settle()
  assert.ok(produced)
  assert.equal((produced as Texture).destroyed, true)
  assert.equal(root.children.length, 0)
})
