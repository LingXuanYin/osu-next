# c-persist345：导入非 osu! 谱后马上刷新，全局模式未落盘（票 345）

结论：测试侧修，产品不改。刷新前等全局模式写回设置库，判据读 IndexedDB 里的值，不用固定延时。修复提交 `ecf60887d`；并入集成头后的交付提交是 `c938623a6`（合并）。之后 `12b1f08d3` 把范围外发现 1–3 并入本段：301 刷新前同样等写回；17 个文件、22 处「防抖 300 ms」的注释改成 100 ms；`src/settings/store.ts` 注释的行号改指 `tests/39b-imported-skin-gameplay.spec.ts:627`（只改注释）。范围外发现 4 不做，记在下面。再之后并入集成头 `08a8e8fac`（合并提交 `9cba6dade`；它的改动不在 `src`、`tests`、`tools` 里）。

## 核对（票面说法与代码）
- `src/screens/SongSelect.svelte:4723` `presentImportedRuleset`：导入的模式不是当前模式时切到导入的模式（`src/modes/globalRuleset.ts:37-38` `setGlobalRuleset`）。成立。
- `src/settings/store.ts:136` 默认防抖 `options.debounceMs ?? 100`，`:161` 按键计时。成立。`src/main.ts:38` 调用 `bindPersistence(createIdbStore(...))` 不传 `debounceMs`，所以 `:136` 的默认值就是生效值；临时提交改它有效。
- `tests/helpers/loader16b.ts:590-593` 是 `reloadAndSelectFirst`（票面写 589-592，偏一行）。
- `tests/122-ux-hud.spec.ts:273`、`tests/127-judgement-colour-shots.spec.ts:109` 与票面一致。两条都经 `tests/helpers/watch27.ts` 的 `openWatch`：`gotoSongSelect`、导入、播种、`reloadAndSelectFirst`。
- 注释里引用的 `tests/39b-imported-skin-gameplay.spec.ts:666`（`src/settings/store.ts:131` 与票面）实际在 `:627`。
- 票面「照 39b 的做法」：39b 用 `waitSkinSelectionPersisted`（`tests/helpers/skinImport.ts:145`）。本段判据同样读持久层，只把键换成 `globalRuleset`。

