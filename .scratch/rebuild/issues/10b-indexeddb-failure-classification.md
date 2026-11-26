# 10b：IndexedDB 失败分类与提示（追加票）

**Status:** done

**阻塞于**：**38 已关**，无未关的阻塞票。
**性质**：功能补漏（错误处理）。**起因**：45 号对账（2026-10-14）查出 spec 故事 411、536 部分交付。

## 现象

- **导入失败有通知但不分类**：`src/screens/SongSelect.svelte:1854` 一带 `if (failedCount > 0) pushError(importError!)`，消息是「N 个文件导入失败（不是合法的 .osz，或没有可解析的难度）」——**不区分配额耗尽、IDB 读写失败、文件损坏**这三种完全不同的原因。
- **皮肤与设置的写入失败被静默吞掉**：`src/skin/currentSkin.ts` 里三处空 `catch {}`——`:120` 一带（导入皮肤写 store）、`:131` 一带（清理）、`:145` 一带（皮肤开关持久化）。注释写「忽略——见函数头注释」，但故事 411 要求的正是**不静默**。
- **没有配额耗尽的专门提示**：全仓没有 `QuotaExceededError` 的处理。
- 38 号票的票面写着「任何错误与提示都要有去处——不许静默失败」，但它的勾选项只覆盖了导入失败与皮肤加载失败两类。

## 要建什么

> ⚠️ 本条**不受「官方没有的不做」约束**——`spec.md` 故事 411 自述：「本题不受'官方没有的不做'默认立场约束，纯静态站的真实风险」（F-SHELL-022，Q25）。

1. **先做普查**：`grep` 全仓的存储写入点（IndexedDB / 皮肤 store / 设置 store / 回放 store），列全。`currentSkin.ts` 的三处只是已知的。
2. **统一封装**：一个存储失败的分类器，把底层异常映射成三类（+ 未知兜底）：
   - **配额耗尽**（`QuotaExceededError` 或等价的 `DOMException` name/code）；
   - **读写失败**（事务 abort、DataError、版本冲突一类）；
   - **不可用**（隐私模式、被禁用、浏览器不支持）。
   - 各类给出**不同的用户可行动文案**（故事 411 的原文：「知道'谱面明明导入了却找不到'背后的真实原因，而不是怀疑自己操作错了」）。配额耗尽要提示可以去清理谱面库。
3. **接线**：所有写入点走这个封装 → `pushError`。删掉 `currentSkin.ts` 的三处空 catch（或把它们改成「分类后提示」）。
4. **不改变成功路径**：只在失败时多做事；写到一半失败时的事务语义保持不变（不做自动回滚以外的新行为——**若要加回滚，先在本票写明并给出理由**）。

## 验收条件

1. 普查清单：全仓存储写入点，逐个标明是否已接分类器。
2. 单测：分类器在四类异常上的映射（用构造的 `DOMException`）。
3. 🔴 **端到端从真实入口**：**每一类一条拔线对照**（plan.tsv 的既有约定）。做法举例：
   - 配额耗尽：在副本里把 store 的写入改成抛 `QuotaExceededError`，读屏幕上出现「存储空间不足」类的提示（**且文案与另外两类不同**）；
   - 读写失败：注入一个事务失败；
   - 不可用：注入 `indexedDB` 不可用。
   - 各自拔线（让分类器退化成同一句通用文案）必须红。
4. 皮肤的那三处：皮肤导入失败时有提示而不是静默。
5. 回归：`tests/39c-skin-manage.spec.ts`、`tests/05b-main-menu-routing.spec.ts`、38 的 toast spec（`tests/38c-jukebox-next-plays.spec.ts` 一类）、10 号票的导入 spec；`npm run check` 退出 0。
6. 视觉循环 ≥3 轮：三类提示条的实际外观（文案不同、样式一致）。

## 红线 / 约束

