// 18b：taiko 命中特效的测试钩子 `window.__owTaikoEffects()`（结构仿 `shared/failDropHook.ts`）。
//
// 纪律：只读、零产品调用点（产品里除安装 / 卸载外没有任何读取方：渲染器构造函数调 `installTaikoEffectsHook`，`dispose()` 调它返回的卸载函数，成对）。
// 读数里的 alpha、缩放、位置、层名都是从真实 Pixi 对象上读回来的，不是公式的副本；spec 把它们和官方公式（手算写死的期望）逐项对。
// 不 import pixi：读数是纯数据。

export interface TaikoEffectsHitReading {
  /** 物件序号（`TaikoRuleset.objectStates` 的 `index`）；飞出的小音符是 `鼓卷序号:tick 序号` 拼成的字符串键，见 `key`。 */
  readonly key: string
  readonly time: number
  /** 容器所在的层名（`taiko-objects` 或代理层 `taiko-proxy`、飞出层 `taiko-flying`）。 */
  readonly layer: string | null
  /** 音符精灵的 alpha（命中变换乘 HD 淡出）。 */
  readonly alpha: number
  /** 容器缩放（命中变换：`ScaleTo(0.8, 2·length, OutQuad)`；失败掉落乘在上面，所以不失败时读到的就是命中变换）。 */
  readonly scale: number
  /** 容器相对轨道中线的竖直偏移，单位是播放场高的 1/200（负值向上）；失败掉落会再下移，读数时不要同时失败。 */
  readonly offsetUnits: number
  /** Argon 白闪层的 alpha（kiai 拍闪或命中白闪，已乘音符自身的 alpha）；旧版皮肤不画时为 0。 */
  readonly flashAlpha: number
  /** 39j：旧版音符圈的 kiai 闪（底层加色副本）的 alpha，已乘音符自身的 alpha；内置皮肤没有这一层为 null。 */
  readonly legacyKiaiAlpha: number | null
  /** 音符底色精灵的世界包围盒宽（px）：大音符比普通音符大。 */
  readonly widthPx: number
  /** 判定时刻（谱面毫秒）；未判定为 null。 */
  readonly judgedAtMs: number | null
  readonly hitType: 'centre' | 'rim'
  /** 音符精灵的真实染色（`Sprite.tint`）：导入皮肤的旧贴图是 DON / KAT 的染色；内置 Argon 贴图烘好了颜色，是 0xffffff。 */
  readonly tint: number
  /** 音符精灵实际拿着的贴图（按贴图对象的身份认，不是绘制时存下的参数）：内置 Argon 的 don / kat 贴图，或 `other`（导入皮肤的旧贴图）。 */
  readonly texture: 'taiko-argon-don' | 'taiko-argon-kat' | 'other'
  readonly isStrong: boolean
}

export interface TaikoEffectsExplosionReading {
  readonly index: number
  readonly result: 'great' | 'ok' | 'miss'
  readonly hitType: 'centre' | 'rim'
  /** `argon`（内置）或 `legacy`（导入皮肤的 `taiko-hit*` 图）。 */
  readonly style: 'argon' | 'legacy'
  /** 容器当前 alpha。 */
  readonly alpha: number
  /** 外环缩放（大音符第二击放大到 STRONG_SCALE）；旧版为 1。 */
  readonly outerScale: number
  /** 容器缩放（旧版爆炸有 0.6→1.1→0.9→1 的缩放；Argon 恒 1）。 */
  readonly containerScale: number
  /** 外环（旧版为精灵）的世界包围盒宽（px）。 */
  readonly diameterPx: number
  /** 旧版：当前显示的是强击图（`k`）；Argon 为 false。 */
  readonly showsStrongSprite: boolean
  /** 48e：普通图当前显示的是第几帧（0 起，读精灵上真实的贴图在帧表里的位置）；单张与 Argon 为 0。 */
  readonly frameIndex: number
  /** 48e：强击图当前的帧序号；没有强击图（含 Argon）为 null。 */
  readonly strongFrameIndex: number | null
  /** 容器所在的层名。 */
  readonly layer: string | null
  /** 判定时刻（谱面毫秒）。 */
  readonly judgedAtMs: number
}

export interface TaikoEffectsBarLineReading {
  readonly index: number
  readonly time: number
  readonly major: boolean
  /** 容器的 x（px，画布坐标）。 */
  readonly x: number
  /** 容器 alpha（`FadeOutFromOne(150)`）。 */
  readonly alpha: number
  /** 主线 alpha（大节 1、小节 0.5；旧版为精灵 alpha 1）。 */
  readonly lineAlpha: number
  /** 上下锚的 alpha（大节 0.3、小节 0；旧版无锚为 0）。 */
  readonly anchorAlpha: number
  /** 主线的世界包围盒宽、高（px）。 */
  readonly widthPx: number
  readonly heightPx: number
  readonly style: 'argon' | 'legacy'
  readonly layer: string | null
}

