# c-set3 收尾批次段报告（47e → 86）

分支 `impl/c-set3`（工作树 `<repo>\.claude\worktrees\agent-<id>`），已并入集成分支 `rebuild/lanes-2026-10-01` 的 `3fc89b98`（c-replay2 / 71），未推送。
产品代码只动了 86（`src/settings/` 三个文件 + `.env.pages` + `tools/check-pages-dist.mjs`）；47e 只动 `tests/`，产品零改动。

| 票 | 结论 | 提交 |
| --- | --- | --- |
| 47e 经设置页导入皮肤的测试改等真正的导入完成信号 | 做完 | `d8632917` |
| 86 Pages 构建里设置页「了解 osu!web」「报告问题」不渲染、搜索也搜不到 | 做完 | `33244630` |

票面 Status 行没动。两张票的 agent brief 都核过代码，没有「前提为假」的条款。

## 门禁

- `npm run check`：并入 `3fc89b98` 之后退出码 0，单测 9325 / 9325（`check-last.txt`）。
- 本机浏览器：`node tools/local/e2e.mjs c-set3 42830 --gpu --trace off tests/47e-skin-import-done-signal.spec.ts` 3 / 3（`47e-green-spec.txt`）；86 的 Pages 子路径验收 13 / 13、普通构建对照 11 / 11（`86-accept-pages.txt`、`86-accept-normal.txt`）。
  并入集成分支之后的本机复跑排在浏览器锁队尾（前面十几个槽位），见文末「并入之后的复验」。
- 远端 4090 D（`<remote-runner>`，证据 `remote-*.txt`）：
  - 86 相关设置类 9 份 spec，`78c93ecd`：126 / 126（`remote-86-final-a-settings-specs.txt`）。
  - 47e 共用 helper 的使用方 8 份 spec，`78c93ecd`：51 / 51（`remote-47e-final-b-helper-specs.txt`）。
  - 改过的、用到共用 helper 的全部 spec 分四批在 `d8632917` 上跑（`remote-47e-a` … `-d`，另加 `-x5` 25 / 25）：a 批 69 过 3 红、b 批 113 过 2 红、c 批 65 过 1 红、d 批 38 过 1 红，7 条红见下「远端红」，每一条都能在本段之前的集成分支上复现，或是单发抖动。

## 47e

问题：`settings-skin-import-label` 自 39l 起是「当前皮肤」下拉的常驻标签，打开设置页就可见。22 处 `setInputFiles` 之后等它，等于没等：导入流程（解析、判重、写库、回读、选中、套用）还在跑，测试就已经关设置页、开局或刷新了。

做法（`tests/helpers/skinImport.ts`）：
- `importSkinFileInSettings`（设置页已开）、`importSkinViaSettings`（开页 + 导入 + 关页）、`waitSkinSelectionPersisted`（刷新类用例）。
- 完成信号 = 产品 `handleSkinFileChange` 最后一步弹出的成功通知。导入开始前给页面上已有的通知卡打 `data-ow-seen`，之后新出现的 info / error 卡才算；不按文字匹配（48x 会把皮肤名写成「名字 (作者)」）；error 卡立即带着文字抛出；完成后再核对下拉 `settings-skin-select` 的 `data-value` 不是内置皮肤 id。
- 刷新类用例（39b、39c-catch）刷新前改等 `waitSkinSelectionPersisted`：存下的 `currentSkinId` 等于此刻选中且不是内置（39b 原来只看「非空」，内置 id 也非空）。
- 各 spec 的本地拷贝全部删掉：18d 18e 19b 20h 36c 39b 39c-mania 39c-catch 39d×3 39f 39h 改用共用 helper；37c、39e、43g 用设置页内导入那一半；39i 加收起后断言；helper 侧 `catch19f-page`、`fountain05c`、`skin39j` 转出共用实现，`skin39k.importOsk`、`synesthesia22l` 改调共用实现。39e 与 c-skin2 共享，只动了导入等待的几行。
- 其余走 `settings-skin-import` 的 spec（05b-skin-menu-background、28b-2、33c、39l、42、10b、10c、shell-toolbar-jukebox、`skin39c-manage`、`toast38b`）原本等的就是真信号（选中项文字、「恢复默认」可用、重命名可用、错误通知），没动。全库里已经没有任何地方还在等那个常驻标签。

