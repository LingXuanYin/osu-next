# 43r：排行榜成绩卡的右键菜单（套用这条成绩的 mods / 删除单条成绩）（追加票）

**Status:** done

**阻塞**：**43p**（同一面板 `src/scores/LeaderboardPanel.svelte`）。
**性质**：功能 parity（官方 `BeatmapLeaderboardScore` 的上下文菜单里属于本机的两项）。
**起因**：43p 的规则表（[`lane-reports-2026-10-01/43p-evidence/official-rules.md`](../lane-reports-2026-10-01/43p-evidence/official-rules.md)）第 C24 行把官方的右键菜单整条记为「不做」，落进 N8 交给 leader 定归属。2026-10-14 由 45 号对账开票（DEBTS D163）。

## 官方

`osu.Game/Screens/Select/BeatmapLeaderboardScore.cs:614-641`（`CreateContextMenuItems`）列出四项：

| 项 | 官方行为 | 本站 |
| --- | --- | --- |
| Use these mods | `SelectedMods.Value = copyableMods` 原话 | 做 |
| Copy link | 复制这条成绩的在线链接 | **不做**（没有在线成绩） |
| Watch replay | 进回放观看 | 已有入口（43p 的卡片动作），本票只把它移进菜单，不新增能力 |
| Export | 导出成绩 | **不做**（Q13：导出方向与 `.osr` 互通一律不做） |

出处一律用 pinned tag：`git -C ../ppy-osu-ref/osu show pinned-b11b274d:<path>`。

## 要建什么

1. **规则表**，逐项带 `file:line`：四项各自的官方实现、本机做不到的两项为什么不做的依据（Copy link 对应「没有在线成绩」，Export 对应 Q13），以及菜单外观本身的出处（`OsuContextMenu`、`OsuContextMenuContainer` 的圆角/间距、`BeatmapLeaderboardWedge.cs:104-110` 的 `OsuContextMenuContainer` 包裹）。
2. **「套用这些 mods」**：把这条成绩的 mods 设成选歌页当前的所选 mods。
   - 官方是 `SelectedMods.Value = copyableMods`，`copyableMods` 只在 `Score.Mods` 里保留「可复制」的那些——先核实哪些算可复制（`Score.cs` 的相关属性）再实现，不要整份照搬。
   - 选歌页当前 mods 的持有者是 `SongSelect.svelte`。若需要一个对外的设置入口，由 leader 决定是加参数还是别的形状，**开工前问**。
3. **「删除单条成绩」（带确认）**：删除这一条 `StoredScoreRecord`。
   - 与 29 号票的「清空这份难度的全部成绩」是不同的操作，两者都保留。
   - 删除落在 `scoreStore.ts`。**本票拥有那个文件**；改动只许新增单条删除，不许改既有的清单/清空语义。
   - 确认对话框复用 `src/scores/ConfirmDialog.svelte`（29 号票的组件，43p 已在用）。
4. **菜单的触发与可见性**：官方是右键（`IHasContextMenu`）。本站在 43p 之后卡片的既有动作（观看回放）去哪，由本票排版：能把「观看回放」也放进菜单就放，但**不许让观看回放变得更难触发**——若菜单化会让既有端到端与用户路径变远，保留原按钮并在菜单里重复一项，报告里写明选择与理由。

## 验收条件

1. 规则表逐行带出处。
2. 端到端：
   - 右键一条成绩出现菜单；菜单里的项与规则表一致；
   - 「套用这些 mods」之后选歌页的当前 mods 等于那条成绩的 mods（读界面上的选中态，不是读内部变量）；
   - 「删除单条成绩」确认后那条消失、其余仍在、再次刷新后仍然不在；
   - 取消确认后那条仍在；
   - 既有「清空这份难度的全部成绩」与「观看回放」仍然可用。
3. 视觉循环 ≥3 轮（菜单外观是观感 parity）：三档视口，PNG 入 `lane-reports-2026-10-01/43r-evidence/`，leader 亲看其中几张。
4. 变异：每条验收至少一组，且每条用例都被至少一组变异打红；变异只在 `mut-copy` 副本里做。
5. 回归：43p、43d、43i 的 spec，29 号票的排行 spec，`npm run check` 退出 0。
6. 关票核销 D163。

## 端口块

**42160–42169** 归 43j（本轮先占用），本票取 **42020–42029**（`node tools/local/e2e.mjs 43r 42020 --gpu tests/<spec>`）。

## 约定（2026-10-18，leader 审 43m 第一阶段时）

右键菜单挂上以后，在触发区域的元素上打 `data-has-context-menu` 属性。官方在悬停链上有 `IHasContextMenu` 时不开始右键绝对滚动（`osu.Game/Graphics/Carousel/Carousel.ScrollContainer.cs:193-205`），43m-b 就用这个属性判定（43m 票面「裁定（审第一阶段报告后）」第 9 条）。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `f18a0926`。验收过：规则表带出处；右键菜单项（有 / 无 mods）、套用 mods 为替换、删除确认与取消、刷新后不在、清空与观看回放仍可用；越界落点三档视口贴齐；视觉三轮（第 3 轮未看的 1920×1080 确认框与删除后、1024×768 删除后三张由 leader 补看，无问题）；impeccable []；本票 spec 9/9；npm run check 5975/5975。ContextMenu.svelte 供 43v 复用。未验：删除后焦点落回面板（实现了，无断言）。D274（名次标签条件阴影）不在本票 brief 内，未做，另开票。
