# c-maint300：设置页维护分区（五个动作）

分支 `impl/c-maint300`，基线 `9b17b2773`。证据在 `c-maint300/`（同名子目录）。

## 结论

- 票面的五项都做了：恢复全部隐藏难度（直接执行，不弹确认、不提示）；删全部谱面、删全部皮肤、删全部成绩、删全部模组预设（四个危险动作先开按住确认框，短按无效）。
- 抽屉开在选歌页上点击：存储清空；选歌页根节点不重挂载；轮播列表在恢复隐藏与删成绩两条里也不重挂载（删全部谱面时列表换成空状态，按设计）；模组预设列重读；删空后清掉选中。
- 端到端 `tests/300-maintenance-section.spec.ts` 六条在远端 GPU 上全部通过（并入后的 `524d6eb06` 上 6/6；`32d`、`117` 同批 34 条全过）。
- `npm run check` 在 `524d6eb06` 上退出 0。代码的末次提交是 `<pruned>`，它只改了两处注释（见「提交」）。
- 远端回归：清单 A 在 `d030122f`（并入前）上 105/105，清单 B 22/22。`123` 的入场曲线是既有抖动，基线 `9b17b2773` 上同样会失败（见「既有抖动」）。
- 按键子面板打开时侧栏收成 70 宽，英文 `Maintenance` 放不下，现在截成 `Maintena…`；平时侧栏是 170 宽，它完整显示。这一处是口味的取舍，待项目负责人裁定（见「待定」）。

## 提交

| SHA | 内容 |
| --- | --- |
| `986a9b054` | 只含测试（先红）：在基线代码上应失败 |
| `0ebc25fee` | 实现：存储函数、库已变通知、设置分区与搜索表、i18n、选歌页与模组预设列的响应 |
| `9a62ae20a` | 第一次并入集成分支（`f351ff71d`）；集成分支多出的那一个提交只改一个票文件（333，`.scratch/rebuild/issues/333-frame-statistics-overlay.md`），无冲突 |
| `6e43c7e6a` | 修 spec：`idbCount` 参数的类型标注，fixture 的作者名改成中性字符串 |
| `2058dba2a` | 收尾：成绩用例接上音轨时间钩子；存量 `32d` 计入维护分区；收起态英文省略号 |
| `d030122f` | spec：轮播列表（`beatmap-sets`）单独打记号，恢复隐藏与删成绩两条验证列表节点没有重挂载 |
| `524d6eb06` | 并入最新的集成分支 `rebuild/lanes-2026-10-01`（至 `<pruned>`）。交付前并入一次：上一次并入之后，集成分支又前进了（310 等段并入） |
| `<pruned>` | 注释：收起态截断的示例改成截图里的 `Maintena…`，官方文字位置照源码写（只改注释，代码不变） |
| 最后一个提交 | 本报告与证据；代码与 `<pruned>` 相同（`git diff --stat <pruned> HEAD` 只列 `.scratch/…/c-maint300*`） |

## 核对：票面说法与官方

官方参照为 `pinned-b11b274d`。票面的行号基本都对得上，下面是我们在代码和注释里引用的位置。

| 项 | 官方 | 结论 |
| --- | --- | --- |
| 分区位置 | `SettingsOverlay.cs:46`：Maintenance 在 Online 之后、Debug 之前 | 本仓没有 Online，接在图形之后 |
| 小节与顺序 | `MaintenanceSection.cs:22-33`：General、Beatmaps、Skins、Collections、Scores、ModPresets | 做四个（Beatmaps、Skins、Scores、ModPresets）；General 与 Collections 按票面「不做」 |
| 小节标题 | `BeatmapSettings.cs:15`、`SkinSettings.cs:14`、`ScoreSettings.cs:14`、`ModPresetSettings.cs:20` | 与代码注释一致 |
| 恢复全部隐藏 | `BeatmapSettings.cs:69-74`；`BeatmapManager.cs:277` `RestoreAll` | 不弹确认、不提示；只清隐藏记录，已游玩与收藏不动 |
| 删谱面 / 皮肤 / 成绩 | `BeatmapSettings.cs:26-35`（`beatmaps.Delete()`）；`SkinSettings.cs:21-30`（`skins.Delete()`）；`ScoreSettings.cs:21-30`（`scores.Delete()`） | 对应各存储的「全部」函数；删成绩同时清记录与回放 |
| 模组预设 | `ModPresetSettings.cs:36-102`；空时的提示 `:75` | 为空时给「没有可删」提示，删掉时给「已删除」提示（toast 代替官方通知） |
| 确认框 | `MassDeleteConfirmationDialog.cs:13-18` 继承 `Overlays/Dialog/DangerousActionDialog.cs`；标题 `DialogStrings.CautionHeaderText`，按钮 `DialogStrings.Confirm` / `Cancel`（`:33`、`:41`、`:46`） | 用本仓 `ConfirmDialog` 的 dangerous 模式（按住确认）；英文按官方 `DialogStrings`（`Caution` / `Yes. Go for it.` / `No! Abort mission`），zh/ja/ko 自写 |
| 按钮宽度 | `SettingsButtonV2.cs:18` `RelativeSizeAxes = Axes.X` | r1 截图发现按钮只跟文字宽，改为整列宽（见「截图」） |