先红：新 spec `tests/47e-skin-import-done-signal.spec.ts` 三条——init script 挂住 `crypto.subtle.digest`（`src/storage/sha256.ts` 的判重键在导入路径里）把导入拖在写库之前，helper 必须等放行才返回；连续导入两套，第二次不被第一次留在托盘里的成功卡提前满足；坏文件立即带产品错误文字报错且选中不变。helper 暂换回旧写法（等常驻标签）重跑：三条全红（`47e-red-oldwait.txt`）；换回新实现：3 / 3 绿（`47e-green-spec.txt`）。

## 86

问题：源码仓私有，Pages 只发构建产物到公开仓，两个按钮指向的旧仓地址对公众是 404。

做法：
- `src/settings/projectLinks.ts`：纯函数 `resolveProjectLinksEnabled(env)`（只有字面量 `'true'` 才隐藏）、常量 `projectLinksEnabled`；`.env.pages` 里 `VITE_HIDE_PROJECT_LINKS=true`（`vite build --mode pages` 读它）。
- `SettingsScreen.svelte`：两个按钮包进 `{#if projectLinksEnabled}`；`settingsSearch.ts`：`settingsItemsFor(linksEnabled)` 去掉 `learn-more`、`report-issue` 两个条目（留着的话搜「报告」会让空的快捷操作小节亮起来）。
- `PROJECT_URL` 值不变，从 `SettingsScreen` 挪到 `projectLinks.ts`，开关关掉时取空串。必须就地写成对 `import.meta.env` 的比较：经函数调用绕一道，压缩器折不掉，地址会留在 Pages 产物里（实测，`check-pages-dist` 因此红过一次，才改成现在的写法）。
- `tools/check-pages-dist.mjs`：产物 JS / CSS / HTML 里出现旧仓地址（后面不接 `-` 字母数字，不误伤公开站点仓）就不通过。

先红：`src/settings/projectLinks.test.mts`（用 vite `loadEnv('pages')` 读真实 `.env.pages`）。`projectLinks.ts` 不存在时红（`86-unit-red.txt`）；拔线即红两次：去掉 `.env.pages` 里的变量 → 「Pages mode 下不启用」红；让 `settingsItemsFor` 忽略开关 → 搜索表两条红（`86-unit-mutations.txt`）。

产物验证（`86-build-and-check-pages-dist.txt`）：`build:pages` 产物里搜不到旧仓地址、`check-pages-dist` 通过；普通 `build` 里仍有；把开关盖成 false 的 Pages 产物 `check-pages-dist` 不通过。

浏览器验收（`accept-86.mjs`，Pages 用 `tools/local/pages-shot.mjs`：子路径 `/<站点子路径>/`、真 404）：Pages 13 / 13——两个按钮不渲染、页面上没有任何指向该仓库的链接、快捷操作只剩「运行设置向导」、搜「报告 / report / 反馈 / github / 了解更多」都是空状态、搜「向导」「音量」不受影响、抽屉 testid 169 个里没有那两个、无 console error；普通构建 11 / 11——两个按钮在、地址不变、搜这些词都能找到、testid 171 个。

视觉：看了 `shots/` 里四张图（Pages / 普通 × 通用页 / 搜「报告」）。Pages 搜「报告」显示「没有匹配的设置」，普通构建显示「快捷操作 / 反馈问题」。普通构建与 dev 的渲染没有变，Pages 的变化是删掉两个按钮，所以这一段的视觉循环实际只有一轮有效查看，没有凑满三轮。`impeccable detect --json` 对 `SettingsScreen.svelte`：`[]`（`86-impeccable-SettingsScreen.json`）。

## 远端红（都不是本段造成的）

| 用例 | 读数 | 判断 |
| --- | --- | --- |
| `39d-default-skin-unaffected.spec.ts:250` | `e6280b56`（本段之前的集成分支）4 / 4 红，本段 `78c93ecd` 4 / 4 红（`remote-39d-250-*`） | 先于本段；taiko 内置外观逐像素对照，与导入等待无关 |
| `39e-skin-number-fonts.spec.ts:508` | base `882b37bb` 6 / 6 红，本段 `78c93ecd` 6 / 6 红（`remote-pair-*`） | 先于本段；c-skin2（48g）正在改这一处 |
| `36c-gameplay-framebuffer.spec.ts:239`（DPR 2 模糊 σ，最大偏差 17.7 > 12） | base 与本段都红（`remote-pair-*-36c`） | 先于本段 |
| `05c-gameplay-kiai-fountains.spec.ts:287` | base 2 / 6 红，本段 0 / 6 红 | base 上就抖 |
| `39m-osu-legacy-feedback.spec.ts:526` | `47e-d` 批里单发红；同一用例 ×6：base `e6280b56` 与本段各 6 / 6 绿（`remote-39m-*`） | 单发抖动 |
| `36c` 用例 12（`:637`，重开后 key strip 读到 0,0,0） | 在 `78c93ecd` 的 17 条整份里红过一次；同一用例 ×8：base `882b37bb` 8 / 8 绿、本段 `78c93ecd` 8 / 8 绿（`remote-36c-case12-*`） | 单发抖动，不是共用 helper 造成的；36c 整份在远端有背景抖动（别的批里 `:190`、`:458` 也各红过一次，base 上 `:239` 也红） |

