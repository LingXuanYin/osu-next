// 253 E-N4：设置页页脚要显示的游戏名与版本号（官方 `SettingsFooter.cs:50-53` 的 `game.Name` 与 `BuildDisplay(game.Version)`）。
// 版本号来自 `package.json` 的 `version`：`vite.config.ts` 在构建期把 `import.meta.env.VITE_APP_VERSION` 替换成字面量。
// 不在 Vite 里跑（`node --test`）时没有这个值，退成 `dev`（同 `projectLinks.ts` 对 `import.meta.env` 缺失的处理）。

export const APP_NAME = 'osu!next'

const viteEnv = (import.meta as unknown as { env?: { VITE_APP_VERSION?: string } }).env

/** 当前构建的版本号；构建没写进来（空串）时也退成 `dev`。 */
export const APP_VERSION: string = viteEnv?.VITE_APP_VERSION || 'dev'
