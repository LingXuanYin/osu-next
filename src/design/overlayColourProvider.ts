/**
 * 非游玩四屏（主菜单 / 选歌 / 结算 / 设置）的色彩推导机制。
 *
 * 照搬官方 `osu.Game/Overlays/OverlayColourProvider.cs` 的「一个色相 → 25 个具名 HSL 色槽」
 * 推导公式：每个色槽固定一组 (saturation, lightness)，色相（hue，0-360 度）是调用方唯一可变的
 * 自由变量，换屏即换 hue，色槽的 s/l 结构永远不变（"逐屏换相"）。
 *
 * 参照：`git show pinned-b11b274d:osu.Game/Overlays/OverlayColourProvider.cs`
 * （官方私有方法 `getColour(saturation, lightness) => Colour4.FromHSL(Hue / 360f, saturation, lightness)`）。
 * 这段公式与 25 个色槽的 s/l 取值逐字出现在 `osu.Game/*.cs` 里，按 CLAUDE.md 与
 * `.scratch/rebuild/issues/24-builtin-look-and-token-source.md` 的版权判据可抄；
 * 四个屏幕各自的**色相值**是本文件自选，不取官方 `OverlayColourScheme` 的任何一个锚点
 * （0/45/90/125/160/200/255/320/333，见同一票 · 答案一）。
 *
 * 单测见同目录 `overlayColourProvider.test.ts`：给定色相，25 个色槽必须精确匹配预先算出的
 * 定值，防止实现阶段悄悄改动推导公式本身（改具体 hue 值不受影响，那是设计决定不是机制）。
 */

/** 25 个具名色槽，顺序与命名对齐官方源码（首字母小写、去掉数字前缀括号）。 */
export const OVERLAY_COLOUR_SLOTS = [
  'colour0',
  'colour1',
  'colour2',
  'colour3',
  'colour4',
  'highlight1',
  'content1',
  'content2',
  'light1',
  'light2',
  'light3',
  'light4',
  'dark1',
  'dark2',
  'dark3',
  'dark4',
  'dark5',
  'dark6',
  'foreground1',
  'background1',
  'background2',
  'background3',
  'background4',
  'background5',
  'background6',
] as const;

export type OverlayColourSlot = (typeof OVERLAY_COLOUR_SLOTS)[number];

/**
 * 每个色槽固定的 (saturation, lightness)，逐字对应官方源码里对 `getColour(saturation, lightness)`
 * 的调用参数。两个值都在 [0, 1] 范围内（官方用的是 float 0..1，不是百分比）。
 */
const SLOT_SATURATION_LIGHTNESS: Record<OverlayColourSlot, readonly [saturation: number, lightness: number]> = {
  colour0: [1, 0.8],
  colour1: [1, 0.7],
  colour2: [0.8, 0.6],
  colour3: [0.6, 0.5],
  colour4: [0.4, 0.3],
  highlight1: [1, 0.7],
  content1: [0.4, 1],
  content2: [0.4, 0.9],
  light1: [0.4, 0.8],
  light2: [0.4, 0.75],
  light3: [0.4, 0.7],
  light4: [0.4, 0.5],
  dark1: [0.2, 0.35],
  dark2: [0.2, 0.3],
  dark3: [0.2, 0.25],
  dark4: [0.2, 0.2],
  dark5: [0.2, 0.15],
  dark6: [0.2, 0.1],
  foreground1: [0.1, 0.6],
  background1: [0.1, 0.4],
  background2: [0.1, 0.3],
  background3: [0.1, 0.25],
  background4: [0.1, 0.2],
  background5: [0.1, 0.15],
  background6: [0.1, 0.1],
};

export interface RgbColour {
  r: number;
  g: number;
  b: number;
}

/** t 归一化到 [0,1) 后按经典 HSL 六段分段函数取一个通道的值。 */
function hueToChannel(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

/**
 * 标准 HSL→RGB 换算：`hue360` 是 0-360 度（会先归一化到 [0,1)），`saturation`/`lightness` 在 [0,1]。
 * 这是 CSS Color 4 `hsl()` 与图形库里通用的经典算法（Smith, 1978 的分段公式）。
 * 官方 `Colour4.FromHSL`（`pinned-framework-2026.629.0` 的 `osu.Framework/Graphics/Colour4.cs:457-505`）是色度 c / x / m 的分段式，
 * 与这里的 p / q 分段式是同一个 HSL→RGB 变换的两种写法。51 R3 把官方那一份按 float 运算抄出来，对 27720 组输入
 * （色相 0–359 度、饱和度 7 档、明度 11 档）取整到 0–255 比较：最大差 1（官方是 float、这里是 double，落在 .5 边界上的通道差 1），没有更大的差；
 * 单测锁定的是"这个实现不漂移"，不是"与官方输出比特级相同"。
 * 输出通道为 0-255 的整数（四舍五入），与 `rgbToHex` 配对使用。
 */
export function hslToRgb(hue360: number, saturation: number, lightness: number): RgbColour {
  const h = (((hue360 % 360) + 360) % 360) / 360;

  if (saturation === 0) {
    const v = Math.round(lightness * 255);
    return { r: v, g: v, b: v };
  }

  const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;

  return {
    r: Math.round(hueToChannel(p, q, h + 1 / 3) * 255),
    g: Math.round(hueToChannel(p, q, h) * 255),
    b: Math.round(hueToChannel(p, q, h - 1 / 3) * 255),
  };
}

export function rgbToHex({ r, g, b }: RgbColour): string {
  const c = (v: number) => v.toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * 对齐 `OverlayColourProvider` 的公开属性表：给定一个色相，派生出全部 25 个具名色槽。
 */
export function deriveOverlayColours(hueDegrees: number): Record<OverlayColourSlot, RgbColour> {
  const result = {} as Record<OverlayColourSlot, RgbColour>;
  for (const slot of OVERLAY_COLOUR_SLOTS) {
    const [s, l] = SLOT_SATURATION_LIGHTNESS[slot];
    result[slot] = hslToRgb(hueDegrees, s, l);
  }
  return result;
}

/** 派生单个色槽并直接给出 hex——CSS 自定义属性之外，供需要数值色值的消费方（如 Pixi）使用。 */
export function overlayColourHex(hueDegrees: number, slot: OverlayColourSlot): string {
  const [s, l] = SLOT_SATURATION_LIGHTNESS[slot];
  return rgbToHex(hslToRgb(hueDegrees, s, l));
}

/**
 * 非游玩四屏各自的色相（自选，见 `.scratch/rebuild/issues/24-builtin-look-and-token-source.md`
 * · 答案一「保留逐屏换相结构，色相值自选」）。
 *
 * 数值特意避开官方 `OverlayColourScheme` 的 9 个锚点角度
 * （Red 0 / Orange 45 / Lime 90 / Green 125 / Aquamarine 160 / Blue 200 / Purple 255 / Plum 320 / Pink 333）：
 * 结构（机制）抄，色相（具体设计取值）不抄。
 *
 * 未核实：主菜单是否真的走这套推导（`docs`/draft 记录官方主菜单全树零个
 * `OverlayColourProvider` 构造，见 15 号草案第五节缺口 3）。团队 lead 在本票任务描述里
 * 明确把主菜单列入"非游玩四屏"，这里按该口径提供 `mainMenu` 一项；后续若澄清主菜单不走
 * 这套机制，删掉这一个字段即可，不影响其余三屏。
 */
export const SCREEN_HUES = {
  mainMenu: 268,
  songSelect: 176,
  results: 245,
  settings: 222,
} as const;

export type ScreenName = keyof typeof SCREEN_HUES;
