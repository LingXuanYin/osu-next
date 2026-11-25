# c-persist345：导入非 osu! 谱后马上刷新，全局模式未落盘（票 345）

结论：测试侧修，产品不改。刷新前等全局模式写回设置库，判据读 IndexedDB 里的值，不用固定延时。修复提交 `ecf60887d`；并入集成头后的交付提交是 `c938623a6`（合并，之后只有报告与证据）。

## 核对（票面说法与代码）
- `src/screens/SongSelect.svelte:4723` `presentImportedRuleset`：导入的模式不是当前模式时切到导入的模式（`src/modes/globalRuleset.ts:37-38` `setGlobalRuleset`）。成立。
- `src/settings/store.ts:136` 默认防抖 `options.debounceMs ?? 100`，`:161` 按键计时。成立。`src/main.ts:38` 调用 `bindPersistence(createIdbStore(...))` 不传 `debounceMs`，所以 `:136` 的默认值就是生效值；临时提交改它有效。
- `tests/helpers/loader16b.ts:590-593` 是 `reloadAndSelectFirst`（票面写 589-592，偏一行）。
- `tests/122-ux-hud.spec.ts:273`、`tests/127-judgement-colour-shots.spec.ts:109` 与票面一致。两条都经 `tests/helpers/watch27.ts` 的 `openWatch`：`gotoSongSelect`、导入、播种、`reloadAndSelectFirst`。
- 注释里引用的 `tests/39b-imported-skin-gameplay.spec.ts:666`（`src/settings/store.ts:131` 与票面）实际在 `:627`。
- 票面「照 39b 的做法」：39b 用 `waitSkinSelectionPersisted`（`tests/helpers/skinImport.ts:145`）。本段判据同样读持久层，只把键换成 `globalRuleset`。

## 改动（只在 tests/helpers）
- `tests/helpers/navigation.ts`：新增 `waitRulesetPersisted(page, expected?)`。判据：工具栏按下的模式（`[data-testid^="toolbar-ruleset-"][aria-pressed="true"]` 的 `data-mode`）等于 IndexedDB `settings/kv` 里的 `globalRuleset`（缺省取 schema 默认 `osu`）。给了 `expected` 时工具栏还必须已经是它。没挂工具栏、也没给 `expected` 时不等。超时 15 s，带消息失败。
- `reloadToSongSelect` 在 `page.reload()` 之前调用它；`reloadAndSelectFirst` 经它覆盖。
- `tests/helpers/watch27.ts` 的 `openWatch` 在播种之后调用 `waitRulesetPersisted(page, f.mode)`。期望值是夹具的模式，所以工具栏还没切过去时不放行，不会因为两边都是 osu! 而空等过去。

## 验证
环境：远端 GPU 机（RTX 4090 D，Playwright 1.61.1，Chromium 149）；`npm run check` 在本机跑。通过数取远端 Playwright JSON 报告，按「文件:行 + 标题」汇总。摘要在 `c-persist345/arms-summary.txt`（原始日志与 JSON 含远端路径，不入库）。

| 臂 | 提交 | 用例 | 结果 |
| --- | --- | --- | --- |
| 控制：修前 helper，集成头 | `6e48f158c` | `122-ux-hud:273`、`127-judgement-colour-shots:109`，×10（127 的 before、after 合计 20 次） | 11/30 红，全部是 `waiting for getByTestId('beatmap-row')` 超时（`helpers/songSelect43o.ts:146`） |
| M1：修前 helper + 防抖 2000 ms（临时） | `83d7b03d8`，不合并 | 同上，×3 | 9/9 红，同一处超时；pagehide 的同步刷写在这 9 次里一次都没救场 |
| 修复 | `ecf60887d` | 同上，×10 | 30/30 绿 |
| 修复 + 防抖 2000 ms（临时） | `1353cbbc1`，不合并 | 同上，×3 | 9/9 绿 |
| 整文件回归 r1 | `ecf60887d` | `122-ux-hud`、`122-ux-hud-shots`、`127-judgement-colour-shots` | 17/17 |
| 整文件回归 r2 | `ecf60887d` | `20b-mania-scroll-settings`、`25e-playback-input-feedback`、`27-3-watch-controls`、`47x-taiko-leaderboard-position` | 38/38 |
| 整文件回归 r3 | `ecf60887d` | `19b-catch-dash-afterimage`、`39c-catch-gameplay`、`21e-fail-visuals` | 36/36 |
| 合并后验收 | `c938623a6` | 同控制的两条，×10 | 30/30 绿（`122-ux-hud:273` 10/10，`127-judgement-colour-shots:109` 20/20） |
| 合并后回归 r4 | `c938623a6` | `46a-a11y`、`27-3-seek-budget`、`27-3d-catch-up` | 24/24 绿 |

- M2（停用 pagehide 刷写）未跑：M1 已 9/9 红，没有 pagehide 救场的迹象，用不着。
- 临时提交（M1：`83d7b03d8`，fix+2000：`1353cbbc1`）只改 `src/settings/store.ts:136` 一行（`?? 100` 改成 `?? 2000`），在临时 detached worktree 里做出来。worktree 已删，它们不再有分支或 worktree 引用，复现按这一行改即可。M2 的两个临时提交（`3b6728f91`、`7ac949b18`）建了，没跑。
- check：`ecf60887d` rc=0（svelte-check 1615 个文件 0 错误 0 警告；单测 9876 中 9875 过、1 跳过、0 失败；tools 9/9）。`c938623a6`（并入集成头之后）rc=0（svelte-check 1618 个文件 0 错误 0 警告；单测 9888 中 9887 过、1 跳过、0 失败；tools 9/9）。单测范围是 `src/**/*.test.mts`，本段不改 `src/`。
- 并入的集成头是 `d5ffabaea`。工单写的是 `<pruned>`，派活时本地 ref 是 `6e48f158c`，以合并时的最新为准。合并没有冲突。本段相对集成头的改动只有 `tests/helpers/navigation.ts`（+29）与 `tests/helpers/watch27.ts`（+4/−1）。

