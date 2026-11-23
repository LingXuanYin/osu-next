# c-maint300：设置页维护分区（五个动作）

分支 `impl/c-maint300`，基线 `9b17b2773`。第一轮交付在 `d1af33b3e`；协调者的审查意见（第二轮，11 条）在它之上补改，末次代码提交是并入集成分支之后的 `3a52939a7`，本报告与第二轮证据在它之后的提交里。证据在 `c-maint300/`（同名子目录）。

## 结论

- 第三轮（协调者复审，四项）全部做了，逐条见「第三轮」：两行互换（49t）、点唱机同步改为 `.then(ok).catch(report)`、两条 e2e（暂停中删谱面后打完一局；删除失败后按钮恢复可点）、报告的两处修正与已知差异。集成分支在本轮前进到 `<pruned>`（其间 23 个提交，都是 308 的 mod 卡悬停提示）。并入一次，合并提交 `00bc73ecf`（no-ff）；`ModPresetColumn.svelte`、`SongSelect.svelte` 两处自动合并、没有冲突，所以在合并后的提交上重跑了 `npm run check` 与 300、32d、117：`00bc73ecf` 上 check exit 0，300、32d、117 共 38/38（远端，见「门禁与远端回归」）。
- 第二轮（协调者审查意见 1–11）全部做了，逐条见「第二轮」。做法上有一个要点：删谱面仍先删字节（我第一版先删索引，核对 `reconcileLibrary` 后撤回：它会把只剩字节的集合当缺索引重建回来，删除就被复活了）；「删到一半失败」的结果由 `finally` 清掉字节已删的索引来达到。确认文案按意见补上「此操作无法撤销」，并按要求写明它与官方文案的差别（官方软删除，本仓硬删除）。
- 并入集成分支 `rebuild/lanes-2026-10-01` 的 `4acdc89e2` 一次，合并提交 `3a52939a7`。在 `3a52939a7` 上：`npm run check` 退出 0（单元 9774 通过、1 跳过；tools 9/9）；远端清单 A 106/107（唯一失败是 `123` 的入场曲线，既有抖动，同一提交上复跑 3 次全过）；清单 B 97/97；`300`、`32d`、`117` 36/36。
- 第二轮的 300 spec 在远端 `78b62fb11`（并入前）7/7 通过，含新增的「动作进行中五个按钮置灰」。第一轮的 300 spec 是六条，第二轮加到七条，第三轮加到九条（暂停中删全部谱面；删除失败后按钮恢复可点）。
- 票面的五项都做了：恢复全部隐藏难度（直接执行，不弹确认、不提示）；删全部谱面、删全部皮肤、删全部成绩、删全部模组预设（四个危险动作先开按住确认框，短按无效）。
- 抽屉开在选歌页上点击：存储清空；选歌页根节点不重挂载；轮播列表在恢复隐藏与删成绩两条里也不重挂载（删全部谱面时列表换成空状态，按设计）；模组预设列重读；删空后清掉选中。
- 端到端 `tests/300-maintenance-section.spec.ts` 六条在远端 GPU 上全部通过（并入后的 `524d6eb06` 上 6/6；`32d`、`117` 同批 34 条全过）。
- `npm run check` 在 `524d6eb06` 上退出 0。代码的末次提交是 `<pruned>`，它只改了两处注释（见「提交」）。
- 远端回归：清单 A 在 `d030122f`（并入前）上 105/105，清单 B 22/22（当时 `05b` 只展开成 `05b-confirm-dialog-stacking` 一个 spec，见「第二轮」远端部分的说明）。`123` 的入场曲线是既有抖动，基线 `9b17b2773` 上同样会失败（见「既有抖动」）。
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
| `c70ef5714` | 第二轮的红：改动通知收尾、通道互不串台、删到一半的索引与字节顺序、删全部的返回值、旧版皮肤记录、点唱机跟着库走（12 条失败，2 个新模块未建） |
| `da217df76` | 改动通知通道（`changeChannel.ts`）；库与模组预设各一条；删全部返回是否真删了；皮肤删旧版单条记录 |
| `646097c7c` | 点唱机：`retainPresent`、`jukeboxLibrarySync.ts`，App 挂载时接上 |
| `9bd3ba5c8` | 设置页：完成提示、五个按钮动作中置灰、失败也通知、模组预设只通知预设列；确认文案（四语言） |
| `<pruned>` | 选歌页：`clearSelection` 清 `heldPending`；`refreshOnResume` 注释改现状 |
| `9be25f0d8` | e2e 与 32d：前后对比、完成提示、置灰用例、E6a2 补 ko |
| `6a27f901c` | 删谱面：先删字节、索引跟着删（撤回先删索引的做法） |
| `<pruned>` | 点唱机在库判定改为 raw；App 与选歌页注释按现状 |
| `78b62fb11` | e2e 修正：隐藏行等待、模组预设记号位置、`idbCount` 不 open 不存在的库 |
| `3a52939a7` | 并入集成分支 `4acdc89e2`（no-ff，只一次） |
| `4306571d1` | 第三轮：`deleteAllBeatmapSets` 先读 meta 键、再读 raw 键；`syncJukeboxToLibrary` 改 `.then(ok).catch(report)`；两条单测先红后绿 |
| `1b13d02ff` | 第三轮 e2e：暂停中删全部谱面后打完一局、成绩照常写入；删除失败后五个按钮恢复可点、修好再点能删掉 |
| `1db1c912c` | 第三轮：单测里 `.mts` 的泛型箭头改成 `function` 声明（`1b13d02ff` 上 `tsc` 报 TS7060）；门禁与 check 跑在它上面 |
| `40def7aa8` | 第三轮 e2e：关设置改点「关闭」并等抽屉收起（不再等选歌页）。恢复仍用 `resume()`，门出来后没人点它 |
| `0917637b1` | 第三轮 e2e：暂停前把指针挪到游玩区外。做法不成立（游玩区盖满视口，前置检查报错），已在下一个提交撤回 |
| `8d6ab3467` | 第三轮 e2e：恢复走恢复门，点橙色光标放行（同 128 道）。门禁里设置被打开（推断是点到了工具栏，见「旁支」） |
| `9147ec855` | 第三轮 e2e：恢复前把指针挪到游玩区中间。无效：暂停之后挪指针，门上的光标没有跟过去；`hover()` 被工具栏「设置」截住 |
| `1ec0ac739` | 第三轮 e2e：暂停前（游玩中）把指针挪到游玩区中间；`hover()` 与 `click()` 的命中检查在光标中心通过；单条用例通过 |
| `00bc73ecf` | 并入集成分支 `<pruned>`（no-ff，本轮只并这一次）；代码的末次提交，门禁与 check 跑在它上面 |
| 最后一个提交 | 第三轮的报告与证据；代码与 `00bc73ecf` 相同（`git diff --stat 00bc73ecf HEAD` 只列 `.scratch/…/c-maint300*`） |

