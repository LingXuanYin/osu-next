# 34c：把 .osz / .osk 拖进窗口与整文件夹导入（追加票）

**Status:** done

**阻塞于**：**10 已关**，无未关的阻塞票。`SongSelect.svelte` 与 43 系列串行（见「红线」）。
**性质**：功能补漏（导入入口）。**起因**：45 号对账（2026-10-14）查出 spec 故事 192 从未开票，故事 189、282 部分交付。

## 现象

- **全仓没有 drop 事件处理**：只有 file input。`src/screens/SongSelect.svelte:2029` 是 `.osz` 的 input（`accept=".osz" multiple`，`data-testid="osz-file-input"`）；皮肤侧是 `src/settings/SettingsScreen.svelte:291` 的 `.osk` input。`src/` 里没有任何 `dragover` / `drop` 处理。
- **故事 189**（把 `.osz` 拖进选歌页）与 **282**（把 `.osk` 拖进游戏）都要求拖放，两个都没有。
- **没有目录选择**（故事 192）：10 号票的「批量」只指多个 `.osz` 文件；`src/` 里没有 `webkitdirectory` 或 File System Access API 的用法；`drafts/06` §2.3 也没裁定用哪个 API。

## 要建什么

1. **官方参照**：`osu.Game/Database/ArchiveModelManager.cs` 与 `ImportTask` 一族**只作参照**——官方的拖放是桌面端的行为，浏览器形态要自己定（plan.tsv 的 filenote 已写明这一点）。不照抄，但要看官方的**行为**：拖入时接受哪些扩展名、多个文件的处理顺序、失败文件的跳过（故事 193 已在 10 号票里做了？开工时核实）。
2. **窗口级拖放**：
   - 在整个窗口接受 drop（不只是选歌页），`.osz` 与 `.osk` 走各自既有的导入路径。
   - 拖入时的视觉反馈（一个覆盖层或高亮）。
   - 非目标文件类型的处理（明确忽略还是提示——照官方或按本仓的既有通知通道）。
3. **目录导入**（故事 192）：
   - **开工时先定 API**：`webkitdirectory`（广兼容、但用户看到的是「选择文件夹」）还是 File System Access API（更现代、支持增量、但只有 Chromium）。
   - ⚠️ 本项目的目标环境是本机 Chromium（Playwright + 桌面浏览器），但**写进票面并说清代价**：选 File System Access 就等于放弃 Safari/Firefox。
   - 目录里递归找 `.osz`，批量走 10 号票的批量导入路径（含逐文件进度、坏文件跳过——故事 191、193 已实现的话直接复用）。
4. **复用而非新写**：批量导入、进度、去重、版本替换（故事 190、191、193、194、195）都在 10 号票里；本票只做**新的入口**，不改导入本体。

## 验收条件

1. 规则表：官方在拖放上到底做了什么（如果什么都没做，写明「官方是桌面端的隐式行为，无对应 UI」），以及本仓选择的目录 API 与代价。
2. 🔴 **端到端从真实入口**：
   - 用 Playwright 的 drag 事件把一份自造 `.osz` 拖进窗口 → 谱面出现在库里；拔线（去掉 drop 处理）必须红。
   - 拖一份 `.osk` 进窗口 → 皮肤出现在设置页的列表里；拔线必须红。
   - 目录导入：用 Playwright 的文件选择器选中一个含多份 `.osz` 的目录 → 全部导入、逐文件进度、坏文件被跳过且其余完成；拔线必须红。
