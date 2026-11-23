# c-start329：329 开局失败快速失败，335 分包加载失败提示刷新

分支 `impl/c-start329`，基于 `acd2daf6b`。交付前并入集成分支 `rebuild/lanes-2026-10-01` 的 `f64875a46`（c-stat323 等 12 个提交，与本段文件无重叠），合并提交 `917467903`。代码终点 `917467903`；本报告和证据另起一个提交，只加 `.scratch/` 下的文件。

## 结论

- 329（已完成）：`waitForGameplayPlaying` 在游玩屏出现过又消失、或屏上出现错误通知时立刻失败，报错里带上通知原文。通知出现而游玩屏一直没挂载的，给 5 秒宽限后判失败。
- 335（已完成）：分包加载失败（Pixi 动态导入、Vite 预载 CSS、时间伸缩 worker 脚本 404）不再显示「谱面加载失败」，改为「游戏已更新，刷新页面后继续」的确认框（「刷新」「稍后」），四语言，不自动刷新。其他错误照旧。
- 中途发现并已修：时间伸缩 worker 脚本 404 时，屏上原来显示「谱面加载失败：时间伸缩的 worker 出错：undefined」。我第一版的修法用 `instanceof ErrorEvent` 判断，Node 单测里没有这个全局，`stretchTrack.test.mts` 挂住，整个 `npm run check` 跟着挂住（单测没有超时，不会失败）。已改为按 `message` 判断，先红后绿。
- 合并后的 `npm run check` 在 `917467903` 上退出 0。
- 票面验收项，除「损坏的 `.osu` 在游玩装配时失败」的字面用例外，都有对应用例（见「票面核对」）。这一条需要 leader 定。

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
| 刷新前不能丢玩家数据；正在游玩时不要自动刷新，一律由玩家点 | 按设计成立。提示只在开局装配失败时出现，那时还没有游玩中的状态；成绩和设置已落库，刷新不影响。代码里没有自动刷新的路径，用例 1 断言提示出现后页面保持不动，直到点按钮。 |
| 损坏的谱面仍显示原来的错误，不出现刷新提示 | 有两层覆盖，但不是票面字面的「损坏的 `.osu` 在游玩装配时失败」。①导入路径：`34c` 的 E5 用例里坏的 `.osz` 仍是导入错误，本段加了断言，没有刷新提示。②游玩装配路径：`33d` 的「回放模式与谱面不一致」是真实的谱面装配错误，屏上仍是原来的「谱面加载失败」（回归中通过）。字面的「能过导入、游玩装配时才失败的损坏 `.osu`」没有造出来，见「旁支」。 |

识别的四种文字：Chromium `Failed to fetch dynamically imported module`、Firefox `error loading dynamically imported module`、Safari `Importing a module script failed`、Vite `Unable to preload CSS for`。只有 Chromium 的第一种在 e2e 里真出现过。Firefox、Safari 两种和 Vite 的 CSS 预载失败只有单测，没有在对应环境里跑过。

## 改动

329：
- `tests/helpers/gameplayReady.ts`：`waitForGameplayPlaying` 改为轮询，每 100 毫秒一次 `page.evaluate` 快照；宽限 `GAMEPLAY_NOTICE_GRACE_MS = 5000`。报错里带通知原文。
- `tests/329-gameplay-ready-fail-fast.spec.ts`（新）：两条。用例 1，`browserAll` 被拦，开局失败，应在 10 秒内失败且报错含屏上通知；用例 2，先等通知出现，再要求快速失败，覆盖宽限分支。

