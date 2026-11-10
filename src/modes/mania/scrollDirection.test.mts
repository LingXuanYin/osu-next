import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hitLineYFor, legacyVerticalScaleSign, noteYFor, type StageBand } from './scrollDirection.ts'

// 期望值一律写成字面量，手算过程写在注释里。
//
// 几何取本仓默认值（ManiaPlayfieldRenderer.ts 的 STAGE_TOP_MARGIN = STAGE_BOTTOM_MARGIN = 60，
// HIT_LINE_FROM_BOTTOM = 90，hitPosition 默认 150）：
//   舞台 top = 60，bottom = 768 − 60 = 708。
//   Down 判定线 y = 768 − 150 = 618。滚动长度 L = 618 − 60 = 558。
//   Up 判定线 y = 60 + 708 − 618 = 150（镜像）。

const EPS = 1e-9
const STAGE: StageBand = { top: 60, bottom: 708 }
const DOWN_HIT_LINE_Y = 618
const L = 558

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${label}: got ${actual}, want ${expected}`)
}

// 5 个比例：−0.15（尾部剔除边界）、0（判定线）、0.25、0.5、1（舞台顶，tap 的 appearAt）。

test('下行：5 个比例上与现有公式 618 − r × 558 逐值相同', () => {
  // 手算：r=−0.15 → 618 + 83.7 = 701.7；r=0 → 618；r=0.25 → 618 − 139.5 = 478.5；
  //       r=0.5 → 618 − 279 = 339；r=1 → 618 − 558 = 60。
  const expected: Array<[number, number]> = [
    [-0.15, 701.7],
    [0, 618],
    [0.25, 478.5],
    [0.5, 339],
    [1, 60],
  ]
  for (const [r, want] of expected) {
    const got = noteYFor({ relative: r, direction: 'down', downHitLineY: DOWN_HIT_LINE_Y, scrollLength: L, stage: STAGE })
    close(got, want, `down r=${r}`)
  }
})

test('上行判定线 y = 150（镜像，即 Down 618 关于舞台中线 384 的对称点）', () => {
  // 手算：60 + 708 − 618 = 150；另一侧 618 与 150 到舞台中线 384 的距离都是 234。
  close(hitLineYFor('up', DOWN_HIT_LINE_Y, STAGE), 150, 'up hit line')
  close(hitLineYFor('down', DOWN_HIT_LINE_Y, STAGE), 618, 'down hit line')
})

test('上行：5 个比例上 y = 150 + r × 558', () => {
  // 手算：r=−0.15 → 150 − 83.7 = 66.3；r=0 → 150；r=0.25 → 289.5；r=0.5 → 429；r=1 → 708。
  const expected: Array<[number, number]> = [
    [-0.15, 66.3],
    [0, 150],
    [0.25, 289.5],
    [0.5, 429],
    [1, 708],
  ]
  for (const [r, want] of expected) {
    const got = noteYFor({ relative: r, direction: 'up', downHitLineY: DOWN_HIT_LINE_Y, scrollLength: L, stage: STAGE })
    close(got, want, `up r=${r}`)
  }
})

test('上行与下行镜像：同一比例下两者之和恒为 768（舞台中线 384 的两倍）', () => {
  for (const r of [-0.15, 0, 0.25, 0.5, 1]) {
    const down = noteYFor({ relative: r, direction: 'down', downHitLineY: DOWN_HIT_LINE_Y, scrollLength: L, stage: STAGE })
    const up = noteYFor({ relative: r, direction: 'up', downHitLineY: DOWN_HIT_LINE_Y, scrollLength: L, stage: STAGE })
    close(down + up, 768, `mirror r=${r}`)
  }
})

test('镜像轴跟着舞台走：舞台改成 top=40、bottom=740 时上行判定线随之移动（20j 改几何的预案）', () => {
  // 手算：40 + 740 − 618 = 162。
  const other: StageBand = { top: 40, bottom: 740 }
  close(hitLineYFor('up', DOWN_HIT_LINE_Y, other), 162, 'up hit line in shifted stage')
})

test('旧版贴图符号：音符 Up −1、Down +1（LegacyNotePiece.cs:68-78）', () => {
  assert.equal(legacyVerticalScaleSign('note', 'up'), -1)
  assert.equal(legacyVerticalScaleSign('note', 'down'), 1)
})

test('旧版长条尾符号与音符相反：Up +1、Down −1（LegacyHoldNoteTailPiece.cs:47-53 取反）', () => {
  assert.equal(legacyVerticalScaleSign('holdTail', 'up'), 1)
  assert.equal(legacyVerticalScaleSign('holdTail', 'down'), -1)
})

test('旧版长条身符号：Up −1、Down +1（LegacyBodyPiece.cs:189、:197）', () => {
  assert.equal(legacyVerticalScaleSign('holdBody', 'up'), -1)
  assert.equal(legacyVerticalScaleSign('holdBody', 'down'), 1)
})

test('新增部件：列光、键位区、判定线，上行符号都是 −1，下行都是 +1', () => {
  // 手算：LegacyColumnBackground.cs:66-78、LegacyKeyArea.cs:76-89、LegacyHitTarget.cs:64-76 的 Up 都是 Scale (1, −1)。
  assert.equal(legacyVerticalScaleSign('columnLight', 'up'), -1)
  assert.equal(legacyVerticalScaleSign('columnLight', 'down'), 1)
  assert.equal(legacyVerticalScaleSign('keyArea', 'up'), -1)
  assert.equal(legacyVerticalScaleSign('keyArea', 'down'), 1)
  assert.equal(legacyVerticalScaleSign('judgementLine', 'up'), -1)
  assert.equal(legacyVerticalScaleSign('judgementLine', 'down'), 1)
})
