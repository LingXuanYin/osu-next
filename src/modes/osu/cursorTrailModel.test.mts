// 17c 段 A：拖尾片缓冲的单测（cursorTrailModel.ts）。
//
// 期望值照 osu.Game.Rulesets.Osu/UI/Cursor/CursorTrail.cs 的 AddTrail（:179-216）与 addPart（:218-226）手算，
// 间距公式照 :201（Argon 乘数见 ArgonCursorTrail.cs:14），手算过程写在用例注释里。只测模型的公开接口：
// 构造、setCursorScaleX、addPosition、forEachLivePart。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CURSOR_TRAIL_CAPACITY, CursorTrailModel } from './cursorTrailModel.ts'

interface LivePart {
  readonly x: number
  readonly y: number
  readonly ageMs: number
  readonly scaleX: number
  readonly scaleY: number
}

function liveParts(model: CursorTrailModel, nowMs: number): LivePart[] {
  const out: LivePart[] = []
  model.forEachLivePart(nowMs, (x, y, ageMs, scaleX, scaleY) => {
    out.push({ x, y, ageMs, scaleX, scaleY })
  })
  return out
}

function assertApprox(actual: number, expected: number, message: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：期望 ${expected}，实际 ${actual}`)
}

test('直线移动：片的个数与间距（CursorTrail.cs:201-208）', () => {
  // 贴图显示宽 40、光标缩放 1 → 间距 40 / 2.5 × 0.4 = 6.4
  // 首点只作起点，不插片（CursorTrail.cs:185-190）
  // (0,0)→(20,0)：距离 20，片在 d = 6.4、12.8、19.2（d < 20），下一个 25.6 不满足
  // (20,0)→(40,0)：从最后一片 19.2 起算，距离 20.8，片在 d = 6.4、12.8、19.2 → x = 25.6、32、38.4
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.addPosition(0, 0, 0, 1, 1)
  assert.deepEqual(liveParts(m, 0), [], '首点不插片')
  m.addPosition(20, 0, 0, 1, 1)
  m.addPosition(40, 0, 0, 1, 1)
  const parts = liveParts(m, 0)
  const expectedX = [6.4, 12.8, 19.2, 25.6, 32, 38.4]
  assert.equal(parts.length, expectedX.length, '片的个数')
  parts.forEach((p, i) => {
    assertApprox(p.x, expectedX[i] ?? Number.NaN, `第 ${i} 片的 x`)
    assertApprox(p.y, 0, `第 ${i} 片的 y`)
  })
  for (let i = 1; i < parts.length; i++) {
    assertApprox((parts[i]?.x ?? 0) - (parts[i - 1]?.x ?? 0), 6.4, `片 ${i} 与片 ${i - 1} 的间距`)
  }
})

test('间距随光标缩放变化：setCursorScaleX(0.58) 后间距为 40 × 0.58 / 2.5 × 0.4 = 3.712', () => {
  // d = 3.712、7.424、11.136、14.848、18.56 均 < 20；下一个 22.272 不满足 → 5 片
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.setCursorScaleX(0.58)
  m.addPosition(0, 0, 0, 1, 1)
  m.addPosition(20, 0, 0, 1, 1)
  const parts = liveParts(m, 0)
  assert.equal(parts.length, 5, '片的个数')
  parts.forEach((p, i) => assertApprox(p.x, 3.712 * (i + 1), `第 ${i} 片的 x`))
})

test('先过重采样：直线上不足 10 px 的移动不插片，恰好 10 px 时按 (10,0) 插片', () => {
  // (5,0) 被重采样丢弃（CursorTrail.cs:192 只遍历重采样的返回）；(10,0) 返回后从 (0,0) 起插片：d = 6.4 < 10
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.addPosition(0, 0, 0, 1, 1)
  m.addPosition(5, 0, 0, 1, 1)
  assert.deepEqual(liveParts(m, 0), [], '(5,0) 不插片')
  m.addPosition(10, 0, 0, 1, 1)
  const parts = liveParts(m, 0)
  assert.equal(parts.length, 1, '片的个数')
  assertApprox(parts[0]?.x ?? Number.NaN, 6.4, '第一片的 x')
})

test('满 2048 片后覆盖最旧的（CursorTrail.cs:30 max_sprites，:225 环形取模）', () => {
  // 贴图显示宽 6.25、缩放 1 → 间距 2.5 × 0.4 = 1（恰好）。(0,0) 为起点，(3000,0) 一次插 2999 片，x = 1…2999。
  // 容量 2048：保留最新 2048 片，即 x = 952…2999；前 951 片被覆盖。
  const m = new CursorTrailModel({ textureDisplayWidthPx: 6.25 })
  m.addPosition(0, 0, 0, 1, 1)
  m.addPosition(3000, 0, 0, 1, 1)
  assert.equal(CURSOR_TRAIL_CAPACITY, 2048, '容量照官方 max_sprites')
  const parts = liveParts(m, 0)
  assert.equal(parts.length, 2048, '活着的片数')
  assertApprox(parts[0]?.x ?? Number.NaN, 952, '最旧保留的片')
  assertApprox(parts[2047]?.x ?? Number.NaN, 2999, '最新的片')
  for (let i = 1; i < parts.length; i++) {
    assertApprox((parts[i]?.x ?? 0) - (parts[i - 1]?.x ?? 0), 1, `片 ${i} 与片 ${i - 1} 的间距（覆盖后仍按序）`)
  }
})

test('片龄随时间增加，300 ms 后不再可见（CursorTrail.cs:129 FadeDuration）', () => {
  // 三片都在 t = 0 出生（x = 6.4、12.8、19.2，同上面的第一组）
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.addPosition(0, 0, 0, 1, 1)
  m.addPosition(20, 0, 0, 1, 1)
  assert.equal(liveParts(m, 0).length, 3, 't = 0')
  for (const p of liveParts(m, 150)) assertApprox(p.ageMs, 150, '片龄 150 ms')
  assert.equal(liveParts(m, 299).length, 3, '片龄 299 ms 仍可见')
  assert.equal(liveParts(m, 300).length, 0, '片龄 300 ms 起不可见（透明度为 0）')
})

test('每片记下出生时传入的缩放（CursorTrail.cs:222 的 NewPartScale，由调用方传入）', () => {
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.addPosition(0, 0, 0, 1.2, 0.9)
  m.addPosition(20, 0, 0, 1.2, 0.9) // 插 3 片，缩放 (1.2, 0.9)
  m.addPosition(40, 0, 0, 0.5, 0.5) // 再插 3 片，缩放 (0.5, 0.5)
  const parts = liveParts(m, 0)
  assert.equal(parts.length, 6, '片的个数')
  parts.slice(0, 3).forEach((p) => {
    assert.equal(p.scaleX, 1.2)
    assert.equal(p.scaleY, 0.9)
  })
  parts.slice(3).forEach((p) => {
    assert.equal(p.scaleX, 0.5)
    assert.equal(p.scaleY, 0.5)
  })
})

test('拖尾模型不管触屏与回放：接口只有坐标、时刻与缩放，同一串坐标产出同样的片', () => {
  // 触屏与回放的门控在 cursorVisuals.ts（gameplayCursorVisible / systemPointerHidden）里，这里没有来源参数。
  assert.equal(CursorTrailModel.prototype.addPosition.length, 5, 'addPosition 的形参：x、y、时刻、两个缩放')
  const a = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  const b = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  for (const m of [a, b]) {
    m.addPosition(0, 0, 0, 1, 1)
    m.addPosition(20, 0, 0, 1, 1)
  }
  assert.deepEqual(liveParts(a, 0), liveParts(b, 0))
})

test('间距为 0 时不插片、也不会死循环（官方这里会死循环，本仓的保护，见 cursorTrailModel.ts 注释）', () => {
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.setCursorScaleX(0)
  m.addPosition(0, 0, 0, 1, 1)
  m.addPosition(20, 0, 0, 1, 1)
  m.addPosition(40, 0, 0, 1, 1)
  assert.deepEqual(liveParts(m, 0), [])
})

test('clear（17c 段 B：seek 之后清空）：已有的片全部消失，下一个点重新当作起点（不插片），之后照常插片', () => {
  const m = new CursorTrailModel({ textureDisplayWidthPx: 40 })
  m.addPosition(0, 0, 0, 1, 1)
  m.addPosition(20, 0, 0, 1, 1)
  assert.equal(liveParts(m, 0).length, 3, '前提：(0,0)→(20,0) 插了 3 片（间距 6.4）')
  m.clear()
  assert.deepEqual(liveParts(m, 0), [], 'clear 之后没有活着的片')
  m.addPosition(100, 50, 10, 1, 1)
  assert.deepEqual(liveParts(m, 10), [], 'clear 之后的第一个点只作起点，不插片，也不从 clear 之前的位置连线')
  m.addPosition(120, 50, 10, 1, 1)
  const parts = liveParts(m, 10)
  assert.equal(parts.length, 3)
  assertApprox(parts[0]?.x ?? Number.NaN, 106.4, '第一片从新起点起算')
  assertApprox(parts[0]?.y ?? Number.NaN, 50, 'y')
})