票面「已知偏离」里的几条（删谱面硬删、不动成绩与隐藏记录、英文照官方 `MaintenanceSettingsStrings` 与 `DeleteConfirmationContentStrings`）都按票面做了。确认框的按钮文字票面没有写，我们用官方 `DialogStrings`，这一点在上面的表里。

## 先红

- 单元（`986a9b054`，即基线代码加新测试）：`src/scores/scoreStore.test.mts` 与 `src/storage/maintenanceDeleteAll.test.mts` 整文件加载失败（`deleteAllScores` 未导出；`localLibraryChanged.ts` 不存在）；`src/settings/settingsSearch.test.mts` 四条失败（分区与小节顺序、结构不变量、「皮肤」、「delete」搜索）；`src/skin/currentSkin.library.test.mts` 一条失败（删除全部皮肤）。证据 `c-maint300/unit-red-at-581bebc57.txt`。
- 端到端，两轮：
  - `986a9b054` 上的 spec 漏装音轨钩子，第 6 条死在 `playSliderRound` 里（`__owCurrentTrackTimeMs is not a function`），不是死在维护按钮上，这一条的红是错误的原因。证据 `c-maint300/e2e-red-at-581bebc57.txt`。
  - 临时提交 `4d105826`（基线代码 `986a9b054` 加最终的 spec，不在任何分支上）：六条全红，各自死在自己的断言上。第 1 条 `settings-section-maintenance` 不存在；第 2–5 条各自的维护按钮（`settings-maintenance-restore-hidden`、`-delete-beatmaps`、`-delete-skins`、`-delete-mod-presets`）点不到；第 6 条打完一局、回放已写入（`replays` 为 1）之后，死在点击 `settings-maintenance-delete-scores` 上，之后的 IDB 检查没有执行。证据 `c-maint300/e2e-red-b-base-with-final-spec.txt`。
- 绿：`524d6eb06` 上 `npm run check` 通过；远端 e2e 六条通过（见下）。

这一段的先红是按提交顺序做的：先提交用例，再提交实现。红的结果是在基线代码上跑的（检出 `986a9b054` 或临时提交），不是在工作树里改了再还原。

## 门禁与远端回归

`npm run check`（`524d6eb06`，并入后）：exit 0；svelte-check 0 错误 0 警告；tsc 0 错误；单元 9727（9726 通过，1 跳过：默认跳过的联网用例「真实谱面 801165」，与本段无关）；tools 9/9。摘要见 `c-maint300/check-0050a3de.txt`。并入前，在 `d030122f` 上也跑过一次，exit 0（`c-maint300/check-688d1d7.txt`）。

`<pruned>` 只改两处注释，没有单独再跑一遍；本报告所在的最后一个提交，它的 check 与远端复跑结果写在交付的返回里（报告写不进它自己的 SHA）。

远端（远端 GPU，标签与证据）：

| 标签 | 代码 | 清单 | 结果 | 证据 |
| --- | --- | --- | --- | --- |
| `c-maint300-m1` | `524d6eb06`（并入后） | 300 spec、32d、117 | 34/34 通过（300 的 6 条、32d 的 18 条、117 的 10 条） | `remote-m1-0050a3de.txt` |
| `c-maint300-a-g` | `d030122f`（并入前） | 清单 A：新 spec + 123、32c、32d、253、230、49y、33a、33c（9 个文件） | 105/105 通过 | `remote-a-688d1d7.txt` |
| `c-maint300-b-g` | `d030122f`（并入前） | 清单 B：05b、library-management、22j-mod-presets、local-scores、39l-skin-library | 22/22 通过 | `remote-b-688d1d7.txt` |
| `c-maint300-a-fin` | `2058dba2a` | 清单 A | 104 通过，1 失败（123 入场曲线） | `remote-a-fin-93ee044.txt` |
| `c-maint300-b-fin` | `2058dba2a` | 清单 B | 22 通过 | `remote-b-fin-93ee044.txt` |
| `c-maint300-123x3`、`c-maint300-123final-x6` | `2058dba2a` | 123 的 `I 入场曲线` 单条，×3 与 ×6 | ×3：2 过 1 失败；×6：5 过 1 失败 | `remote-123-x3-93ee044.txt`、`remote-123-x6-93ee044.txt` |
| `c-maint300-123base-x6` | `9b17b2773`（基线） | 同一条，×6 | 4 过 2 失败 | `remote-123-x6-base-637bd9f.txt` |

