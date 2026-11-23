# c-start329：329 开局失败快速失败，335 分包加载失败提示刷新

分支 `impl/c-start329`，基于 `acd2daf6b`。交付前并入集成分支 `rebuild/lanes-2026-10-01` 的 `0d21630d4`（337 新开，只动文档，与本段文件无重叠），合并提交 `00ed52241`。代码终点 `00ed52241`；本报告与证据另起一个提交，只加 `.scratch/` 下的文件。

## 结论

- 329（已完成）：`waitForGameplayPlaying` 只认调用之后的变化。游玩屏挂上过（见过新一局的 `loading`）又消失，立即失败；调用之后新出现的错误通知，宽限 5 秒内游玩屏仍没挂上，也判失败。报错里带上屏上的通知原文。调用时屏上已有的旧通知、无关的确认框不算。重开时旧的一局停在 `restarting` 再卸载，不再被判成「出现过又消失」：16d 先红用例修复前 2/2 红，修复后绿。
- 335（已完成）：分包加载失败（Pixi 动态导入、Vite 预载 CSS、时间伸缩 worker 脚本 404 或取不到）不再显示「谱面加载失败」，改为「游戏已更新，刷新页面后继续」确认框（「刷新」「稍后」），四语言，不自动刷新。还有导入没完成时，提示里多一句（刷新会中断导入）。其他错误照旧。
- 中途发现并已修：时间伸缩 worker 脚本 404 时，屏上原来显示「谱面加载失败：时间伸缩的 worker 出错：undefined」。第一版用 `instanceof ErrorEvent` 判断，Node 单测里没有这个全局，`stretchTrack.test.mts` 挂住，`npm run check` 跟着挂住（`node --test` 默认无超时，不会失败）。已改为按 `message` 判断，先红后绿。
- 合并后的 `npm run check` 在 `00ed52241` 上退出 0。远端门禁（同一提交）：段内 32/32，回归 37/37，leader 清单 72 通过、1 跳过（既有，见「先红与门禁」）。

## leader 裁定（已执行）

- (a) 字面的「损坏的 `.osu` 在游玩装配时失败」用例不补。
- (b) 截图：`shot.mjs` 两轮加远端两轮够用，不补第三轮。
- (c) worker 404 的接线保留：`ChunkLoadError` 分流到刷新提示。

## 票面核对（brief 说法）

329：

| brief 说法 | 核对结果 |
| --- | --- |
| 元素消失后继续等满超时，报错里看不到原因 | 成立。先红的两条用例都在超时断言处失败（`expect(received).toBeLessThan(expected)`，上限 10 秒，实际等到 20 秒超时）。 |
| 诊断数字（约 200 次开局 0 失败；约 5700 份现场中 47 份等 playing 失败） | 没有在本段复核（数据不在本机），按票面引用，不作为本段依据。 |
| 工作机那两次超时的源头已经没有 | 没查，沿用票面。 |

335：

| brief 说法 | 核对结果 |
| --- | --- |
| 装配抛错 `src/screens/Gameplay.svelte:3234-3240`，回选歌页 `src/App.svelte:1518-1521`，Pixi 抛错点 `src/engine/PixiApp.ts:116` | 成立，按 `acd2daf6b` 核对，行号一致。 |
| Vite `vite:preloadError` 与 Pixi 动态导入两条路径都要接住 | 成立，但接法不同。Vite 派发 `vite:preloadError` 后，若未 `preventDefault` 就把原错误重新抛出，所以开局的错误路径接住的正是这个错误；本段没有另外订阅该事件，只在探针里核对了它确实派发。Pixi 的动态导入（`browserExt.mjs:12` 起的 `browserAll` 分包）同样走这条错误路径。 |
| Worker 脚本 404 也要核对 | 成立，且是本段新发现的一条。Chromium 下这时 `error` 事件是普通 `Event`，没有 `message`，原代码因此显示 `undefined`（探针结果见下）。其他浏览器没测。 |
| 「Pages 每次发布都会删掉上一版的文件」 | 没有核对（发布方式不在本段），按票面引用。 |
| 浏览器缓存失败的模块请求，页内重试没用 | 没有单独测，按票面采信。 |
| 官方是桌面程序，没有这个场景 | 票面已写明是本仓自加行为。代码注释里标了出处。 |
| 刷新前不能丢玩家数据；正在游玩时不要自动刷新，一律由玩家点 | 按设计成立。提示只在开局装配失败时出现，那时还没有游玩中的状态；成绩和设置已落库，刷新不影响。代码里没有自动刷新的路径，用例断言提示出现后页面保持不动，直到点按钮。 |
| 损坏的谱面仍显示原来的错误，不出现刷新提示 | 两层覆盖，但不是票面字面的「损坏的 `.osu` 在游玩装配时失败」。①导入路径：`34c` 恢复基线版本，没有对它的刷新提示断言（leader 裁定，不补专门用例）。②游玩装配路径：`33d` 的「回放模式与谱面不一致」是真实的谱面装配错误，屏上仍是原来的「谱面加载失败」（回归中通过）。字面的「能过导入、游玩装配时才失败的损坏 `.osu`」没有造出来，leader 裁定 (a) 不补。 |

