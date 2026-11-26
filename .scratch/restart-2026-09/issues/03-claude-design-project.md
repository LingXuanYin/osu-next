# 设置 Claude Design 设计系统项目

Type: task
Status: resolved

## Question
「需要专业设计」要落地成可执行的东西，方案是：设计系统（token + 组件）住在 claude.ai/design
的**设计系统项目**里，用 `DesignSync` 工具与本地组件库增量同步（官方用法明确是
"incrementally, one component at a time"，Design System 面板按 `@dsCard` 标记渲染预览卡）。

这解决了一条硬约束：**用户不进逐轮研发循环，但可以在一个面板里一次看完所有组件**，
比逐张截图丢过去高效得多。

这张票不决策，但它不做完，所有设计相关的决策都没法拍。需要人在环：

1. 用户的 claude.ai 账号授权 design scope（首次调用 `DesignSync` 会提示）。
2. 选定目标项目：`list_projects` 看有没有现成的、类型必须是 `PROJECT_TYPE_DESIGN_SYSTEM`
   （该类型创建后不可变，推到普通项目不会自动变成设计系统）；没有就 `create_project`。
3. 确认 `/design-sync` skill 是否可用；不可用则改用 `DesignSync` 工具直接驱动。

答案要记录：projectId、项目名、是新建还是复用、以及本地组件库放在仓库哪个路径。

## Answer

管道**读写双向都已跑通并验证**（往返细节见 §5），四项记录如下。
**但本票不推任何设计内容上去**——内容是下一张票的事，理由见 §6。

| 项 | 值 |
| --- | --- |
| projectId | `<design-project-id>` |
| 项目名 | osu!web 设计系统 |
| 新建还是复用 | **新建** |
| 本地组件库路径 | 仓库根下 **`design/`**（已建，含 [README](../../../design/README.md)） |

### 1. 授权

所有者本人跑 `/design-login` 完成 design scope 授权（首次 `DesignSync` 调用报的是
`needs design-system authorization`，不是权限提示）。授权后读方法即刻可用。

### 2. 选定项目：新建，因为现成的都不相关

`list_projects` 里没有本项目的设计系统项目。

故 `create_project`。**类型不从 `list_projects` 的过滤语义推断**，另调 `get_project`
逐字落实（该类型创建后不可变，推到普通项目不会自动变成设计系统）：

```
{"projectId":"<design-project-id>","name":"osu!web 设计系统",
 "type":"PROJECT_TYPE_DESIGN_SYSTEM","canEdit":true}
```

再跑一次只读的 `list_files`，返回 `{"paths":[]}`——空的新项目，读链路端到端通过。

**项目名与所有者提的不一致，此处留痕**：所有者提的默认名是字面的 `osu!web`，解票方建成了
`osu!web 设计系统`。**这是解票方在「你来」的
授权内自行判断的，不是所有者的指定。**
`DesignSync` 的方法表里**没有** `update_project` / `rename_project` / `delete_project`——
工具改不了名字，改只能去 claude.ai 界面，且成本随内容推入而上升。

**✅ 已由所有者拍板（2026-09-07，本票会话内当面确认）：保留 `osu!web 设计系统`。**
偏离就此转为所有者的裁定，不再是待决项。名字**已定稿**，后续会话不必再提。

### 3. `/design-sync` skill：不可用，改用 `DesignSync` 工具直接驱动

本机各处都没有这个 skill。
`DesignSync` 工具本身在本会话加载并调用成功，这就是兜底路径可用的证据。

**推论（写进 `design/README.md`，后续会话照此执行）**：调用顺序 `list_files`/`get_file` →
`finalize_plan`（`localDir` = `design/`）→ `write_files`/`delete_files`，无有效 `planId`
或路径越出计划一律被拒；用 `localPath` 而非内联 `data`，文件内容因此不进模型上下文；
预览卡靠每个 HTML **第一行**的 `<!-- @dsCard group="…" -->` 标记自动索引，
**不需要** `register_assets`（那是给无标记的手写项目的遗留方法）。

### 4. 本地路径为什么是根 `design/`

三条都实测核对过，不是想当然：

- **不会随 `dist/` 发布**：`vite.config.ts` 只有 `plugins` 与 `preview.allowedHosts`，
  没有 `publicDir` / `build` 覆盖，所以 Vite 只拷 `public/`、只以根 `index.html` 为入口。
  （dev server 下 `/design/*.html` 仍可直接打开，方便本地看，不影响产物。）
- **不会被 `npm run check` 扫到**：`tsconfig.app.json` 的 `include` 只有 `src/**`，
  `tsconfig.node.json` 只有 `vite.config.ts`。
- **不放 `src/`** 还有一条语义理由：设计系统交付物是带 `@dsCard` 标记的独立预览 HTML，
  不是应用源码。放 `src/` 会同时踩上面两条。

后续 `finalize_plan` 的 `localDir` 直接就是它。

### 5. 写链路往返验证（探针）

首版裁定只验了读链路就宣称「管道已接通」，那是言过其实——写链路才是这条管道存在的意义。
补做完整往返，用一个立刻删掉的探针：