## 受影响面
- 改动的入口：`reloadToSongSelect`（`tests/helpers/navigation.ts`，判据在这里）与 `openWatch`（`tests/helpers/watch27.ts`，期望值是夹具的模式）。`reloadAndSelectFirst`（`tests/helpers/loader16b.ts:590`）经 `reloadToSongSelect` 覆盖。
- 合并树上直接调用这两个名字的文件 67 个（helper 6、spec 61）。判据对它们一律生效，但只在刷新前模式刚切过时才真等；稳态下 DOM 模式与设置库一致，第一次读就为真，不改变它们的结果。
- 只用裸 `page.reload()`、不经 helper 的 12 个文件（spec 11、helper 1）不受保护。其中切了模式的只有 `tests/301-global-ruleset.spec.ts`（见范围外）。`05b-menu-bootstrap-pick`、`05c-gameplay-kiai-fountains` 导入的是 osu! 谱（夹具 `tests/helpers/menu05b.ts:49` 为 `Mode: 0`），不切模式。其余 9 个文件里没有模式按钮点击、模式设置或导入（grep 确认）。
- 导入非 osu! 谱（夹具模式为 1/2/3）并经上述入口刷新的 spec 共 11 个（文件级粗判：文件里有非 osu! 夹具，且调用了上述入口；未逐用例核对）：`122-ux-hud`、`122-ux-hud-shots`、`127-judgement-colour-shots`、`20b-mania-scroll-settings`、`21e-fail-visuals`、`25e-playback-input-feedback`、`27-3-watch-controls`、`27-3-seek-budget`、`27-3d-catch-up`、`46a-a11y`、`47x-taiko-leaderboard-position`。其中 8 个在 `ecf60887d` 的 r1–r3 里跑过；`27-3-seek-budget`、`27-3d-catch-up`、`46a-a11y` 在 `c938623a6` 上跑（r4，24/24）。这 11 个的文件清单与三组分类（A 直接调用、B 只用裸 reload、C 非 osu! 夹具且经入口刷新）记在 `c-persist345/affected-surface.txt`。
- 另外跑过的模式相关调用方：`19b-catch-dash-afterimage`、`39c-catch-gameplay`（r3）。
- 没有跑、交 leader 全仓回归的：模式相关的其余调用方（`mode-mentioning-reload-callers.txt`，33 个文件，含 5 个 helper，去掉上面已跑的部分）。

## 范围外发现
1. **301 的裸刷新**：`tests/301-global-ruleset.spec.ts:60` 点 `toolbar-ruleset-taiko`，`:63-64` 的 `expect.poll(…, { timeout: 2000 })` 等的是线的位置而不是持久化，`:69` 是裸 `page.reload()`。同一类竞态（切模式后马上刷新），但不是导入驱动，也不经 helper，所以票外，没跑。目前大概率是靠时间盖住的（2 秒轮询远长于 100 ms 防抖），没有证据它会失败。官方依据：`osu.Framework/Configuration/ConfigManager.cs:354-362`，`QueueBackgroundSave` 用 `Task.Delay(100)` 防抖，与本仓的 100 ms 一致。建议 leader 决定是否开票，按同法加 `waitRulesetPersisted`。
2. **注释里的「写回防抖 300 ms」过期**：`src/settings/store.ts:136` 默认 `options.debounceMs ?? 100`；官方 `ConfigManager.cs:358` 也是 100 ms。测试与 helper 的注释还写 300 ms，grep 筛出 14 个文件、约 17 处（逐条措辞未全读）：`tests/05b-menu-tips.spec.ts:34`、`05c-gameplay-kiai-fountains.spec.ts:56,101`、`17e-menu-cursor.spec.ts:24,467`、`20b-mania-scroll-settings.spec.ts:92,481`、`32d-settings-entries.spec.ts:36`、`32f-settings-revert.spec.ts:123`、`33a-i18n.spec.ts:24`、`39b-imported-skin-gameplay.spec.ts:624`、`41-first-run.spec.ts:32`、`43i-songselect-mod-star-rating.spec.ts:664`、`50b-analysis-revert.spec.ts:70`、`69-hit-lighting.spec.ts:70`、`helpers/skinImport.ts:142`、`shell-toolbar-jukebox.spec.ts:612`。这是注释过期，常数没有问题。其中几处用固定延时等写回（如 `69-hit-lighting.spec.ts:70`、`20b-mania-scroll-settings.spec.ts:481`、`32f-settings-revert.spec.ts:123`、`05c-gameplay-kiai-fountains.spec.ts:101`），与票面「不用固定延时」的做法不同，本段没动。
3. **`src/settings/store.ts:131` 的引用错位**：它引 `tests/39b-imported-skin-gameplay.spec.ts:666`，实际的 pagehide 实测注释在 `:627`（`:666` 是像素断言）。票面 `345-reload-before-ruleset-persist.md:16` 也写了 `:666`。官方依据：`osu.Framework/Configuration/ConfigManager.cs:385-392`，`Dispose` 同步 `Save`，这是退出时的保存；浏览器的 `pagehide` 不保证提交是平台限制，没有官方对应物。
4. **`gotoSongSelect` 是 `page.goto`，同样不等落盘（全仓没查）**：`tests/helpers/navigation.ts:65`。若有用例切了模式后直接调它、不经 reload，会撞同一竞态。本段没有查全仓这样的调用。官方依据同 3：退出保存在 `ConfigManager.cs:385-392`，浏览器没有这条路径。