## 第三轮：协调者复审（四项）

协调者的复审结论是「没有查出崩溃或丢成绩的路径」，并要求做下面四项。落点与验证如下。

| 意见 | 做了什么 | 在哪 | 验证 |
| --- | --- | --- | --- |
| 1 两行互换（49t） | `deleteAllBeatmapSets` 改为先读 meta 键、再读 raw 键，和 `reconcileLibrary` 同一次序；注释写明原因：导入是「先写 raw、再写 meta」，倒过来读时，两次读之间的一次导入会让它的索引被 `finally` 删掉 | `src/storage/library.ts`（`deleteAllBeatmapSets`） | 单测先红后绿（`maintenanceDeleteAll.test.mts`「两次键集合读取之间有一次导入…」）。代码未改时红在「集合 c 还有字节，索引却被删了」，输出见 `unit-red-r3.txt` |
| 2 `.then(ok).catch(report)` | `readSetIds().then(ok).catch(report)`：`retainPresent` 自己抛的错也交给 `report`，不再冒成未处理的拒绝 | `src/shell/jukeboxLibrarySync.ts` | 单测先红后绿（`jukeboxLibrarySync.test.mts`「retainPresent 自己抛错…」）。代码未改时：未处理的拒绝，`reported` 为空 |
| 3a 暂停中全删 → 继续 → 打完 | e2e：开局后在游玩中把指针挪到游玩区中间，再暂停（Escape）→ Ctrl+T 呼出工具栏 → 设置 → 删全部谱面（按住确认）→ 关抽屉（点「关闭」）→ 继续（Escape；门出现就点橙色光标，同 128 道）→ 打完一局（`playSliderRound`）→ 结算 → 回选歌页。断言：谱面库清空；成绩仍写入（1 条）；没有页面错误 | `tests/300-maintenance-section.spec.ts`（第 8 条） | 远端门禁，见「门禁与远端回归」的第三轮表 |
| 3b 删除失败后按钮恢复可点 | e2e：只让谱面库的 `delete` 抛配额错误（计数证明动作确实跑到了失败那一步）。断言：出现存储失败提示；谱面还在；五个按钮 `toBeEnabled`。恢复原函数后再点一次：「已删除全部谱面！」，库清空 | `tests/300-maintenance-section.spec.ts`（第 9 条） | 同上 |
| 4 报告 | 第 176 行改为「跟拍不断：`beatSyncSource()` 不看 `currentIndex`」（并给出控制点的清空点）；第 194 行旁支改为官方对照结论；全删后的循环与 `next` 空操作写进「已知差异」（`MusicController.cs:149-156`） | 本报告「偏差」「旁支」 | 官方行号逐条读过：`Player.cs:559`、`ResultsScreen.cs:49`、`MusicController.cs:149-156`；本仓行号读过：`jukebox.ts:495-497`、`596`、`684`、`731`、`1016`、`1087`、`1107` |

另外：`1b13d02ff` 上 `npm run check` 红在 `tsc`（`maintenanceDeleteAll.test.mts(108,37)`，TS7060：`.mts` 里的泛型箭头）。改成 `function` 声明后，在 `1db1c912c` 上重跑，check 通过。这是我的疏漏，已修。

## 第二轮：协调者审查意见 1–11

