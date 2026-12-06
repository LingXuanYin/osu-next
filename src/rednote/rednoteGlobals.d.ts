// 小红书（rednote）小工具构建的编译期开关：`vite build --mode rednote` 时为 true，其余构建为 false（见 vite.config.ts）。
// 只经 `src/rednote/platform.ts` 的 `IS_REDNOTE` 读，不直接读这个全局（Node 单测里它不存在）。
declare var __OW_REDNOTE__: boolean

declare module 'virtual:rednote-bundled' {
  /** 内置谱面的音频（mp3）的 base64；非 rednote 构建为空串。 */
  export const audioBase64: string
  /** 内置谱面的谱面包（不含音频的 .osz）的 base64；非 rednote 构建为空串。 */
  export const chartsBase64: string
}
