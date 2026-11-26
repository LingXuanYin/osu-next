# 38h：导入进度通知照官方：进度按已完成计、进行中可取消（追加票）

**Status:** done

**阻塞**：~~**38b**~~（✅ 2026-10-18 已关：卡片的点击与非左键入口由它建，进行中的进度卡现在对左键、右键、中键都不响应）。改动落在 `src/storage/import.ts`、`src/shell/notifications.ts`、`src/shell/NotificationTray.svelte`，以及 `src/screens/SongSelect.svelte` 的 `handleFiles`。后者是选歌页串行链共用的文件，开工时插在链上两张票之间，不与链上的票并行。
**性质**：功能 parity。**起因**：DEBTS **D205**、**D206**（2026-10-18 leader 审 38b 时登记，见 38b 票面「验收」裁定第 2、3 条）。

## 现象

- **官方**（`pinned-b11b274d`）：
  - 导入开始时进度为 0，文案是「初始化中」（`osu.Game/Database/RealmArchiveModelImporter.cs:108,116`）。每**完成**一个文件，计数加一，进度 = 已完成数 / 总数（`:131-140`）。
  - 导入带着通知的 `CancellationToken` 跑（`:123`）。对进行中的进度卡按非左键，等于请求取消（`osu.Game/Overlays/Notifications/ProgressNotification.cs:266-281`）。取消只停掉后面的文件，已导入的保留。一个都没导入就被取消时，通知变成「已取消」状态（`RealmArchiveModelImporter.cs:160-165`）。
  - 全部失败、部分成功各有自己的结束文案与状态（`:160-190`，开工时读全）。
- **本仓**：
  - 每个文件**开始**导入时就把进度推到 (i+1)/N（`src/storage/import.ts:116` 的 `onProgress`；`src/screens/SongSelect.svelte:2454`）。只导入一个文件时，导入一开始进度条就是满的，见 38b 视觉循环的截图 [`r1-b-hover-info.png`](../lane-reports-2026-10-01/38b-evidence/visual-loop/r1-b-hover-info.png)。
  - 没有取消通道：`ImportOptions`（`import.ts:30`）没有 `AbortSignal`，批量循环不检查取消。所以 38b 让进行中的进度卡对左键、右键、中键都不响应（`notifications.ts` 的 `requestClose` 注释）。
  - 结束时，失败另发一条错误 toast，进度卡变成「导入完成，N 个失败」（`SongSelect.svelte:2465-2468`）。

## 要建什么

1. **规则表**，逐行带出处：进度的计数时机与初始文案、取消的入口、取消后的状态、全部失败与部分成功的结束形态。
2. **进度按已完成计**：照官方改 `onProgress` 的时机或含义，调用方一起改。
3. **取消通道**：
   - `ImportOptions` 加 `signal?: AbortSignal`，循环每轮检查；已写进库的不回滚。
   - 通知层给进度卡一个「请求取消」回调（对应官方 `CancelRequested`）。38b 的 `requestClose` 对进行中的进度卡改为调用它。取消后的状态与文案照官方。
4. **结束形态**照规则表；失败的提示是另发一条 toast，还是进度卡自己变成失败态，由规则表定。

## 验收

1. 规则表逐条带出处。
2. 单测：进度的计数时机（N=1、N=3）；取消在第 k 个文件之后生效，已导入的保留；全部失败、部分成功的结束形态。每条都有拔线对照，必须红。
3. 端到端从真实入口（选歌页导入 `.osz`）：
   - 导入一个文件，用 38b 的 `holdLibraryMeta`（`tests/helpers/toast38b.ts`）撑住时，进度条是空的；放行后完成；
   - 导入多个文件时，对进行中的进度卡按右键，后面的文件不再导入，卡片进入取消态；
   - 拔线：恢复「开始即计数」、去掉取消接线，各自必须红。
