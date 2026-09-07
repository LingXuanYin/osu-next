# 正常权限会话下 `finalize_plan` 会不会每次都要所有者点头

Type: task
Status: resolved

## Question
`DesignSync` 的 `finalize_plan` 工具说明写着「Call this after the user has reviewed and
approved the plan」。但[设置 Claude Design 设计系统项目](03-claude-design-project.md) §5 的
写链路往返是在 **bypass permissions** 会话里跑的,没有弹出任何审阅步骤,所以**这句话在正常
权限会话下到底意味着什么,仍是未知**。

**为什么这是一张票**:地图 Notes 流程约束第一条写着「视觉验证是 agent 自助流程,
**用户不进这个循环**」——所有者明确表过态:能看能玩,但没时间逐轮参与。
如果每次 `finalize_plan` 都要所有者点一次头,那条前提在设计推送这条路上就不成立,
设计迭代的节奏要重新设计(例如攒批推送、或把审阅集中到批次末)。

**怎么验**:在一个**非 bypass** 的会话里,对 `design/` 推一个占位文件走完
`finalize_plan` → `write_files`,看会不会出现审阅/确认步骤;然后删掉。
[设置 Claude Design 设计系统项目](03-claude-design-project.md) §5 已经把这套探针跑通过一遍,
照抄即可,唯一变量是会话的权限模式。

**答案要记录**:会不会弹、弹的是什么形态(工具授权一次性 / 每次计划一次)、
以及若每次都弹,设计推送的节奏怎么安排才不违反「所有者不进逐轮循环」。

**它阻塞的不是设计内容的决策,是第一次真实推送的体验。**所以不挡别的票,但应当在
第一次真推之前答掉。

## Answer（2026-09-07，**由工具定义直接回答，未做实验**）

**弹，但粒度是「一个计划一次」，不是「一个文件一次」。**

### 依据：`DesignSync` 工具定义自己把方法分成三档

| 档 | 方法 | 工具定义原文 |
| --- | --- | --- |
| 读 | `list_projects` / `get_project` / `list_files` / `get_file` | 「no permission prompt once design scopes are granted」——**不弹** |
| 项目建立 | `create_project` | 「Project setup (**permission prompt**)」 |
| **计划边界** | **`finalize_plan`** | 「Plan boundary (**permission prompt**)」，并写明「The user sees the structured path list and the source directory **independent of your narration**」 |
| 写 | `write_files` / `delete_files` / `register_assets` / `unregister_assets` | 只要求持有有效 `planId`，**未标注权限提示** |

一次性授权（`/design-login` 加 design scope）已由所有者在
[设置 Claude Design 设计系统项目](03-claude-design-project.md) §1 完成，不会重复要求。

**与 03 号票 §5 的观察不矛盾**：那次往返跑在 bypass permissions 会话里，bypass 本就抑制提示。
两处一致。

### 与地图 Notes 第 3 条「所有者不进逐轮研发循环」的对齐

**不冲突，条件是按批推送。**`finalize_plan` 的 `writes` 接受 glob 且上限 256 条路径，
`write_files` 单次最多 256 个文件、同一 `planId` 下可多次调用 ⇒
**一整批组件可以在一个计划里推完，所有者只点一次头。**

工具定义里那句「incrementally, one component at a time, never as a wholesale replace」
约束的是**不要整仓覆盖**，不是「每个组件单独立一个计划」。两者不冲突。

⇒ **写进操作约定**：设计推送**按批**（一批 = 一次静态稿评审的交付物，例如
[第一批上面板的组件清单与逐屏静态稿的出稿顺序](25-first-batch-components-and-comp-order.md) 定的
「三套色表 + 7 个基础件 + 主菜单整屏」就是一批），**一批一个 `finalize_plan`，一批一次点头**。
按逐个组件推会把提示次数放大到组件数，那才会真正违反 Notes 第 3 条。

### 这张票本不该存在

它问的是**工具行为**，不是决策；而答案写在工具自己的定义里，`ToolSearch` 一次即可取得。
我却把它切成票、并要求所有者开一个非 bypass 会话跑实验——**方向反了**：
把本属 leader 的调查推给了所有者。所有者当面指出这一点（「这不应该是 cc 或者我的问题吧，
你应该管理好」），据此更正。**教训写进地图 Notes：能从工具/源码定义读出来的事实，
不得包装成决策票。**