export interface TaikoEffectsDrumRollReading {
  readonly index: number
  /** 主体（胶囊或旧版主体）当前的 tint（0xRRGGBB）。 */
  readonly colour: number
  /** 头圆当前的 tint（导入皮肤才有头圆，否则为 null）。 */
  readonly headColour: number | null
  /** 39j：旧版头圆的 kiai 闪（底层加色副本）的 alpha；没有头圆为 null。 */
  readonly headKiaiAlpha: number | null
  /** 容器 alpha（判定后 `FadeOut(100)`）。 */
  readonly alpha: number
  /** 48e：内置胶囊的 Argon 闪层 alpha（kiai 拍上的白闪，已乘鼓卷自身的 alpha）；画旧版主体时没有这一层，为 null。 */
  readonly flashAlpha: number | null
}

export interface TaikoEffectsSwellReading {
  readonly index: number
  readonly layer: string | null
  /** 48e：内置摇铃中心圆的 Argon 闪层 alpha（kiai 拍上的白闪，已乘摇铃自身的 alpha）；旧版摇铃没有这一层，为 null。 */
  readonly flashAlpha: number | null
}

/** 122（D-02）：一个在场的判定字（Argon）的读数；`scale` 是相对「字号 20 的原始大小」的倍数（命中 1 → 1.4；Miss 是整块 1.6 → 1），`y` 是文字中心的画布 y。 */
export interface TaikoEffectsJudgementReading {
  readonly key: string
  readonly result: 'great' | 'ok' | 'miss'
  readonly x: number
  readonly y: number
  readonly alpha: number
  readonly scale: number
  readonly rotationRad: number
  /** 环爆的环数（Great 8、Ok 4、Miss 0）与第一个环此刻的 alpha（含整组淡出，不含整块淡出）。 */
  readonly ringCount: number
  readonly ringAlpha: number | null
  readonly additive: boolean
  /** 字号 / 字距，折回官方局部单位（20 / 10）。 */
  readonly fontUnits: number
  readonly letterSpacingUnits: number
}

export interface TaikoEffectsSnapshot {
  readonly trackTimeMs: number
  readonly judgements: readonly TaikoEffectsJudgementReading[]
  /** 渲染器这一帧用的设置与倍速。 */
  readonly settings: { readonly hitAnimations: boolean; readonly rateAdjusted: boolean; readonly rate: number }
  /** 舞台的直接子层名，自下而上（层序断言用）。 */
  readonly stageOrder: readonly string[]
  readonly hits: readonly TaikoEffectsHitReading[]
  readonly flyingHits: readonly TaikoEffectsHitReading[]
  readonly explosions: readonly TaikoEffectsExplosionReading[]
  readonly barLines: readonly TaikoEffectsBarLineReading[]
  readonly drumRolls: readonly TaikoEffectsDrumRollReading[]
  readonly swells: readonly TaikoEffectsSwellReading[]
  /** 代理层的 alpha、物件层的 alpha（相等：失败时物件层的淡出对代理出去的内容同样生效）。 */
  readonly layerAlpha: { readonly objects: number; readonly proxy: number }
  /** 这一帧用来算 kiai 闪的最近一拍（非 kiai 为 null）。 */
  readonly kiaiBeat: { readonly timeMs: number; readonly beatLengthMs: number } | null
  /** 39j：导入皮肤的 kiai 光。`barGlowAlpha`：右条的 `taiko-bar-right-glow`（缺图或没有旧版右条为 null）；`glow`：`LegacyKiaiGlow`（缺 `taiko-glow` 为 null，宽与圆心取世界包围盒，像素）。
   *  47m：`glow.scaleHitMs` 是最近一次 render 算缩放时用的「kiai 中最近一次命中」时刻（没有或已过 80 ms 为 null）。它与 `widthPx`、`trackTimeMs` 出自同一次 render；
   *  `hits[].judgedAtMs` 读的是 ruleset 的实况状态（按键同步判定），可能比这次 render 新，比宽度时要用这个字段，不用 `judgedAtMs`。 */
  readonly legacyKiai: {
    readonly barGlowAlpha: number | null
    readonly glow: { readonly alpha: number; readonly tint: number; readonly widthPx: number; readonly x: number; readonly y: number; readonly scaleHitMs: number | null } | null
  }
  /** 48f：没代理的物件层的裁切矩形（画布像素，读自物件层上真实挂着的遮罩图形）；没有遮罩为 null。官方 `Masked hit objects content`：左缘 = 输入鼓区域右缘，上下 = 条带上下缘，右缘 = 播放场右缘。 */
  readonly objectsClip: TaikoEffectsClipReading | null
  /** 48f：舞台直接子层里挂着遮罩的层名（自下而上）；官方只有物件层被裁。 */
  readonly maskedLayers: readonly string[]
}

/** 48f：一个画布矩形（像素）。 */
export interface TaikoEffectsClipReading {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

type HookWindow = { __owTaikoEffects?: () => TaikoEffectsSnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测）什么也不做。 */
export function installTaikoEffectsHook(read: () => TaikoEffectsSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owTaikoEffects = read
  return () => {
    if (w.__owTaikoEffects === read) delete w.__owTaikoEffects
  }
}