4. 回归：
   - `tests/38b-toast-parity.spec.ts` 的最后一条现在断言「进行中的进度卡对右键不响应」，本票把它改成取消，断言随之改，写「原值 → 新值 + 理由」；
   - `library-management`、`35b-selection-after-replacement`、`43o-d162-raw-loader-forget`，以及所有导入 `.osz` 的 spec，开工时 grep 列全。
5. 视觉循环至少 3 轮：进行中、取消态、全部失败。
6. `npm run check` 退出 0。

## 范围追加（2026-10-19，leader 审 22h-4 第二段截图时，DEBTS D251）：进入判定时收走正在显示的 toast

- **现象**：22h-4 第二段的游玩截图（都是暂停态）右上角全都挂着「导入完成」，盖住准确率读数（`.tmp/22h4-shots/20261019-161906/r1-mania-hd-combo260.png`、`20261019-162838/r2-osu-fl-hole-on-circle.png`，leader 亲眼看过）。
- **本仓**：
  - `App.svelte` 只在判定中（`notificationsEnabled` 为假）把 `<NotificationTray>` 卸掉（`{#if (!inGameplay && screen.name !== 'intro') || notificationsEnabled}`），toast 仍在 `notifications.ts` 的队列里，12 s 的计时照走。
  - 暂停或休息时托盘挂回来，还没到期的 toast 就重新出现。
  - `App.svelte` 卸载处的注释与 `notifications.ts` 处理门上方的头注释都写着「卸载等价于官方 `FlushAllToasts()`」「用户可见结果上没有实质差别」，在这个场景下不成立。
- **官方**（`pinned-b11b274d`，leader 已核）：
  - 关闸时 `processingPosts = false` 后立即 `toastTray.FlushAllToasts()`（`osu.Game/Overlays/NotificationOverlay.cs:132-146`，`:143-144`）。
  - `FlushAllToasts` 把 toast 区里每一条非关键（`!IsCritical`）通知转走（`NotificationOverlayToastTray.cs:91-99`）：右移 400 并淡出，然后进持久列表，或在 `Transient` 时直接关掉（`:136-160`）。之后暂停、休息都不会让它回到 toast 区。
  - toast 的寿命 `IsImportant ? 12000 : 2500`（`:133`）本仓已经照做，不在本条范围。
- **做法**：处理门关闸时（`setNotificationsProcessing(false)`），把正在显示的非关键 toast 收走。本仓没有持久历史列表（Q25），收走就是移出 toast 区；进行中的进度通知怎么处理，与本票「进行中可取消」一起定，写明依据。改掉上面两处注释。
- **验收**：
  - 端到端：选歌页触发一条通知后立刻进游玩，判定中暂停，托盘挂回来时这条通知不在；休息段同理。修前红、修后绿。
  - 判定中新发的通知仍照 38 号票的处理门延后到开闸 250 ms 后出现（既有 spec 不红）。
  - 拔线：关闸时不收走，红。
  - 关票时核销 D251。

## 来自 46f 的交接（2026-10-23，leader）

- 46f 把关闭钮的图标照官方接好了：进行中的进度通知用 times，见 `ProgressNotification.cs:78`；其余用 check，见 `Notification.cs:89`。
- 但本仓现在不给进行中的进度通知画关闭钮，所以 times 这一支走不到。
- 本票做「进行中可取消」时，关闭钮在进行中也要可见。届时核两件事：
  - 关闭钮画的是 times；
  - 点它会请求取消。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [38h-evidence/seg1/](../lane-reports-2026-10-01/38h-evidence/seg1/)，设计在 `notes-03-design.txt`（§1 规则表、§2 接口、§4 关闸、§5–6 测试、§9 待定项）。实现方自查出两处笔记错误并改了：坏 `.osz` 的计数（`notes-01e`）、43n 的状态。它为核对拷过 7 份官方源码整文件，违反「不存整份副本」，已自己删掉，没有入库。

