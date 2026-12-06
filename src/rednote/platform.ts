// 小红书（rednote）小工具版的平台开关。
//
// 小工具是离线 H5 容器：页面不能联网、不能用 IndexedDB / Worker / blob 媒体、文件选择器只能选图片与视频。
// 这个分支（`rednote`）在同一份游戏代码上加一个 `vite build --mode rednote` 构建，凡是容器里用不了的入口都以 `IS_REDNOTE` 隐藏或换实现。
// 编译期常量：rednote 构建里为 true，其余构建为 false（死代码会被剥掉）；Node 单测里全局不存在，按 false。
export const IS_REDNOTE: boolean = typeof __OW_REDNOTE__ !== 'undefined' && __OW_REDNOTE__

/** 容器注入的 `window.xhs.miniTool`（不存在时为 null：普通浏览器、低版本客户端）。只用到本地缓存几个方法。 */
export interface XhsMiniTool {
  setStorage?(options: { key: string; data: string }): Promise<{ errMsg?: string }>
  getStorage?(options: { key: string }): Promise<{ data: string | null }>
  removeStorage?(options: { key: string }): Promise<unknown>
}

export function xhsMiniTool(): XhsMiniTool | null {
  const xhs = (globalThis as { xhs?: { miniTool?: XhsMiniTool } }).xhs
  return xhs?.miniTool ?? null
}
