import { test } from 'node:test'
import assert from 'node:assert/strict'
import { argonKeyAreaLayout } from './argonLayout.ts'

// 期望值是官方几何手算的字面量（768 框架，舞台内容框 [30, 738]，判定线 Down 628 / Up 140）。
// 键区 `ArgonKeyArea.cs:51-57`（高 110 + 6.8 = 116.8，Down 贴内容框底、Up 贴顶并翻转）、灰线 `:72-81`（高 6.8，在键区内侧端）、
// 上图标 `:126-135`（离键区内侧端 30）、下图标 `:90-97`（离内容框边 30）、判定条 `ArgonHitTarget.cs:21-25`（高 34.44）、
// 爆点 `ArgonHitExplosion.cs:33-36`、`:81-91`（高 42，largeFaint 高 34.44，锚在判定线一侧）。
// 以上位置的推导见 `.scratch/rebuild/lane-reports-2026-10-01/20j-evidence/seg1/notes-01b-official-parts.txt` 第 12.6 节。

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: got ${actual}, want ${expected}`)
}

test('Down：键区 [621.2, 738]、灰线 [621.2, 628]、上图标中心 651.2、下图标中心 708、判定条 [593.56, 628]、爆点 [586, 628]、largeFaint [593.56, 628]', () => {
  const l = argonKeyAreaLayout({ direction: 'down', stageTop: 30, stageBottom: 738, hitPosition: 110 })
  near(l.keyBox.top, 621.2, '键区上')
  near(l.keyBox.bottom, 738, '键区下')
  near(l.line.top, 621.2, '灰线上')
  near(l.line.bottom, 628, '灰线下（= 判定线）')
  near(l.topIconCentreY, 651.2, '上图标中心')
  near(l.bottomIconCentreY, 708, '下图标中心')
  near(l.hitTarget.top, 593.56, '判定条上')
  near(l.hitTarget.bottom, 628, '判定条下')
  near(l.explosion.top, 586, '爆点上')
  near(l.explosion.bottom, 628, '爆点下')
  near(l.explosionFaint.top, 593.56, 'largeFaint 上')
  near(l.explosionFaint.bottom, 628, 'largeFaint 下')
  assert.equal(l.flip, 1, 'Down 不翻')
})

test('Up：位置是 Down 关于舞台中线（384）的镜像：键区 [30, 146.8]、灰线 [140, 146.8]、上图标中心 116.8、下图标中心 60、判定条 [140, 174.44]、爆点 [140, 182]', () => {
  const l = argonKeyAreaLayout({ direction: 'up', stageTop: 30, stageBottom: 738, hitPosition: 110 })
  near(l.keyBox.top, 30, '键区上')
  near(l.keyBox.bottom, 146.8, '键区下')
  near(l.line.top, 140, '灰线上（= 判定线）')
  near(l.line.bottom, 146.8, '灰线下')
  near(l.topIconCentreY, 116.8, '上图标中心')
  near(l.bottomIconCentreY, 60, '下图标中心')
  near(l.hitTarget.top, 140, '判定条上')
  near(l.hitTarget.bottom, 174.44, '判定条下')
  near(l.explosion.top, 140, '爆点上')
  near(l.explosion.bottom, 182, '爆点下')
  near(l.explosionFaint.top, 140, 'largeFaint 上')
  near(l.explosionFaint.bottom, 174.44, 'largeFaint 下')
  assert.equal(l.flip, -1, 'Up 整体上下翻')
})

test('舞台内容框变高（竖屏单舞台，框高 614.4）：键区与图标跟着内容框的边走，判定线 = 边 ∓ 110', () => {
  // 框高 614.4：内容框 [30, 584.4]（614.4 − 30）；Down 判定线 584.4 − 110 = 474.4，键区 [467.6, 584.4]（584.4 − 116.8）。
  const l = argonKeyAreaLayout({ direction: 'down', stageTop: 30, stageBottom: 584.4, hitPosition: 110 })
  near(l.line.bottom, 474.4, '灰线下（= 判定线）')
  near(l.keyBox.top, 467.6, '键区上')
  near(l.keyBox.bottom, 584.4, '键区下')
  near(l.bottomIconCentreY, 554.4, '下图标中心（边 − 30）')
})