## 改动（tests/helpers；范围外 1–3 的跟进见最后一条）
- `tests/helpers/navigation.ts`：新增 `waitRulesetPersisted(page, expected?)`。判据：工具栏按下的模式（`[data-testid^="toolbar-ruleset-"][aria-pressed="true"]` 的 `data-mode`）等于 IndexedDB `settings/kv` 里的 `globalRuleset`（缺省取 schema 默认 `osu`）。给了 `expected` 时工具栏还必须已经是它。没挂工具栏、也没给 `expected` 时不等。超时 15 s，带消息失败。
- `reloadToSongSelect` 在 `page.reload()` 之前调用它；`reloadAndSelectFirst` 经它覆盖。
- `tests/helpers/watch27.ts` 的 `openWatch` 在播种之后调用 `waitRulesetPersisted(page, f.mode)`。期望值是夹具的模式，所以工具栏还没切过去时不放行，不会因为两边都是 osu! 而空等过去。
- 范围外 1–3 的跟进（`12b1f08d3`，只动测试与注释，并在 `src/settings/store.ts` 改一行注释）：`tests/301-global-ruleset.spec.ts` 的 `:69` 注释、`:70` `waitRulesetPersisted(page, 'taiko')`，`:71` 仍是裸 `page.reload()`；注释里的 300 ms → 100 ms（17 个文件、22 处，清单见该提交的 diff）；`src/settings/store.ts:131` 的引用改为 `:627`。
- 最后一批（`73cc5bc54`）：`waitRulesetPersisted` 的探针返回字符串，相等时 `'ok'`，失败时 expect.poll 的 Received 行给出最后一次读数（工具栏按下的模式、库里读到的值、`expected`）；无 `expected` 的盲区（工具栏和库里都是 osu! 时直接放行）写进函数注释。五处注释（17e、32d、33a、41、50b）去掉 `store.ts:113` 行号，「卸载时没有 / 不 flush」改为「页面隐藏时的写出不保证提交」；50b 的「会丢」改为「可能丢」。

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
| 合并后回归 r5 | `c938623a6` | `22e-fail-mods`、`39b-imported-skin-gameplay`、`43p-songselect-leaderboard-look`、`49s-star-range-double-click-reset` | 42/42 绿（8、5、26、3 个用例） |
| 301 修前 spec + 防抖 2000 ms（临时） | `58b6002a7` | `tests/301-global-ruleset.spec.ts:60`，×3 | 3/3 红：刷新后的模式断言（第 72 行）读回 `osu`，期望 `taiko` |
| 301 修后 spec + 防抖 2000 ms（临时） | `4c71a7fd8` | 同上，×3 | 3/3 绿（49.9 s） |
| 301 最终 | `12b1f08d3` | 整文件，×10（17 个 spec，170 用例） | 170/170 绿：unexpected 0，flaky 0，skipped 0（23.5 min，远端） |
| check | `12b1f08d3` | `npm run check`，本机 | rc=0；svelte-check 1618 个文件 0 错误 0 警告；单测 9888 中 9887 过、1 跳过、0 失败；tools 9/9 |
| 最后一批：helper 字符串探针 + 注释 | `73cc5bc54`（远端跑的是同树 `0a3acd16`） | `npm run check`，本机 | rc=0；svelte-check 1618 个文件 0 错误 0 警告；单测 9888 中 9887 过、1 跳过、0 失败；tools 9/9 |
| 301 整文件 ×1 | `73cc5bc54` 同树 | 远端，17 个用例 | 17/17 绿（unexpected 0，flaky 0） |
| 122-ux-hud:273 ×3、127-judgement-colour-shots:109 ×3 | `73cc5bc54` 同树 | 远端，9 次 | 9/9 绿（122:273 3 次；127:109 每次重复跑 before、after 两遍，共 6 次） |

- M2（停用 pagehide 刷写）未跑：M1 已 9/9 红，没有 pagehide 救场的迹象，用不着。
- 2000 ms 临时证明只覆盖 `openWatch` 路径（122、127，带期望模式守卫）。直接调用 `reloadToSongSelect` 的其他调用方没有守卫，也没在临时证明下跑过。301 的 2000 ms 证明见验证表，它的等待同样带期望模式（`'taiko'`）。
- 临时提交（M1：`83d7b03d8`，fix+2000：`1353cbbc1`）只改 `src/settings/store.ts:136` 一行（`?? 100` 改成 `?? 2000`），在临时 detached worktree 里做出来。worktree 已删，它们不再有分支或 worktree 引用，复现按这一行改即可。M2 的两个临时提交（`3b6728f91`、`7ac949b18`）建了，没跑。301 的两个临时证明提交（修前 301 + 2000 ms：`58b6002a7`；修后 301 + 2000 ms：`4c71a7fd8`）同样只改这一行，也不在任何分支上，worktree 已删。
- check：`ecf60887d` rc=0（svelte-check 1615 个文件 0 错误 0 警告；单测 9876 中 9875 过、1 跳过、0 失败；tools 9/9）。`c938623a6`（并入集成头之后）rc=0（svelte-check 1618 个文件 0 错误 0 警告；单测 9888 中 9887 过、1 跳过、0 失败；tools 9/9）。单测范围是 `src/**/*.test.mts`。`12b1f08d3` 在 `src/` 里只改了 `src/settings/store.ts` 的一行注释（见改动）；单测与 check 结果见验证表。
- 并入的集成头是 `d5ffabaea`。工单写的是 `<pruned>`，派活时本地 ref 是 `6e48f158c`，以合并时的最新为准。合并没有冲突。本段相对集成头的改动只有 `tests/helpers/navigation.ts`（+29）与 `tests/helpers/watch27.ts`（+4/−1）。`c938623a6` 之后、`12b1f08d3` 之前的提交只动 `.scratch/`。`12b1f08d3` 之后并入的集成头 `08a8e8fac`（合并提交 `9cba6dade`）在 `src`、`tests`、`tools` 里没有改动（`git diff 12b1f08d3 9cba6dade -- src tests tools` 为空），所以验证表里的 check 与 ×10 结果对 `9cba6dade` 同样适用。

