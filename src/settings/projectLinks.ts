// 本项目对外的规范地址与官方部署域名，全站只在这里写（#153）。`src/` 里的本站域名只允许出现在本文件与它的单测里。
//
// 地址逐字取自 `LICENSE` 第 2 节的归属块（含 `https://` 与尾斜杠的有无）：界面上的可见文字与 `href` 都直接用这些常量，不改写、不缩短。
// 86 号票的设置页两个外链（「了解 su!webo」「报告问题」）也读这里。#153 起它们不再有任何隐藏开关：任何构建、任何部署都显示。

/** su!webo 官网（LICENSE「Project Official Website」）。 */
export const SITE_URL = 'https://suwebo.anti-entropy.link/'

/** su!webo 源码仓（LICENSE「Project Repository」）。设置页「了解 su!webo」的去处。 */
export const PROJECT_URL = 'https://github.com/LingXuanYin/suwebo'

/** 「报告问题」的去处：本项目仓库的 issue 列表（#76）。 */
export const ISSUES_URL = 'https://github.com/LingXuanYin/suwebo/issues'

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
  'suwebo.anti-entropy.link',
  'lingxuanyin.github.io',
  'suwebo-preview.anti-entropy.link',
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
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return host !== '' && OFFICIAL_HOSTS.includes(host)
}
