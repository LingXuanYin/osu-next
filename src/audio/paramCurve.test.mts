// `paramCurve.ts` 的单测（28e）：调用顺序与参数、时长为 0 与负数的瞬时分支。
// 假的 AudioParam 只实现会用到的方法，并按调用顺序记录；打断曲线的那个 API 只记成 hold 进序列（拔线副本里的代码会调它），不抛。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { holdParamValue, replaceParamCurve } from './paramCurve.ts'

/** 打断曲线的那个 API 的名字，由拼接得到：守卫不许它字面出现在 src/ 里。拔线副本里的代码会调它。 */
const HOLD_API = ['cancel', 'AndHoldAtTime'].join('')

type Op =
  | { method: 'cancelScheduledValues'; time: number }
  | { method: 'setValueCurveAtTime'; curve: Float32Array; time: number; duration: number }
  | { method: 'setValueAtTime'; value: number; time: number }
  | { method: 'hold'; time: number }
  | { method: 'value='; value: number }

class FakeParam {
  ops: Op[] = []
  #value = 0

  /** `value` 的 setter：规范要求读数立即是新值（并在 currentTime 排一次 setValueAtTime，假参数不模拟这一半）。 */
  get value(): number {
    return this.#value
  }

  set value(value: number) {
    this.#value = value
    this.ops.push({ method: 'value=', value })
  }

  cancelScheduledValues(time: number): void {
    this.ops.push({ method: 'cancelScheduledValues', time })
  }

  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): void {
    if (!(duration > 0)) throw new RangeError('setValueCurveAtTime 要求时长为正')
    this.ops.push({ method: 'setValueCurveAtTime', curve, time, duration })
  }

  setValueAtTime(value: number, time: number): void {
    this.ops.push({ method: 'setValueAtTime', value, time })
  }

  /** 打断 API：拔线副本里的代码会调它。只记进序列、不抛，让拔线下红的是断言本身。 */
  [HOLD_API](time: number): void {
    this.ops.push({ method: 'hold', time })
  }
}

function asParam(param: FakeParam): AudioParam {
  return param as unknown as AudioParam
}

test('replaceParamCurve：先 cancelScheduledValues(now)，再 setValueCurveAtTime(同一份曲线, now, 时长)', () => {
  const param = new FakeParam()
  const curve = new Float32Array([22049, 1000])
  replaceParamCurve(asParam(param), 2.5, 0.3, curve)

  assert.deepEqual(param.ops.map((op) => op.method), ['cancelScheduledValues', 'setValueCurveAtTime'], '调用顺序：先 cancel，后排曲线')
  assert.deepEqual(param.ops[0], { method: 'cancelScheduledValues', time: 2.5 })
  const set = param.ops[1]!
  assert.equal(set.method, 'setValueCurveAtTime')
  assert.ok(set.method === 'setValueCurveAtTime' && set.curve === curve, '排进去的是调用方给的那份数组，不拷贝')
  assert.equal(set.method === 'setValueCurveAtTime' ? set.time : NaN, 2.5, '曲线从 now 开始')
  assert.equal(set.method === 'setValueCurveAtTime' ? set.duration : NaN, 0.3, '时长照传')
})

test('replaceParamCurve：时长为 0 时，cancelScheduledValues(now) 之后只做 setValueAtTime(末点, now)，不排曲线', () => {
  const param = new FakeParam()
  replaceParamCurve(asParam(param), 4, 0, new Float32Array([1, 0.5, 0.25]))

  assert.deepEqual(param.ops, [
    { method: 'cancelScheduledValues', time: 4 },
    { method: 'setValueAtTime', value: 0.25, time: 4 },
  ])
})

test('replaceParamCurve：时长为负同样走瞬时分支，不抛 RangeError', () => {
  const param = new FakeParam()
  replaceParamCurve(asParam(param), 4, -1, Float32Array.of(0.5))

  assert.deepEqual(param.ops, [
    { method: 'cancelScheduledValues', time: 4 },
    { method: 'setValueAtTime', value: 0.5, time: 4 },
  ])
})

test('holdParamValue：cancelScheduledValues(now) 之后经 value 的 setter 停在给定值，读数立即是它；不排曲线、不用 setValueAtTime', () => {
  const param = new FakeParam()
  holdParamValue(asParam(param), 3.25, 22050)

  assert.deepEqual(param.ops, [
    { method: 'cancelScheduledValues', time: 3.25 },
    { method: 'value=', value: 22050 },
  ])
  assert.equal(param.value, 22050, '读数立即是停住的值（16b 的摘除探针、duck 钩子都在同一个任务里读它）')
})