协调者的审查结论是「小改后通过」，四个动作碰的库都对；下面是 11 条意见（必改 6 条、顺手修 5 条）的落点。「验证」写的是哪一层在断言它。

| 意见 | 做了什么 | 在哪 | 验证 |
| --- | --- | --- | --- |
| 1 失败也通知 | 设置页两处 `runMaintenance` / `runRestoreAllHidden` 的改动包在 `afterLocalLibraryChange` 里（`changeChannel.ts` 的 `after` 是 try/finally，成功失败都通知一次）；删到一半失败时，字节已删的索引在 `finally` 里跟着删 | `SettingsScreen.svelte`、`changeChannel.ts`、`storage/library.ts` | 单测：`maintenanceDeleteAll.test.mts` 的「删到一半失败：本地库已变通知照样发出一次」「删除全部谱面：字节删到一半失败时…」；`changeChannel.test.mts` 的失败用例 |
| 2 完成提示 | 谱面、皮肤、成绩各一条「已删除全部…！」与「没有可删除的…！」，四语言；`deleteAll*` 返回是否真的删了东西，设置页据此选提示 | `i18n/strings/settingsScreen.ts`、`i18n/locales/{zh,ja,ko}/settingsScreen.ts`、`SettingsScreen.svelte` | 单测的返回值；e2e 第 3、4、6 条各删两次，断言两条提示 |
| 3 不可撤销文案 | 谱面、模组预设的确认文案补上「此操作无法撤销」这一句（zh「此操作无法撤销！」、ja「この操作は取り消せません！」、ko「이 작업은 되돌릴 수 없습니다!」、en「This cannot be undone!」）。理由见「偏差」 | `i18n` | 文案没有单测，e2e 没有断言确认框文案 |
| 4 动作中置灰 | `maintenanceBusy` 为真时五个按钮都 `disabled`；收尾时等一拍，焦点落空的还给触发按钮（`endMaintenance`） | `SettingsScreen.svelte`（标记、`.maintenance-button:disabled` 样式） | e2e 第 7 条：用读写事务握住谱面库，动作停在读库，五个按钮 `toBeDisabled`；释放后 `toBeEnabled` |
| 5 点唱机随库走 | `JukeboxPlayer.retainPresent`：不在库里的非当前曲目立刻拿掉，当前曲目留到离开它的那一刻；`next` / `prev` / `play` / `ensurePlaying` 都不落到已删的谱面上；`setQueue` 保留被删的当前曲目；`stop` 时一并拿掉。`syncJukeboxToLibrary` 订阅库已变，读 raw 键集合，先发出的读不覆盖后发出的 | `shell/jukebox.ts`、`shell/jukeboxLibrarySync.ts`、`App.svelte` | 单测：`jukebox.test.mts` 的五条 retainPresent / setQueue 用例（含标题里「下一首不去放已经没有的谱面」的那条）；`jukeboxLibrarySync.test.mts` 两条。e2e 不覆盖，见「偏差」 |
| 6 预设不触发刷新 | 模组预设走自己的通道（`mods/modPresetsChanged.ts`），`ModPresetColumn` 只订阅它，不再经过 `localLibraryChanged` | `mods/modPresetsChanged.ts`、`screens/ModPresetColumn.svelte` | 单测：两条通道互不串台；e2e 第 5 条断言选歌页根节点与轮播记号都还在 |
| 7 heldPending | `clearSelection()` 同时把 `heldPending` 清成 `null` | `screens/SongSelect.svelte` | 代码审阅（组件内状态，没有单测） |
| 8 refreshOnResume 注释 | 改为现状：`onLocalLibraryChangedBySettings` 是组件级订阅，挂起时不撤掉，挂起期间就已经照新的读了 | `screens/SongSelect.svelte` | 代码审阅 |
| 9 旧版皮肤记录 | `deleteAllSkins` 先删 `osu-web-skin/imported` 的 `current`（迁移没成功、还留着的那条），再删库里的；返回是否真的删了东西 | `skin/currentSkin.ts` | 单测：用真的 .osk 夹具，删全部后重启不会迁回来；突变检验（见「先红」） |
| 10 idbCount 前后对比 | 每个动作前后数 11 个相关对象库，只允许它该动的库变化；删谱面保留隐藏与已玩记录（删谱面的用例先隐藏一个难度、种一条已玩记录） | `tests/300-maintenance-section.spec.ts` | 远端 300 spec（7/7） |
| 11 E6a2 补 ko | 语言循环加上 `['ko', 'ko-KR']` | `tests/32d-settings-entries.spec.ts` | 远端：与 300、117 合跑 36/36 |

