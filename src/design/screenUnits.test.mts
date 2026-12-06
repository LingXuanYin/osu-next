// 46c 段 A：`src/design/screenUnits.ts` 的两个全局单位（外层 `--s1`、屏幕层 `--u`）与官方两层缩放链一致。
//
// seam 只有两个：`screenUnits`（纯函数）与 `screenUnitCssVars`（写到 `:root` 的串），测试只写在它们上。
// oracle 是 `songSelectLayout.ts` 的 `officialChain`：它逐步复现 osu.Game 的两层 ScalingContainer、不走闭式，
// 拿它比闭式才有意义。两种受限情形的分界在 W/H = 1024/808 ≈ 1.2673（W/1024 = (H − 40·W/1024)/768），两侧各测一个。

import test from 'node:test'
import assert from 'node:assert/strict'
import { installScreenUnitWriter, screenUnits, screenUnitCssVars, stageFit } from './screenUnits.ts'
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

// 131：屏幕舞台跟着工具栏的实时偏移。接缝是 `stageFit`（纯函数）：给定视口与工具栏此刻占的高度 T（外层 px，0 = 收起，40·s1 = 全显），
// 返回舞台的排版盒（宽、高，CSS px）与变换（`translate(0, translateY) scale(scale)`，原点左上）。舞台里的屏按「工具栏全显」排（单位 `--u`，顶部自己让出 40·s1）。
// oracle 是官方结构逐步复现：`ScreenOffsetContainer.Padding.Top = toolbarOffset`（`OsuGame.cs:1722`）之下的区域 W × (H − T)，
// 在里面按 1024×768 等比缩放（`ScalingContainer.cs:86`、`:117-124`，DrawSizePreservingFill 取 min）。所以：
//   - 区域顶（排版坐标 y = 40·s1）落在屏上 y = T，底（y = 排版高）落在 H，右缘（x = 排版宽）落在 W；
//   - 一个屏幕单位在屏上的 px = u × scale = min(W/1024, (H − T)/768)。
function officialUnitAt(W: number, H: number, T: number): number {
  return Math.min(W / 1024, (H - T) / 768)
}

test('stageFit：任意偏移下，排版里的区域四边落在官方区域四边上，屏上单位等于官方单位', () => {
  let n = 0
  for (const [W, H] of [[1280, 720], [1920, 1080], [1024, 768], [1024, 600], [900, 1000], [1275, 1000], [1260, 1000], [2560, 1080], [640, 1136]] as const) {
    const s1 = Math.min(W / 1024, H / 768)
    const full = 40 * s1
    const u = Math.min(W / 1024, (H - full) / 768)
    for (let i = 0; i <= 20; i++) {
      const T = (full * i) / 20
      const f = stageFit(W, H, T)
      const top = f.translateY + full * f.scale
      const bottom = f.translateY + f.height * f.scale
      const right = f.width * f.scale
      assert.ok(Math.abs(top - T) <= 1e-6, `${W}×${H} T=${T}：区域顶在 ${top}，应为 ${T}`)
      assert.ok(Math.abs(bottom - H) <= 1e-6, `${W}×${H} T=${T}：区域底在 ${bottom}，应为 ${H}`)
      assert.ok(Math.abs(right - W) <= 1e-6, `${W}×${H} T=${T}：右缘在 ${right}，应为 ${W}`)
      assert.ok(Math.abs(u * f.scale - officialUnitAt(W, H, T)) <= 1e-9, `${W}×${H} T=${T}：屏上单位 ${u * f.scale}`)
      assert.ok(Math.abs(f.unit - officialUnitAt(W, H, T)) <= 1e-9, `${W}×${H} T=${T}：unit ${f.unit}`)
      n++
    }
  }
  assert.ok(n > 150)
})

