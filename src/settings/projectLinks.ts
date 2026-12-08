// 本项目对外的规范地址与官方部署域名，全站只在这里写（#153）。`src/` 里的本站域名只允许出现在本文件与它的单测里。
//
// 地址逐字取自 `LICENSE` 第 2 节的归属块（含 `https://` 与尾斜杠的有无）：界面上的可见文字与 `href` 都直接用这些常量，不改写、不缩短。
// 86 号票的设置页两个外链（「了解 osu!next」「报告问题」）也读这里。#153 起它们不再有任何隐藏开关：任何构建、任何部署都显示。

/** osu!next 官网（LICENSE「Project Official Website」）。 */
export const SITE_URL = 'https://osu-next.anti-entropy.link/'

/** osu!next 源码仓（LICENSE「Project Repository」）。设置页「了解 osu!next」的去处。 */
export const PROJECT_URL = 'https://github.com/LingXuanYin/osu-next'

/** 「报告问题」的去处：本项目仓库的 issue 列表（#76）。 */
export const ISSUES_URL = 'https://github.com/LingXuanYin/osu-next/issues'

/** 上游 osu! 源码仓（LICENSE「Upstream osu! Repository」）。 */
export const UPSTREAM_OSU_REPO_URL = 'https://github.com/ppy/osu'

/** osu! 官网（LICENSE「Upstream osu! Official Website」）。 */
export const OSU_WEBSITE_URL = 'https://osu.ppy.sh/'

/** 漫游推荐算法的上游（LICENSE「Roam Recommendation Algorithm Upstream」，MIT）。 */
export const OSUROAM_REPO_URL = 'https://github.com/lEttEr93/OsuRoam'

/**
 * 官方部署与本机开发的主机名（`location.hostname` 的形状：IPv6 带方括号，不带端口）。
 * 不在表里的主机一律算第三方部署，主菜单会显示第三方部署提示（#153）。
 */
export const OFFICIAL_HOSTS: readonly string[] = [
  'osu-next.anti-entropy.link',
  'osu-next-preview.anti-entropy.link',
  // 旧域名：已改为 301 跳到新域名，但留在表里，跳转配置生效前后都不会被误判成第三方部署。
  'suwebo.anti-entropy.link',
  'suwebo-preview.anti-entropy.link',
  // GitHub Pages：只按主机名判（`lingxuanyin.github.io` 是本项目的 Pages 主机），不看路径，所以 base 从 `/suwebo/` 改成 `/osu-next/` 不影响判定。
  'lingxuanyin.github.io',
  // Discord Activity（`channel/discord.ts`）：本应用的 discordsays.com 主机，内容由 URL Mapping 代理自正式站。
  '1579019115509715057.discordsays.com',
  'localhost',
  '127.0.0.1',
  '[::1]',
]

/**
 * 主机名是否是官方部署或本机：大小写不敏感，去掉末尾的一个 `.`（FQDN 写法），其余精确匹配。
 * 白名单域名的子域、带前后缀的相似域名都不算；空串（`file://` 打开时的 `location.hostname`）不算。
 */
export function isOfficialHost(hostname: string): boolean {
  const host = normalizeHost(hostname)
  return host !== '' && OFFICIAL_HOSTS.includes(host)
}

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '')
}

/**
 * 托管在共享域名上的官方部署：同一主机上还有别人的作品，所以主机名加路径前缀（作品空间的 id）才算。
 * Cohub 与 Neta Studio 的作品都发在 `works.cohub.live`。
 */
export const OFFICIAL_HOSTED_PATHS: readonly { readonly host: string; readonly pathPrefix: string }[] = [
  { host: 'works.cohub.live', pathPrefix: '/w/a482a836-67cc-4139-ac0b-c2affbd3d3f0/suwebo/' }, // Cohub
  { host: 'works.cohub.live', pathPrefix: '/w/4fc21a42-07f8-4ebf-b472-7707fd21929f/suwebo/' }, // Neta Studio
]

/**
 * 嵌在官方页面 iframe 里的部署：itch.io 把 HTML 游戏放在 `*.itch.zone` 的 iframe 里，这个域名所有人共用，
 * 所以只看主机名不够，要看嵌入它的页面是不是官方页面（`document.referrer` 的源，或 Chromium 的 `location.ancestorOrigins`）。
 */
export const OFFICIAL_EMBEDDERS: readonly { readonly hostSuffix: string; readonly embedderOrigin: string }[] = [
  { hostSuffix: '.itch.zone', embedderOrigin: 'https://deltasalem.itch.io' },
]

/** 判定部署是否官方要读的页面信息（`currentDeployment()` 取自 `location` 与 `document`，单测直接构造）。 */
export interface DeploymentInfo {
  readonly hostname: string
  readonly pathname: string
  readonly referrer: string
  readonly ancestorOrigins: readonly string[]
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * 当前部署是否官方（或本机）：官方主机名（`isOfficialHost`）、共享主机上的官方作品路径，或被官方页面嵌入的 iframe。
 * 其余一律算第三方，主菜单显示第三方部署提示。
 */
export function isOfficialDeployment(info: DeploymentInfo): boolean {
  if (isOfficialHost(info.hostname)) return true
  const host = normalizeHost(info.hostname)
  for (const { host: h, pathPrefix } of OFFICIAL_HOSTED_PATHS) {
    if (host === h && (info.pathname.startsWith(pathPrefix) || info.pathname === pathPrefix.slice(0, -1))) return true
  }
  const embedders = [originOf(info.referrer), ...info.ancestorOrigins]
  for (const { hostSuffix, embedderOrigin } of OFFICIAL_EMBEDDERS) {
    if (host.endsWith(hostSuffix) && embedders.includes(embedderOrigin)) return true
  }
  return false
}

/** 浏览器里当前页面的 `DeploymentInfo`。 */
export function currentDeployment(): DeploymentInfo {
  const ancestors = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins
  return {
    hostname: location.hostname,
    pathname: location.pathname,
    referrer: document.referrer,
    ancestorOrigins: ancestors ? Array.from(ancestors) : [],
  }
}
