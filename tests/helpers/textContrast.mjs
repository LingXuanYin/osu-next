// 43e 号票（DEBTS D63）：按 **computed style** 算「一段文字 vs 它身后真实背景」的 WCAG 2.x 对比度。
//
// 为什么是 .mjs：同一份仪器要给两处用——`tests/43e-songselect-active-contrast.spec.ts`（Playwright 的
// TS 加载器能直接 import .mjs）与视觉验证轮里在云服务器上用 `node` 直接跑的一次性截图脚本（不经 TS 转译）。
// 只有一份源，两边的读数才可比。
//
// 用法：`await page.evaluate(measureTextContrast, '<CSS 选择器>')`。函数在**页面里**执行，必须自包含
// （Playwright 序列化的是函数源码，模块作用域里的东西带不过去）。
//
// 算法（每一步都是可检查的，任何一步不满足就返回 `error`，**不猜**）：
//   1. 文字色 = 目标元素的 computed `color`。
//   2. 文字矩形 = 目标元素内所有文本节点的 Range `getClientRects()`（去掉零面积的），并与元素自身的
//      border box 求交（省略号截断的标题不会把矩形算到盒子外面）。
//   3. 从目标元素往上逐层收集 `background-color` 与 `background-image`，直到遇到第一层**不透明**的背景
//      （不透明底色，或全部色标不透明的渐变）。沿途任一层 `opacity ≠ 1`、`filter`/`mix-blend-mode`/
//      `backdrop-filter` 非默认值 ⇒ 报错：这些会改变合成结果，本仪器不建模。
//   4. 渐变只支持单层 `linear-gradient(<角度>deg, <色标>…)`（色标可带百分比位置）。渐变盒取该元素的
//      padding box（`background-origin: padding-box`、`background-size: auto` 的默认值；不是默认值就报错）。
//      CSS Images 3：渐变线长 L = |W·sin a| + |H·cos a|，点 p 的 t = 0.5 + ((p − 中心)·(sin a, −cos a)) / L。
//      文字矩形四角的 t 取 [tMin, tMax]，在这段上**密采样**（201 点 + 两端），逐点合成、逐点算对比度。
//      （sRGB 线性插值下亮度对 t 是凸函数，最大亮度必在端点；密采样不依赖这条推理，只是兜底。）
//   5. 自下而上源顶合成（source-over）：base ← layer.a·layer + (1 − layer.a)·base。
//   6. 相对亮度 L = 0.2126·R + 0.7152·G + 0.0722·B（各通道按 sRGB 传递函数线性化），
//      对比度 = (L亮 + 0.05) / (L暗 + 0.05)，取采样里的最小值。
//
// 支持的 computed 颜色序列化：`rgb()/rgba()`（逗号或空格语法）、`color(srgb r g b / a)`
// （Chromium 对 `color-mix(in srgb, …)` 的 computed 值就是它）与 `color(srgb-linear r g b / a)`（43o：`color-mix(in srgb-linear, …)`）。其它色彩空间一律报错。
// 43o 起 background-image 可以是多层（逗号分隔）、渐变方向可以写 `to top|right|bottom|left`；渐变按预乘 alpha 插值；同色同 alpha 的渐变层当纯色层。
// 门禁修复 43e/43j 起，多层里的 `none` 层（简写中只写颜色的那一层）跳过：它不画任何东西。

/**
 * @param {string | { selector: string, probe?: { x: number, y: number } }} arg 选择器；或 `{ selector, probe }`（43o）：给了 `probe`（页面坐标的一个点）时不量文字，
 *   只把 `selector` 那条祖先链在该点的**合成背景色**算出来放进 `worst.rgb`——给「仪器合成色 vs 截图像素」的校准用，走的是同一份收集与合成代码。
 * @returns {{
 *   selector: string, error?: string, ratio?: number, formula?: string,
 *   text?: { css: string, rgb: number[], L: number },
 *   worst?: { rgb: number[], L: number, t: number | null },
 *   textRect?: { x: number, y: number, w: number, h: number },
 *   layers?: Array<Record<string, unknown>>,
 *   gradient?: Record<string, unknown> | null,
 * }}
 */