更早的一轮（`9a62ae20a`，修之前）：清单 A 六条失败，原因是 spec 漏装音轨钩子（成绩用例）、32d 的分区数还是 8（现在是 9，这是预期变化）、以及 123 一次。证据 `remote-a-at-41aef841-failures.txt`。

`c-maint300-a-final` 这个标签在 `6e43c7e6a` 上跑到一半就被中止了（之后的提交已经取代它），不计入结果。

### 既有抖动：123 入场曲线

`123` 的 `I 入场曲线` 用逐帧最大误差对 OutQuint 做拟合，阈值 0.05（`tests/123-settings-drawer.spec.ts:367`）。失败时的误差：`2058dba2a` 上 0.0506（A 清单）、0.0633（×3）、0.0506（×6）；基线 `9b17b2773` 上 0.0578、0.0617（×6 中 2 次失败）。`2058dba2a` 上这条一共跑了 10 次（A 清单 1 次、×3 三次、×6 六次），失败 3 次；`d030122f` 的清单 A 里它这次通过。

这条用例我们没有改，它在基线上同样抖动，不是本段引入的。阈值与统计量的问题不在本票内处理，记在「旁支」里。

## 截图（四轮）

截图用的是临时 spec 经 `tools/local/e2e.mjs` 跑的（同一构建、同一浏览器锁），不是派工单写的 `tools/local/shot.mjs`；原因见「偏差」。

- r1（中文，`shot-r1-zh-*`）：按钮只跟文字宽，不铺满设置列 → 改成整列宽（`SettingsButtonV2.cs:18`）。
- r2（中文，`shot-r2-zh-*`）：整列宽后的分区、确认框（「确认（按住确认）」「取消」）、搜索「delete」。
- r3（英文，`shot-r3-en-*`）：英文文案按官方 `DialogStrings` 改成 `Yes. Go for it.` / `No! Abort mission`；搜「delete」命中四个删除动作。
- r4（英文，收起态，`shot-r4-en-4-collapsed.png`）：收起态侧栏里 `Maintenance` 显示为 `Maintena…`，其余分区名完整（见「待定」）。

搜索时非当前分区会变暗（`r2`、`r3` 的 `3-search`）：这是 `SettingsSection.cs:30` 的 `inactive_alpha = 0.8`，官方同样对非当前分区变暗，与本段无关，没有改。

## 「不重挂载」的覆盖范围

- 选歌页根节点（`song-select`）的记号：恢复隐藏、删谱面、删成绩三条有。它证明整页没有重挂载，但不能证明子节点（轮播）没换。
- 轮播列表（`beatmap-sets`）的记号：恢复隐藏与删成绩两条有。删全部谱面时列表会换成空状态（`SongSelect.svelte` 里 `sets.length === 0` 的分支），这是设计，所以那一条只看根节点与「列表清空」。删全部皮肤没有集合，列表不在场，不适用。删模组预设的用例没有断言重挂载。

## Impeccable