**leader 读官方原文核过的**
- 计数：`RealmArchiveModelImporter.cs:131-140` 在 `Import` 返回之后 `current++`，返回 `null` 也算；`:152-155` 抛错的不算。结束形态在 `:158-191`：零成功且已取消 → 取消态、文案不变；零成功未取消 → 取消态，文案「import failed」；有成功 → 完成，未全成功写「Imported k of N」。
- 坏 `.osz`：`ImportTask.cs:47-58` 对不是 zip 的文件给 `SingleFileArchiveReader`，不抛；只有路径不存在才抛。所以坏 `.osz` 计入，路径不存在不计。
- 取消：`Notification.cs:235-241` 非左键按下 → `Close(true)`，关闭钮也是 `Close(true)`（`:194`）；`ProgressNotification.cs:266-281` 进行中的 `Close` → `CancelRequested?.Invoke() != false` 就进取消态，取消态里 `cancellationTokenSource.Cancel()`（`:134`）。所以没设回调也会取消，中键也取消。
- 完成：`:169-191` 发一张新的完成通知，再关掉进度卡；完成通知可点，导入谱面时点它跳到导入的第一张（`OsuGame.cs:1072`）。
- 进度卡 `IsImportant = false`（`:210`），toast 寿命 2.5 s 后转进持久分区（`NotificationOverlayToastTray.cs:133`）。本仓没有持久分区（Q25），进度卡一直留在托盘，托盘替它当「运行中的任务」那一格。
- 关闸：`NotificationOverlay.cs:132-146` 关闸即 `FlushAllToasts()`；`NotificationOverlayToastTray.cs:91-99` 只留 `IsCritical` 的。官方 `IsCritical` 只有离线、成绩提交失败、匹配三种（全是联机的），本仓没有。

**裁定**（笔记 §9 的 L1–L13）
- **R1 进行中的进度卡关闸时留下**：官方关闸时它转进持久分区，暂停时打开通知面板仍能看到、能取消；本仓的托盘就是它的那一格，留下才对得上。D251 的验收「托盘挂回来时这条通知不在」只对其余的卡，进行中的进度卡豁免。
- **R2 其余的卡关闸时移出**：Q25 不做历史，转进持久分区 = 移出。与 spec 536 不冲突：关闸期间新发的错误照旧延后到开闸后出现，被收走的只是进判定之前已经显示过的卡。
- **R3 全部失败**：进度卡变取消态外观，文案「导入失败」；10b 的原因卡照出。
- **R4 取消态、失败态的寿命**：12 s，与完成卡、错误卡一样。官方进持久分区直到用户关，本仓没有分区。
- **R5 计数照官方**：每个文件处理结束才计。成功、重复、替换、解析失败（坏 `.osz`、没有难度）计入；写库失败不计入（官方写库抛错）；读文件失败也不计入（官方路径不存在时抛错，`ImportTask.cs:58`），但照 10b 裁定 2 仍算进失败个数。`SongSelect.svelte` 现在把读文件失败也算进了进度的已处理数（笔记 `notes-02b`），段 A 改掉。
- **R6 有成功的取消**：完成态，文案先写「已导入 k 个（共 N 个）」，段 B 由 impeccable 定稿。零成功的取消保留最后的进度文字（官方不改文案）。部分成功不取消的文案「导入完成，M 个失败」不变。
- **R7 排法 A**：38h 先，34c 段 B 后。34c 裁定 11 已把进度语义归 38h；34c 段 B 的测试直接写在新接口上，只写一次。
- **R8 完成通知可点**：并进本票，登记 **D392**。有成功时点完成卡，选中导入的第一张谱面集（官方 `PresentImport` → `PresentBeatmap(items.First())`）。人不在选歌页时怎么跳，段 B 读官方 `PresentBeatmap` 照做。`tests/22m-selected-mods-persist.spec.ts:187` 的注释已经引用这条，做完仍成立。
- **R9 取消态图标**：照官方用 ban，从同一 FontAwesome 包补进 `icons.ts`。取消音效不在本票：本仓的通知没有任何音效，官方通知的出声（弹出、错误、完成、取消）归 44 一起做，登记 **D390** → 44。
- **R10 游玩中暂停导入**：不在本票，归 34c（Q6，`lane/34c` 的 `importGate.ts`）。
- **R11 托盘的挂卸条件**不改。实现方读出 intro 期间托盘照挂，与 `App.svelte:1041-1044` 的注释不符（推断，未运行）。并进本票段 B：先跑起来看 intro 期间托盘在不在，再读官方 intro 的通知处理，不一致就照官方改。登记 **D391**。
- **R12 端到端撑住第 k 个文件**：照推荐，在 `tests/helpers/toast38b.ts` 加一个撑住第 k 次读的变体，只增不改。
- **R13 端口**：段 B 用 42580 起。

