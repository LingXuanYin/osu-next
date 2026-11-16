// 122（D-02）：taiko 判定字（Argon）的动效曲线，官方 `ArgonJudgementPiece.cs`（`pinned-b11b274d`）：
//   `:47-56` 字体 Regular 20、字距 10、加色混合；`:65-76` 命中：文字 Y 从 −0.6 到 −1.0（相对判定容器高，OutQuint 800 ms），缩放 1 → 1.4（OutQuint 800 ms）；
//   `:78-88` Miss：整块缩放 1.6 → 1（100 ms `Easing.In`），文字下移 100（相对高，800 ms InQuint），整块旋转 0 → 40°（800 ms InQuint）；
//   `:91` 整块 `FadeOutFromOne(800, OutQuint)`；
//   `:99-166` 命中带环爆：Great / Perfect 4 小（直径 9）+ 4 大（14），Ok / Good 4 小、行程 × 0.6，Meh 3 小、× 0.3，基准行程 58，环厚 4；
//   `:151-166` 每个环随机方向、距离 ∈ [行程/2, 行程]，起点 0.6 × 终点，600 ms OutQuint 外扩；整组 `FadeOutFromOne(1000, OutQuint)`。
// 期望值手算：OutQuint(p) = 1 − (1 − p)^5，InQuint(p) = p^5，In(p) = p²。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JUDGEMENT_MS, judgementPieceAt, ringAt, ringSpecs } from './taikoJudgementMotion.ts'

const oq = (p: number): number => 1 - Math.pow(1 - p, 5)
const close = (a: number, b: number, msg: string, eps = 1e-9): void => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} ≠ ${b}`)

test('命中：文字 Y −0.6 → −1.0、缩放 1 → 1.4、整块淡出，都是 800 ms OutQuint', () => {
  assert.equal(JUDGEMENT_MS, 800)
  const at0 = judgementPieceAt(false, 0)
  close(at0.textY, -0.6, 'Y 起点')
  close(at0.textScale, 1, '缩放起点')
  close(at0.alpha, 1, 'alpha 起点')
  close(at0.pieceScale, 1, '整块缩放')
  close(at0.rotationDeg, 0, '不旋转')
  for (const ms of [50, 200, 400, 600]) {
    const p = ms / 800
    const r = judgementPieceAt(false, ms)
    close(r.textY, -0.6 + -0.4 * oq(p), `+${ms} ms 的 Y`)
    close(r.textScale, 1 + 0.4 * oq(p), `+${ms} ms 的缩放`)
    close(r.alpha, 1 - oq(p), `+${ms} ms 的 alpha`)
  }
  const end = judgementPieceAt(false, 800)
  close(end.textY, -1, 'Y 终点')
  close(end.textScale, 1.4, '缩放终点')
  close(end.alpha, 0, 'alpha 终点')
  close(judgementPieceAt(false, 5000).alpha, 0, '过了 800 ms 不再变')
})

test('命中：判定后 200 ms 的 alpha 约 0.24（旧实现线性 600 ms 是 0.67）', () => {
  close(judgementPieceAt(false, 200).alpha, Math.pow(0.75, 5), '200 ms alpha')
  assert.ok(Math.abs(judgementPieceAt(false, 200).alpha - 0.2373) < 1e-3)
})

test('Miss：整块 1.6 → 1（100 ms In），文字下移 100 与旋转 40°（800 ms InQuint），淡出同命中', () => {
  const at0 = judgementPieceAt(true, 0)
  close(at0.pieceScale, 1.6, 'Miss 起始缩放')
  close(at0.textY, 0, '文字从原点起')
  close(at0.rotationDeg, 0, '起始不旋转')
  close(at0.textScale, 1, 'Miss 文字不放大')
  close(judgementPieceAt(true, 50).pieceScale, 1.6 - 0.6 * 0.25, '+50 ms 整块缩放（In：p = 0.5 → 0.25）')
  close(judgementPieceAt(true, 100).pieceScale, 1, '+100 ms 缩放到 1')
  close(judgementPieceAt(true, 700).pieceScale, 1, '之后保持 1')
  for (const ms of [100, 300, 500, 800]) {
    const p = ms / 800
    const r = judgementPieceAt(true, ms)
    close(r.textY, 100 * Math.pow(p, 5), `+${ms} ms 文字下移（相对高）`)
    close(r.rotationDeg, 40 * Math.pow(p, 5), `+${ms} ms 旋转`)
    close(r.alpha, 1 - oq(p), `+${ms} ms alpha`)
  }
})

test('环爆个数与行程：Great 4 小 + 4 大（行程 58），Ok 4 小（行程 58 × 0.6），Meh 3 小（× 0.3）', () => {
  const rnd = (): number => 0.5
  const great = ringSpecs('great', rnd)
  assert.equal(great.length, 8)
  assert.equal(great.filter((r) => r.size === 9).length, 4)
  assert.equal(great.filter((r) => r.size === 14).length, 4)
  const ok = ringSpecs('ok', rnd)
  assert.equal(ok.length, 4)
  assert.ok(ok.every((r) => r.size === 9))
  assert.equal(ringSpecs('meh', rnd).length, 3)
  assert.equal(ringSpecs('miss', rnd).length, 0, 'Miss 没有环爆')
  // 随机量取 0 / 1 的两端：距离 ∈ [行程/2, 行程]
  close(ringSpecs('great', () => 0)[0]!.distance, 29, 'Great 最短距离 = 58 / 2')
  close(ringSpecs('great', () => 1)[0]!.distance, 58, 'Great 最长距离 = 58')
  close(ringSpecs('ok', () => 1)[0]!.distance, 58 * 0.6, 'Ok 最长距离 = 34.8')
})

test('环爆每个环：起点 = 0.6 × 终点，600 ms OutQuint 外扩；整组 1000 ms OutQuint 淡出', () => {
  const spec = { size: 14, dirRad: 0, distance: 50 }
  close(ringAt(spec, 0).x, 30, '起点 = 50 × 0.6')
  close(ringAt(spec, 0).y, 0, '方向 0 时 y = 0')
  close(ringAt(spec, 0).alpha, 1, '起点 alpha 1')
  close(ringAt(spec, 300).x, 50 * (0.6 + 0.4 * oq(0.5)), '+300 ms 的位置')
  close(ringAt(spec, 600).x, 50, '+600 ms 到终点')
  close(ringAt(spec, 900).x, 50, '终点之后不动')
  close(ringAt(spec, 500).alpha, 1 - oq(0.5), '+500 ms 的 alpha（1000 ms OutQuint）')
  close(ringAt(spec, 1000).alpha, 0, '+1000 ms 淡尽')
  const diag = ringAt({ size: 9, dirRad: Math.PI / 2, distance: 40 }, 600)
  close(diag.x, 0, '90° 时 x = 0', 1e-9)
  close(diag.y, 40, '90° 时 y = 距离')
})
