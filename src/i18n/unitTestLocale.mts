// 33 段 A：单测进程的浏览器语言钉成 zh-CN（`npm run test:unit` 用 `node --import` 在每个测试进程里最先载入它）。
//
// 为什么：界面语言的缺省值是按 `navigator.languages` 探测的（`schema.ts` 的 `language`），Node 的 `navigator` 取机器的区域——
// 在 Linux 上通常是 en-US，在这台 Windows 上是 zh-SG。存量单测断言的是迁移前界面上的中文（`zh` 逐字节不变），
// 不钉住的话同一条单测在不同机器上会因语言不同而红绿不一。与 Playwright 的 `locale: 'zh-CN'` 是同一条道理（`playwright.config.ts`）。
//
// 单独跑某个单测时也带上它：`node --import ./src/i18n/unitTestLocale.mts --test <文件>`。
// 要测别的语言的用例自己 `setSetting(SETTINGS_SCHEMA.language, …)`，不靠这里。
// 不动 Intl 的默认区域：24 小时制的缺省值（`inferPrefer24HourTime`）读 Intl，不读 navigator，相关用例自己传 locale。

// 属性名不带引号写：`noBareStringKeys.test.mts` 会把引号包住的 `'language'` 当成设置键的裸字符串。
Object.defineProperties(globalThis.navigator, {
  languages: { value: Object.freeze(['zh-CN']), configurable: true },
  language: { value: 'zh-CN', configurable: true },
})

// issue #4：单测进程里没有 Vite 的 define，测试钩子的编译期开关在这里打开（类型声明见 src/testHooks.d.ts）。
globalThis.__OW_TEST_HOOKS__ = true