- port 块：**42570**。
- **前提说明**：本条**没有官方对应物**（故事自述）。规则表一节改为「本仓的存储写入点清单 + Web 存储 API 的失败类型」，不假装有官方可抄。
- 夹具不得写入真实配额（不要真的把磁盘填满）；用注入的方式。

## 第一阶段审查（2026-10-28，leader）

实现方报告：[seg1-report.md](../lane-reports-2026-10-01/10b-evidence/seg1-report.md)，笔记 [seg1/](../lane-reports-2026-10-01/10b-evidence/seg1/)（`notes-01` 普查全表 … `notes-06` 改动清单与冲突面，有出入时以 `notes-06` §3 为准；规范原文没入库）。接受，下面的裁定改了两处设计。

### 裁定

1. **上报放在 `kvStore.ts` 的边界**（接受）：`createIdbStore` 的五个方法包一层，失败时先分类、上报，再把原来的错误原样抛出，调用方的行为不变。上报经 `main.ts` 装配的出口（在 `bindPersistence` 之前）走到 `pushError`。同步抛错也在这一层变成 Promise 拒绝（`currentSkin.ts` 的 `void …catch` 原来接不住）。
2. **打不开就是「不可用」，不按名字判**（改设计）：失败发生在数据库打开阶段（`indexedDB.open` 同步抛错或请求失败、取事务时抛错，idb-keyval 的回调还没进去）一律归不可用，配额除外；回调进去之后的失败才按名字查表。
   - 做法：给 idb-keyval 的 `UseStore` 套一层透传，记下回调进没进去。不重写它的 `createStore`（`node_modules/idb-keyval/dist/index.js:9-30`，打开是惰性的）。
3. **判定表**：
   - 配额：`QuotaExceededError`，旧码 22 兜底；
   - 不可用：`indexedDB` 不存在、`SecurityError`、打开阶段的任何失败（配额除外）；
   - 读写失败：`AbortError`、`UnknownError`、`InvalidStateError`、`ConstraintError`、`NotFoundError`、`NotReadableError`、`VersionError`；
   - 未知：其余全部。`DataCloneError`、`DataError`、`ReadOnlyError`、`TransactionInactiveError`、`InvalidAccessError`、`SyntaxError` 归这里（D4）：这几种说明我们自己的代码写错了，玩家清理空间、刷新都没用。
4. **四句文案**（leader 定稿）：
   - 配额：「存储空间不足，数据没有保存下来——在选歌页选中一份不用的谱面集，打开底部「选项」点「删除整份谱面集」，然后再试。」入口 leader 核过：底栏「选项」按钮（`SongSelect.svelte` `footer-options`），面板「所有难度」下的「删除整份谱面集」（`options-delete-set`，只在选中谱面集时出现）（D3）。
   - 读写失败：「读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。」
   - 不可用：「浏览器不让本站使用本地存储，谱面、成绩和设置都存不下来——在浏览器设置里允许本站保存数据，然后刷新页面。」
   - 未知：「本地存储出了未能归类的错误，刚才的数据可能没有保存——刷新页面后再试。」
   - 和草稿的出入：
     - 去掉「隐私或无痕模式」，各浏览器无痕模式下的表现没核过；
     - 去掉「反复出现请保留这条提示以便排查」，本站没有反馈渠道；
     - 读写失败不说「这次操作没有完成」，皮肤持久化失败时这局已经用上了（D8）。
5. **导入替换改成先写新、后删旧**（D1 选 (a)）：
   - 现在的顺序：先删旧集合的 raw、meta，清旧标记，再写新的（`src/storage/import.ts` collision 分支）。新的写不进去时，旧版本已经没了，正是故事 536 说的「数据凭空消失」。
   - 新顺序：写新 raw、新 meta → 删旧 raw、旧 meta → 清旧标记。新 id 由 `generateId()` 生成，与旧 id 不重合。导入是串行 await 的，刷新在导入之后（实现方核过 `SongSelect.svelte`）。成功时终态与现在逐字节相同。
   - 代价（接受）：接近配额时，替换要同时放得下新旧两份，可能在旧顺序能成功的地方失败。失败时玩家看到配额提示，旧版本还在，这正是 536 要的。
   - 删旧失败时新旧两份并存，边界照常报读写失败，不回滚新的。