**分段**
- **段 A**（不开浏览器，现在派，haiku max）：`import.ts` 的取消与计数，`importSummary.ts`（结束形态的纯函数），`notifications.ts` 的取消态与关闸收走，`SongSelect.svelte` 的 `handleFiles` 接线，单测与拔线。[brief](../lane-reports-2026-10-01/38h-evidence/segA-brief.md)。
  - 段 A 改了进行中进度卡的右键语义；托盘的关闭钮要到段 B 才有。段 A 先不并入，与段 B 一起并。
- **段 B**（开浏览器）：托盘的关闭钮与取消态外观（impeccable 定），ban 图标，`App.svelte` 的注释，D391、D392，旧 spec 跟上（38b、46f、43g、43c、43d、43p、46d2b，笔记 `notes-02e`），新端到端与拔线，视觉循环至少三轮，回归。排在浏览器队列 34a，在 34c 段 B 之前。

**票面订正**：
- 票面写的 `SongSelect.svelte` 行号已过期，以 HEAD 为准（笔记 §11）。
- 38b 的「中键不响应」与官方不符，段 B 改成取消。

## 段 A 审查（2026-10-30，leader；修复轮 A2 已派）

段 A 在 `lane/38h` 工作树里，未提交；证据在工作树的 `.tmp/38h/evidence/segA/`，修复轮做完一起入库。
- 改了 `import.ts`、`notifications.ts`、`SongSelect.svelte` 的两个导入函数，新建 `importSummary.ts`。
- 单测 24、41、7 条，拔线 M1–M8 各红。
- tsc 与 svelte-check 0 error。

**接受**
- 写库失败的标记叫 `'store'`，也包括查重时的库读：官方查重也在 `ImportModel` 里，抛错同样不计。
- 实现方先实现、后写单测，没照 brief 先看红。有替代证据，接受：M0 对照、HEAD 的实现配新单测红 10 条，M1–M8 各红。

**修复轮 A2**
1. **取消的判定照官方看令牌**（实现方查出）：官方零成功时看的是取消有没有被请求（`RealmArchiveModelImporter.cs:162`），不是有没有文件被跳过。最后一个文件处理完之后才取消、零成功时，官方是取消态，段 A 判成了「导入失败」。
2. **完成通知不因进度卡已关就丢**：官方完成时另发一张完成通知（`ProgressNotification.cs:169-183`），与进度卡还在不在无关。取消后再按一次非左键把卡关掉，导入随后有成功结束时，官方照样弹出完成通知。段 A 的 `completeProgress` 对不存在的 id 直接返回，这条就丢了。

**记给段 B**
- 取消后的卡不再算进行中，再按一次非左键就移出（`ProgressNotification.cs:270-272`）。托盘的关闭钮与可点状态照这个做。
- 关闭钮的图标：
  - 完成卡用 check：本仓把官方另发的完成通知并进了同一张卡，官方的完成通知是普通通知；
  - 取消态与失败态的卡用 times（`ProgressNotification.cs:78`）。
- `NotificationTray.svelte:151` 的注释已过时。
- 笔记 `notes-02a-local.txt` 里坏 zip「不计入」那条以 `notes-01e` 为准。

## 修复轮 A2 审查（2026-10-30，leader；修复轮 A3 已派）