335：
- `src/engine/chunkLoadFailure.ts`（新）：`isChunkLoadFailure(err)`，按错误文字识别上面四种动态导入与预载失败，另认 `ChunkLoadError`（按类型）。放在 `engine/`：`audio/stretchTrack.ts` 要用它，而 `shell/` 是上层外壳，音频层不该依赖它。这让 `audio/` 新引入了对 `engine/` 的一条 import，若仓库的依赖边界检查不允许，以 `npm run check` 为准（它通过了）。
- `src/engine/chunkLoadFailure.test.mts`（新）：4 条 node:test，覆盖四种文字、非分包错误（含 `SyntaxError`）返回 false。
- `src/audio/stretchTrack.ts`：worker 的 `error` 若没有字符串 `message`（脚本没取到，普通 `Event`），拒绝为 `ChunkLoadError`；有 `message` 的（脚本运行时抛错，`ErrorEvent`）照旧，文案不变。判断依据是探针测到的形状，不是构造器（原因见「检查」）。
- `src/audio/stretchTrack.test.mts`：新增「脚本取不到 → `ChunkLoadError`」一条，带 5 秒上限，挂起会以失败结束，不再挂住。原有的「worker 出错」用例不变。
- `src/screens/Gameplay.svelte`：装配失败时把原始异常一并交给 `onLoadError(message, cause)`。
- `src/App.svelte`：`handleGameplayLoadError` 按 `isChunkLoadFailure` 分流。分包失败则打开 `ConfirmDialog`（沿用现有组件，不新造）；其他错误照旧走 `beatmapLoadFailed`。挂载点在 offset wizard 块之后。这两处 `App.svelte` 改动与并行的 c-ruleset301 可能在合并时冲突。
- `src/i18n/strings/app.ts` 与 `src/i18n/locales/{zh,ja,ko}/app.ts`：`app.stale_bundle.{title,message,refresh,later}`。en 是默认文案。
- `tests/335-stale-bundle-refresh.spec.ts`（新）：三条。分包失败出现提示、不自动刷新、点刷新后能正常开局；worker 404（DT 开局）同样提示且屏上不出现 `undefined`；装配错误保持原文案，不出现提示。
- `tests/335-stale-bundle-locales.spec.ts`（新）：四语言 × 两个视口（1600×900、960×540），断言确认框内没有元素越出框，并截图。
- `tests/34c-drag-drop-import.spec.ts`：E5 加一条断言，坏的 `.osz` 不出现刷新提示（控制用例，不改行为，无需先红）。
- `tests/335-probe-stretch-worker.spec.ts`：临时探针，只用来核对，已在 `da0d43ce4` 撤下（历史里仍有 `c9b79d934`）。
- worker 404 相关的改动分散在四个提交里：`da0d43ce4`（先红用例，并撤下探针）、`446bb2ebf`（`stretchTrack.ts` 的 `ChunkLoadError`，分类器移到 `engine/`）、`0c53c11a3`（单测先红）、`51fc120df`（按 `message` 判断）。它们不是可以整体回滚的一组，要撤只能按改动块分开处理。

没有改动：判定、计分、渲染、Pixi 的初始化参数（范围约束）。

## 探针结果（Worker 脚本 404，DT 开局，Chromium）

- 屏上原文：「谱面加载失败：时间伸缩的 worker 出错：undefined」。
- `error` 事件：`ctor = Event`，`hasMessage = false`，`url` 指向 `timeStretchWorker-*.js`。
- 结论：脚本取不到时没有 `message`，判断要看形状，不能只看文字。

## 先红与门禁

门禁日志与截图证据在同名子目录 `c-start329/`：`gate-<标签>.txt`（门禁包装日志）与 `gate-<标签>-list.txt`（Playwright 列表输出），`probe-stretch-annotations.txt`（探针注解），`shots/`（截图），`shot-local-*.txt`（本机截图日志）。m-a、m-b 两轮的日志与合并后 check 的尾部也在证据目录里（`gate-c-start329-m-*.txt`、`check-merged-tail.txt`）；单测先红、转绿的输出在 `unit-stretch-red.txt`、`unit-stretch-green.txt`。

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
| c-start329-m-a | 917467903 | 31 通过 | 段内 spec 在最终代码上：329、335 两个、四语言版式、16b、22d |
| c-start329-m-b | 917467903 | 37 通过 | 回归在最终代码上：33d（运行时 `ErrorEvent` 路径）、34c（含 E5 新断言）、四模式、17d、18b、19h |

工作机单跑（非 GPU）：

| 标签 | 提交 | 结果 | 说明 |
| --- | --- | --- | --- |
| 单测先红 | 0c53c11a3 | 两条都失败 | `stretchTrack.test.mts` 单跑，`--test-timeout=20000`：原有 worker 出错用例 20 秒后超时，新用例 5 秒后「挂起」失败；另有两次未捕获的 `ReferenceError: ErrorEvent is not defined`。输出见 `unit-stretch-red.txt` |
| 单测转绿 | 51fc120df | 6 通过 | `stretchTrack.test.mts` 2 条 + `chunkLoadFailure.test.mts` 4 条，输出见 `unit-stretch-green.txt` |

## 检查

- `npm run check`（工作树，`set -o pipefail`，临时目录 `.tmp/c-start329-tmp`）在 `917467903` 上：退出 0。svelte-check 0 错误、0 警告。
- 挂起的过程（这是本段最需要 leader 知道的一处）：第一次 check（代码在 `ef94e75e0`）在单测步骤挂住，日志停在 03:06 不再输出；第二次跑（同一代码）也在同一处停住。挂住的子进程是 `src/audio/stretchTrack.test.mts`。根因：`stretchTrack.ts` 的 `onerror` 用了 `event instanceof ErrorEvent`；Node 24 里 `ErrorEvent` 未定义（`typeof ErrorEvent` 为 `undefined`），处理函数抛 ReferenceError，拒绝永远不发生；`package.json:16` 的 `node --test` 默认 `--test-timeout=0`，所以挂着不失败。修复见 `51fc120df`。两次挂住的进程树都已按 PID 结束，没有动其他段的进程。
- 分类器单测（4 条）与 stretch 单测（2 条）通过。`tsc -p tsconfig.unit.json` 通过。
- impeccable `detect --json` 对 `src/App.svelte`、`src/screens/Gameplay.svelte`：结果为空。没有加忽略项。

