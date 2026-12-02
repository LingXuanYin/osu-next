// 86 号票：设置页「了解 su!webo」「报告问题」两个外链的构建期开关，全站只在这里判断。
// 313 号票起源码仓 `LingXuanYin/suwebo` 公开，GitHub Pages 构建也不再隐藏它们（`.env.pages` 已不设 `VITE_HIDE_PROJECT_LINKS`）；
// 开关本身保留：构建时把 `VITE_HIDE_PROJECT_LINKS=true` 写进环境，两个按钮、它们的设置搜索条目与地址字面量就一起消失。
// 判据取「只有字面量 true 才隐藏」：变量缺失、写错、写成 false 都落在「外链在」这一边，不会因为手误把外链静默藏掉。

/** `import.meta.env` 的最小形状。 */
export type ProjectLinksEnv = { readonly VITE_HIDE_PROJECT_LINKS?: string }

/** 纯函数，单测直接喂 `vite` 的 `loadEnv(mode)` 结果。`env` 缺失（不在 Vite 里跑，例如 `node --test`）视为外链启用。 */
export function resolveProjectLinksEnabled(env: ProjectLinksEnv | undefined): boolean {
  return env?.VITE_HIDE_PROJECT_LINKS !== 'true'
}

// `import.meta.env` 的类型来自 `vite/client`，单测的 tsconfig（`tsconfig.unit.json`）不带它，所以这里转一道。
// 构建期 Vite 会把 `import.meta.env` 替换成字面量对象，下面这一行在产物里是常量。
const viteEnv = (import.meta as unknown as { env?: ProjectLinksEnv }).env

/** 设置页只读这个值：两个按钮的渲染与它们在设置搜索表里的条目，都跟它走。 */
export const projectLinksEnabled: boolean = resolveProjectLinksEnabled(viteEnv)

/**
 * 两个外链的去处（官方指向 wiki 与论坛，本站一律指向本项目仓库 `LingXuanYin/suwebo`）。开关关掉时是空串。
 *
 * 判断必须**就地写成这一条表达式**，不能改成 `projectLinksEnabled ? 地址 : ''`：构建时 Vite 把 `import.meta.env` 换成字面量对象，
 * 这一条 `对象?.VITE_HIDE_PROJECT_LINKS === 'true'` 压缩器折得掉，地址字面量落在死分支里被摘掉，隐藏构建的产物里就没有它；
 * 经 `resolveProjectLinksEnabled(...)` 绕一道函数调用，压缩器折不掉，地址会原样留在产物里（实测）。
 * 两处的判据相同（只有字面量 `true` 才隐藏），单测里在没有 Vite 环境时取缺省，两个值都是「外链在」。
 */
export const PROJECT_URL: string = (import.meta as unknown as { env?: ProjectLinksEnv }).env?.VITE_HIDE_PROJECT_LINKS === 'true' ? '' : 'https://github.com/LingXuanYin/suwebo'

/** 「报告问题」的去处：本项目仓库的 issue 列表。隐藏开关与 `PROJECT_URL` 同一个就地判断（理由见上），开关关掉时是空串。 */
export const ISSUES_URL: string = (import.meta as unknown as { env?: ProjectLinksEnv }).env?.VITE_HIDE_PROJECT_LINKS === 'true' ? '' : 'https://github.com/LingXuanYin/suwebo/issues'
