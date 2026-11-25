// 342：判定线的形状（`hitErrorLineRect.ts`）。期望值照官方：线是 `Circle`（`BarHitErrorMeter.cs:454-457`），宽度由 `ResizeWidthTo`（`:480`、`:483`）
// 改 DrawSize，不是横向缩放；`CircularContainer.cs:17`（osu-framework）每帧设圆角半径 = min(宽, 高) / 2。
// 所以：宽 = scaleX × 满宽 × kx，没有横向缩放（输出只有 x、y、w、h、r，没有缩放字段），半径 = min(w, h) / 2；比线粗还窄时是竖着的胶囊（半径 = 宽 / 2）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bitmapSide, lineRect } from './hitErrorLineRect.ts'

// 列宽 19.6875 CSS 像素（14 单位），线粗 4 单位 = 5.625 CSS 像素；位图比例取一组横纵略有不同的值。
const FULL = 19.6875
const THICK = 5.625
const KX = 2.0317
const KY = 2.0009
const CX = FULL / 2
const CY = 150.25
const noScale = (r: object): void => assert.deepEqual(Object.keys(r).sort(), ['h', 'r', 'w', 'x', 'y'], '输出只有 x、y、w、h、r，没有缩放字段')
const close = (a: number, b: number, msg: string): void => assert.ok(Math.abs(a - b) < 1e-9, `${msg}：${a} ≠ ${b}`)

test('满宽：宽 = 满宽 × kx，高 = 线粗 × ky，中心在 (cx·kx, cy·ky)，半径 = 高 / 2，不缩放', () => {
  const r = lineRect({ scaleX: 1, alpha: 0.6 }, FULL, THICK, KX, KY, CX, CY)
  close(r.w, FULL * KX, '宽')
  close(r.h, THICK * KY, '高')
  close(r.x + r.w / 2, CX * KX, '中心 x')
  close(r.y + r.h / 2, CY * KY, '中心 y')
  close(r.r, Math.min(r.w, r.h) / 2, '半径')
  noScale(r)
})

test('收窄（scaleX 0.6）：宽 = 0.6 × 满宽 × kx，两端仍是半圆（半径 = 高 / 2，不跟着压扁），不缩放', () => {
  const r = lineRect({ scaleX: 0.6, alpha: 0.2 }, FULL, THICK, KX, KY, CX, CY)
  close(r.w, 0.6 * FULL * KX, '宽')
  close(r.r, (THICK * KY) / 2, '半径')
  close(r.x + r.w / 2, CX * KX, '中心 x 不动')
  noScale(r)
})

test('比线粗还窄（scaleX 0.15）：竖着的胶囊，半径 = 宽 / 2', () => {
  const r = lineRect({ scaleX: 0.15, alpha: 0.03 }, FULL, THICK, KX, KY, CX, CY)
  close(r.w, 0.15 * FULL * KX, '宽')
  assert.ok(r.w < r.h, '宽小于高')
  close(r.r, r.w / 2, '半径 = 宽 / 2')
  noScale(r)
})

test('宽为 0：退化成宽 0、半径 0', () => {
  const r = lineRect({ scaleX: 0, alpha: 0 }, FULL, THICK, KX, KY, CX, CY)
  close(r.w, 0, '宽')
  close(r.r, 0, '半径')
})

test('位图尺寸：设备像素盒与 CSS × dpr 相差不到 1 像素时用它，否则（或没有）退到 round(CSS × dpr)', () => {
  assert.equal(bitmapSide(19.6875, 2, 40), 40, '设备像素盒可信（39.375 取整到 40）')
  assert.equal(bitmapSide(19.6875, 2, 39), 39, '设备像素盒可信（39.375 取整到 39）')
  assert.equal(bitmapSide(19.6875, 2, 20), 39, '仿真下设备像素盒按 dpr 1 报：不可信，退到 round(39.375)')
  assert.equal(bitmapSide(19.6875, 2, undefined), 39, '不支持：round(39.375)')
  assert.equal(bitmapSide(0.2, 1, undefined), 1, '至少 1')
})
