// 内置默认皮肤的 `getConfig` 出厂值。
//
// **不是**对官方 `LegacySkinConfiguration` 逐键默认值的验证移植——那张真值表由 skin.ini 解析器
// （15 号票）负责定义与测试，本文件只是"完全没有用户皮肤、也没有谱面自带配置时，DefaultSkin 自己
// 认为合理的行为"，键名对齐 CLAUDE.md/`drafts/09-skinning.md` §2.1 列出的字段，值按我们自己这套
// 程序化皮肤的实际观感选取（例如 `CursorExpand`/`CursorRotate` 描述的是 Q38 已裁定要用的 lazer
// 现代光标行为，不是 legacy 光标的缩放/旋转参数）。15 号票落地后若键名或语义有出入，以那张票为准
// 改这里，不是反过来。

export const DEFAULT_SKIN_CONFIG: Readonly<Record<string, unknown>> = Object.freeze({
  // 光标：Q38 对齐 lazer 现代默认——点击放大、跟随移动方向旋转、锚点居中，拖尾不额外二次旋转。
  CursorExpand: true,
  CursorRotate: true,
  CursorCentre: true,
  CursorTrailRotate: false,

  // 转盘：音高随转速变调启用；不做「NoBlink」（允许中心圆随转速闪烁）；转盘旋转时不让 playfield 淡出
  // （我们的转盘背景本就是抽象几何图形，没有需要靠淡出掩盖的贴图接缝）。
  SpinnerFrequencyModulate: true,
  SpinnerNoBlink: false,
  SpinnerFadePlayfield: false,

  // 附加打击音（顺劈/终结/拍手）默认叠加播放，而不是替换普通打击音。
  LayeredHitSounds: true,

  // 命中圈数字画在外圈图案之上（Argon 的排列方式：数字先画，圆环/渐变叠加层级更高时会遮住数字——
  // 这里给 true 让消费方按"数字在下、overlay 在上再开洞"或反过来按需处理，具体叠放顺序由渲染层决定，
  // 本键只是把皮肤声明的意图透出去）。
  HitCircleOverlayAboveNumber: true,

  // 滑条球默认贴图不额外被连击色二次染色（本身已经是 tint 后的产物），也不做方向翻转
  // （我们的滑条球纹理是中心对称的圆形渐变，没有"朝向"这回事，翻转与否肉眼无差异）。
  AllowSliderBallTint: false,
  SliderBallFlip: false,
})
