# osu!web 设计系统 · 本地半边

这是 claude.ai/design 上那个**设计系统项目**在仓库里的对应物。设计系统（token + 组件）
的真值来源是这两半的合体：本目录是可提交、可 diff、可回滚的源；远端项目是所有者
**在一个面板里一次看完所有组件**的那块玻璃。

由 [设置 Claude Design 设计系统项目](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/restart-2026-09/issues/03-claude-design-project.md)
确立。

## 设计系统文档

字体（Manrope Variable + Noto Sans SC / KR）、深石墨表面与文字阶梯、圆角阶梯、斜切（`OsuGame.SHEAR`）与反 AI 味禁令的书面基准在 [`docs/design-system.md`](../docs/design-system.md)；令牌值本身在 `_tokens.css`（`src/app.css` 的同步副本）。

## 远端项目

| 字段 | 值 |
| --- | --- |
| 名称 | osu!web 设计系统 |
| 类型 | `PROJECT_TYPE_DESIGN_SYSTEM`（`get_project` 落实，创建后不可变） |

## 推送前

**仓库是真值来源，远端只是给所有者看的那块玻璃。**
`design/` 下的全套文件随时可以推到设计系统项目。

**每次推送前的固定动作**：

1. `list_projects` —— 当前账号下有没有 `osu!web 设计系统`。
2. **没有就 `create_project` 新建，然后推 `design/` 下的全套**（不是只推新增的那批）。
   新建后用 `get_project` **逐字核实 `type` 是 `PROJECT_TYPE_DESIGN_SYSTEM`**——
   该类型创建后不可变，推到普通项目不会自动变成设计系统。
3. 有就直接 `finalize_plan` → `write_files`。

推全套的内容是 14 个文件（6 张令牌卡 + 7 张组件卡 + `_tokens.css`）。

**一个已踩的坑**：

- **授权是短时效的**，不只是「按会话」：有一次 `finalize_plan` 成功、隔一次调用的 `write_files`
  就被拒（`needs design-system authorization`）。⇒ 计划与写入之间不要插入耗时操作。

**`finalize_plan` 的 `writes` 接受 glob**（`tokens-*.html` 这种），推全套时用 glob 比枚举路径省事。
它**要求 `deletes` 字段**，哪怕是空数组——工具说明里没写这一条。

## 怎么同步

**`/design-sync` skill 在这台机器上不可用**——用户级 skills、项目级 `.claude/skills/`、
两处 plugin cache 都没有它。所以走**直接驱动 `DesignSync` 工具**这条兜底路径。

**前置**：design scope 是**账号级**的一次性授权，不是每次调用的权限提示。若某次调用回
`needs design-system authorization`（这是错误，不是权限弹窗），让所有者敲 `/design-login`，
之后所有方法即刻可用。

调用顺序是**强制**的：`list_files` / `get_file` 读 → `finalize_plan` 锁定要写和要删的路径
→ `write_files` / `delete_files`。没有有效 `planId`、或路径不在计划内，一律被拒。

- `finalize_plan` 的 `localDir` 填本目录的**绝对路径**（`<仓库根>/design`），`write_files`
  只能读这个目录里的文件；`localPath` 是**相对 `localDir`** 的，不是相对仓库根。
- 用 `localPath` 而不是内联 `data`：工具直接从磁盘读取并上传，**文件内容不进模型上下文**。
  单次 `write_files` 最多 256 个文件，超了就在同一个 `planId` 下分多次调。
- 同一个路径**可以同时出现在 `writes` 与 `deletes`** 里，一个 `planId` 先写后删是合法的。
- **增量同步，一次一个组件**——这是官方明写的用法，不是整包替换。

## 预览卡怎么出现在 Design System 面板

面板的卡片索引来自每个预览 HTML **第一行**的标记注释：

```html
<!-- @dsCard group="Components" -->
```

远端 app 的 self-check 会把这些标记编译成 `_ds_manifest.json`。所以**不需要**再调
`register_assets`——那是给没有 `@dsCard` 标记的手写项目用的遗留方法。删卡就是删文件。

`group` 是自由文本，面板按它分组。（`register_assets` 的 schema 给 `group` 标了 ≤64 字，
但那是**遗留路径**的约束；`@dsCard` 标记这条路由远端 self-check 解析，长度上限未经验证，
别当成已知事实。）

## 已验证到哪一步

管道**读写双向都跑通过**，不是只验了读。2026-09-07 用一个立刻删掉的探针做完整往返：

```
finalize_plan(localDir=<仓库根>/design, writes=[_canary.html], deletes=[_canary.html])
  → write_files(localPath=_canary.html)   → {"written":1}
  → list_files                            → ["_canary.html"]
  → delete_files                          → {"deleted":1}
  → list_files                            → []            # 回到干净
```