**接受**
- 取消看令牌：`ImportResult.cancelled` 取循环结束时 `signal.aborted`，新增 `unprocessed`；`summarizeImport` 按有没有成功、令牌在不在分成完成、取消、失败三态。leader 读 `RealmArchiveModelImporter.cs:158-191` 核过。
- 完成通知照发：`completeProgress` 去掉「卡不在就返回」。leader 读 `ProgressNotification.cs:95-107`、`:169-185` 核过：`State` 的 setter 直接调用 `attemptPostCompletion()`，只看状态是不是 Completed、`CompletionTarget`（`NotificationOverlay.cs:184` 在 Post 时设好）在不在，不看进度卡还在不在。
- 有成功的取消：文案只在有文件因取消没处理时写「已导入 k 个（共 N 个）」，否则用原来的完成文案。这与裁定 R6 一致。
- 实现方这一轮先写单测、先看红（`segA/round2/red-*.txt`）。拔线 M9、M10 各红，M0–M8 重跑仍红。

**不接受，修复轮 A3**
- **多文件导入在第一个文件之后取消不了**：`pushProgress` 没传 `onCancel` 就删掉取消回调，而 `handleFiles` 的 `onProgress` 每次更新进度都不传。之后按右键，卡会变成取消态，但不会 `abort`，导入照常跑完。
  - leader 用模块的公开接口复现：push 带回调，再 push 不带回调，然后 `requestClose`，回调被调 0 次，卡是取消态。
  - 官方的 `CancelRequested` 设一次，导入过程只改 `Text` 和 `Progress`（`RealmArchiveModelImporter.cs:137-140`）。
  - 改法：没传就保留已有回调，只在结束、移出、收走时清；在 seam 上补单测，拔线 M11。

**记给段 B**
- 端到端要走 `handleFiles` 的真实组合：多文件导入，在第 k 个文件处理完后取消（R12 的撑住第 k 次读），断言后面的文件没进库、卡是对应的结束形态。A3 的缺陷就出在这个组合里，模块单测各自都是绿的。

## 修复轮 A3 审查与段 A 提交（2026-10-30，leader）

- 改法：`pushProgress` 没传 `onCancel` 时保留已有的回调，传了就替换。只在结束、移出、收走时清。
- 单测：新加两条，「不带回调的更新保留回调」改之前红、之后绿。拔线 M11（恢复「没传就删」）红。
- leader 复核：
  - 复现脚本现在回调被调 1 次；
  - `lane/38h` 上的检查链：退出 0，单测 5166/5166。
- 证据入库在 [38h-evidence/segA/](../lane-reports-2026-10-01/38h-evidence/segA/)（第一轮、round2、round3 与拔线表）。
- 段 A 提交为 `lane/38h` = `d7e19a7b`。照第一阶段审查的分段，段 A 不单独并入集成分支，与段 B 一起并。

## 段 B brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/38h-evidence/segB-brief.md) 已写好，九项：
- 托盘关闭钮与取消态，用 impeccable；中键也取消（官方 `Notification.cs:238`）；ban 图标；
- D391 先跑再读官方；
- D392 完成卡可点；
- `App.svelte` 注释；
- 新 spec（含段 A 第三轮要的第 k 个文件后取消）；
- 旧 spec 跟上（38b、46f、43g、43c、43d、43p、46d2b）；
- 视觉循环五个状态；
- 回归；
- 收尾。

档位在派发时定。段 B 同时改 `App.svelte` 路由、托盘界面、七份旧 spec，必要时升到 sonnet xhigh，理由写进派发记录。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · bug
**依据**：故事 409、410、535（带进度的导入通知，知道还要多久、有没有失败）与 Q25（统一的通知通道）。官方进度按处理完成计、可取消、有明确的结束形态；本站按开始计、不能取消，进度条一开始就满。已核官方 `RealmArchiveModelImporter.cs`（计数、结束形态）、`ProgressNotification.cs`（`Close`、`CancelRequested`、取消态图标）、`Notification.cs`（非左键与关闭钮都是 `Close(true)`）、`NotificationOverlay.cs`（关闸 `FlushAllToasts`、开闸延迟 250 ms）。故事 409 的「N/共 M」没有定义 N，按官方取「已处理完成的个数」，与字面不冲突。