识别的四种文字：Chromium `Failed to fetch dynamically imported module`、Firefox `error loading dynamically imported module`、Safari `Importing a module script failed`、Vite `Unable to preload CSS for`。只有 Chromium 的第一种在 e2e 里真出现过。Firefox、Safari 两种和 Vite 的 CSS 预载失败只有单测，没有在对应环境里跑过。

## 改动

329：

- `tests/helpers/gameplayReady.ts`：
  - 挂载只认 `playState === 'loading'`。新一局总是先以 `loading` 挂上（`Gameplay.svelte` 里 `playState` 的初值就是 `loading`），所以对旧节点的任何状态都免疫；`restarting` 不算挂载。
  - 错误通知以第一次成功读到的快照为基线，只认之后新出现的文字；打开着的确认框只认 `data-kind="stale-bundle"`（335 的刷新提示），其他确认框不算。
  - 宽限 `GAMEPLAY_NOTICE_GRACE_MS = 5000` 从新通知出现时起算；游玩屏挂上过则不走宽限，继续等 `playing`。
  - 快照 `evaluate` 抛错（页面刷新导致 context destroyed）当作这一次没读到，接着轮询；超时才在报错里附上最后一次的错误。
- `tests/329-gameplay-ready-fail-fast.spec.ts`（新）：两条。①点开始之前就开始等：游玩屏挂上又消失，应在 10 秒内失败，报错含屏上的通知。②失败已经发生、屏上已有旧通知之后才调用：旧通知不算，等到 3 秒超时（报「一直没有变成 'playing'」，不报通知失败）。原先的「宽限用例」按新规则不成立，已改为这一条。
- `tests/16d-restart-loader.spec.ts`：新增一条先红用例（普通重开时旧的一局还在就开始等；旧节点卸载、新的一局未挂的空档里不判失败，等到新的一局 playing）。用 16d 的手动时钟把那段空档拉出来。第一版把用例放在 329 文件里（3 次 × 3 条，9 通过），没有复现：真实时间下没有读到那段空档。第一版已从分支历史中去掉，不算先红。

335：

