// Discord Activity（`channel/discord`）：Discord 客户端把本站嵌进 `<应用 ID>.discordsays.com` 的 iframe。
// 开发者后台的 URL Mappings 把根路径 `/` 映射到正式站，所以这里跑的就是正式站的构建，只在这个主机名上多做三件事：
//   1. 把对第三方的请求（谱面镜像、官方封面与试听）改写成 Discord 代理路径（沙箱 CSP 只放行 discordsays.com）；
//   2. 与 Discord 客户端握手（`ready()`）；
//   3. 站外链接（主菜单归属链接、漫游上游引用等）经 `openExternalLink` 由 Discord 打开，iframe 里直接跳转会被拦。
// 其余主机名上这个模块不加载（`main.ts` 动态导入），SDK 不进主包。
export const DISCORD_APP_ID = '1579019115509715057'

/** 当前页面是否跑在本应用的 Discord Activity 里。 */
export function isDiscordActivity(hostname: string = location.hostname): boolean {
  return hostname.toLowerCase().replace(/\.$/, '') === `${DISCORD_APP_ID}.discordsays.com`
}

/** 与开发者后台的 URL Mappings 一一对应（`/` → 正式站不用改写）。 */
export const DISCORD_URL_MAPPINGS: readonly { prefix: string; target: string }[] = [
  { prefix: '/_mirror/mino', target: 'catboy.best' },
  { prefix: '/_mirror/direct', target: 'osu.direct' },
  { prefix: '/_mirror/sayo', target: 'api.sayobot.cn' },
  { prefix: '/_mirror/sayo-dl', target: 'dl.sayobot.cn' },
  { prefix: '/_ppy/assets', target: 'assets.ppy.sh' },
  { prefix: '/_ppy/preview', target: 'b.ppy.sh' },
]

function externalUrl(raw: string): string | null {
  try {
    const url = new URL(raw, location.href)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== location.origin ? url.href : null
  } catch {
    return null
  }
}

/** 挂载之前调用：改写请求要赶在第一个请求之前，握手不挡挂载。 */
export async function startDiscordActivity(): Promise<void> {
  const { DiscordSDK, patchUrlMappings } = await import('@discord/embedded-app-sdk')
  patchUrlMappings([...DISCORD_URL_MAPPINGS])
  const sdk = new DiscordSDK(DISCORD_APP_ID)
  const open = (url: string): void => {
    sdk.commands.openExternalLink({ url }).catch((err: unknown) => console.error('[discord] openExternalLink failed:', url, err))
  }
  document.addEventListener(
    'click',
    (ev) => {
      const anchor = ev.target instanceof Element ? ev.target.closest('a[href]') : null
      const url = anchor instanceof HTMLAnchorElement ? externalUrl(anchor.href) : null
      if (!url) return
      ev.preventDefault()
      ev.stopPropagation()
      open(url)
    },
    { capture: true },
  )
  const windowOpen = window.open.bind(window)
  window.open = (target?: string | URL, ...rest) => {
    const url = target === undefined ? null : externalUrl(`${target}`)
    if (!url) return windowOpen(target, ...rest)
    open(url)
    return null
  }
  sdk.ready().catch((err: unknown) => console.error('[discord] ready() failed:', err))
}
