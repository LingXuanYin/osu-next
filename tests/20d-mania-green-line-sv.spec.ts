// 20d 第一段 spec：mania 绿线 SV 经解析器、倍率、屏上位置，真实游玩里生效。**只写、只过类型检查；浏览器运行由 leader 放行后做。**
//
// 从真实入口进：首页 → 选歌页导入自造的 4K 谱（`beginPlay`：`gotoSongSelect` → `.osz` 导入 → 开始 → 暂停），
// 读数用 `readAt`（暂停态 seek 后读 `window.__owVisibility()` 的真实 Pixi 状态）。
//
// 断言：同一音符（音符 A 在前半段 SV 1、音符 B 在后半段 SV 2）各在两个时刻读屏上 y，
//   |Δy_B| / Δt_B  ÷  |Δy_A| / Δt_A  ≈  2 （= SV 2 : SV 1）。
// 两段读数的 Δt 都是 500 ms，所以比值就是两段倍率之比（`MultiplierControlPoint.cs:24` 的 ScrollSpeed 之比）。
//
// 容差 3%：比值本身与像素换算、`scrollLength` 无关，理论误差只剩浮点与渲染器的像素取整（若有）。
// 这是推断，未在浏览器里实测；第二段实测后按数据收紧。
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

  // 前提：两段读数的 Δt 相同（钩子回报的 trackTimeMs，不是目标时刻）、位移非零（否则比值无意义）。
  expect(dtA, '段 1 两次读数的时间差').toBeGreaterThan(0)
  expect(Math.abs(dtB - dtA), '两段读数的时间差应相同（容差 2 ms，即 SEEK_TOL_MS）').toBeLessThanOrEqual(4)
  expect(dyA, '段 1 音符 A 应有可测位移').toBeGreaterThan(0)
  expect(dyB, '段 2 音符 B 应有可测位移').toBeGreaterThan(0)

  const ratio = (dyB / dtB) / (dyA / dtA)
  expect(Math.abs(ratio - 2) / 2, `两段「距离 / 时间差」之比应为 SV 之比 2:1，实测 ${ratio}`).toBeLessThan(0.03)
})