```
finalize_plan(localDir=<repo>/design, writes=[_canary.html], deletes=[_canary.html])
  → planId=plan_<id>
  → write_files(localPath=_canary.html)   → {"written":1}
  → list_files                            → ["_canary.html"]
  → delete_files                          → {"deleted":1}
  → list_files                            → []            # 回到干净，项目仍是空的
```

顺带落实四件后续会话用得上的事实：

- `localPath` 是**相对 `localDir`** 的，不是相对仓库根；`localDir` 用绝对路径
  `<repo>/design`，Windows 正斜杠可用。
- 同一路径**可以同时出现在 `writes` 与 `deletes`**，一个 `planId` 先写后删合法。
- `_ds_manifest.json` **不作为项目文件出现在 `list_files` 里**——它由远端 self-check 编译。
- 空项目**不需要任何 seed 文件**。

**一处没验到，如实记下**：`finalize_plan` 的工具说明写着「Call this after the user has
reviewed and approved the plan」，而这次往返跑在 bypass permissions 会话里，没弹出审阅步骤。
所以**「正常权限会话下 `finalize_plan` 会不会每次都要所有者点头」仍未知**。这条与本项目
「所有者不进逐轮研发循环」的前提直接相关，第一次真实推送时要留意。

### 6. 边界：不推设计内容

- 地图 Not yet specified 原本写着「设计系统的具体内容……要等本票确定承载方式之后才谈得上」
  （该句已由本票改写）。**承载方式是本票的产出，内容不是。**
- `src/app.css` 现有的 201 行 token 是**归档实现**的 token。地图 Notes 第 4 条要求
  「允许从归档搬运，但每次搬运都必须是写进 spec 的显式决定」——现在推上去就是默认继承，
  正是那条约束要防的事。搬不搬、搬哪些，留给内容票。
- §5 的探针是**链路测试不是内容**：一个立刻删掉的占位 HTML，不携带任何设计决策，
  跑完项目回到空。两者不冲突。

### 遗留给 leader

- **本票没有 `## Assets` 与主持备注两节**（[官方在线功能里，哪些有本地形态、要不要做](04-local-forms-of-online-features.md)、
  [数值 parity 的验收线定到哪](19-numeric-parity-acceptance-line.md)、
  [走决策表 · 中杠杆](21-walk-decisions-medium.md) 都有）。自 charting 提交 `b0d84d6`
  以来该文件只被本会话改过 `Status`。已按票面正文推进，无预备材料。
- **有一张可切的票**（问句已经够锐，按 wayfinder 的 Fog-or-ticket 测试属于「可切」那一边，
  但本效应里切票是 leader 的活，故只提不切）：
  **「正常权限会话下 `finalize_plan` 是否每次都要所有者点头？若是，与地图 Notes 第 3 条
  『所有者不进逐轮研发循环』的前提怎么对齐？」** 类型 `task`，验证方式是在非 bypass 会话里
  推一个文件看会不会弹审阅。**它阻塞的不是本票，是第一次真实内容推送的体验。**
- Not yet specified 里「设计系统的具体内容」那条已就地改写（去掉「要等本票」的措辞）。
  括号里那串（色板 / 间距 / 字阶 / 圆角 / 动效曲线 / 组件清单）**仍是雾，不够锐利到切票**：
  它是领域清单不是问句。要切票得先能写出精确问句，例如「第一批上面板的是哪些组件」
  或「哪一屏先出静态稿」。**这块雾由 leader 切。**

## Assets

- [`design/README.md`](../../../design/README.md)：本地半边的约定与已验证事实
  （调用顺序、`localPath` 相对 `localDir`、`@dsCard` 自动索引、`_ds_manifest.json` 不出现在
  `list_files` 里、空项目不需要 seed）。**由本票产出**，不是预先备好的材料。

## 主持备注（leader，2026-09-07）

- **本票刻意没有 AFK 预备材料。** 其余三张前沿票都派了预备 agent 压成选项表，这张没派，
  是有意的：它是 `task` 不是 `grilling`，要的是所有者本人授权 design scope 与选项目，
  没有可供预先压缩的开放对话。解票方注意到这个不对称并提了出来，判断正确，此处补记原因。
- **三条遗留已处理完毕：**
  - `finalize_plan` 的权限行为 → 已切票
    [正常权限会话下 `finalize_plan` 会不会每次都要所有者点头](23-finalize-plan-permission.md)。
  - 「设计系统的具体内容」那块雾 → 切成两张：
    [内置外观对齐官方哪一套，token 怎么在版权边界内导出](24-builtin-look-and-token-source.md)（前沿）
    与 [第一批上面板的组件清单与逐屏静态稿的出稿顺序](25-first-batch-components-and-comp-order.md)
    （被中杠杆挡住）。地图 Not yet specified 里只剩「逐屏静态稿的画面内容本身」这一层雾。
  - 缺 `## Assets` 与主持备注 → 即本节。
- **§5 §6 那两处自我更正值得留痕**：首版裁定只验读链路就宣称「管道已接通」，解票方自己
  推翻并补了完整往返探针；又主动划清「探针是链路测试不是内容」，避免把归档 token
  默认继承上去。这正是地图 Notes 第 4 条要防的事，判断正确。