## 受影响面
- 改动的入口：`reloadToSongSelect`（`tests/helpers/navigation.ts`，判据在这里）与 `openWatch`（`tests/helpers/watch27.ts`，期望值是夹具的模式）。`reloadAndSelectFirst`（`tests/helpers/loader16b.ts:590`）经 `reloadToSongSelect` 覆盖。
- 直接调用这两个名字的文件 67 个（helper 6、spec 61），调用 `openWatch` 的文件 19 个，合计 81 个（清单在 `c-persist345/affected-surface.txt` 的 A、B 两节）。判据对它们一律生效，但只在刷新前模式刚切过时才真等；稳态下 DOM 模式与设置库一致，第一次读就为真，不改变它们的结果。
- 只用裸 `page.reload()`、不经上述入口的 12 个文件（C 节：spec 11、helper 1）不受保护（301 除外，见范围外发现 1）。逐个用 grep（切模式的词、导入的词、非 osu! 标记）并读用例确认：
  - 只有 `tests/301-global-ruleset.spec.ts` 切了模式（`:65` 点 `toolbar-ruleset-taiko`，原 `:69` 裸刷新），已在 `12b1f08d3` 补上刷新前的等待（见范围外发现 1）。
  - `17e-menu-cursor` 的两处裸刷新（`:408`、`:470`，分别在 R1、Z1）所在用例都不导入任何夹具；它的非 osu! 夹具（P2、P2b、K1）所在的用例都不刷新。
  - `05b-menu-bootstrap-pick`、`05c-gameplay-kiai-fountains` 导入的是 osu! 谱（`tests/helpers/menu05b.ts:49` 为 `Mode: 0`）；`38f-global-actions`、`41-first-run` 的导入也都是 osu! 谱（没有非 osu! 标记）；`05b-main-menu-routing`、`05b-menu-tips`、`169-toolbar-always-mounted` 没有导入。
  - `43n-songselect-panel-motion`、`69-hit-lighting` 的非 osu! 标记只是注释或 `.catch(`。
  - `tests/helpers/skin39c-manage.ts` 的 `page.reload()` 只出现在注释里（`:315`、`:359`）。它的调用方里 `21e` 含非 osu! 夹具（已在 D 节跑过），`38g`、`39c-skin-manage`、`toast38b` 只导入 osu! 谱。
- 直接受影响的 spec（D 节，17 个）：含非 osu! 夹具（内联，或导入 E 节的 16 个 helper 模块之一），并调用了上述入口。这是文件级上界，没有逐用例核对它是否真在导入之后刷新。D 节 17 个全部跑过：`ecf60887d` 上 10 个（r1：`122-ux-hud`、`122-ux-hud-shots`、`127-judgement-colour-shots`；r2：`20b-mania-scroll-settings`、`25e-playback-input-feedback`、`27-3-watch-controls`、`47x-taiko-leaderboard-position`；r3：`19b-catch-dash-afterimage`、`39c-catch-gameplay`、`21e-fail-visuals`）；`c938623a6` 上 7 个（r4：`46a-a11y`、`27-3-seek-budget`、`27-3d-catch-up`；r5：`22e-fail-mods`、`39b-imported-skin-gameplay`、`43p-songselect-leaderboard-look`、`49s-star-range-double-click-reset`，结果见验证表）。
- 没有跑、交 leader 全仓回归的：模式相关的其余调用方（`mode-mentioning-reload-callers.txt`，33 个文件，含 5 个 helper，去掉上面已跑的部分）。