- `src/audio/stretchTrack.ts`：worker 的 `error` 没有可显示的 `message` 时（脚本取不到，普通 `Event`；或 `message` 为空串的 `ErrorEvent`）拒绝为 `ChunkLoadError`；有非空 `message` 的照旧，文案不变。
- `src/audio/stretchTrack.test.mts`：新增 `message` 为空串的用例（先红 `d1fbdd00e`，转绿 `2ede3bb94`）。
- `tests/335-stale-bundle-refresh.spec.ts`（新）：四条。分包失败出现提示、不自动刷新、点刷新后能正常开局；时间伸缩 worker 脚本被中断（abort）与回 HTTP 404（fulfill，`3bc6a4bc6` 补上）两种，DT 开局都提示刷新且屏上不出现 `undefined`；装配错误保持原文案、不出现提示。
- `tests/335-stale-bundle-locales.spec.ts`（新）：四语言 × 两个视口（1600×900、960×540），断言确认框内没有元素越出框，并截图。
- `src/scores/ConfirmDialog.svelte`：新增可选属性 `kind`，写进遮罩的 `data-kind`，不影响外观与行为。`src/App.svelte` 的刷新提示传 `kind="stale-bundle"`。
- `src/App.svelte` 刷新提示的注释按 `settings/store.ts` 的 `bindPersistence` 更正：pagehide 里的 IndexedDB 写入不保证提交，所以不承诺「关页即不丢」；风险只在最后一次改动到防抖窗口（默认 100 ms）之间。
- 导入中的提醒（leader 第 7 条）：先查，结论是能起局。开始按钮不因导入而禁用（选歌页没有导入门控），导入只在游玩中排队（`src/storage/importFlow.ts` 头注释「游玩中排队」），所以开局可以与导入同时进行，刷新提示也可能在导入进行中打开。因此加了提醒：`hasOngoingImportCard` 判断通知队列里是否有进行中的导入进度卡（id 前缀 `import-`，未完成也未取消，含「因游玩暂停」排队中）；提示开着时订阅通知队列，导入开始或结束都会更新。文案 `app.stale_bundle.importing`。单测：`src/storage/importFlow.test.mts` 新增一条，34 条全部通过。e2e 没有覆盖「导入中打开提示」，只有单测与文案。
- `src/i18n/strings/app.ts`、`src/i18n/locales/{zh,ja,ko}/app.ts`：`app.stale_bundle.{title,message,refresh,later,importing}`。en 是默认文案。
- `tests/34c-drag-drop-import.spec.ts`：恢复为基线版本（`<pruned>`），与集成分支上的版本一致。
- `tests/335-probe-stretch-worker.spec.ts`：临时探针，已在 `da0d43ce4` 撤下（历史里仍有 `c9b79d934`）。

worker 404 相关的改动分散在多个提交：`da0d43ce4`（先红用例，并撤下探针）、`446bb2ebf`（`stretchTrack.ts` 的 `ChunkLoadError`，分类器移到 `engine/`）、`0c53c11a3`（单测先红）、`51fc120df`（按 `message` 判断）、`d1fbdd00e` 与 `2ede3bb94`（空串 `message`）。它们不是可以整体回滚的一组，要撤只能按改动块分开处理。

没有改动：判定、计分、渲染、Pixi 的初始化参数（范围约束）。

## 探针结果（Worker 脚本 404，DT 开局，Chromium）

- 屏上原文：「谱面加载失败：时间伸缩的 worker 出错：undefined」。
- `error` 事件：`ctor = Event`，`hasMessage = false`，`url` 指向 `timeStretchWorker-*.js`。
- 结论：脚本取不到时没有 `message`，判断要看形状，不能只看文字。

## 先红与门禁

门禁与单测证据在同名子目录 `c-start329/`：`gate-<标签>.txt`（门禁包装日志）与 `gate-<标签>-list.txt`（Playwright 列表输出）；`unit-*.txt`（单测输出）；`korean-coverage/`（韩文覆盖的脚本与结果）；`impeccable-detect.json`；`check-merged-tail.txt`；`probe-stretch-annotations.txt`、`shots/`、`shot-local-*.txt`（沿用）。

远端 GPU 门禁（标签 `c-start329-*`）：