6. **meta 写失败时删掉刚写的 raw**（D2 选 (a)，本票唯一的回滚）：
   - 理由：留下的孤儿 raw 占着配额，界面上看不到也删不掉。下次刷新的 `reconcileLibrary` 要补 meta，配额满时补不上，正是故事 411 说的「明明导入了却找不到」。回滚之后这次导入明确失败，空间也还回去了。
   - 回滚本身失败时只上报，剩下的交给 `reconcileLibrary`。
8. 其余：
   - D6：进度卡「N 个失败」按全部失败计。
   - D7：存储卡片和别的错误卡一样，12 s 后消失（故事 412：不做通知历史；验收 6：样式一致）。
   - D9 选 (a)：`currentSkin.ts:120-122` 保留 try 与 catch，体内写注释，说明边界已经上报。边界在抛出之前已经出了提示，这个 catch 不再是静默的，满足验收 4。
   - D11：点唱机预览读不出来时照常出存储卡片。`jukebox.ts` 不改：它那处 catch 的注释说的是预览本身的失败，存储失败由边界报。
   - D12：游玩中的存储卡片照别的通知一样，等到判定结束再出（官方 `Player.cs` 判定中不弹通知，`tests/shell-toolbar-jukebox.spec.ts:762` 测着）。
9. **新用例都放进本票自己的 spec**（`tests/10b-storage-failure.spec.ts`）。不改 `shell-toolbar-jukebox.spec.ts`：D315 那几行的行号被 DEBTS 与 02k 票面引用着，02k 还要改它。草稿里的 E-N1（坏 .osz 仍报「不是合法的 .osz」）用同一种坏夹具写在本票 spec 里。
10. **回归名单**（D10）：
    - 票面点名：`39c-skin-manage`、`05b-main-menu-routing`、`38b-toast-parity`、`38c-jukebox-next-plays`（38c 照票面留着，点唱机的预览走存储读取）；
    - 导入：`shell-toolbar-jukebox` 整份、`35b-selection-after-replacement`、`35c-selection-fallbacks`、`library-management`（替换路径改了顺序）；
    - 实现方 `notes-05` §5 普查出来的那几组（成绩、mod、设置、皮肤、确认框、收藏、14 个读通知卡片的 spec）。
    - 导入几乎经过全部 spec，所以并入集成分支前由 leader 跑一次全量门禁。
11. **冲突面**（leader 核过三点 diff）：
    - `SongSelect.svelte`：32c 的改动都在 `:2880` 及之前，本票改 `:2977-3032` 一带，不重叠，允许并行，后并入的那一道由 leader 合并。28b-2 排在两者之后。
    - `currentSkin.ts`：21e 改 `:165-180` 的注释，本票改 `:120-122`，不重叠。
    - `App.svelte`（46g）、`MainMenu.svelte`（05f）、`jukebox.ts` 本票都不碰。

### 分段

- **10b-2b（浏览器）**：跑 spec，做拔线、视觉循环、回归，用 impeccable 看卡片与文案，A 审过之后写 brief 排进浏览器通道。

## 10b-2a 审查（2026-10-28，leader）

实现方两轮的报告写在返回文本里，leader 没有单独落盘，要点记在这里。证据在 `lane/10b` 工作树的 `.tmp/10b/evidence/seg2a/`。代码由 leader 按路径提交在 `lane/10b`（`6bc8693`）。没开浏览器，spec 只写、只过类型检查。

**leader 复核**
- 直接：在工作树里逐文件重跑单测，都退出 0：
  - `library` 4/4、`settings/store` 10/10。