第二轮的 e2e 断言只看它该看的：删谱面的短按与按满、两次删除的提示、隐藏与已玩记录保留；选歌页、轮播的记号都在。删除全部的 `idbCount` 变化集合写死在每个用例里（`changedStores`），任何多动了的库都会红。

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
- 第二轮的单元红（`c70ef5714`，代码还没改）：`ℹ tests 153`、`pass 141`、`fail 12`，另有 `changeChannel.ts`、`jukeboxLibrarySync.ts` 两个新模块整文件加载失败（`ERR_MODULE_NOT_FOUND`）。证据 `unit-red-at-bd36d264c.txt`。
- 第二轮的 e2e 没有留下先红的远端记录。保留的第二轮 300 spec 远端结果只有 `78b62fb11` 上的 7/7（`remote-smoke-bf1b4fb0.txt`）。这是方法上的缺口，记在「偏差」。
- 皮肤旧记录用例的红要重做：第一版夹具的字节不合法（`[9, 9]`），`loadOsk` 解不开，所以恢复那一步不管删没删都不迁，断言等于没测。换成真的 .osk 之后，在工作树里临时去掉旧记录的删除，跑这一条：红在「旧版单条记录已经删掉」上（`actual: true, expected: false`），不是在返回值上。证据 `red-mutant-skin-legacy.txt`（突变检验，跑完 `git checkout` 还原，树干净）。

这一段的先红是按提交顺序做的：先提交用例，再提交实现。红的结果是在基线代码上跑的（检出 `986a9b054` 或临时提交），不是在工作树里改了再还原。

## 门禁与远端回归

`npm run check`（`524d6eb06`，并入后）：exit 0；svelte-check 0 错误 0 警告；tsc 0 错误；单元 9727（9726 通过，1 跳过：默认跳过的联网用例「真实谱面 801165」，与本段无关）；tools 9/9。摘要见 `c-maint300/check-0050a3de.txt`。并入前，在 `d030122f` 上也跑过一次，exit 0（`c-maint300/check-688d1d7.txt`）。

`<pruned>` 只改两处注释，没有单独再跑一遍；本报告所在的最后一个提交，它的 check 与远端复跑结果写在交付的返回里（报告写不进它自己的 SHA）。

第三轮（代码末次提交 `00bc73ecf`，并入之后；远端 GPU。第 8 条失败的几轮，远端日志留在门禁目录，没有入库；清单 A、B 这一轮没有重跑，协调者的意见里写了不用重跑）：

| 标签 | 代码 | 清单 | 结果 | 证据 |
| --- | --- | --- | --- | --- |
| `c-maint300-r3-m3-6e45370` | `1db1c912c`（e2e 的第一版，`1b13d02ff` 加的） | 300、32d、117 | 37 通过，1 失败：第 8 条「暂停中删全部谱面」在 `closeSettings` 等选歌页超时（暂停中不在选歌页，是测试的错） | 未入库 |
| `c-maint300-r3-m3-ccf03de` | `40def7aa8` | 同上 | 37 通过，1 失败：第 8 条在 `resume()` 的 `playing` 等待上超时，停在 `resumeGate`（这一版恢复仍只按 Escape，没有点门） | 未入库 |
| `c-maint300-r3-m3-f19941` | `0917637b1` | 同上 | 37 通过，1 失败：第 8 条的前置检查「游玩区盖满视口」抛错（做法不成立，已撤回） | 未入库 |
| `c-maint300-r3-m3-99939e` | `8d6ab3467` | 同上 | 37 通过，1 失败：第 8 条停在 `resumeGate`（点了门上的光标，没有放行）；快照里工具栏「设置」为 expanded，设置被打开（推断：点到了工具栏，未量坐标；见「旁支」） | 未入库 |
| `c-maint300-one-a73834` | `9147ec855` | 只跑第 8 条 | 失败：`cursor.hover()` 被工具栏「设置」截住（Playwright 的命中检查） | 未入库 |
| `c-maint300-one-6746694` | `1ec0ac739` | 只跑第 8 条 | 通过（27.2 秒） | 未入库 |
| `c-maint300-r3-m3-6746694` | `1ec0ac739` | 300、32d、117 | 38 通过（300 九条、32d 十九条、117 十条，8.0 分钟） | 未入库 |
| `c-maint300-merge-cb358ec` | `00bc73ecf`（并入后，末次代码提交） | 300、32d、117 | 38 通过（300 九条、32d 十九条、117 十条，8.0 分钟） | `remote-m3-r3-cb358ec.txt` |
| check | `00bc73ecf` | `npm run check` | exit 0；svelte-check 0/0；单元 9797（9796 通过，1 跳过）；tools 9/9 | `check-r3-cb358ec.txt` |

`npm run check` 的偶发段错误：`ec89f436c`（只改报告与证据）上第一次运行 exit 139（`npm` 包装进程段错误，发生在 check-floating-promises 的夹具之后）。没有在它上面重跑；随后的 `87e10357c`（只改了报告）上 exit 0。集成分支的 16d、20c、22e、32f、09b 也记过同样的偶发段错误（exit 139，重跑通过），原因没人查，这里也没查。

第二轮（`3a52939a7`，并入集成分支之后；远端 GPU，清单的写法见下）：

