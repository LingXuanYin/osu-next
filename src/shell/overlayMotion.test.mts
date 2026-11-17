// 118：`overlayMotion.ts` 的纯函数部分——把「从当前值起、若干段（时长 + 缓动 + 终值）」写成一条 WAAPI 关键帧轨。
// 期望值按 osu-framework 的 `Then()` 语义手算：每段从上一段的终值起，时长依次相加（`TransformSequence`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTrack, tweenTo } from './overlayMotion.ts'
import { linearEase, outQuint } from '../design/officialEasing.ts'

test('一段：起点是当前值，终点是目标值，总时长就是这一段的时长；缓动写在起点关键帧上（WAAPI 关键帧的缓动作用于它之后的区间）', () => {
  const track = buildTrack('0.4', [{ to: '1', durationMs: 500, easing: outQuint }])
  assert.equal(track.durationMs, 500)
  assert.equal(track.keyframes.length, 2)
  assert.equal(track.keyframes[0]!.value, '0.4')
  assert.equal(track.keyframes[0]!.offset, 0)
  assert.match(track.keyframes[0]!.easing, /^linear\(0, /)
  assert.equal(track.keyframes[1]!.value, '1')
  assert.equal(track.keyframes[1]!.offset, 1)
})

test('两段（FadeIn(50).Then().FadeOutFromOne(800)，ToolbarButton.cs:176）：中间关键帧落在 50/850 处，总长 850', () => {
  const track = buildTrack('0', [
    { to: '1', durationMs: 50, easing: linearEase },
    { from: '1', to: '0', durationMs: 800, easing: outQuint },
  ])
  assert.equal(track.durationMs, 850)
  assert.deepEqual(
    track.keyframes.map((k) => [k.value, Number(k.offset.toFixed(6))]),
    [
      ['0', 0],
      ['1', Number((50 / 850).toFixed(6))],
      ['0', 1],
    ],
  )
})

test('段自带起点（FadeOutFromOne）：起点值不连续时插一个零时长的跳变（同一偏移两帧）', () => {
  const track = buildTrack('0.3', [{ from: '1', to: '0', durationMs: 800, easing: outQuint }])
  assert.deepEqual(
    track.keyframes.map((k) => [k.value, k.offset]),
    [
      ['0.3', 0],
      ['1', 0],
      ['0', 1],
    ],
  )
})

test('全部段时长为 0：总时长 0（调用方直接落值，不起动画）', () => {
  assert.equal(buildTrack('0', [{ to: '1', durationMs: 0, easing: linearEase }]).durationMs, 0)
})

// ---- 193：起轨不读计算样式（读了就在这一刻同步重算样式，工具栏出现时付整棵子树的钱） ----

interface FakeAnim {
  finished: Promise<unknown>
  cancel(): void
}

function fakeElement(inline: Record<string, string>): { el: HTMLElement; keyframes: Record<string, string>[][] } {
  const keyframes: Record<string, string>[][] = []
  const el = {
    style: {
      getPropertyValue: (p: string): string => inline[p] ?? '',
      setProperty: (p: string, v: string): void => {
        inline[p] = v
      },
    },
    animate: (kf: Record<string, string>[]): FakeAnim => {
      keyframes.push(kf)
      return { finished: new Promise(() => {}), cancel: () => {} }
    },
  } as unknown as HTMLElement
  return { el, keyframes }
}

function withComputedStyle(computed: Record<string, string>, body: (reads: string[]) => void): void {
  const reads: string[] = []
  const g = globalThis as unknown as { getComputedStyle?: unknown }
  const saved = g.getComputedStyle
  g.getComputedStyle = () => ({
    getPropertyValue: (p: string): string => {
      reads.push(p)
      return computed[p] ?? ''
    },
  })
  try {
    body(reads)
  } finally {
    g.getComputedStyle = saved
  }
}

test('193 起轨：内联样式里已有值、这个属性上没有在跑的轨——起点取内联值，不读计算样式', () => {
  withComputedStyle({ translate: 'WRONG', opacity: 'WRONG' }, (reads) => {
    const { el, keyframes } = fakeElement({ translate: '0 -100%', opacity: '0' })
    void tweenTo(el, 'translate', '0 0', 500, outQuint)
    void tweenTo(el, 'opacity', '1', 125, outQuint)
    assert.deepEqual(reads, [], '起轨不该读计算样式')
    assert.equal(keyframes[0]![0]!.translate, '0 -100%')
    assert.equal(keyframes[1]![0]!.opacity, '0')
  })
})

test('193 起轨：没有内联值，或这个属性上已有一条在跑的轨（要从此刻的值打断）——照旧读计算样式', () => {
  withComputedStyle({ opacity: '0.4' }, (reads) => {
    const { el, keyframes } = fakeElement({})
    void tweenTo(el, 'opacity', '1', 100, outQuint)
    assert.deepEqual(reads, ['opacity'], '没有内联值：读计算样式')
    assert.equal(keyframes[0]![0]!.opacity, '0.4')
    void tweenTo(el, 'opacity', '0', 100, outQuint)
    assert.deepEqual(reads, ['opacity', 'opacity'], '上一条轨还在跑：读此刻的值')
  })
})

test('193 起轨：width / height 的内联值可能是百分比，起点仍读计算样式（换成像素）', () => {
  withComputedStyle({ width: '120px' }, (reads) => {
    const { el, keyframes } = fakeElement({ width: '50%' })
    void tweenTo(el, 'width', '200px', 100, outQuint)
    assert.deepEqual(reads, ['width'])
    assert.equal(keyframes[0]![0]!.width, '120px')
  })
})
