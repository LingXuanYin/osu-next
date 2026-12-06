// 发布渠道开关（`channels/integration` 与各渠道分支共用）。
//
// 网页版（`web`）之外，每个渠道是同一份游戏代码的一个 `vite build --mode <渠道>` 构建：
//   - `rednote`：小红书小工具。离线 H5 容器，不能联网、不能用 IndexedDB / Worker / blob 媒体，文件选择器只能选图片与视频。
//   - `devvit`：Reddit Devvit Web。帖子里的 iframe，客户端只能请求自己的域（CSP），localStorage 在应用更新后清空。
// 两者都按「离线渠道」处理：内置一首谱面、隐藏要联网的入口（谱面列表、漫游、osu! 账号）、存储换成内存 + 宿主存储。
// 编译期常量：构建时替换成字面量，用不到的分支会被剥掉；Node 单测里全局不存在，按 `web`。
export type Channel = 'web' | 'rednote' | 'devvit'

export const CHANNEL: Channel = typeof __OW_CHANNEL__ !== 'undefined' ? (__OW_CHANNEL__ as Channel) : 'web'

/** 不能联网的渠道构建：内置谱面、隐藏谱面列表 / 漫游 / 账号，存储走 `hostKvStore.ts`，点唱机走 Web Audio。 */
export const IS_OFFLINE_CHANNEL: boolean = CHANNEL !== 'web'

/** 能让玩家选本地文件导入 `.osz` / 皮肤（小红书的文件选择器只能选图片与视频）。 */
export const CAN_PICK_FILES: boolean = CHANNEL !== 'rednote'

/** 宿主给的字符串键值存储（只存小库的 JSON，见 `hostKvStore.ts`）。没有时为 null，只在内存里工作。 */
export interface HostStorage {
  get(key: string): Promise<string | null>
  set(key: string, data: string): Promise<void>
}

/** 小红书容器注入的 `window.xhs.miniTool`，只用到本地缓存两个方法（单个 key ≤ 1 MB、合计 ≤ 10 MB）。 */
interface XhsMiniTool {
  setStorage?(options: { key: string; data: string }): Promise<{ errMsg?: string }>
  getStorage?(options: { key: string }): Promise<{ data: string | null }>
}

export function hostStorage(): HostStorage | null {
  if (CHANNEL === 'rednote') {
    const miniTool = (globalThis as { xhs?: { miniTool?: XhsMiniTool } }).xhs?.miniTool
    if (!miniTool?.getStorage || !miniTool.setStorage) return null
    const xhs = miniTool as Required<XhsMiniTool>
    return {
      get: async (key) => (await xhs.getStorage({ key })).data,
      set: async (key, data) => {
        await xhs.setStorage({ key, data })
      },
    }
  }
  if (CHANNEL === 'devvit') {
    // Devvit 的 iframe 地址随应用版本变，localStorage 在应用更新后清空；这一版接受，跨版本保存要走服务端 Redis。
    const storage = (globalThis as { localStorage?: Storage }).localStorage
    if (!storage) return null
    return {
      get: async (key) => storage.getItem(key),
      set: async (key, data) => storage.setItem(key, data),
    }
  }
  return null
}