- 实现方的检查链：退出 0，单测 4246 条全过。
- 读 diff：
  - 打开阶段（`kvStore.ts` 的 `markOpenPhase`）：给 idb-keyval 的 `UseStore` 套一层透传，记下回调进没进去，没进去就失败的包成 `StorageOpenError`。
  - 边界：分类、上报之后，抛出原始错误，不抛包装后的。
  - 导入（`import.ts`）：先写新 raw、新 meta；meta 失败就删掉新 raw，回滚失败只记一行；然后删旧集合、清旧标记。
- 单测拔线（实现方跑，红的消息逐条在报告里）：
  - 第二轮补的三根（打开阶段的同步抛错不包、`isStorageFailure` 退回「DOMException 都算」、打开阶段整个不判）：全红。

**裁定**（第一轮交付后发回，第二轮已按此改完）
1. **去掉 `indexedDB` 存在性预检。** 打开阶段的透传已经把同一个错误归成不可用，第一轮的拔线 M3 去掉预检也是绿的，是等价变异。现在 E-U1 证明的是「缺 indexedDB 走打开阶段这条路」。
2. **`isStorageFailure` 只认打开阶段的错误与边界登记过的错误。** 第一轮照 brief 写成「是 DOMException 就算」，实现方指出：读文件失败的 `NotReadableError` 会被导入分流掉，又没人出卡片，成了静默。brief 那一句是 leader 写错的。
3. **`settings/store.ts` 的写回补 `.catch`**，边界已经上报，不再留下未处理的拒绝。

**留给 10b-2b**
- spec 没跑。注入方式（覆写 `transaction.error` 再 `abort`、换掉 `window.indexedDB`、包 `IDBFactory.prototype.open`）在 Chromium 里是否成立，只是读 idb-keyval 源码推出来的。
- 读文件失败现在计进「N 个文件导入失败（不是合法的 .osz…）」那句：看得到了，但这句话对它不准。2b 先查读文件失败走哪条路、多常见，写进报告，再定要不要单独一句。
- 删旧集合失败时，新集合已经落库，这次导入却记成失败，进度卡会多算一个。读写卡片照常出，接受。
- spec 里没有「未知」那一类的用例，2b 补一条（例如 `put` 抛 `DataCloneError`）。

## 10b-2b 派发（2026-10-29，leader）

- 21e 并进集成分支后，浏览器通道交给本票。集成分支 `80c3eb01` 已并进 `lane/10b`（合并提交 `5a241844`，`SongSelect.svelte`、`currentSkin.ts` 自动合并）；合并态检查链退出 0，单测 4507 条全过。
- 照 [brief](../lane-reports-2026-10-01/10b-evidence/seg2b-brief.md) 做，haiku max，端口 42570 起。对照用的集成分支提交是 `80c3eb01`。

## 10b-2b 审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据在 `lane/10b` 工作树的 `.tmp/10b/evidence/seg2b/`（spec 三次运行、五根拔线、三轮视觉与 impeccable 评审、两个探针、27 份回归与集成分支对照、检查链），关票时入库。测试改动由 leader 按路径提交在 `lane/10b`（`cbb4519c`）：E-K1（收藏写入时 `put` 同步抛 `DataCloneError`，归未知类）与故障注入的 `put-throw`。

**leader 复核**
- 直接：看了第 3 轮读写失败那张 1280 的截图（读写卡与「导入完成」进度卡并排，右上角的勾是关闭按钮）；读了 `SongSelect.svelte:3020-3052`：`f.arrayBuffer()` 在 `importOszFiles` 之前、没有任何捕获。
- 实现方的数：spec 10/10，`--repeat-each 3` 30/30；拔线 M1、M2、M4、M5 断言红，M6 超时红；回归 27 份 289 条，6 条红，都在集成分支 `80c3eb01` 的副本上同样红、消息相同（`42-confirm-dialog:425` 两侧都是时红时绿）；检查链退出 0，单测 4507 条全过。