## 范围外发现
1. **301 的裸刷新**（已修，`12b1f08d3`）：`tests/301-global-ruleset.spec.ts:65` 点 `toolbar-ruleset-taiko`，`:67` 的 `expect.poll(() => lineOffsetFromActive(page), { timeout: 2000 })` 等的是线的位置，（修前）`:69` 是裸 `page.reload()`。同一类竞态（切模式后马上刷新），但不是导入驱动，也不经 helper，原本在票外、没跑。leader 追加为本段的范围外 1，已修：`:69` 注释，`:70` `waitRulesetPersisted(page, 'taiko')`，`:71` 刷新。`expect.poll` 在谓词一成立就返回，2 秒只是上限，不是等写回的时间。能不能撞上，取决于线滑完的耗时（没测）与防抖写回的先后（本仓默认 100 ms，`src/settings/store.ts:136`；官方 `osu.Framework/Configuration/ConfigManager.cs:354-362` 同为 `Task.Delay(100)`），所以不能当作安全。`:67` 的 2 秒轮询等的是线的位置（`src/shell/Toolbar.svelte:151` 的 500 ms tween 走完），与写回无关，保留。修前 2000 ms 证明与修后结果见验证表。
2. **注释里的「写回防抖 300 ms」过期**（已修，`12b1f08d3`）：`src/settings/store.ts:136` 默认 `options.debounceMs ?? 100`；官方 `ConfigManager.cs:358` 也是 100 ms。测试与 helper 的注释还写 300 ms，初版 grep 筛出 14 个文件、17 处，漏了 3 个文件、5 处（`tests/39c-catch-gameplay.spec.ts:1091`、`39c-skin-manage.spec.ts:364`、`39l-skin-library.spec.ts:102,227,477`）。全量按 `300 ?ms` 复查后共 17 个文件、22 处，已全部改成 100 ms，只改注释；清单见 `git show 12b1f08d3` 的 diff。逐处读过上下文：注释后面的等待（固定延时或 `expect.poll`）都足以覆盖 100 ms 防抖，措辞里也没有依赖 300 的算术。这是注释过期，常数没有问题。其中几处用固定延时等写回（如 `69-hit-lighting.spec.ts:70`、`20b-mania-scroll-settings.spec.ts:481`、`32f-settings-revert.spec.ts:123`、`05c-gameplay-kiai-fountains.spec.ts:101`），与票面「不用固定延时」的做法不同，本段没动。
3. **`src/settings/store.ts:131` 的引用错位**（已修，`12b1f08d3` 改为 `:627`）：它引 `tests/39b-imported-skin-gameplay.spec.ts:666`，实际的 pagehide 实测注释在 `:627`（`:666` 是像素断言）。票面 `345-reload-before-ruleset-persist.md:16` 也写了 `:666`。官方依据：`osu.Framework/Configuration/ConfigManager.cs:385-392`，`Dispose` 同步 `Save`，这是退出时的保存；浏览器的 `pagehide` 不保证提交是平台限制，没有官方对应物。
4. **`gotoSongSelect` 是 `page.goto`，同样不等落盘（全仓没查）**：`tests/helpers/navigation.ts:65`。若有用例切了模式后直接调它、不经 reload，会撞同一竞态。本段没有查全仓这样的调用。官方依据同 3：退出保存在 `ConfigManager.cs:385-392`，浏览器没有这条路径。
5. **解绑函数的注释行号过期**（已修，`73cc5bc54`，leader 裁定）：`src/settings/store.ts:113` 现在是 `defaultSubscribePageHide` 里的 `visibilitychange` 处理函数（函数从 `:111` 起），不是解绑。「卸载时不 flush」指 `bindPersistence` 返回的解绑函数（`:168`，正常运行不调用，只给测试清理用），它取消计时器并丢掉待写的值、不写回；这句话本身是对的，但读者可能把「卸载」读成页面卸载，而页面隐藏时的 flush 在 `:164`（订阅）与 `:111-123`（默认订阅）。引用它的有 `tests/17e-menu-cursor.spec.ts:467`、`tests/32d-settings-entries.spec.ts:36`（都带 `:113`），以及 `33a-i18n.spec.ts:24`、`41-first-run.spec.ts:32`、`50b-analysis-revert.spec.ts:70`（不带行号）。已改成「页面隐藏时的写出不保证提交（见 `store.ts` `bindPersistence` 头注释）」；05b:36 没有这句，未改。