## 截图

- 工单要求用 `tools/local/shot.mjs` 截图三轮。本段只用它跑成了两轮（1600×900 与 960×540，各含默认与键盘焦点态）。之前还有两轮远端 e2e 产物（s1loc 1600×900、s2loc 960×540，各四语言），因为工作机的浏览器锁被另一段占着。所以按字面，`shot.mjs` 的三轮没有达到，只有两轮；要不要补第三轮由 leader 定。另外，第一次本机截图失败，是截图脚本没跳过首次运行向导，已修。
- 四轮（两轮远端、两轮本机）都没有发现需要改的版式问题。
- 逐张看过（Read）的：本机 1600 默认 en/zh/ja/ko，本机 960 默认 en/zh/ja/ko，本机 1600 与 960 的 en 焦点态。焦点态的 zh/ja/ko 没有逐张看；它们的焦点环由断言确认（`:focus-visible` 为真）。
- ko：本机渲染的韩文在标题、正文、按钮、工具栏之间字形风格一致，没有方块或错位（具体用的是哪个字体没有核对）。远端 GPU 机渲染为方块，是字体问题（见「范围外发现」）。

## 受影响的 spec 面

- `tests/helpers/gameplayReady.ts` 被 100 多个 spec 引用（`waitForGameplayPlaying`）。按票面抽样：`gameplay-four-modes`（四模式各一条）、`17d-osu-stacked-press`（osu）、`18b-taiko-hit-effects`（taiko）、`19h-catch-fall-time`（catch）、`22d-mania-rate-hit-windows`（mania）、`16b-loader-flow`（加载）。全仓回归由 leader 跑。
- 开局与导入错误路径：`33d-error-text`（回放模式不一致、时间伸缩 worker 运行时报错，两种语言的文案）、`34c-drag-drop-import`（导入，含 E5 新断言）。
- 新增：`329-gameplay-ready-fail-fast`、`335-stale-bundle-refresh`、`335-stale-bundle-locales`，单测 `stretchTrack.test.mts` 与 `chunkLoadFailure.test.mts`。
- 重开与重试：`16d-restart-loader`（暂停「重试」、失败层「重试」、快速重开，15 条）在 `c-start329-g329a`（`1f9c89747`）中全部通过；那时 `tests/helpers/gameplayReady.ts` 的版本与现在相同（`1f9c89747` 之后没有再改）。`48m-results-retry-restart`、`49f-restart-track-cache`、`22e-fail-mods` 没有跑。
- `src/audio/stretchTrack.ts` 的改动只碰 worker 的 `error` 分支。`33d` 的 worker 是运行时抛错（`ErrorEvent`），走原来的路径。

## 范围外发现

1. 韩文字体（`src/app.css:107` 起的 Noto Sans SC 切片；兼容字母的声明在 `src/app.css:782`）：`src/app.css` 只声明了 Noto Sans SC Variable（101 片）与 Poppins（8 片）两个字体族。Noto Sans SC 的切片里有 10 处韩文兼容字母（U+3129–U+3186），但没有任何韩文音节（U+AC00–D7A3）或现代谚文（U+1100–11FF）的 `unicode-range`，所以韩文句子靠系统字体兜底。官方依据：`osu.Game/OsuGameBase.cs:496`（pinned-b11b274d）注册了 `Fonts/Noto/Noto-Hangul`，`:492-495` 还有 Noto CJK 系列。结果：没有韩文系统字体的机器（远端 GPU 机即是）上，韩文句子显示为方块。建议另开票。
2. 单测运行器没有单测超时：`package.json:16`（`test:unit`，`node --test`）默认 `--test-timeout=0`，一个挂住的单测会让整个 `npm run check` 挂着而不失败（本段就遇到了）。官方依据：不适用，这是工具链问题。建议给 `test:unit` 加 `--test-timeout`，另开票。

## 旁支

- `vite:preloadError` 没有订阅，靠错误路径接住。若 Vite 改成不再重抛，或分包失败发生在游玩中途（非装配路径），这一条要重新核对。
- 工作机的浏览器锁被另一段长时间占着，`tools/local/shot.mjs` 反复以 75 退出。这会挡住所有段的本机截图，建议 leader 定一个排队方式。
- 字面的「损坏的 `.osu` 在游玩装配时失败」用例没有造出来：要找一种能过导入、却在游玩装配时失败的损坏方式。如果 leader 要这条，单开一张票。
- Firefox、Safari 的分包失败文字，以及 Worker 脚本 404 的事件形状（只在 Chromium 测过），都只有单测或规范依据，没有在那两个浏览器上跑过。