test('stageFit：点名读数（1280×720 收起 / 全显；900×1000 宽度受限收起）', () => {
  // 工具栏全显：恒等，排版盒就是视口
  assert.deepEqual(stageFit(1280, 720, 37.5), { scale: 1, translateY: 0, width: 1280, height: 720, unit: 682.5 / 768 })
  // 1280×720 收起：单位 s1 = 0.9375，scale = 0.9375 / (682.5/768) = 720/682.5；排版宽 1280 × 682.5/720 = 1213.333…，高 720；
  // 区域顶 37.5 移到 0：translateY = −37.5 × 720/682.5
  const a = stageFit(1280, 720, 0)
  assert.ok(Math.abs(a.scale - 720 / 682.5) <= 1e-12)
  assert.ok(Math.abs(a.width - (1280 * 682.5) / 720) <= 1e-9)
  assert.ok(Math.abs(a.height - 720) <= 1e-9)
  assert.ok(Math.abs(a.translateY + (37.5 * 720) / 682.5) <= 1e-9)
  assert.ok(Math.abs(a.unit - 0.9375) <= 1e-12)
  // 900×1000 宽度受限：单位恒为 900/1024，scale 1；收起时区域多出 40·s1 = 35.15625 px 的高，排版高跟着多出这么多
  const b = stageFit(900, 1000, 0)
  assert.equal(b.scale, 1)
  assert.ok(Math.abs(b.height - (1000 + 35.15625)) <= 1e-9)
  assert.ok(Math.abs(b.translateY + 35.15625) <= 1e-9)
  assert.equal(b.width, 900)
})

// 151（第 2 条）：过渡屏不在屏幕舞台的映射里（它下面挂着按整屏排的游玩画面），要自己跟着工具栏比例换单位与让出的高度；
// 它在 `App.svelte` 写入比例的同一个 rAF 回调里拿到新值（订阅），不靠自己的逐帧循环去轮询（那会按回调登记先后晚一帧）。
test('subscribeToolbarShownFraction：比例变了同步通知新值；没变不通知；退订之后不再通知', async () => {
  const { setToolbarShownFraction, subscribeToolbarShownFraction, toolbarShownFraction } = await import('./screenUnits.ts')
  setToolbarShownFraction(1)
  const seen: number[] = []
  const off = subscribeToolbarShownFraction((f) => seen.push(f))
  setToolbarShownFraction(0.25)
  setToolbarShownFraction(0.25)
  setToolbarShownFraction(2) // 夹到 1
  assert.deepEqual(seen, [0.25, 1])
  assert.equal(toolbarShownFraction(), 1)
  off()
  setToolbarShownFraction(0)
  assert.deepEqual(seen, [0.25, 1])
})

// #159：手机视口（短边 < 500 px）换成移动端的目标尺寸：横屏照官方 `OsuGameAndroid.cs:32` / `OsuGameIOS.cs:29` 的 (1024, 1024·H/W)，
// 竖屏是同一规则转 90°（长边 1024 单位）。期望值手算：s1 = 长边/1024；屏幕层在 W × (H − 40·s1) 里按目标等比缩放。
test('#159 手机视口：长边 1024 单位；横屏 = 官方移动端目标，竖屏同一物理单位', async () => {
  const { isPhoneViewport, targetDrawSize } = await import('./screenUnits.ts')
  const s1 = 844 / 1024
  // 横屏 844×390：目标 1024 × 473.18…；u = s1 × (390 − 40·s1) / 390
  const land = screenUnits(844, 390)
  assert.ok(Math.abs(land.s1 - s1) <= TOL, `844×390 s1 = ${land.s1}`)
  assert.ok(Math.abs(land.u - (s1 * (390 - 40 * s1)) / 390) <= TOL, `844×390 u = ${land.u}`)
  // 竖屏 390×844：目标 473.18… × 1024；宽度方向恰好 s1，高度方向 (844 − 40·s1)/1024 更小
  const port = screenUnits(390, 844)
  assert.ok(Math.abs(port.s1 - s1) <= TOL, `390×844 s1 = ${port.s1}`)
  assert.ok(Math.abs(port.u - (844 - 40 * s1) / 1024) <= TOL, `390×844 u = ${port.u}`)
  // 412×915：s1 = 915/1024
  assert.ok(Math.abs(screenUnits(412, 915).s1 - 915 / 1024) <= TOL)
  assert.deepEqual(targetDrawSize(844, 390), { w: 1024, h: (1024 * 390) / 844 })
  assert.deepEqual(targetDrawSize(1280, 720), { w: 1024, h: 768 })
  // 判据的边界：短边 499 是手机，500 不是；桌面常见视口都不是
  assert.equal(isPhoneViewport(1280, 499), true)
  assert.equal(isPhoneViewport(1280, 500), false)
  for (const [W, H] of [[1280, 720], [1920, 1080], [1024, 768], [768, 1024], [640, 1136]] as const) assert.equal(isPhoneViewport(W, H), false, `${W}×${H}`)
  // 两个方向与官方链（移动端目标）一致
  for (const [W, H] of [[844, 390], [390, 844], [412, 915], [915, 412], [360, 640], [667, 375]] as const) compareWithOfficial(W, H)
})