## Agent Brief

**Category:** bug
**Summary:** 导入进度通知照官方：进度按处理完成的文件计，进行中可取消并有官方的结束形态，关闸时收走正在显示的通知（进行中的进度卡除外），完成通知可点。

**Current behavior:**
- 集成分支：
  - 每个文件开始导入时就把进度推到 (i+1)/N，只导入一个文件时进度条一开始就是满的；初始文案是「正在导入 {读失败数}/共 N 个」；
  - 没有取消通道：`ImportOptions` 没有 `signal`，批量循环不检查取消；进行中的进度卡对左键、右键、中键都不响应（`requestClose` 对进行中的卡直接返回），托盘上进行中的卡也没有关闭钮；
  - 结束时，失败另发一条错误 toast，进度卡变成「导入完成，N 个失败」；完成通知不可点；
  - 处理门 `setNotificationsProcessing(false)` 只关闸，不收走已经显示的 toast，所以进判定前显示过的「导入完成」会在暂停或休息时重新冒出来盖住读数；
  - intro 期间通知托盘照挂（读代码得出的推断，未运行确认），与代码里「intro 期间隐藏」的注释不符；
  - 图标集里没有 ban。
- `lane/38h` 分支上的代码已有调用方（选歌页的导入函数已接线），但没有在浏览器里验证过，托盘关闭钮、取消态外观、ban 图标、完成卡可点、intro 期间托盘这几项都还没做。分支上的改动尚未并入集成分支。
- 同屏的选歌页有其他票在制，并入时以集成分支最新提交为底。

**Desired behavior:**
1. **先并入**：把集成分支最新提交并入 `lane/38h`（目前 behind 132），在其上继续，不要从零重写。
2. **计数与文案**（官方 `RealmArchiveModelImporter`）：开始时进度 0；每处理完一个文件计数加一，进度 = 已完成数 / 总数；文案沿用 spec 故事 409 的「正在导入 k/共 N 个」，k 是已处理完成的文件数（开始时为 0），官方文案是「Imported k of N」，k 的含义相同。
3. **取消**（官方 `ProgressNotification.Close`）：对进行中的进度卡按非左键（右键、中键）或点关闭钮，都是请求取消；只停掉后面的文件，已导入的保留；取消后的卡不再算进行中，再按一次非左键就把它移出。进行中卡的关闭钮要可见，图标是 times；取消态时卡的图标区显示 ban（补进图标集）。
4. **结束形态**（官方 `RealmArchiveModelImporter` 的 finally 分支）：
   - 零成功且已请求取消：取消态，文案保持最后的进度文字；
   - 零成功且未取消：取消态外观，文案「导入失败」，失败原因卡照出；
   - 有成功：完成。全部成功写完成文案；部分成功、没取消写「导入完成，M 个失败」；因取消有文件没处理，写「已导入 k 个（共 N 个）」，措辞由实现方定稿；
   - 取消态与失败态的卡寿命 12 s，与完成卡、错误卡一致（本站没有持久通知列表，Q25）；
   - 官方在完成时另发一张完成通知，与进度卡是否还在无关：进度卡已被关掉、导入随后以有成功结束时，完成通知照发。
