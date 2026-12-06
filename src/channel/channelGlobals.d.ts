// 发布渠道的编译期开关：`vite build --mode rednote|devvit` 时为渠道名，其余构建为 'web'（见 vite.config.ts）。
// 只经 `src/channel/platform.ts` 的 `CHANNEL` 读，不直接读这个全局（Node 单测里它不存在）。
declare var __OW_CHANNEL__: string

declare module 'virtual:channel-bundled' {
  /** 内置谱面的音频（mp3）的 base64；网页版构建为空串。 */
  export const audioBase64: string
  /** 内置谱面的谱面包（不含音频的 .osz）的 base64；网页版构建为空串。 */
  export const chartsBase64: string
}
