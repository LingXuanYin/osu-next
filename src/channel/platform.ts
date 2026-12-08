// 发布渠道与各渠道的能力表（`channels/integration` 与各渠道分支共用）。
//
// 网页版（`web`）之外，每个渠道是同一份游戏代码的一个 `vite build --mode <渠道>` 构建。渠道不是「降级档位」：
// 每个渠道按宿主的真实能力单独填一行能力表，只关掉宿主真正拦掉的东西。
// 发布原则（Iris 2026-12-06）：尽可能原样发布，只做让原版跑起来的最小适配；没有她明确要求，不加任何平台专属功能（排行榜、平台账号玩法等）。
//   - `rednote`：小红书小工具。离线 H5 容器：不能联网、不能用 IndexedDB / Worker / blob 媒体，文件选择器只能选图片与视频。
//   - `devvit`：Reddit Devvit Web。帖子里的 iframe：客户端只能请求自己的域（第三方请求经 Devvit 服务端代理，见
//     `channels/reddit-devvit`），不能 eval；IndexedDB、Worker、文件选择照常；小库另存 Redis，跨应用版本不丢。
// 编译期常量：构建时替换成字面量，用不到的分支会被剥掉；Node 单测里全局不存在，按 `web`。
export type Channel = 'web' | 'rednote' | 'devvit'

export const CHANNEL: Channel = typeof __OW_CHANNEL__ !== 'undefined' ? (__OW_CHANNEL__ as Channel) : 'web'

export interface ChannelCaps {
  /** 谱面列表（镜像站搜索与下载）。 */
  beatmapListing: boolean
  /** 客户端不能请求第三方域：镜像搜索、下载、封面、试听都改走本应用服务端的 `/api/proxy`（`channelUrl`）。 */
  serverProxy: boolean
  /** 漫游：要官方 API 与登录，跟账号走。 */
  roam: boolean
  /** osu! 账号登录：要本站的 OAuth 中转（`worker/`）。 */
  account: boolean
  /** 让玩家选本地文件导入 `.osz` / 皮肤。 */
  filePicker: boolean
  /** IndexedDB 可用：谱面库、回放、皮肤落盘。不可用时全部只在内存里。 */
  indexedDb: boolean
  /** 小库（设置、成绩、收藏等，名单见 `hostKvStore.ts`）存到宿主存储；null 时照常存 IndexedDB。 */
  hostStorage: 'xhs' | 'devvit' | null
  /** 启动时导入一首内置谱面（`bundledBeatmap.ts`）。 */
  bundledBeatmap: boolean
  /** 点唱机用 `<audio>` 播 blob URL；false 时改用 Web Audio（`webAudioJukeboxHost.ts`）。 */
  blobMedia: boolean
  /** 首次运行向导。 */
  firstRunWizard: boolean
  /** 注册 PWA 的 service worker（`public/sw.js`，#159）。渠道包要么不带 sw.js、CSP 也不放行 Worker（小红书），
   *  要么页面由宿主平台托管、缓存归平台管（Devvit：每个应用版本换一个 webview 源），都不注册。 */
  serviceWorker: boolean
}

const CAPS: Record<Channel, ChannelCaps> = {
  web: {
    beatmapListing: true,
    serverProxy: false,
    roam: true,
    account: true,
    filePicker: true,
    indexedDb: true,
    hostStorage: null,
    bundledBeatmap: false,
    blobMedia: true,
    serviceWorker: true,
    firstRunWizard: true,
  },
  rednote: {
    beatmapListing: false,
    serverProxy: false,
    roam: false,
    account: false,
    filePicker: false,
    indexedDb: false,
    hostStorage: 'xhs',
    bundledBeatmap: true,
    blobMedia: false,
    serviceWorker: false,
    firstRunWizard: false,
  },
  devvit: {
    beatmapListing: true,
    serverProxy: true,
    roam: false,
    account: false,
    filePicker: true,
    indexedDb: true,
    hostStorage: 'devvit',
    bundledBeatmap: true,
    // CSP 是否放行 blob: 媒体没有文档；Web Audio 播放不受影响，先用它。
    blobMedia: false,
    // 向导里有登录与在线导入的步骤，在 Devvit 里没验过，先不弹。
    serviceWorker: false,
    firstRunWizard: false,
  },
}

export const CHANNEL_CAPS: ChannelCaps = CAPS[CHANNEL]

/** 第三方地址（镜像 API、下载、官方封面与试听）在当前渠道里该请求的地址：要服务端代理的渠道改写成 `/api/proxy?u=…`，其余原样。 */
export function channelUrl(url: string): string {
  return CHANNEL_CAPS.serverProxy ? `/api/proxy?u=${encodeURIComponent(url)}` : url
}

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

function localStorageHost(): HostStorage | null {
  const storage = (globalThis as { localStorage?: Storage }).localStorage
  if (!storage) return null
  return {
    get: async (key) => storage.getItem(key),
    set: async (key, data) => storage.setItem(key, data),
  }
}

/**
 * Devvit：存进应用服务端的 Redis（`/api/kv/<key>`，按 Reddit 用户分），跨应用版本保留。
 * 服务端不可用或玩家没登录 Reddit（401）时退回 localStorage（应用更新后会清空）。
 */
function devvitHost(): HostStorage {
  const local = localStorageHost()
  const url = (key: string): string => `/api/kv/${encodeURIComponent(key)}`
  return {
    async get(key) {
      try {
        const res = await fetch(url(key))
        if (res.ok) return ((await res.json()) as { data: string | null }).data
      } catch {
        // 落到下面的 localStorage
      }
      return (await local?.get(key)) ?? null
    },
    async set(key, data) {
      await local?.set(key, data)
      try {
        await fetch(url(key), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) })
      } catch {
        // 本地那份已经写了
      }
    },
  }
}

export function hostStorage(): HostStorage | null {
  if (CHANNEL_CAPS.hostStorage === 'xhs') {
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
  if (CHANNEL_CAPS.hostStorage === 'devvit') return devvitHost()
  return null
}