export function measureTextContrast(arg) {
  const selector = typeof arg === 'string' ? arg : arg.selector
  const probe = typeof arg === 'string' ? null : (arg.probe ?? null)
  /** @typedef {{ r: number, g: number, b: number, a: number }} C */
  const fail = (/** @type {string} */ msg) => ({ selector, error: msg })

  /** @returns {C} */
  const parseColor = (/** @type {string} */ s) => {
    const str = s.trim()
    let m = str.match(/^rgba?\((.*)\)$/)
    if (m) {
      const parts = m[1].includes(',') ? m[1].split(',') : m[1].replace('/', ' ').split(/\s+/)
      const nums = parts.map((p) => p.trim()).filter(Boolean)
      if (nums.length < 3 || nums.length > 4) throw new Error(`bad rgb(): ${s}`)
      const ch = nums.slice(0, 3).map((p) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p) / 255))
      const a = nums.length === 4 ? (nums[3].endsWith('%') ? parseFloat(nums[3]) / 100 : parseFloat(nums[3])) : 1
      if ([...ch, a].some((v) => !Number.isFinite(v))) throw new Error(`bad rgb(): ${s}`)
      return { r: ch[0], g: ch[1], b: ch[2], a }
    }
    m = str.match(/^color\(srgb\s+([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)\s*(?:\/\s*([^\s)]+))?\s*\)$/)
    if (m) {
      const v = [m[1], m[2], m[3]].map((p) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p)))
      const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
      if ([...v, a].some((x) => !Number.isFinite(x))) throw new Error(`bad color(srgb): ${s}`)
      return { r: v[0], g: v[1], b: v[2], a }
    }
    // 43o：`color(srgb-linear r g b / a)`——Chromium 对 `color-mix(in srgb-linear, …)` 的 computed 值。三个通道按 sRGB 传递函数编码回 sRGB（渐变默认在 sRGB 里插值）。
    m = str.match(/^color\(srgb-linear\s+([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)\s*(?:\/\s*([^\s)]+))?\s*\)$/)
    if (m) {
      const v = [m[1], m[2], m[3]].map((p) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p)))
      const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
      if ([...v, a].some((x) => !Number.isFinite(x))) throw new Error(`bad color(srgb-linear): ${s}`)
      const enc = (/** @type {number} */ x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)
      return { r: enc(v[0]), g: enc(v[1]), b: enc(v[2]), a }
    }
    throw new Error(`unsupported color serialization: ${s}`)
  }
  /** 顶层逗号切分（括号内的逗号不切）。 */
  const splitTop = (/** @type {string} */ s) => {
    const out = []
    let depth = 0
    let cur = ''
    for (const ch of s) {
      if (ch === '(') depth++
      else if (ch === ')') depth--
      if (ch === ',' && depth === 0) {
        out.push(cur.trim())
        cur = ''
      } else cur += ch
    }
    if (cur.trim()) out.push(cur.trim())
    return out
  }
  const lin = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const lum = (/** @type {C} */ c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
  const over = (/** @type {C} */ top, /** @type {C} */ base) => ({
    r: top.r * top.a + base.r * (1 - top.a),
    g: top.g * top.a + base.g * (1 - top.a),
    b: top.b * top.a + base.b * (1 - top.a),
    a: 1,
  })
  const to255 = (/** @type {C} */ c) => [c.r, c.g, c.b].map((v) => Math.round(v * 255 * 100) / 100)

  const el = document.querySelector(selector)
  if (!el) return fail('no element')

  try {
    const textCss = getComputedStyle(el).color
    const text = parseColor(textCss)

    // ---- 2. 文字矩形
    const own = el.getBoundingClientRect()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    if (probe) { x0 = x1 = probe.x; y0 = y1 = probe.y }
    for (let n = probe ? null : walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const r of range.getClientRects()) {
        if (r.width <= 0 || r.height <= 0) continue
        x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom)
      }
    }
    if (!probe) {
      x0 = Math.max(x0, own.left); y0 = Math.max(y0, own.top); x1 = Math.min(x1, own.right); y1 = Math.min(y1, own.bottom)
      if (!(x1 > x0 && y1 > y0)) return fail('empty text rect')
    }
    const textRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }

    // ---- 3./4. 逐层收集
    /** @type {Array<{ el: string, kind: 'color', c: C } | { el: string, kind: 'gradient', samples: Array<{ t: number, c: C }>, info: Record<string, unknown> }>} */
    const layers = []
    /** @type {Record<string, unknown> | null} */
    let gradientInfo = null
    let reachedOpaque = false
    for (let node = /** @type {Element | null} */ (el); node; node = node.parentElement) {
      const cs = getComputedStyle(node)
      const tag = node.tagName.toLowerCase() + (node.classList.length ? '.' + [...node.classList].join('.') : '')
      if (cs.opacity !== '1') return fail(`opacity ${cs.opacity} on ${tag}`)
      if (cs.filter !== 'none') return fail(`filter ${cs.filter} on ${tag}`)
      if (cs.mixBlendMode !== 'normal') return fail(`mix-blend-mode ${cs.mixBlendMode} on ${tag}`)
      if (cs.backdropFilter && cs.backdropFilter !== 'none') return fail(`backdrop-filter on ${tag}`)

      // 同一元素：先画 background-color，再在上面画 background-image ⇒ 收集顺序（自上而下）是 image、color。
      // 43o：background-image 可以是多层（逗号分隔，最上层在前）；每一层单独按 `linear-gradient` 处理，逐层收集。
      const img = cs.backgroundImage
      let imageOpaque = false
      const imageEntries = img && img !== 'none' ? splitTop(img) : []
      for (const entry of imageEntries) {
        // 43q：多层背景简写里只写了颜色的那一层（`background: <渐变>, <渐变>, var(--ss-row-base)` 的最后一层），它的 background-image 序列化成 `none`。
        // `none` 算一个图像层但什么都不画（CSS Backgrounds 3 的 `background-image` 定义），跳过；这一层的颜色照常由下面的 background-color 收集。
        if (entry === 'none') continue
        const m = entry.match(/^linear-gradient\((.*)\)$/)
        if (!m) return fail(`unsupported background-image on ${tag}: ${img}`)
        if (!cs.backgroundOrigin.split(',').every((v) => v.trim() === 'padding-box')) return fail(`background-origin ${cs.backgroundOrigin} on ${tag}`)
        if (!cs.backgroundSize.split(',').every((v) => v.trim() === 'auto' || v.trim() === 'auto auto')) return fail(`background-size ${cs.backgroundSize} on ${tag}`)
        // 43n：选歌页每块面板都带一条纯平移的 `transform: translate(弧形偏移, 剩余距离)`（位置阻尼，官方 `Carousel.cs:996-1000`），整块状态位移走单独的 `translate` 属性
        // （`Panel.cs:320-336`）。纯平移不改变渐变盒与元素盒的相对位置：下面的渐变盒取的是元素 `getBoundingClientRect()`（已含平移），文字矩形也是页面坐标，两者同一坐标系。
        // 缩放 / 旋转 / 斜切会改变渐变盒的形状，仍然报错。
        const matrixBody = /^matrix\(([^)]*)\)$/.exec(cs.transform)?.[1] ?? ''
        const matrix = matrixBody.split(',').map(parseFloat)
        const pureTranslation = cs.transform === 'none' || (matrix.length === 6 && matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1)
        if (!pureTranslation || cs.scale !== 'none' || cs.rotate !== 'none') return fail(`transform (not a pure translation) on gradient element ${tag}`)
        const args = splitTop(m[1])
        let angle = 180
        if (/^-?[\d.]+deg$/.test(args[0])) angle = parseFloat(/** @type {string} */ (args.shift()))
        else if (/^to\s/.test(args[0])) {
          // 43o：`to <边>` 四个关键字（只有单边；角落写法的角度取决于盒子宽高比，不在这里建模）。
          const side = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 }[/** @type {string} */ (args[0]).trim()]
          if (side === undefined) return fail(`unsupported gradient direction ${args[0]}`)
          angle = side
          args.shift()
        } else if (/(rad|turn|grad)$/.test(args[0])) return fail(`unsupported gradient direction ${args[0]}`)
        const stops = args.map((a) => {
          const mm = a.match(/^(.*\))\s*(?:(-?[\d.]+)%)?$/)
          if (!mm) throw new Error(`bad color stop: ${a}`)
          return { c: parseColor(mm[1]), p: mm[2] === undefined ? null : parseFloat(mm[2]) / 100 }
        })
        if (stops.length < 2) return fail(`gradient with <2 stops on ${tag}`)
        // 43o：所有色标同色同 alpha ⇒ 整层是一块纯色（`linear-gradient(c, c)` 是写多层背景时常见的「纯色层」写法），按纯色层收集，不进密采样。
        const s0 = stops[0].c
        if (stops.every((s) => s.c.r === s0.r && s.c.g === s0.g && s.c.b === s0.b && s.c.a === s0.a)) {
          if (s0.a > 0) layers.push({ el: tag, kind: 'color', c: s0 })
          if (s0.a === 1) {
            imageOpaque = true
            break
          }
          continue
        }
        if (stops[0].p === null) stops[0].p = 0
        if (stops[stops.length - 1].p === null) stops[stops.length - 1].p = 1
        for (let i = 1; i < stops.length - 1; i++) {
          if (stops[i].p !== null) continue
          let j = i
          while (stops[j].p === null) j++
          const a0 = /** @type {number} */ (stops[i - 1].p), a1 = /** @type {number} */ (stops[j].p)
          for (let k = i; k < j; k++) stops[k].p = a0 + ((a1 - a0) * (k - i + 1)) / (j - i + 1)
        }
        const at = (/** @type {number} */ t) => {
          const P = stops.map((s) => /** @type {number} */ (s.p))
          if (t <= P[0]) return stops[0].c
          if (t >= P[P.length - 1]) return stops[stops.length - 1].c
          let i = 0
          while (!(t >= P[i] && t <= P[i + 1])) i++
          const u = P[i + 1] === P[i] ? 1 : (t - P[i]) / (P[i + 1] - P[i])
          const c0 = stops[i].c, c1 = stops[i + 1].c
          // 43o：预乘插值（CSS Images 4：渐变在预乘 alpha 的空间里插值）。两端 alpha 都是 1 时与原来的逐通道线性插值相同；
          // 终点是透明黑 `rgba(0,0,0,0)` 时颜色不会被拉向黑，只有 alpha 在衰减。
          const a = c0.a + (c1.a - c0.a) * u
          if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
          const pm = (/** @type {number} */ x0, /** @type {number} */ x1) => (x0 * c0.a + (x1 * c1.a - x0 * c0.a) * u) / a
          return { r: pm(c0.r, c1.r), g: pm(c0.g, c1.g), b: pm(c0.b, c1.b), a }
        }
        const r = node.getBoundingClientRect()
        const bl = parseFloat(cs.borderLeftWidth), bt = parseFloat(cs.borderTopWidth)
        const W = r.width - bl - parseFloat(cs.borderRightWidth)
        const H = r.height - bt - parseFloat(cs.borderBottomWidth)
        const rad = (angle * Math.PI) / 180
        const dx = Math.sin(rad), dy = -Math.cos(rad)
        const L = Math.abs(W * dx) + Math.abs(H * dy)
        const cx = r.left + bl + W / 2, cy = r.top + bt + H / 2
        const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]
        const ts = corners.map(([px, py]) => 0.5 + ((px - cx) * dx + (py - cy) * dy) / L)
        const tMin = Math.min(...ts), tMax = Math.max(...ts)
        const N = 200
        const samples = [...Array(N + 1)].map((_, i) => tMin + ((tMax - tMin) * i) / N).map((t) => ({ t, c: at(t) }))
        if (stops.every((s) => s.c.a === 1)) imageOpaque = true
        const info = {
          angle, box: { W, H }, L, tMin, tMax,
          stops: stops.map((s) => ({ rgb: to255(s.c), a: s.c.a, p: s.p, L: lum(s.c) })),
          css: img,
        }
        if (gradientInfo) return fail('more than one gradient layer in the chain')
        gradientInfo = info
        layers.push({ el: tag, kind: 'gradient', samples, info })
        if (imageOpaque) break
      }
      if (imageOpaque) {
        reachedOpaque = true
        break
      }
      const bg = parseColor(cs.backgroundColor)
      if (bg.a > 0) layers.push({ el: tag, kind: 'color', c: bg })
      if (bg.a === 1) {
        reachedOpaque = true
        break
      }
    }
    if (!reachedOpaque) return fail('no opaque background in ancestor chain')

    // ---- 5. 自下而上合成
    /** @type {Array<{ t: number | null, c: C }>} */
    let cand = [{ t: null, c: { r: 0, g: 0, b: 0, a: 0 } }]
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i]
      if (layer.kind === 'color') cand = cand.map((b) => ({ t: b.t, c: b.c.a === 0 ? layer.c : over(layer.c, b.c) }))
      else {
        /** @type {Array<{ t: number | null, c: C }>} */
        const next = []
        for (const s of layer.samples) for (const b of cand) next.push({ t: s.t, c: b.c.a === 0 ? s.c : over(s.c, b.c) })
        cand = next
      }
    }

    // ---- 6. 对比度（文字若半透明，先合成到每个候选背景上）
    const Lt0 = lum(text)
    let worst = null
    for (const b of cand) {
      const fg = text.a === 1 ? text : over(text, b.c)
      const Lf = text.a === 1 ? Lt0 : lum(fg)
      const Lb = lum(b.c)
      const ratio = (Math.max(Lf, Lb) + 0.05) / (Math.min(Lf, Lb) + 0.05)
      if (!worst || ratio < worst.ratio) worst = { ratio, Lf, Lb, b }
    }
    if (!worst) return fail('no candidates')
    const hi = Math.max(worst.Lf, worst.Lb), lo = Math.min(worst.Lf, worst.Lb)
    return {
      selector,
      ratio: worst.ratio,
      formula: `(${hi.toFixed(5)} + 0.05) / (${lo.toFixed(5)} + 0.05) = ${worst.ratio.toFixed(3)}`,
      text: { css: textCss, rgb: to255(text), L: Lt0 },
      worst: { rgb: to255(worst.b.c), L: worst.Lb, t: worst.b.t },
      textRect,
      layers: layers.map((l) => (l.kind === 'color' ? { el: l.el, kind: l.kind, rgb: to255(l.c), a: l.c.a } : { el: l.el, kind: l.kind })),
      gradient: gradientInfo,
    }
  } catch (e) {
    return fail(String(/** @type {Error} */ (e).message ?? e))
  }
}