`detect --json` 对改动的 `SettingsScreen.svelte`、`SongSelect.svelte`、`ModPresetColumn.svelte`：两条 advisory，都是 `bounce-easing`，在 `SettingsScreen.svelte:2201` 与 `:2628`。在 `<pruned>` 上复跑，结果不变（`c-maint300/impeccable-821b7aa.txt`）；`2058dba2a` 上的那一轮见 `c-maint300/impeccable-93ee044.txt`。两处在基线就有（`:2090`、`:2517`，同一组 `cubic-bezier`），分别对应官方 `OutElasticHalf`（设置导航指示条）与 `OutElasticQuarter`（开关）的过冲曲线（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:129`、`:132`）。按官方参数保留，没有加忽略项。`SongSelect.svelte` 与 `ModPresetColumn.svelte` 无发现。

## 受影响的 spec 面

- 新增：`tests/300-maintenance-section.spec.ts`（六条：结构与搜索；恢复隐藏难度；删谱面的短按与按满；删皮肤；删模组预设的两种提示与预设卡同时消失；删成绩前先真实打一局）。
- 改动：`tests/32d-settings-entries.spec.ts`（S1 的分区、导航、小节顺序加入维护；E6a2 的分区数 8 → 9，注释补充 `Maintenance` 在收起态的截断）。
- 单元：`src/storage/maintenanceDeleteAll.test.mts`（新）；`src/scores/scoreStore.test.mts`、`src/skin/currentSkin.library.test.mts`、`src/settings/settingsSearch.test.mts`（改）。
- 回归：`123`（既有抖动）、`32c`、`253`、`230`、`49y`、`33a`、`33c`、`05b`、`library-management`、`22j-mod-presets`、`local-scores`、`39l-skin-library`，在并入前的 `d030122f` 上通过（123 这次通过，见「既有抖动」）。
- 并入的集成分支带来的改动（310 的主菜单提示卡：`MenuTipDisplay`、`BootPrecompile`、`tests/117-main-menu-ux.spec.ts`、新增的 `tests/310-menu-tip-card.spec.ts` 等）：并入后本段只跑了 300、32d、117，34 条全过。其余存量 spec 的全仓回归由 leader 跑（派工单约定）。

## 偏差

- 截图：派工单要求用 `tools/local/shot.mjs` 截三轮。我们先用它，但截图脚本拿到的是全新访客，首访向导（`first-run-setup`）挡住主菜单：`shot.mjs` 只负责构建与起 preview，截图脚本自己起浏览器，harness 没有提供 e2e 配置里那样的存储预置（`firstRunDismissedStorage`，`playwright.isolated.config.ts:52`）。三轮（加一轮收起态）实际用 `tools/local/e2e.mjs` 跑临时 spec 截图，构建与浏览器锁与 `shot.mjs` 相同。
- 本地 e2e：工作机是软件渲染（SwiftShader），成绩用例（第 6 条）在本地进不了游玩（`data-play-state` 停在 `loading`），所以它的证据只来自远端 GPU。
- 32d 的两条期望（S1 的顺序、E6a2 的分区数）是有意的：新分区加入后，原来的 8 个分区变成 9 个。

## 待定

- 现状：按键子面板打开时，侧栏收成 70 宽（`SettingsScreen.svelte` 的 `.settings-screen.subpanel-open .settings-nav`，宽度 `--sp-collapsed-width`），英文 `Maintenance` 放不下，截成 `Maintena…`，不溢出、不拆词；多词名照常折行（`.settings-nav-item:lang(en) .settings-nav-label`；r4 截图可见）。平时侧栏 170 宽（`app.css` 的 `--settings-sidebar-width`），`Maintenance` 完整显示。这一条和 33 段 C 的做法有关：那里为日文与英文的长名字把 nowrap 加省略号换成了折行；英文单词内部没有空格可以折，所以这里只能截断，等于在英文上部分地撤回了 33 段 C。
- 官方这一块（参考树 `pinned-b11b274d`）：收起宽 70（`SettingsSidebar.cs:22`，`ExpandingContainer.cs:41`）；文字左缘在 x=60（`SidebarIconButton.cs:75-92`）；内容放在滚动容器里，滚动容器默认遮罩（osu-framework 参考树 HEAD `a0b031e` 的 `ScrollContainer.cs:206`）。所以官方收起时也只露文字开头约 10 px，并不是完整的图标视图。官方侧栏不会悬停展开（`SettingsSidebar.cs:27`，`ExpandOnHover => false`），所以「悬停显示全名」要新做。
- 选项：（1）保持省略号，推荐：截断只在子面板打开时出现，平时全名可见，省略号让人看出是被截的；（2）收起时只露首字母：与官方的裁切最接近（约 10 px），但这一项只剩一个字母，容易像多余的字符；（3）收起时 hover 显示全名：要新做一个提示，官方没有这个行为。这是口味的问题，由项目负责人裁定；平时（170 宽）的显示不受影响。

## 旁支

- `tools/local/shot.mjs` 的 harness 不提供首访存储预置，截图脚本拿到的是全新访客，首访向导会挡住主菜单（`shot.mjs` 全文 90 行，无 `storageState`；e2e 配置在 `playwright.isolated.config.ts:52` 有预置）。建议 harness 提供同样的预置，或在截图脚本的模板里写明要自己预置。
- `tests/123-settings-drawer.spec.ts:367`（I 入场曲线）：阈值 0.05 处于抖动范围内，基线 6 次中 2 次失败、`2058dba2a` 上 10 次中 3 次失败（见「既有抖动」）。这不是本票的问题，但回归会时红时绿，需要单独处理（改统计量或改阈值，都是测试设计的事）。
- 票面「不做」之外的官方内容：Maintenance 的 General（导入文件、延迟认证等）与 Collections（删除全部收藏夹）未做，删除全部视频也未做（票面已写明）。
