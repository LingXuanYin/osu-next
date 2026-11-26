# 300：设置里补官方的「维护」分区（含「恢复全部隐藏难度」）

**Status:** done

**类别**：enhancement（复刻缺口） · **区域**：设置
**来源**：2026-11-19 复刻缺口盘点。

## 现象

- 官方在设置里有 Maintenance 分区，其中 `Maintenance/BeatmapSettings.cs:69` 提供「Restore all hidden difficulties」。
- 本仓没有这个分区，恢复隐藏难度的入口只有集合右键菜单里的「恢复隐藏」。

## 待定

先列出官方 Maintenance 分区的全部条目，逐条判断：本仓无后端、无账号，哪些条目适用，哪些不适用。

## Comments

- 2026-11-20 leader 补：重导入替换谱面后，旧版本上的成绩留在 IndexedDB 里不可见。官方有维护分区的「Delete all scores」入口（`Maintenance/ScoreSettings.cs:20-30`），一并纳入本票评估。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** enhancement（复刻缺口）
**Summary:** 设置末尾加官方的 Maintenance 分区（在 Debug 之前，本仓没有 Online 分区就接在最后一个分区之后），含本仓适用的 5 项：恢复全部隐藏难度、删除全部谱面、删除全部皮肤、删除全部成绩、删除全部模组预设。危险按钮先弹按住确认框。

**官方：** `osu.Game/Overlays/SettingsOverlay.cs:46`；`Settings/Sections/MaintenanceSection.cs:22-33`；`Maintenance/BeatmapSettings.cs:26-85`（恢复隐藏 `:69-74`）、`SkinSettings.cs:21-32`、`ScoreSettings.cs:21-32`、`ModPresetSettings.cs:36-102`；确认框 `MassDeleteConfirmationDialog.cs:13-18`；恢复类不弹确认也不提示（`BeatmapManager.cs:277-289`）；预设为空时提示「No … found」（`ModPresetSettings.cs:75`）。

**不做：** Collections 小节（本仓没有收藏夹集合这一概念；收藏是官方的 favourite，不是 collection）；删除全部视频（要重写存档并重算集合哈希，另议）；重置偏移、恢复最近删除、导入文件、延迟认证、迁移目录（Q9、Q37，或本仓没有软删除）。

**接线：** 选歌页只在挂载和 `refreshOnResume` 时重读库与隐藏记录（`SongSelect.svelte:485`、`:3356`）。抽屉开在选歌页上时改库要能刷新，新增「库已变」通知，皮肤库已有 `onLibraryChanged`（`currentSkin.ts:262`）可参照。各 store 补「全部」函数（`library.ts`、`scoreStore.ts`、`modPresets.ts`、`libraryFlags.ts`）。

**已知偏离：**
- 删谱面是硬删除，不可撤销，所以没有「恢复最近删除」。
- 删谱面不动成绩、隐藏、已玩、收藏记录；这些按 md5 存放，重导入后会回来（`libraryFlags.ts:6-10`）。
- 英文文案照官方 `MaintenanceSettingsStrings` 与 `DeleteConfirmationContentStrings`，zh / ja / ko 自写；官方的通知换成本仓 toast。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Acceptance criteria:**
- [ ] 每个动作先用真实流程造数据，抽屉开在选歌页上点它：store 清空，轮播不重挂载就更新。
- [ ] 危险按钮短按无效，按满才执行。
- [ ] 删成绩时成绩记录与回放都清。
- [ ] 预设为空时给「没有可删」的提示。
- [ ] 设置搜索「delete」能命中；四种语言齐全。
- [ ] 用例先写，接线前红；截图三轮；impeccable。
- [ ] 回归：123-settings-drawer、32c、32d、253、230、49y、33a、33c、05b-confirm-dialog-stacking、library-management、22j-mod-presets、local-scores、39l-skin-library。

- 2026-11-23 leader 关票：并入集成分支 `529f3d467`。check 绿；远端 00bc73ecf 上 300、32d、117 共 38 过，清单 A、B 上一轮已过（A 唯一失败是基线也有的 123 I 入场曲线抖动）。两轮审查：四个删除动作只碰各自的库，中途失败能自愈，暂停和结算页不禁用删除，和官方一致。本仓是硬删除，确认文案补了不可撤销警告。