顺带落实两件事：`_ds_manifest.json` **不作为项目文件出现在 `list_files` 里**（它由远端
self-check 编译，不是可读写的项目文件）；空项目不需要任何 seed 文件。

**没验到的第二处**：`@dsCard` 标记 → 面板卡片的**渲染**没有任何人亲眼看过——探针写入后即刻删除，
全程没打开过 claude.ai/design。「卡片会按标记出现」目前只来自工具说明，不来自观察。
不阻塞，第一次真实推送时顺手确认即可。

**没验到的第一处**：`finalize_plan` 的工具说明写着「Call this after the user has reviewed and
approved the plan」，而那次往返是在 bypass permissions 会话里跑的，没弹出审阅步骤。
所以**「正常权限会话下 `finalize_plan` 会不会每次都要所有者点头」仍是未知**。这条与本项目
「所有者不进逐轮研发循环」的前提直接相关，第一次真实推送时要留意。

## 边界

- **不进构建产物**：`vite.config.ts` 没有 `publicDir` / `build` 覆盖，Vite 只拷 `public/`、
  只以根 `index.html` 为构建入口，所以本目录不会随 `dist/` 发布。
  （dev server 下 `http://localhost:5173/design/*.html` 仍可直接打开，方便本地看；
  这不影响产物。）
- **不进类型检查**：`tsconfig.app.json` 的 `include` 只有 `src/**`，
  `tsconfig.node.json` 只有 `vite.config.ts`；`npm run check` 链首的
  `tools/check-style-blocks.mjs` 不传参时也只遍历 `src/**`。三个扫描器都够不着本目录。
- **版权边界照旧**（SPEC §0）：预览里不得出现任何官方二进制资源。纹理走运行期生成的
  SVG data URI，打击音走手写合成 PCM WAV，且「照搬官方皮肤的轮廓也算照搬」。
- **`src/app.css` 里现有的 201 行 token 不是本目录的起点。** 那是**归档实现**的 token；
  地图 Notes 第 4 条要求「每次从归档搬运都必须是写进 spec 的显式决定」，
  直接搬过来等于默认继承。搬不搬、搬哪些，由后续的设计系统内容票裁定。

## 还没定的

本目录**当前只有承载方式，没有内容**。色板 / 间距 / 字阶 / 圆角 / 动效曲线 / 组件清单
以及目录结构（按组件分目录还是按分组分目录）全部未定，见地图的 Not yet specified。
[设置 Claude Design 设计系统项目](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/restart-2026-09/issues/03-claude-design-project.md)
只负责把管道接通。

## 推送节奏：一批一次点头

`finalize_plan` 是 `DesignSync` 的**权限边界**（工具定义原文 "Plan boundary (permission prompt)"），
正常权限会话下**每次调用都会向所有者弹出确认**，展示结构化的路径列表与 `localDir`——
**独立于 agent 的叙述**，所以那是所有者真正看得见的一道闸。读方法不弹；
`write_files` / `delete_files` 只要求持有有效 `planId`，不再弹。

⇒ **按批推送，不要逐个组件推**：

- 一批 = 一次静态稿评审的交付物（例：第一批 = 三套色表 + 7 个基础件 + 主菜单整屏）。
- 一批**一个** `finalize_plan`（`writes` 接受 glob、上限 256 条路径），
  之后同一个 `planId` 下多次 `write_files`（单次最多 256 个文件）。
- ⇒ **一批 = 一次点头。**

逐个组件各开一个计划，会把提示次数放大到组件数，直接违反
「所有者不进逐轮研发循环」这条前提。工具定义里 "incrementally, one component at a time"
约束的是**不要整仓覆盖**，与按批推送不冲突。

## 已验证：同目录相对引用在远端解析成功（2026-09-08）

`design/README.md` 此前记录的读写往返只推过**单个孤立探针文件**，没验证过「预览卡 HTML 引用同目录
另一个 CSS 文件」这种相对路径在远端面板里成不成立。03 号票交付时把它列为头号不确定项。

**现已证实成立**：`tokens-*.html` 六张卡全部靠 `<link rel="stylesheet" href="_tokens.css">` 取
`var(--star-0)` 这类令牌变量，所有者在面板上看到并判断了三套色表的实际颜色——若外部样式表没解析，
色块会全部渲染成透明/空白，无从判断。

⇒ **后续预览卡可以放心用同目录相对引用**，不必把令牌内联进每个 `<style>` 块。
`_tokens.css` 是 `src/app.css` 的同步副本（`write_files` 只推 `localDir` 内的文件，卡片链接不到 `/src/`），
**改令牌时两处都要改**——这是目前唯一的手工同步点。
