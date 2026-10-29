// 20d spec：mania 绿线 SV 经解析器、倍率、屏上位置，真实游玩里生效。第二段已在浏览器里跑过（容差与实测见断言旁）。
//
// 从真实入口进：首页 → 选歌页导入自造的 4K 谱（`beginPlay`：`gotoSongSelect` → `.osz` 导入 → 开始 → 暂停），
// 读数用 `readAt`（暂停态 seek 后读 `window.__owVisibility()` 的真实 Pixi 状态）。
//
// 断言：同一音符（音符 A 在前半段 SV 1、音符 B 在后半段 SV 2）各在两个时刻读屏上 y，
//   |Δy_B| / Δt_B  ÷  |Δy_A| / Δt_A  ≈  2 （= SV 2 : SV 1）。
// 两段读数的 Δt 都是 500 ms，所以比值就是两段倍率之比（`MultiplierControlPoint.cs:24` 的 ScrollSpeed 之比）。
//
// 容差：比值本身与像素换算、`scrollLength` 无关；误差来源与第二段的实测数据写在断言旁。
//
// 拔线：e1 解析器写回 1 → 本条红。（`mut-copy` 副本里把 `parser.ts` 的 mania effect 点改成写 1：两段倍率都是 1，比值为 1。）

import { test, expect } from '@playwright/test'
import { beginPlay, readAt } from './helpers/visibility22h4'
import { maniaSvMap, NOTE_A, NOTE_B, READ_A, READ_B, noteY } from './helpers/maniaSv20d'

test('20d：mania 绿线 SV 在真实游玩里生效——两段同一 Δt 内屏上位移之比 = SV 之比（2 : 1）', async ({ page }) => {
  test.setTimeout(300_000)
  const m = maniaSvMap(-20001)
  await beginPlay(page, m.osz, m.name, [])

  // 段 1（SV 1）：音符 A
  const a0 = await readAt(page, READ_A[0])
  const a1 = await readAt(page, READ_A[1])
  const dyA = Math.abs(noteY(a1, NOTE_A.column, NOTE_A.time) - noteY(a0, NOTE_A.column, NOTE_A.time))
  const dtA = a1.trackTimeMs - a0.trackTimeMs

  // 段 2（SV 2）：音符 B
  const b0 = await readAt(page, READ_B[0])
  const b1 = await readAt(page, READ_B[1])
  const dyB = Math.abs(noteY(b1, NOTE_B.column, NOTE_B.time) - noteY(b0, NOTE_B.column, NOTE_B.time))
  const dtB = b1.trackTimeMs - b0.trackTimeMs

  const ratio = (dyB / dtB) / (dyA / dtA)
  // 实测值逐次写进 annotations（JSON reporter 的 annotations 字段）。在断言之前写，断言失败时数据也留在报告里。
  test.info().annotations.push(
    { type: 'dyA', description: String(dyA) },
    { type: 'dtA', description: String(dtA) },
    { type: 'dyB', description: String(dyB) },
    { type: 'dtB', description: String(dtB) },
    { type: 'ratio', description: String(ratio) },
  )

  // 比值按各自的实际 Δt 计算（不假设 Δt 相等）。下面这条只是 seek 落稳的健全性检查：每个 Δt 由两次读数相减，各含至多 ±SEEK_TOL_MS（2 ms）的时刻误差。
  expect(dtA, '段 1 两次读数的时间差').toBeGreaterThan(0)
  expect(Math.abs(dtB - dtA), '两段读数的时间差应相同（每个 Δt 含至多 ±SEEK_TOL_MS=2 ms 的时刻误差，两段相差超过 4 ms 说明 seek 没有落稳）').toBeLessThanOrEqual(4)
  expect(dyA, '段 1 音符 A 应有可测位移').toBeGreaterThan(0)
  expect(dyB, '段 2 音符 B 应有可测位移').toBeGreaterThan(0)

  // 容差 1%（相对偏差 |比值 ÷ 2 − 1|）。第二段实测（槽位 20d，独显 LUID=0,84036）：`--repeat-each 5` 的 5 次全部通过，
  // 另有整份跑的 1 次，结果相同。每次都是 dyA = 174.375 px、dyB = 348.75 px、dtA = dtB = 500 ms，比值 1.9999999999999998；最大偏差 1.1e-16，纯浮点噪声。
  //   读数是暂停态 seek 后 trackTimeMs 的纯函数，5 次之间没有抖动。
  //   取 1%，而不是按噪声收紧到浮点级：今天的读数是亚像素的（dyA 不是整数），没有取整误差；但若渲染器将来按整像素摆放，
  //   每个位移是两次读数相减，最坏偏差各 ±1 px，相对 dyA ≈ 174 px、dyB ≈ 349 px 合计约 0.86%；1% 留下这一档余量，不把它当成行为回归。
  //   拔线 e1 的比值是 1，偏差 50%，是容差的 50 倍，照样红。
  expect(Math.abs(ratio - 2) / 2, `两段「距离 / 时间差」之比应为 SV 之比 2:1，实测 ${ratio}`).toBeLessThan(0.01)
})