test('#159 stageFit：手机视口下区域四边与屏上单位同样落在官方（移动端目标）上', () => {
  for (const [W, H] of [[844, 390], [390, 844], [412, 915], [915, 412]] as const) {
    const long = Math.max(W, H)
    const tw = (1024 * W) / long
    const th = (1024 * H) / long
    const s1 = long / 1024
    const full = 40 * s1
    const u = Math.min(W / tw, (H - full) / th)
    for (let i = 0; i <= 10; i++) {
      const T = (full * i) / 10
      const f = stageFit(W, H, T)
      const want = Math.min(W / tw, (H - T) / th)
      assert.ok(Math.abs(f.translateY + full * f.scale - T) <= 1e-6, `${W}×${H} T=${T}：区域顶`)
      assert.ok(Math.abs(f.translateY + f.height * f.scale - H) <= 1e-6, `${W}×${H} T=${T}：区域底`)
      assert.ok(Math.abs(f.width * f.scale - W) <= 1e-6, `${W}×${H} T=${T}：右缘`)
      assert.ok(Math.abs(u * f.scale - want) <= 1e-9 && Math.abs(f.unit - want) <= 1e-9, `${W}×${H} T=${T}：屏上单位 ${f.unit}，应为 ${want}`)
    }
  }
})

// #159：过渡屏与视差原来各抄了一份「min(宽 / 1024, 高 / 768)」，现在都走这两个函数。桌面值用手写的字面量钉住。
test('#159 screenLayerUnit 与 containerUnit：桌面值与旧公式逐位相同；手机按长边 1024 单位', async () => {
  const { screenLayerUnit, containerUnit } = await import('./screenUnits.ts')
  // 桌面：1280×720 工具栏 37.5 px（40 × s1 = 40 × 0.9375）→ min(1.25, 682.5 / 768)
  assert.equal(screenLayerUnit(1280, 720, 37.5), Math.min(1280 / 1024, 682.5 / 768))
  assert.equal(screenLayerUnit(1280, 720, 0), 720 / 768)
  assert.equal(screenLayerUnit(1920, 1080, 52.5), Math.min(1920 / 1024, 1027.5 / 768))
  assert.equal(screenLayerUnit(1024, 768, 40), 728 / 768)
  // 容器单位：桌面视口里一律 min(容器宽 / 1024, 容器高 / 768)，与视口大小无关
  assert.equal(containerUnit(1280, 720, 1280, 720), 720 / 768)
  assert.equal(containerUnit(800, 600, 1920, 1080), Math.min(800 / 1024, 600 / 768))
  // 手机：844×390 横屏目标 1024 × 473.18…，390×844 竖屏 473.18… × 1024
  assert.equal(containerUnit(844, 390, 844, 390), Math.min(844 / 1024, 390 / ((1024 * 390) / 844)))
  assert.equal(containerUnit(390, 844, 390, 844), Math.min(390 / ((1024 * 390) / 844), 844 / 1024))
  assert.equal(screenLayerUnit(844, 390, 0), containerUnit(844, 390, 844, 390))
})