36c 用例 12 因为走我新改的共用 helper，所以单独查了一遍：helper 只改了「导入完成」的等待，让它比旧写法更晚返回、更确定，不碰重开后的渲染；同一用例 ×8 在 base 与本段各 8 / 8 绿，说明不是 helper 引入的。红的那次是重开后第一次读像素（`waitForNextRenderFrame` ×2 之后）读到 key strip 位置是黑的，按现象推断是读数早于重开后那一帧的布局，未单独用诊断钩子证实。

## 旁支

- `tests/36c-gameplay-framebuffer.spec.ts:239`：DPR 2 的模糊 σ=5 用例在远端 4090 D 上稳定红（最大偏差 17.7，阈值 12），先于本段，值得单独开票看是仿真模型还是阈值。依据：`remote-pair-base-36c.txt`。
- `tests/36c-gameplay-framebuffer.spec.ts:637-695`：重开后读 key strip 前只等了两帧渲染，远端偶发读到未画出的 0,0,0（本段一次、其它整份里不出现）；若要根治，应改为等 mania 渲染器重开后第一次 `resize()` 完成的信号，而不是帧数。官方没有对应物（这是本项目的重开路径），依据是文件头注释里记的 2b 回归（`layoutCanvasSize` 初值 960×540）。
- `tests/39d-default-skin-unaffected.spec.ts:250`、`tests/39e-skin-number-fonts.spec.ts:508` 远端稳定红、先于本段；前者没有看到已登记的票，后者归 c-skin2。依据：`remote-39d-250-base-a0cdb85c.txt`、`remote-pair-base-39e508-05c287.txt`。
- `tests/helpers/toast38b.ts:139`：导入后等的是通知卡里含 `「皮肤名」`，我没动它（它等的是真信号）；但 48x 把通知文字改成「名字 (作者)」时它要同步改。我的共用 helper 不按文字匹配，不受影响。
- 37c、39e、43g 各保留一个很薄的本地包装（它们还要同时切设置页的其它状态），导入那一步已经统一走共用 helper；没有再往里合并。

## 并入之后的复验

集成分支从 `882b37bb` 走到 `3fc89b98`（c-replay2 / 71：`src/app.css`、`design/_tokens.css`、`WatchControls.svelte`、`LoaderSettingsGroup.svelte`、`16e`），与本段文件零重叠，合并无冲突。并入后重跑 `npm run check`：退出码 0，9325 / 9325。远端在并入后的合并提交 `74472657` 上复验 47e 新 spec、36c 用例 12、18e-taiko-object-size、34c、39b：33 / 33（`remote-merged-74472657.txt`）。
本机浏览器的并入后复跑（47e spec、36c:637、18e、34c）排在浏览器锁队尾（前面还有十个槽位，排了 22 轮、约 20 分钟仍未轮到），交付前我把它停了，没有本机读数；并入后的浏览器读数只有上面的远端 33 / 33。并入前本机 47e 3 / 3、Pages 13 / 13、普通 11 / 11 的读数见上。

## 证据清单（本目录 `c-set3/`）

- 47e：`47e-red-oldwait.txt`、`47e-green-spec.txt`
- 86：`86-unit-red.txt`、`86-unit-mutations.txt`、`86-build-and-check-pages-dist.txt`、`86-accept-pages.txt`、`86-accept-normal.txt`、`accept-86.mjs`、`86-impeccable-SettingsScreen.json`、`shots/`（四张 PNG + 两份 `*-result.json`）
- 门禁：`check-last.txt`
- 远端各批：`remote-*.txt`（去掉了构建体积表和色码）
