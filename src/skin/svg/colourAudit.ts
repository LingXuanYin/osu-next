// 灰阶（无彩色）校验：扫描一段 SVG 标记，取出所有 `fill`/`stroke`/`stop-color` 属性值，断言
// 每一个都是无彩色（HSL 的 S=0，或 RGB/hex 的 R=G=B，或 `none`/`transparent`/`currentColor`
// 这类不携带颜色信息的关键字）。`catalogue.test.mts` 对每条 `tintable: true` 的纹理调用它，
// 是 CLAUDE.md「会被 tint 的元素必须画成无彩色」这条规则的自动化落点，取代人工审查
// （`drafts/09-skinning.md` §4 明确点名要把这条从人工审查升级成自动化测试）。

const COLOUR_ATTR_RE = /\b(?:fill|stroke|stop-color)="([^"]*)"/g

const KEYWORDS_WITHOUT_HUE = new Set(['none', 'transparent', 'currentcolor', 'context-fill', 'context-stroke'])

export interface ColourAuditResult {
  ok: boolean
  /** 每个不合格颜色值 + 出现次数，ok 为 true 时恒为空数组。 */
  offenders: Array<{ value: string; count: number }>
}

/** 扫描并返回结果（不抛错），供想自行组织断言消息的调用方使用。 */
export function auditAchromatic(svg: string): ColourAuditResult {
  const seen = new Map<string, number>()
  for (const match of svg.matchAll(COLOUR_ATTR_RE)) {
    const value = match[1]
    if (value.startsWith('url(')) continue // 渐变引用，颜色信息在 <stop> 里，由同一次扫描单独命中
    if (!isAchromatic(value)) seen.set(value, (seen.get(value) ?? 0) + 1)
  }
  return { ok: seen.size === 0, offenders: [...seen.entries()].map(([value, count]) => ({ value, count })) }
}

/** 抛错版本：不合格直接 throw，测试里用它可以省掉一次额外的 `assert.ok`。 */
export function assertAchromatic(svg: string, label: string): void {
  const result = auditAchromatic(svg)
  if (!result.ok) {
    const list = result.offenders.map((o) => `${o.value} × ${o.count}`).join(', ')
    throw new Error(`${label} has non-achromatic fill/stroke/stop-color: ${list}`)
  }
}

function isAchromatic(value: string): boolean {
  const v = value.trim().toLowerCase()
  if (v.length === 0) return true
  if (KEYWORDS_WITHOUT_HUE.has(v)) return true

  const hsl = /^hsla?\(\s*[\d.]+\s*,?\s*([\d.]+)%\s*,?\s*[\d.]+%/.exec(v)
  if (hsl) return Number.parseFloat(hsl[1]) === 0

  const hex6 = /^#([0-9a-f]{6})$/.exec(v)
  if (hex6) {
    const r = hex6[1].slice(0, 2)
    const g = hex6[1].slice(2, 4)
    const b = hex6[1].slice(4, 6)
    return r === g && g === b
  }
  const hex3 = /^#([0-9a-f]{3})$/.exec(v)
  if (hex3) {
    const [r, g, b] = hex3[1]
    return r === g && g === b
  }

  const rgb = /^rgba?\(\s*([\d.]+)\s*,?\s*([\d.]+)\s*,?\s*([\d.]+)/.exec(v)
  if (rgb) {
    const [, r, g, b] = rgb
    return r === g && g === b
  }

  if (v === 'white' || v === 'black') return true
  const grayNamed = /^gr[ae]y$/.exec(v)
  if (grayNamed) return true

  // 未识别的语法（不应该出现——本皮肤只用上面几种写法）当作不合格处理，逼这里显式扩展，
  // 而不是静默放行一个没审计过的颜色写法。
  return false
}