**裁定**
1. **评审 A 的 P1（配额、不可用两类卡片不自动消失）不采用**：与票面 D7「存储卡片和别的错误卡一样，12 s 后消失」相反，D7 的依据是故事 412（不做通知历史）与验收 6（样式一致）。
2. **读文件失败是静默失败，本票修**：10b-2a 说它「计进 N 个文件导入失败」不成立，读文件在导入之前就抛了，只留下一条未处理的拒绝，界面上什么都没有。修法：逐个文件读，读失败的计为坏文件，进「N 个文件导入失败」与进度卡的失败数；输入框照常清空；不再有未处理的拒绝。
3. **站点存储被拒时的那条未处理拒绝，本票查**：不可用卡片已正确出现，但还有一条 `pageerror`（同一条 denied 消息，没有堆栈）。查出是哪条路径没接住，接进分类器的边界（不重复出卡片）。
4. **卡片正文换行用 `text-wrap: balance`**：第 2 轮注入测过，去掉行首的「——」和孤行，卡高不变；全局的 `text-wrap: pretty`（`src/app.css:1829`）对这张卡不起作用。只改通知卡正文这一处，再走一轮截图，回归加 `38b-toast-parity`。词中断（「刚|才」）是中文按字断行的常态，不处理。
5. **M6 的拔线改成断言红**：E-Q3 在等谱面列表时超时，信号弱。改成在有界的等待之后断言替换后的记录（新版本在、旧版本在新版本写成之后才删），让 M6 红在断言上。
6. 评审 A 的 P2（卡内层次）、P3（同一事件四种说法）、动效、随视口缩放：不在本票范围；toast 的观感 parity 归 38b（已关），没有新的缺陷证据，不开新项。
7. 回归里 `shell-toolbar-jukebox:964` 两侧都红，台账只有 `:1204`（D315）：登记 **D355** → 02k。

**修复轮 2c**（浏览器通道仍归本票）：裁定 2–5，同一个实现方接着做，每项带端到端或单测与拔线，最后检查链、受影响 spec 与一轮截图。

## 修复轮 2c 审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据在 `lane/10b` 工作树的 `.tmp/10b/evidence/seg2c/`（第 4 轮截图与预测、CDP 探针、回归、检查链），关票时入库。代码由 leader 按路径提交在 `lane/10b`（`74307bb1`）。断电（12:55Z）时探针刚跑完，实现方接上后重跑了探针、回归与检查链。

**leader 复核**
- 直接：读了 `SongSelect.svelte` 的 diff（每个文件的 `arrayBuffer()` 各自捕获，读失败的计进坏文件数与进度卡的失败数，进度分母是选中的全部文件）与 `NotificationTray.svelte` 的一行 `text-wrap: balance`；看了第 4 轮 1280 的读写失败截图：正文三行，「——」不在行首，没有孤字。
- 实现方的数：10b spec 11/11（新增 E-F1 读文件失败）；拔线 M7（去掉逐个捕获）红在错误卡断言上，M6 改成红在 E-Q3 的记录断言上（9.6 s，不再是超时）；回归 5 份 58 条全过（含 `38b-toast-parity` 9 条）；检查链退出 0，单测 4507 全过。

**裁定**
1. 裁定 2（读文件失败）、4（卡片换行）、5（M6）完成。2c 是逐个捕获、仍并行读入；「任何时刻只持有一个文件的字节」由 34c 段 B 的导入流程模块做（34c 票面已更正）。
2. **裁定 3（站点存储被拒时的未处理拒绝）查清了两条路径，本票修**：读路径是主菜单的自动播放（`MainMenu.svelte:450`、`:457` 的 `void attemptAutoplay()` → `bootstrapJukeboxFromLibrary` → `library.meta.values()`），写路径是收藏（`SongSelect.svelte:3911` 的 `void handleToggleFavorite(row)` → `toggleFavorite` → `store.set`）。分类器在 `kvStore.ts:83-84` 上报后原样抛出，这两处「发出去不等」的调用没有接，就成了未处理的拒绝。修法：分类器上报时给这个错误记一笔「已上报」，导出一个只吞「已上报的存储失败」、其余原样抛出的处理函数；「发出去不等」且会走到存储的调用一律接上它。不改存储的契约（读写照样抛），也不把非存储的错误吞掉。`MainMenu.svelte` 只改这两处调用。
3. **坏文件卡片的文案要覆盖读失败**：现在写「不是合法的 .osz，或没有可解析的难度」，读失败也进这张卡，文案改成同时说到「无法读取」。

