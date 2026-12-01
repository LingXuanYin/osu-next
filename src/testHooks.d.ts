// 测试钩子的编译期开关（issue #4）。值由 vite.config.ts 的 define 决定：dev 与 `vite build --mode e2e` 为 true，
// 默认构建与 `--mode pages` 为 false。构建时它是字面量，false 分支整段剥掉，产物里不剩 `window.__ow*` 名字。
// 新加的测试钩子（安装、卸载、注入口读取）必须写在 `if (__OW_TEST_HOOKS__) { … }` 之内。
// 用 `declare var`：Node 侧（单测的 unitTestLocale.mts、playwright.config.ts）要 `globalThis.__OW_TEST_HOOKS__ = true`，`const` 做不到。
declare var __OW_TEST_HOOKS__: boolean