| 标签 | 代码 | 清单 | 结果 | 证据 |
| --- | --- | --- | --- | --- |
| `c-maint300-smoke1-300` | `78b62fb11`（并入前） | `tests/300-maintenance-section.spec.ts` | 7/7 通过（1.6 分钟） | `remote-smoke-bf1b4fb0.txt` |
| `c-maint300-merge-m` | `3a52939a7` | 300、32d、117 三个文件 | 36/36 通过（7.3 分钟） | `remote-m3-d51b49c9.txt` |
| `c-maint300-merge-a` | `3a52939a7` | 清单 A：9 个文件（300、123、32c、32d、253、230、49y、33a、33c） | 106 通过，1 失败：`123` 的 I 入场曲线 | `remote-a3-d51b49c9.txt` |
| `c-maint300-merge-b` | `3a52939a7` | 清单 B：5 个过滤词（`05b`、`library-management`、`22j-mod-presets`、`local-scores`、`39l-skin-library`；`05b` 匹配 `tests/05b-*` 十个文件） | 97/97 通过 | `remote-b3-d51b49c9.txt` |
| `c-maint300-merge-123x3` | `3a52939a7` | `123` 的 I 入场曲线，×3 | 3/3 通过 | `remote-123x3-d51b49c9.txt` |

清单 B 这一轮写的是 5 个过滤词，共 97 条：裸的 `05b` 展开成 10 个 spec（77 条），其余四个 spec 共 20 条（`library-management` 7、`local-scores` 3、`22j-mod-presets` 6、`39l-skin-library` 4），合计 97，与远端通过数吻合。第一轮（`d030122f`，两次都是 22 条，`remote-b-688d1d7.txt`、`remote-b-fin-93ee044.txt`）的 `[run]` 参数（同文件第 163 行）里，`05b` 只是 `tests/05b-confirm-dialog-stacking.spec.ts`（2 条），加上同样四个 spec 的 20 条，合计 22，同样吻合。两次的差别全部来自 `05b` 的展开范围，不是漏跑；合并后的 97 条全过，以它为准。`npm run check` 在 `3a52939a7` 上的摘要见 `check-d51b49c9.txt`（exit 0；svelte-check 0 错误 0 警告；tsc 无报错；单元 9775，9774 通过、1 跳过，与第一轮同一条默认跳过的联网用例；tools 9/9）。

第一轮的远端记录（`524d6eb06` 之前）：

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

第二轮（`3a52939a7`）：清单 A 里 `123` 的 I 入场曲线失败一次（`入场 x 曲线误差（起点偏移 2 ms）`，阈值 0.05），同一提交上复跑 3 次全过（`remote-123x3-d51b49c9.txt`）。本轮的改动涉及设置页维护分区、点唱机、选歌页与存储层；这次失败与它们的关系没有查证，它在基线上同样抖动（见「既有抖动」）。

这条用例我们没有改，它在基线上同样抖动，不是本段引入的。阈值与统计量的问题不在本票内处理，记在「旁支」里。

## 截图（四轮）

截图用的是临时 spec 经 `tools/local/e2e.mjs` 跑的（同一构建、同一浏览器锁），不是派工单写的 `tools/local/shot.mjs`；原因见「偏差」。

- r1（中文，`shot-r1-zh-*`）：按钮只跟文字宽，不铺满设置列 → 改成整列宽（`SettingsButtonV2.cs:18`）。
- r2（中文，`shot-r2-zh-*`）：整列宽后的分区、确认框（「确认（按住确认）」「取消」）、搜索「delete」。
- r3（英文，`shot-r3-en-*`）：英文文案按官方 `DialogStrings` 改成 `Yes. Go for it.` / `No! Abort mission`；搜「delete」命中四个删除动作。
- r4（英文，收起态，`shot-r4-en-4-collapsed.png`）：收起态侧栏里 `Maintenance` 显示为 `Maintena…`，其余分区名完整（见「待定」）。

搜索时非当前分区会变暗（`r2`、`r3` 的 `3-search`）：这是 `SettingsSection.cs:30` 的 `inactive_alpha = 0.8`，官方同样对非当前分区变暗，与本段无关，没有改。

## 「不重挂载」的覆盖范围

- 选歌页根节点（`song-select`）的记号：恢复隐藏、删谱面、删成绩、删模组预设四条有（删模组预设的那条是第二轮加的，见下）。它证明整页没有重挂载，但不能证明子节点（轮播）没换。
- 轮播列表（`beatmap-sets`）的记号：恢复隐藏、删成绩、删模组预设三条有。删全部谱面时列表会换成空状态（`SongSelect.svelte` 里 `sets.length === 0` 的分支），这是设计，所以那一条只看根节点与「列表清空」。删全部皮肤没有集合，列表不在场，不适用。删模组预设的用例（第 5 条）第二轮起断言了两个记号：选歌页根节点与轮播都还在（记号只在最后一次删除前打，预设的建立不算在内）。这条断言是守护，不是区分：就算模组预设还走谱面库的通道，库的通知也不重挂载选歌页与轮播（第一轮的第 2、6 条已经证明这一点），记号照样在，所以它抓不住「路由改回去」这个回归。路由由单测守住（`changeChannel.test.mts` 的「库的通道与模组预设的通道互不串台」）。

## Impeccable