| 标签 | 提交 | 结果 | 说明 |
| --- | --- | --- | --- |
| c-start329-r329a | 4bde3f23d | 失败 2 / 共 2 | 329 先红，两条都在超时断言处失败 |
| c-start329-g329a | 1f9c89747 | 48 通过，1 跳过（既有） | 329 转绿，同批 9 个 spec |
| c-start329-r335a | c2ffe032c | 失败 1，通过 1 | 335 先红：提示用例红，装配错误控制用例绿 |
| c-start329-g335a | 114b6543d | 28 通过 | 335 转绿 |
| c-start329-s1loc | d40aad4c8 | 4 通过 | 四语言版式，1600×900 |
| c-start329-probe335a | c9b79d934 | 1 通过 | 探针（临时） |
| c-start329-r335b | da0d43ce4 | 失败 1，通过 2 | worker 404 先红：DT 开局时提示没出现 |
| c-start329-g335b | 446bb2ebf | 27 通过 | worker 修复转绿（当时的 `instanceof` 版本） |
| c-start329-s2loc | ef94e75e0 | 4 通过 | 四语言版式，960×540 |
| c-start329-final | ef94e75e0 | 31 通过 | 段内 spec（`instanceof` 版本，之后被替换） |
| c-start329-regr1 | ef94e75e0 | 37 通过 | 回归抽样（`instanceof` 版本，之后被替换） |
| c-start329-m-a | 917467903 | 31 通过 | 旧代码上的段内 spec，已被 fin-seg 取代 |
| c-start329-m-b | 917467903 | 37 通过 | 旧代码上的回归，已被 fin-mb 取代 |
| c-start329-r329b | c915350a6（已从分支去掉） | 9 通过 | 第一版复现用例放在 329 文件，没有复现，见「改动」 |
| c-start329-r329c | a4e47a87a | 失败 2 / 共 2 | 16d 先红：`旧节点卸载的空档不是失败`，实际报错 `游玩屏出现过之后消失了（页面已回到别的屏），开局失败`，即误判复现 |
| c-start329-q1 | 3bc6a4bc6 | 6 通过 | 329 两条，335 刷新四条（含两种 404） |
| c-start329-q2 | 3bc6a4bc6 | 1 通过 | 16d 先红用例转绿 |
| c-start329-fin-seg | 00ed52241 | 32 通过 | 段内：329、335 刷新、335 四语言、16b-loader-flow、22d-mania-rate-hit-windows |
| c-start329-fin-mb | 00ed52241 | 37 通过 | 回归：17d、18b、19h-catch-fall-time、33d-error-text、34c、gameplay-four-modes |
| c-start329-fin-lead | 00ed52241 | 72 通过，1 跳过 | leader 清单：22f、24d、21b-2、22e、48m、49f，加 16d（全文件，含先红用例）。跳过的是 21b-2「视觉取证」，基线版本就有 `test.skip(!process.env.OW_21B_SHOTS)`，与本段无关 |

工作机单跑（非 GPU）：

| 标签 | 提交 | 结果 | 说明 |
| --- | --- | --- | --- |
| 单测先红（空串 message） | d1fbdd00e | 1 失败，2 通过 | `stretchTrack.test.mts` 单跑：message 为空串的 ErrorEvent 应当以 ChunkLoadError 拒绝，实际没有。输出 `unit-stretch-red-empty-message.txt` |
| 单测转绿（空串 message） | 2ede3bb94 | 3 通过 | 输出 `unit-stretch-green-empty-message.txt` |
| importFlow 单测 | 4c47e02d7 | 34 通过 | 含 `hasOngoingImportCard` 用例，输出 `unit-importflow.txt` |
| 单测先红（instanceof 时期） | 0c53c11a3 | 两条都失败 | `stretchTrack.test.mts` 单跑，`--test-timeout=20000`：原有 worker 出错用例 20 秒后超时，新用例 5 秒后「挂起」失败；另有两次未捕获的 `ReferenceError: ErrorEvent is not defined`。输出见 `unit-stretch-red.txt` |
| 单测转绿 | 51fc120df | 6 通过 | `stretchTrack.test.mts` 2 条 + `chunkLoadFailure.test.mts` 4 条，输出见 `unit-stretch-green.txt` |

## 检查

- `npm run check`（工作树，`set -o pipefail`，临时目录 `.tmp/c-start329-tmp`）在 `00ed52241` 上：退出 0。svelte-check 0 错误、0 警告；单测 `fail 0`（输出 `check-merged-tail.txt`）。
- impeccable `detect --json`（4.10.0）对 `src/App.svelte`、`src/scores/ConfirmDialog.svelte`：结果 `[]`（`impeccable-detect.json`）。
- 挂起的过程（本段最需要知道的一处）：`stretchTrack.ts` 的 `onerror` 用了 `event instanceof ErrorEvent`；Node 24 里 `ErrorEvent` 未定义，处理函数抛 ReferenceError，拒绝永远不发生；`package.json` 的 `node --test` 默认 `--test-timeout=0`，所以挂着不失败。修复见 `51fc120df`。两次挂住的进程树都已按 PID 结束，没有动其他段的进程。

## 截图