**修复轮 2d**（浏览器通道仍归本票，同一个实现方接着做）：裁定 2、3，各带端到端或单测与拔线，最后检查链、受影响 spec（10b、主菜单与点唱机的 spec、收藏相关的 spec）与一轮截图（读失败卡片的新文案）。

## 修复轮 2d 审查与关票（2026-10-29，leader）

**代码**：leader 按路径提交在 `lane/10b`（`84781c80`），并进集成分支 `9679a23f`。
- `storageFailure.ts` 新增 `isReportedStorageError`：只认精确的那个对象，不沿 cause 链。
- `kvStore.ts` 新增 `ignoreReportedStorageFailure`：已上报的静默，其余原样抛。
- 坏文件卡文案改成「N 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）」。
- 端到端加 E-D1（站点存储被拒：只出一张不可用卡，没有 `pageerror`）、E-H1、E-H2（收藏写失败）；单测 7 条。

**leader 核过的**
- 读了 diff，逐文件数了接线处：与清单的 36 处一致；另有 1 处在文档注释，3 处在单测。
- 重跑 `kvStoreBoundary` 24/24、`storageFailure` 34/34。
- 实现方的端到端读数：10b spec 14/14，受影响的 12 个 spec 134/134，都是 0 unexpected、0 flaky。拔线 M8、M9 红在 `pageErrors` 上；M10 只红在单测上，这是预期：它的错都已上报，端到端看不出来。
- 两张截图看过：1280 与 1920 下新文案都分两行，没有孤字。左上角那行是既有的内联提示，同一句文案。

**合并态**（`9679a23f`）：检查链退出 0，单测 4618 全过；10b spec 14/14。证据在 [close/](../lane-reports-2026-10-01/10b-evidence/close/)。修复轮 2a–2d 的证据一并入库在 `seg2a`–`seg2d`。`seg2c/probe-stack/vite.log` 断电时整份成了 NUL，入库时删掉，留了说明。

**对实现方待定项的裁定**
1. 「已上报」复用 `reportStorageFailure` 的那份登记，接受。「这个错误已经上报过」只该有一份事实，导入分流与这里读的是同一件事。M11 下 E-Q1、E-Q3 还收到空卡片列表，原因没有查；它们不是这根拔线要证的用例，记在这里。
2. 体内已有 catch 的调用照样接（no-op），保留。规则一条、处处一样，以后函数体改了也不会漏。
4. 实现方说 `Gameplay.svelte:1988` 的 `void sceneNow.setBackground` 解码失败会 `pageerror`，也不成立：`GameplayScene.setBackground`（`src/engine/storyboardStage/GameplayScene.ts:151`）在体内接住解码失败，留一条告警，保持渐变兜底。不登记。
5. 没有 `void` 前缀、直接丢弃 Promise 的调用没有普查。这与本票修掉的是同一类缺陷，但要先有一个能查全的工具（仓库里没有这一类检查），所以另开 **10c**（DEBTS **D356**），把普查做成检查链的一部分。

**DEBTS**：承接方是本票的只有 D151（spec 故事 411、536：存储失败不区分、静默吞掉），核销。证据：分类与四句文案、边界上报，`currentSkin.ts` 的三处 catch 保留、失败先经边界上报出卡（D9 选 (a)），配额专门提示，端到端 E-Q1–E-Q3、E-D1、E-H1、E-H2。