第二轮（`3a52939a7`，改动的四个 `.svelte`）：2 条 advisory，都是 `bounce-easing`，都在 `SettingsScreen.svelte`，第一轮就有，行号因新增代码下移（`:2232`、`:2659`）；新增 0 条。摘要见 `impeccable-d51b49c9.txt`。

`detect --json` 对改动的 `SettingsScreen.svelte`、`SongSelect.svelte`、`ModPresetColumn.svelte`：两条 advisory，都是 `bounce-easing`，在 `SettingsScreen.svelte:2201` 与 `:2628`。在 `<pruned>` 上复跑，结果不变（`c-maint300/impeccable-821b7aa.txt`）；`2058dba2a` 上的那一轮见 `c-maint300/impeccable-93ee044.txt`。两处在基线就有（`:2090`、`:2517`，同一组 `cubic-bezier`），分别对应官方 `OutElasticHalf`（设置导航指示条）与 `OutElasticQuarter`（开关）的过冲曲线（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:129`、`:132`）。按官方参数保留，没有加忽略项。`SongSelect.svelte` 与 `ModPresetColumn.svelte` 无发现。

## 受影响的 spec 面

- 新增：`tests/300-maintenance-section.spec.ts`（第一轮六条：结构与搜索；恢复隐藏难度；删谱面的短按与按满；删皮肤；删模组预设的两种提示与预设卡同时消失；删成绩前先真实打一局。第二轮加到七条：动作进行中五个按钮置灰，跑完恢复）。
- 改动：`tests/32d-settings-entries.spec.ts`（S1 的分区、导航、小节顺序加入维护；E6a2 的分区数 8 → 9，注释补充 `Maintenance` 在收起态的截断）。
- 单元（第二轮加）：`src/storage/changeChannel.test.mts`、`src/shell/jukeboxLibrarySync.test.mts`（新）；`src/shell/jukebox.test.mts`（加了 retainPresent 与 setQueue 的用例）；`src/storage/maintenanceDeleteAll.test.mts`、`src/scores/scoreStore.test.mts`、`src/skin/currentSkin.library.test.mts` 的用例也有增加。
- 单元：`src/storage/maintenanceDeleteAll.test.mts`（新）；`src/scores/scoreStore.test.mts`、`src/skin/currentSkin.library.test.mts`、`src/settings/settingsSearch.test.mts`（改）。
- 回归：`123`（既有抖动）、`32c`、`253`、`230`、`49y`、`33a`、`33c`、`05b`、`library-management`、`22j-mod-presets`、`local-scores`、`39l-skin-library`，在并入前的 `d030122f` 上通过（123 这次通过，见「既有抖动」）。
- 并入的集成分支带来的改动（310 的主菜单提示卡：`MenuTipDisplay`、`BootPrecompile`、`tests/117-main-menu-ux.spec.ts`、新增的 `tests/310-menu-tip-card.spec.ts` 等）：并入后本段只跑了 300、32d、117，34 条全过。其余存量 spec 的全仓回归由 leader 跑（派工单约定）。

## 偏差

- 截图：派工单要求用 `tools/local/shot.mjs` 截三轮。我们先用它，但截图脚本拿到的是全新访客，首访向导（`first-run-setup`）挡住主菜单：`shot.mjs` 只负责构建与起 preview，截图脚本自己起浏览器，harness 没有提供 e2e 配置里那样的存储预置（`firstRunDismissedStorage`，`playwright.isolated.config.ts:52`）。三轮（加一轮收起态）实际用 `tools/local/e2e.mjs` 跑临时 spec 截图，构建与浏览器锁与 `shot.mjs` 相同。
- 本地 e2e：工作机是软件渲染（SwiftShader），成绩用例（第 6 条）在本地进不了游玩（`data-play-state` 停在 `loading`），所以它的证据只来自远端 GPU。
- 32d 的两条期望（S1 的顺序、E6a2 的分区数）是有意的：新分区加入后，原来的 8 个分区变成 9 个。

第三轮的偏差与说明：

- **第三轮 e2e（第 8 条）前后六次才过**。前五次是测试的做法不对，产品代码没有动（`40def7aa8` 到 `1ec0ac739` 这几个代码提交只改 `tests/300-maintenance-section.spec.ts`，`git diff --stat 1db1c912c 1ec0ac739` 只列它）。按跑的顺序：（1）`1db1c912c`，e2e 第一版：等选歌页，暂停中不在选歌页；（2）`40def7aa8`：关抽屉改点「关闭」并等它收起，恢复仍用 `resume()`，门出来后没人点它；（3）`0917637b1`：暂停前把指针挪到游玩区外，游玩区盖满视口，做法不成立（已撤回）；（4）`8d6ab3467`：恢复改为点橙色光标，门上点击后仍停在恢复门，设置被打开；（5）`9147ec855`：恢复前挪指针，光标没有跟过去，`hover()` 被工具栏截住；（6）`1ec0ac739`：在游玩中、暂停前把指针挪到游玩区中间，通过。（4）（5）撞上的是门的光标位置，是产品问题（见「旁支」）；测试改成在游玩中先动指针，对这条规则有效，不改产品代码。每次的结果都在「门禁与远端回归」的第三轮表里。
- **集成分支的 tip 在本轮变了**：上一版报告写的「tip 仍是 `4acdc89e2`」是错的。本轮开始时它是 `<pruned>`（其间 23 个 308 提交）。并入一次，合并提交 `00bc73ecf`；`ModPresetColumn.svelte`、`SongSelect.svelte` 自动合并，所以门禁与 check 重跑在合并后的提交上。

第二轮的偏差与说明：

- **确认文案（意见 3，按意见做）**：官方 `ModelManager.Delete` 只把 `DeletePending` 置真，是软删除（`osu.Game/Database/ModelManager.cs:202-205`；模组预设的删除在 `osu.Game/Overlays/Mods/DeleteModPresetDialog.cs:15`），官方的文案里没有「无法撤销」这一句。本仓是硬删除，删掉就没有了，所以补上这一句（谱面与模组预设）。皮肤与成绩的确认文案在第一轮（`d1af33b3e`）的英文里就带这一句；现在四语言的四个确认文案用的是同一个说法。
- **删谱面的顺序（意见 1，我的第一版做错了，已撤回）**：意见要的是「删到一半失败时，选歌页不能显示已经没有字节的谱面」。我第一版先删索引（想让选歌页先不列出它），核对 `reconcileLibrary` 后撤回：它以字节为准，只剩字节、没有索引的集合会被当成缺索引重建回来，删除就被复活了。现在是先删字节；失败时把字节已删的那些索引在 `finally` 里一并删掉（`storage/library.ts`）。结果与意见要的一致（删到一半失败后，选歌页不再列出没有字节的谱面），测试在 `maintenanceDeleteAll.test.mts`。
- **点唱机与选歌页的先后**：两边都是异步读库。正常是点唱机先落定。反过来时，被删的那首先丢了 `currentTrack`（`currentIndex` 为 -1）：音频照常播完（`setQueue` 的注释：正在播的曲目不在新队列里也继续播）。跟拍不断：`beatSyncSource()` 不看 `currentIndex`，它只看 `#playing` 与当前播放元素的控制点（`src/shell/jukebox.ts:495-497`）；控制点只在 `#teardownElement()` 里清空（`jukebox.ts:596`，调用点是换曲的 `#startTrack` 与 `stop()`），所以丢了 `currentTrack` 本身不会断跟拍。这是靠两个异步读的先后形成的边缘，没有强制的顺序；单测覆盖了两种情况的每一半，没有覆盖两边的交错。
- **已知差异（全删后）**：官方 `EnsurePlayingSomething()`（`MusicController.cs:149-156`）在当前谱面集 `DeletePending`（或当前是虚拟设备）时调 `NextTrack`，把它换走。本仓全删后，已删的当前曲目继续循环：`#startTrack` 的 `ended` 回调（`src/shell/jukebox.ts:731`）不看 `#missing`，不换曲，所以原地循环；`next()` 经 `#step` 的 `every(missing)` 早退，是空操作（`jukebox.ts:1016`）；`prev()` 超过重播阈值时把它拉回 0 秒（`jukebox.ts:1087`）。这一点没有改成和官方一样，写在这里。
- **点唱机没有 e2e**：验证「删完下一首不静默失败」需要真的播放音频（`jukebox.test.mts` 用的是假的音频节点与控制点）。`App.svelte` 的挂载接线只有代码审阅，没有断言它的测试会因为接线被删而变红。第三轮的两条 e2e 不看点唱机的队列。
- **按钮禁用**：用 `disabled` 属性，与皮肤分区的 `skin-action-button`（同样用 `disabled={…}`）做法一致。收尾时焦点落空的，还给触发按钮（`endMaintenance`）。
- **第二轮的 e2e 没有先红的远端记录**（见「先红」）。
- **第二轮的可见改动没有另截图**：置灰样式、完成提示、确认文案由远端 e2e 断言覆盖，置灰的视觉没有人眼确认。第一轮的截图（r1–r4）是第一轮的状态。
- **突变检验的做法**：皮肤旧记录的突变检验在工作树里临时改、跑完用 `git checkout` 还原，没有另开临时分支。树干净，结果如实记录在 `red-mutant-skin-legacy.txt`。