5. **完成通知可点**（官方 `PresentImport`）：有成功时点它，选中导入的第一张谱面集；人不在选歌页时怎么到达，照官方 `PresentBeatmap`。
6. **关闸收走**（官方 `NotificationOverlay` 关闸即 `FlushAllToasts`）：进入判定等关闸时，把正在显示的非关键 toast 收走，暂停或休息时托盘挂回来不再冒出来。进行中的进度卡留下（官方它会转进持久列表、仍可取消，本站的托盘就是它的容身处），其余卡移出；关闸期间新发的通知仍延后到开闸 250 ms 后出现，不受影响。改正代码里把「卸载托盘」等同于 `FlushAllToasts` 的两处注释。
7. **intro 期间的托盘**：先运行确认现状（托盘在不在），再读官方 intro 的通知处理；不一致就照官方改，一致就把注释改成实情。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `ImportOptions.signal`（`AbortSignal`）与 `ImportResult`（`cancelled`、`unprocessed`、各类计数）。
- `importSummary` / `summarizeImport`：结束形态的唯一出处。
- 通知层：进度卡的 `onCancel` 回调、取消态、`requestClose`（对进行中的卡改为请求取消）、`setNotificationsProcessing`（关闸时收走）、`completeProgress`、`pushProgress`。
- 托盘组件：关闭钮（times）、取消态外观（ban）；完成卡的点击入口。
- 图标集：补 `ban`。
- 测试 helper `holdLibraryMeta`：需要一个「撑住第 k 个文件的读取」的变体，只增不改。
- 实现方式：用 /tdd；断言落在 spec「Testing Decisions」所说的契约上（纯函数输出、DOM 结构、通知队列的可见状态），走真实用户流程（选歌页导入 `.osz`）；打开页面的用例收集 console error 与 pageerror 并断言为空。

**Acceptance criteria:**
- [ ] 导入 1 个文件、用 `holdLibraryMeta` 撑住读取时，进度为 0；放行后完成。导入 3 个文件，每处理完一个，进度依次为 1/3、2/3、3/3。
- [ ] 坏 `.osz` 计入计数；写库失败、读文件失败不计入。
- [ ] 多文件导入时，对进行中的进度卡按右键、按中键、点关闭钮，都会取消：后面的文件不再进库，已导入的保留，卡变成对应的结束形态。第 k 个文件处理完之后取消，同样成立（真实的 `handleFiles` 组合）。
- [ ] 进度更新（不带回调）之后取消仍然有效。
- [ ] 最后一个文件处理完之后才取消、零成功：取消态，不是「导入失败」；取消后卡被关掉、导入随后以有成功结束：完成通知照发。
- [ ] 零成功未取消：「导入失败」取消态外观，原因卡照出；部分成功未取消：「导入完成，M 个失败」；有成功的取消：「已导入 k 个（共 N 个）」。
- [ ] 取消态与失败态的卡在 12 s 后消失；取消态的卡图标区显示 ban，关闭钮是 times。
- [ ] 完成通知可点；有成功时点击后选中导入的第一张谱面集。
- [ ] 选歌页触发一条通知后立刻进游玩，判定中暂停，托盘挂回来时这条通知不在；休息段同理；进行中的进度卡仍在；判定中新发的通知仍在开闸 250 ms 后出现。
- [ ] intro 期间托盘的状态与官方 intro 一致，相关注释与实情一致。
- [ ] 既有的通知、导入、选歌页用例按新行为更新（尤其是原先断言「进行中的进度卡对右键不响应」的那条，改成断言取消），其余仍通过；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图，覆盖进行中、取消态、全部失败、完成可点；界面部分用 impeccable。

**Out of scope:**
- 游玩中暂停导入（Q6，归 34c）。
- 通知的音效（弹出、错误、完成、取消）：样本与播放归 44（D390）；44 已并入时，本票落地时接上 44 的挂载接口（含取消音），44 后并入则由 44 接。
- 通知历史中心（Q25 不做）。
- 38b 已定的卡片其他交互与外观。

承接 DEBTS：D205、D206、D251、D391、D392

- 2026-11-11 leader 关票：并入集成分支 `ecd656cb`。impl/38h 09572d49；leader 在合并树上 npm run check 退出 0。实现方：38h spec 12/12（--gpu，4776c336 构建），连同改过断言的 38b-toast-parity、46f-icon-fonts、43g D77 共 31/31；视觉三轮（1280 / 1920，六态 + 焦点环 + × 悬停，无样式改动）；impeccable detect --json 三文件 []。未取得先红：取消入口、托盘观感、完成卡点击（端到端覆盖）；D391 在首轮端到端红过。范围外发现列入待开 needs-triage。D390（通知音效）归 44。
