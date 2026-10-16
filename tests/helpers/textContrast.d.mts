// tests/helpers/textContrast.mjs 的类型声明（43e 号票，DEBTS D63）。算法、每一步「不猜、报 error」的约定，
// 以及页面内执行的要求见同名 .mjs 头注释；这里只把返回值的形状写清楚，不改变仪器的任何行为。
//
// 形状按 measureTextContrast 真实构造的对象来写，而不是 JSDoc 里宽松的 Record：gradient 的字段与数值形状
// 与 .mjs 里的 `info` 逐一对应；错误路径只回 `selector` 与 `error`，其余读数字段都缺席，所以全部可选。

/** 0–255 的 rgb 三元组，`to255` 取两位小数。 */
export type TextContrastRgb = number[];

/** 渐变层的一个色标（`gradient.stops` 的一项）。`p` 是 0–1 的位置，缺省的百分比已按 CSS 规则补齐。 */
export interface TextContrastGradientStop {
  rgb: TextContrastRgb;
  a: number;
  p: number;
  L: number;
}

/** 单层 `linear-gradient` 的读数。 */
export interface TextContrastGradient {
  angle: number;
  box: { W: number; H: number };
  L: number;
  tMin: number;
  tMax: number;
  stops: TextContrastGradientStop[];
  css: string;
}

/** 合成链上的一层：颜色层带 `rgb` 与 `a`；渐变层只标 `kind`。 */
export interface TextContrastLayer {
  el: string;
  kind: 'color' | 'gradient';
  rgb?: TextContrastRgb;
  a?: number;
}

export interface TextContrastReading {
  selector: string;
  /** 仪器量不了时的原因；此时下面所有读数字段都缺席。 */
  error?: string;
  ratio?: number;
  formula?: string;
  text?: { css: string; rgb: TextContrastRgb; L: number };
  worst?: { rgb: TextContrastRgb; L: number; t: number | null };
  textRect?: { x: number; y: number; w: number; h: number };
  layers?: TextContrastLayer[];
  /** 合成链上没有渐变层时为 null。 */
  gradient?: TextContrastGradient | null;
}

/** 43o：校准用——给 `probe`（页面坐标的一个点）时不量文字，只把 `selector` 那条祖先链在该点的合成背景色放进 `worst.rgb`。 */
export interface TextContrastProbeArg {
  selector: string;
  probe?: { x: number; y: number };
}

/** 在页面里执行（`page.evaluate(measureTextContrast, selector)`），所以实现必须自包含。 */
export declare function measureTextContrast(arg: string | TextContrastProbeArg): TextContrastReading;