## 待定

- 已裁定：协调者在第二轮的审查里写明「侧栏省略号接受」，保留省略号（下面选项 1）。
- 现状：按键子面板打开时，侧栏收成 70 宽（`SettingsScreen.svelte` 的 `.settings-screen.subpanel-open .settings-nav`，宽度 `--sp-collapsed-width`），英文 `Maintenance` 放不下，截成 `Maintena…`，不溢出、不拆词；多词名照常折行（`.settings-nav-item:lang(en) .settings-nav-label`；r4 截图可见）。平时侧栏 170 宽（`app.css` 的 `--settings-sidebar-width`），`Maintenance` 完整显示。这一条和 33 段 C 的做法有关：那里为日文与英文的长名字把 nowrap 加省略号换成了折行；英文单词内部没有空格可以折，所以这里只能截断，等于在英文上部分地撤回了 33 段 C。
- 官方这一块（参考树 `pinned-b11b274d`）：收起宽 70（`SettingsSidebar.cs:22`，`ExpandingContainer.cs:41`）；文字左缘在 x=60（`SidebarIconButton.cs:75-92`）；内容放在滚动容器里，滚动容器默认遮罩（osu-framework 参考树 HEAD `a0b031e` 的 `ScrollContainer.cs:206`）。所以官方收起时也只露文字开头约 10 px，并不是完整的图标视图。官方侧栏不会悬停展开（`SettingsSidebar.cs:27`，`ExpandOnHover => false`），所以「悬停显示全名」要新做。
- 选项：（1）保持省略号，推荐：截断只在子面板打开时出现，平时全名可见，省略号让人看出是被截的；（2）收起时只露首字母：与官方的裁切最接近（约 10 px），但这一项只剩一个字母，容易像多余的字符；（3）收起时 hover 显示全名：要新做一个提示，官方没有这个行为。这是口味的问题，由项目负责人裁定；平时（170 宽）的显示不受影响。