3. 非目标文件：拖一个 `.txt` 进来不崩、有明确反馈（或明确静默——票面写清选哪一种）。
4. 回归：10 号票的导入 spec、`tests/39b-imported-skin-gameplay.spec.ts`、`tests/39c-skin-manage.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮：拖入状态的覆盖层。

## 红线 / 约束

- port 块：**42490**。
- **真实社区谱面不可提交**（`CLAUDE.md` 硬约束）。夹具必须是本仓自己造的合成 `.osz` / `.osk`，或者放进已 gitignore 的 `test_map/` 一类位置。
- `src/screens/SongSelect.svelte` 排在 43 系列串行链末尾（43l → 43o → 43m → 43n → 43p → 43i → 43j 之后）。

## 第一阶段派发（2026-10-29，leader）

- 第一阶段只读、只写笔记，haiku max，借 leader 的工作树：官方桌面端拖放与文件夹导入的行为、本仓两条导入路径的现状、目录 API 的取舍、设计与分段，与 `lane/10b`、`lane/39l`、`lane/38f` 的文件重叠。[brief](../lane-reports-2026-10-01/34c-evidence/seg1-brief.md)。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记、官方源码摘录与在制分支对照表入库在 [34c-evidence/seg1/](../lane-reports-2026-10-01/34c-evidence/seg1/)（`notes-01-official.txt`、`notes-02-local.txt`、`notes-03-design.txt`、`overlap-map.txt`）。

**leader 回源核过的**
- 官方拖放入口 `osu.Game/OsuGame.cs:370`、`:374-406`：拖进来的路径先进一个列表，100 ms 去抖后整批交给 `Import(paths)`。
- 分发 `osu.Game/OsuGameBase.Importing.cs:28-43`：按扩展名分组，交给声明了这个扩展名的导入器；没有导入器认领的组什么都不做（不通知、不写日志）。文件夹的路径没有扩展名，也落在这一支。
- 认的扩展名：谱面 `.osz`、`.olz`（`Beatmaps/BeatmapImporter.cs:33`），皮肤只有 `.osk`（`Skinning/SkinImporter.cs:39`），成绩 `.osr`（`Scoring/ScoreImporter.cs:27`）。
- 目录：文件导入屏的「导入全部」只取所选目录**顶层**的文件（`Screens/Import/FileImportScreen.cs:160-163`、`:193-197`）；从 stable 导入时，Songs 下直接含 `.osu` 的子目录各算一个集合，不含的才往下找（`Database/LegacyBeatmapImporter.cs` 的 `GetStableImportPaths`）。
- 游玩中暂停导入：本地游玩状态不是 NotPlaying 时三个导入器都暂停（`OsuGame.cs:450-452`），导入循环在 `Database/RealmArchiveModelImporter.cs:619-640` 等着，通知写「因游玩暂停」。导入完成的通知点一下才跳到导入的东西（`:181-186`）。
- 本仓：`.osz` 的 input 在 `src/screens/SongSelect.svelte:3265`，由选歌页选项里的「导入 .osz」按钮（`:3439`，`footer-import`）触发；皮肤的 input 在 `src/settings/SettingsScreen.svelte:390`。`importOszFiles(store, files)`（`src/storage/import.ts:106`）一次接收全部文件的字节。票面「现象」里的行号已过期。

**裁定**（Q 号对应实现方报告的编号）
1. **非目标文件（Q1）照官方静默**，不出通知。drop 一律 `preventDefault`，浏览器不得打开或下载拖进来的文件；验收 3 的「不崩」包含这一条，验收 3 选「明确静默」。
2. **目录的范围（Q2）照官方的两条规则合起来，取代「要建什么」第 3 条的「递归找 `.osz`」**：所选目录**顶层**的归档按扩展名导入，更深层的不收；子目录**直接**含 `.osu` 的，整个子目录（含下层文件，例如故事板素材）算一个集合，打成 zip 交给既有的导入本体；不含 `.osu` 的子目录才往下找。故事 192 说的是 stable 的 Songs 目录，里面就是解压后的集合文件夹。所选目录本身直接含 `.osu` 不算集合（官方从 Songs 的子目录起算）；什么都没找到时照官方给一句「没有找到可导入的谱面」。
5. **皮肤（Q5、Q10）排在 39l B 段之后**：那时有多套皮肤的库，多个 `.osk` 全部进库。导入后的后处理，段 C 开工时回源读官方皮肤导入的流程，写进票面再接线。验收 2「出现在设置页的列表里」不改。
6. **游玩中拖入（Q6）照官方排队**：本地游玩状态回到「不在游玩」再导入，进度卡写明因游玩暂停。状态用 `src/screens/localPlayingState.ts` 的 `LocalUserPlayingState`（`App.svelte` 已经拿着 `Gameplay.svelte` 交出的三态），`break` 也算在游玩（`OsuGame.cs:450`）。
7. **拖入文件夹（Q7）照官方忽略**，整目录导入只走目录选择。
8. **`.olz`（Q8）收**，与 `.osz` 同一条路径；`.osr` 不收（spec 非目标 Q13，`spec.md:1901`）。
9. **一条导入流程（Q9）**：选歌页的文件输入、窗口拖放、目录导入调同一个流程模块（读文件、分类、调导入本体、通知）；选歌页导入后的界面反应（重新取选中项、忘掉被替换的谱面、报告重导入的结果）留在 `SongSelect.svelte`，订阅流程的结果。内存上任何时刻只持有一个文件或一个集合的字节（10b 修复轮 2c 只做了逐个捕获、仍并行读入，见 10b 票面「修复轮 2c 审查」；一次只读一个文件、交给导入本体再读下一个，由段 B 的流程模块做）。
10. **拖入时的覆盖层**：官方没有（框架只转发 DROPFILE），票面验收 5 要它，浏览器形态保留；外观走 impeccable，视觉循环 ≥ 3 轮。
11. 进度按完成计（实现方指出本仓在开始时计，`import.ts:116`）归 38h，不在本票。
12. 10 号票的「拖入 `.osz` 后谱面进库」只有直接调导入函数的单测（`import.test.mts:73`），没有 drop 事件覆盖：段 B 的端到端补上。
13. **选歌页串行链**：43m 以前的都已关，43n 未开工。本票只改 `SongSelect.svelte` 的导入那一段（`handleFiles` 与选项里的导入按钮），与 43n 的轮播区不重叠，不再等 43n；谁后并入谁先并集成分支。

**分段**
- **段 A**（不开浏览器，只新增文件，现在派，haiku max）：扩展名分类、目录规划（裁定 2）、集合文件夹打包成 zip（单测穿过导入本体）、拖入计数、游玩中的导入闸门，各带单测与拔线。[brief](../lane-reports-2026-10-01/34c-evidence/segA-brief.md)，工作树 `lane/34c`。
- **段 B**（开浏览器，等 10b 并入）：流程模块、窗口级拖放与覆盖层、目录入口（放在选歌页「导入 .osz」旁边，文案与样式由 impeccable 定）、游玩中排队；端到端（拖入 `.osz`；拖入 `.txt`；目录：顶层几份合成 `.osz`、一个合成的集合文件夹、一份坏文件；游玩中拖入、退出后才进库）与各自的拔线；视觉循环。端口 42490。

## 段 A 审查（2026-10-29，leader）

- 代码由 leader 按路径提交在 `lane/34c`（`e2838feb`），只新增 6 个文件：`src/storage/importSources.ts`（`classifyImportName`、`planDirectoryImport`、`packFolderSet`）、`src/shell/fileDrag.ts`（`nextDragDepth`）、`src/storage/importGate.ts`（`createImportGate`）与各自的单测。
- leader 读了三个模块的源码，逐文件重跑单测：16/16、8/8、6/6，`import.test.mts` 照常通过。实现方的数：检查链退出 0，单测 4584 条全过；打包那条单测穿过 `importOszFiles`（集合进库、难度数与 `.osu` 数一致、条目名相对集合目录、非 ASCII 难度名不变），另有规划→打包→导入接起来的用例；拔线 M1–M5 各红在断言上（不认 `.olz`、深层归档也收、集合只取直接文件、`dragleave` 不减、`break` 不暂停）。证据在工作树的 `.tmp/34c/evidence/segA/`，关票时入库。
- 断电（12:55Z）时本段刚开工，工作树检出没有落盘，leader 从 HEAD 恢复后实现方从头重做。

**裁定**
1. `drop`、`dragend` 不论带不带文件都归零：拖动结束时覆盖层必须收起，接受。
2. 扩展名不分大小写，目录导入也一样：官方拖放的分发按小写比较（`OsuGameBase.Importing.cs:33`），文件导入屏的目录导入是大小写敏感的（`FileImportScreen.cs:197`），两条路径本仓统一按拖放那条。`.osu` 的判定同样不分大小写。
3. 拔线槽位名只许小写（`tools/local/mut-copy.mjs` 的 `requireSlot`），以后的 brief 写小写。

## 段 B brief（2026-10-30，leader）

- [brief](../lane-reports-2026-10-01/34c-evidence/segB-brief.md)：`src/storage/` 新建导入流程模块（一次只读一份字节、游玩中经闸门排队），`App.svelte` 挂窗口级拖放与覆盖层，选歌页加目录导入入口；`.osk` 留给段 C；`import.ts` 不改；端到端 E1–E8、拔线七根（槽位小写）、视觉循环三轮。排在 38h 段 B 并入之后（进度与通知走 38h 定下的那条路）。端口 42490，haiku max，浏览器队列 35。

## Comments

- 2026-11-11 leader 段 B 审查：接受，并入集成分支 `236170ba`（impl/34c 08b24847）。leader 在合并树上 npm run check 8647/8647。实现方：34c spec E1–E8 11/11（--gpu，CDP 真拖放与真目录），importFlow / fileDrag 单测先红后绿，视觉三轮（第 1 轮虚线框穿过工具栏、进度卡折行 → 第 2 轮修 → 第 3 轮 1920×1080 核对），impeccable []。接线（App 挂覆盖层、闸门取游玩状态、SongSelect 订阅）只由端到端覆盖。43j 的 Options 动作 6 → 7。段 C 解锁（39l 已关），同一实现方接着做；票保持 ready-for-agent。范围外：窗口级 drop 的 preventDefault 会吞掉页面里可见文件输入的原生拖入（段 C 一并处理）；reconcileLibrary 先读 raw.keys() 再读 meta.values() 的竞争窗口（未复现，列入待开 needs-triage）。

- 2026-11-11 leader 关票：并入集成分支 `<pruned>`。段 A / B / C 全部并入。段 C 皮肤导入后处理（裁定 5 的回源结果）：官方导入不切换，点完成通知才 PresentSkin(items.First())（RealmArchiveModelImporter.cs:181-188、OsuGame.cs:1069、:677-688），官方只接 .osk（SkinImporter.cs:39），游玩中暂停导入（OsuGame.cs:448-453、SkinManager.cs:77-84、RealmArchiveModelImporter.cs:619-640）。窗口级 drop 统一接管设置页文件输入的拖放（E9d 守）。check 8698/8698。
