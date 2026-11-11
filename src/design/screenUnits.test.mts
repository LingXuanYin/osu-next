// 46c 段 A：`src/design/screenUnits.ts` 的两个全局单位（外层 `--s1`、屏幕层 `--u`）与官方两层缩放链一致。
//
// seam 只有两个：`screenUnits`（纯函数）与 `screenUnitCssVars`（写到 `:root` 的串），测试只写在它们上。
// oracle 是 `songSelectLayout.ts` 的 `officialChain`：它逐步复现 osu.Game 的两层 ScalingContainer、不走闭式，
// 拿它比闭式才有意义。两种受限情形的分界在 W/H = 1024/808 ≈ 1.2673（W/1024 = (H − 40·W/1024)/768），两侧各测一个。

import test from 'node:test'
import assert from 'node:assert/strict'
import { installScreenUnitWriter, screenUnits, screenUnitCssVars } from './screenUnits.ts'
import { officialChain } from '../screens/songSelectLayout.ts'

const TOL = 1e-9

/** 同一视口下，闭式的 s1、u 与官方链逐步复现的 s1、u 各比一次（容差 1e-9）。 */
function compareWithOfficial(W: number, H: number): void {
  const o = officialChain(W, H)
  const { s1, u } = screenUnits(W, H)
  assert.ok(Math.abs(s1 - o.s1) <= TOL, `${W}×${H}：s1 = ${s1}，官方链 ${o.s1}`)
  assert.ok(Math.abs(u - o.u) <= TOL, `${W}×${H}：u = ${u}，官方链 ${o.u}`)
}

test('扫描：s1、u 与官方链逐视口一致（网格 + 宽高比扫描）', (t) => {
  let n = 0
  for (let W = 640; W <= 5120; W += 37) {
    for (let H = 480; H <= 2160; H += 29) {
      compareWithOfficial(W, H)
      n++
    }
  }
  // 每个高度取一组宽高比，覆盖 s1 的分界（4/3）与 u 的分界（1024/808）附近
  const RATIOS = [0.5, 0.8, 1, 1.2, 1.26, 1.2673, 1.27, 1.3, 4 / 3, 1.35, 1.5, 1.6, 16 / 9, 2, 2.4, 3, 3.5]
  for (const H of [600, 720, 768, 900, 1000, 1080, 1440, 2160]) {
    for (const r of RATIOS) {
      compareWithOfficial(Math.round(H * r), H)
      n++
    }
  }
  t.diagnostic(`扫描了 ${n} 个视口`)
  assert.ok(n > 7000, `只扫到 ${n} 个视口`)
})

test('点名的视口：s1、u 读数（1024×600 高度受限宽屏；900×1000 宽度受限）', () => {
  // [W, H, s1, u]；u 的手算值是 (H − 40·s1)/768 或 W/1024
  const rows: Array<[number, number, number, number]> = [
    [1024, 600, 0.78125, 568.75 / 768], // u ≈ 0.74056
    [1280, 720, 0.9375, 682.5 / 768],
    [1920, 1080, 1.40625, 1023.75 / 768],
    [2560, 1440, 1.875, 1365 / 768],
    [900, 1000, 900 / 1024, 900 / 1024], // 宽度受限：u = W/1024
  ]
  for (const [W, H, s1, u] of rows) {
    const r = screenUnits(W, H)
    assert.ok(Math.abs(r.s1 - s1) <= TOL, `${W}×${H}：s1 = ${r.s1}，应为 ${s1}`)
    assert.ok(Math.abs(r.u - u) <= TOL, `${W}×${H}：u = ${r.u}，应为 ${u}`)
    compareWithOfficial(W, H)
  }
})

test('两种受限情形交界处两侧（W/H ≈ 1.2673）：宽度侧 u = W/1024，高度侧 u = (H − 40·s1)/768', () => {
  const H = 1000
  const narrow = 1260 // W/H ≈ 1.260，宽度受限
  const wide = 1275 // W/H ≈ 1.275，高度受限
  assert.equal(screenUnits(narrow, H).u, narrow / 1024)
  const hi = screenUnits(wide, H)
  assert.ok(Math.abs(hi.u - (H - 40 * hi.s1) / 768) <= TOL, `高度侧：u = ${hi.u}`)
  assert.ok(hi.u < wide / 1024, '高度侧 u 应小于 W/1024')
  compareWithOfficial(narrow, H)
  compareWithOfficial(wide, H)
})

test('screenUnitCssVars：键是 --s1、--u，值是 <数>px，与 screenUnits 是同一个数', () => {
  const v = screenUnitCssVars(1920, 1080)
  assert.deepEqual(Object.keys(v).sort(), ['--s1', '--u'])
  assert.equal(v['--s1'], '1.40625px')
  assert.equal(v['--u'], '1.3330078125px')
  for (const [W, H] of [[1024, 600], [900, 1000], [2560, 1440], [1275, 1000], [640, 480]] as const) {
    const { s1, u } = screenUnits(W, H)
    const c = screenUnitCssVars(W, H)
    assert.match(c['--s1'], /^-?\d+(\.\d+)?px$/)
    assert.match(c['--u'], /^-?\d+(\.\d+)?px$/)
    assert.equal(parseFloat(c['--s1']), s1)
    assert.equal(parseFloat(c['--u']), u)
  }
})

// 段 B：全局写入方。接缝是它对外的两件事：装上时把两个单位写到给定的样式上；视口 resize 之后按新尺寸重写。
// 期望值是手算的字面量（1280×720：s1 = 720/768，u = (720 − 40·0.9375)/768；1920×1080 同上），不经 `screenUnits` 再算一遍。
test('installScreenUnitWriter：装上即写 --s1 / --u；resize 之后按新视口重写', () => {
  const resizeListeners: Array<() => void> = []
  const win = {
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type: 'resize', listener: () => void): void {
      if (type === 'resize') resizeListeners.push(listener)
    },
  }
  const written = new Map<string, string>()
  installScreenUnitWriter(win, { setProperty: (name: string, value: string) => void written.set(name, value) })

  assert.equal(written.get('--s1'), '0.9375px')
  assert.equal(written.get('--u'), `${682.5 / 768}px`)

  win.innerWidth = 1920
  win.innerHeight = 1080
  for (const listener of resizeListeners) listener()
  assert.equal(written.get('--s1'), '1.40625px')
  assert.equal(written.get('--u'), '1.3330078125px')

  win.innerWidth = 900 // 宽度受限：u = s1 = 900/1024
  win.innerHeight = 1000
  for (const listener of resizeListeners) listener()
  assert.equal(written.get('--s1'), '0.87890625px')
  assert.equal(written.get('--u'), '0.87890625px')
})