## 旁支

- `tools/local/shot.mjs` 的 harness 不提供首访存储预置，截图脚本拿到的是全新访客，首访向导会挡住主菜单（`shot.mjs` 全文 90 行，无 `storageState`；e2e 配置在 `playwright.isolated.config.ts:52` 有预置）。建议 harness 提供同样的预置，或在截图脚本的模板里写明要自己预置。
- `tests/123-settings-drawer.spec.ts:367`（I 入场曲线）：阈值 0.05 处于抖动范围内，基线 6 次中 2 次失败、`2058dba2a` 上 10 次中 3 次失败（见「既有抖动」）。这不是本票的问题，但回归会时红时绿，需要单独处理（改统计量或改阈值，都是测试设计的事）。
- 暂停和结算页不禁用删除，和官方一致：官方 `Player.cs:559`（非 `Playing` 时 `OverlayActivationMode` 为 `UserTriggered`）、`ResultsScreen.cs:49`（`InitialOverlayActivationMode` 为 `UserTriggered`）。本仓 `src/shell/overlayGate.ts:48-50` 同样只在 `playing` 时禁止，`src/screens/localPlayingState.ts` 把暂停映射为 `break`；`src/App.svelte:737` 的 `inGameplay` 只有 `play` 屏的游玩相位为真，结算页为假。
- 单个删除 `deleteBeatmapSet`（`storage/library.ts`）是先删字节、后删索引，没有失败清理：删到一半失败时会留下没有字节的索引，下次选歌页挂载时由 `reconcileLibrary` 清掉。这是既有行为，不在本票内；全部删除现在也是先删字节，两者顺序一致。
- 「删除全部」的单元覆盖：失败注入只在存储层（字节删到一半、通知照样发出）。没有在 e2e 里注入存储错误。
- 恢复门的橙色光标位置（产品问题，超出本票，待你定）。门出现时，橙色光标按钮以 `resumeCursorPos` 为中心（`ResumeGate.svelte` 的 `.resume-cursor` 有 `translate: -50% -50%`，`Gameplay.svelte:3503-3504` 传入）。`resumeCursorPos` 取 `lastCursorX/Y`（`Gameplay.svelte:1050`），它的初值是 0（`:762`），只由舞台上的 pointermove、pointerdown 和按下更新（`:1358`、`:3010-3016`）。门出不出现，看的是另一个来源：`pausedCursorInStage` 用 `pointerInStage()`，读的是 `cursorDisplay.pointerPosition()`（`:1024`、`:1203-1205`）。两者可以不一致：指针已在舞台上、但舞台没收到过指针事件时，门出来了，光标却停在舞台左上角附近（推断，未量坐标）。那里是工具栏的位置（工具栏是全局层，z 50，`App.svelte:2129`），「设置」按钮在它上面。暂停时 Ctrl+T 呼出的工具栏，门出现时不收（只在游玩相位变化时收，`App.svelte:759`），所以点光标会点到「设置」，设置被打开（观测：`9147ec855` 的命中检查报工具栏截住；`8d6ab3467` 的快照里设置为 expanded）。这需要两个条件：游玩中指针没在舞台上动过，并且暂停时开了工具栏。测试里进入游玩后，指针在舞台上只动过载入前的 `parkPointerOffLoaderColumn`（`mouse.move(8, 360)`），它是否落在已挂上的舞台上，没有查。测试已避开：在游玩中先把指针挪到游玩区中间再暂停（`1ec0ac739` 通过）。请你定：（a）门出现时的光标位置改用 `cursorDisplay.pointerPosition()`，与门的出现判断同一来源；（b）开局时记一次指针位置；（c）不动，接受这个边角。我的推荐是（a）：只改定位、不改门的出现规则；它是游玩光标的行为，要你拍板。没实测的：（a）的效果；门期间 Ctrl+T 是否可用（按代码 `toolbarShortcutsEnabled` 在门期间不关，未实测）。
- 票面「不做」之外的官方内容：Maintenance 的 General（导入文件、延迟认证等）与 Collections（删除全部收藏夹）未做，删除全部视频也未做（票面已写明）。