- (b) 截图：两轮 `shot.mjs`（1600×900 与 960×540，默认与键盘焦点态）加远端两轮（s1loc、s2loc，四语言）。leader 定：够，不补第三轮。
- 第一次本机截图失败：首次运行向导挡住了 `menu-logo`。截图脚本已用 `firstRunDismissedStorage` 跳过（`precompiled: false`）。
- 逐张看过（Read）的：本机 1600 默认 en/zh/ja/ko，本机 960 默认 en/zh/ja/ko，本机 1600 与 960 的 en 焦点态。焦点态的 zh/ja/ko 没有逐张看，它们的焦点环由断言确认（`:focus-visible` 为真）。
- 韩文：本机 Windows 截图里韩文正常显示（已看过图）；远端 GPU 机（没有韩文系统字体）显示为方块。Windows 以外的系统（macOS、Android）没有测。

## 受影响的 spec 面

- `tests/helpers/gameplayReady.ts` 被 100 多个 spec 引用。本段跑的是三批抽样（fin-seg、fin-mb、fin-lead，见上表）。全仓回归由 leader 跑。
- `src/scores/ConfirmDialog.svelte` 只加了可选属性 `kind`，既有调用不受影响（没有另跑）。
- `src/storage/importFlow.ts` 只加一个导出函数与一个常量，导入的通知 id 前缀不变。
- `src/audio/stretchTrack.ts` 只动 worker 的 `error` 分支。`33d-error-text` 的 worker 是运行时抛错（`ErrorEvent`，message 非空），走原来的路径（fin-mb 通过）。
- 新增：`329-gameplay-ready-fail-fast`、`335-stale-bundle-refresh`、`335-stale-bundle-locales`，以及 `16d-restart-loader` 里的先红用例；单测 `stretchTrack.test.mts`、`chunkLoadFailure.test.mts`、`importFlow.test.mts`。

## 范围外发现

1. 韩文字体（`src/app.css`）。Noto Sans SC Variable 101 片（不是 102 片），Poppins 8 片，共 109 条 `@font-face`（`grep -c` 的 110 处里有一处是注释）。逐片核对 `unicode-range` 与 woff2 字形（`korean-coverage/`）：
   - 声明覆盖：韩文音节 11172 个中声明了 80 个，只在两片里（`noto-sans-sc-21` 77 个，`noto-sans-sc-105` 3 个）。现代谚文 U+1100–11FF 声明 0/256；兼容字母 U+3130–318F 声明 19/96。
   - 字形覆盖：这 80 个音节在 101 片的字形表里一个都没有（韩文音节字形 0）。兼容字母声明的 19 个里 18 个有字形。
   - 所以韩文音节一个字形都不来自随包字体，全部落到字体栈后面的系统字体（这一步的机制没有在浏览器里逐字核对，依据是 Windows 截图正常、远端无韩文系统字体时是方块）。Windows 本机正常；无 CJK 字体的 Linux 显示方块（远端 GPU 机实测）；macOS、Android 没有测。
   - 官方依据：`osu.Game/OsuGameBase.cs:492-497`（pinned-b11b274d）注册了 `Fonts/Noto/Noto-Hangul` 等字体。
   - 已有票：集成分支的 `.scratch/rebuild/issues/337-korean-font-coverage.md`（337）。它写的「102 个切片、覆盖 80 个」需要更正：片数是 101，80 是声明覆盖，字形覆盖为 0。本段没有改 337。
2. 单测运行器没有超时：`package.json` 的 `test:unit`（`node --test`）默认 `--test-timeout=0`，一个挂住的单测会让 `npm run check` 挂着而不失败（本段遇到过）。官方依据：不适用，这是工具链问题。建议给 `test:unit` 加 `--test-timeout`，另开票。

## 旁支

- `vite:preloadError` 没有订阅，靠错误路径接住。若 Vite 改成不再重抛，或分包失败发生在游玩中途（非装配路径），这一条要重新核对。
- Firefox、Safari 的分包失败文字（`error loading dynamically imported module`、`Importing a module script failed`），以及 Worker 脚本 404 的事件形状，只在 Chromium 测过，没有在那两个浏览器上跑过，只有单测或规范依据。
- 断网：Chromium 下断网时 Worker 事件与 404 同形，也会弹刷新提示，补救动作相同（刷新）。leader 判定接受。本段没有断网用例。
- 导入中打开刷新提示：只有单测与文案，没有 e2e。
- 工作机的浏览器锁被其他段占着，`tools/local/shot.mjs` 反复以 75 退出，挡住了各段的本机截图。建议 leader 定一个排队方式。
