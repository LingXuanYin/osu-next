# DESIGN.md — su!webo 节奏点圈（兴趣卡 + 兴趣卡落地页）

## 视觉方向

- 主视觉：卡面 Body 整块是一张深色舞台画布（底色 `#15121d`），正中是按节拍出现的「点圈」：粉 `#ff66ab` / 青 `#36cbe2` 双色圆圈 + 外圈收缩环。主视觉占 Body 全部面积，不退成缩略图。
- 构图：中心聚焦。圆圈在画布内按节拍表生成的路径游走；顶部一条细进度条 + 分数/准确率，左下角连击数。开始、暂停、结算三个状态用叠在画布上的居中浮层承接，浮层只在非游戏态出现，游戏中画布全屏可点。
- 背景利用：卡外 9:16 背景图（`CardBackgroundUrl`）露出在底板四周和宿主按钮区；卡内画布本身不透明，和背景图在底板边缘衔接。背景图本次沿用模板，待平台按四步流程重做（见 REPORT）。
- 标题与关键字：品牌字「su!webo」用粗体 + 粉色描边感（粉色字 + 白色小字副标）；判定字 PERFECT / GREAT / GOOD / MISS 在画布上用粗体大写、按档位着色并向上飘出；结算档位字母（S/A/B/C/D）用超大粗体粉色。
- 高光动效：① 命中瞬间圆圈放大到 1.35 倍并在 220ms 内淡出，判定字上飘 12px、400ms 淡出；② 每拍画布中心一圈低透明度脉冲环从 0 扩到画布对角线一半，300ms，粉青按小节交替。全部是画布绘制或 transform/opacity。
- 记忆点：圆圈的出现节奏和落地页里本地合成的旋律逐音对齐——卡面无声也能「看见」节拍，进落地页能「听见」同一首曲子。

## Surface

Surface: both
任务与核心交互：点圈节奏小游戏。圆圈按节拍出现，外圈收缩到圆圈大小时点中，判定 PERFECT / GREAT / GOOD / MISS，累计连击与分数，约 36 秒一局，结束给结算。

## OpenCard

Layout: 无（按 widget 最小骨架扩展）
Components: 按钮（button，仅取主操作的层级与按下反馈）
分区：Header 无；Body 为画布 + 状态浮层（唯一 adaptive，挂 FMP）；Footer 无（开始/继续/再来一局都在浮层内，属于当前状态的唯一主操作）。
Header 内 Tag：无。
组件字段：
- ready 浮层：品牌字、曲名、曲目信息（BPM / 时长）、一行玩法提示、主按钮「开始挑战」。
- paused 浮层：标题、主按钮「继续」、次按钮「重新开始」。
- result 浮层：档位字母、总分、准确率、最大连击、四档判定计数、主按钮「再来一局」、一行落地页提示。
- 画布 HUD：分数、准确率、连击、进度条、READY / 3 2 1 GO 倒数、判定字。
文案全部来自 `/api/dy_card/data` 的 CardData（views.ready / paused / result / playing）。
变体与状态：Loading（画布已挂载，浮层显示「正在加载曲目…」）、Error（原因 + 重试）、ready、playing、paused（卡片被隐藏后自动进入）、result。没有长内容态（文案固定且短）。
状态信息：ready 只给开始所需的信息；playing 只有画布与 HUD；result 先看档位和总分，再看准确率/连击/判定计数，最后一行提示落地页有完整配乐版。
空间组织：Body 高度 = 槽高 − 根 padding；画布铺满 Body，浮层绝对定位覆盖画布中部，四周留出画布边缘。
交互：
| 区域 | 动作 | 可见反馈 |
| --- | --- | --- |
| 浮层主按钮 | 点击开始 / 继续 / 再来一局 | 按下态缩放 0.97 + 变暗；浮层消失，画布进入倒数 |
| 画布 | 在圆圈上点（touch start） | 判定字上飘、圆圈放大淡出、分数和连击跳变；点空白无反馈也不扣分 |
| 浮层次按钮 | 重新开始 | 回到倒数 |
最小槽高预算：300 档时 Body ≈ 300 − 2×9.6 ≈ 280px，圆圈半径取 min(宽,高)×0.085 ≈ 24px（直径约 48px，满足触控）；结算浮层在 300 档隐藏四档计数行，只保留档位、总分、准确率/连击一行与按钮。
参考资产：
- `J:\osu-workspace\_private\tools\release\workspaces\douyin-ai-card\.agents\skills\douyin-interest-card-design\assets\component\button\example.tsx`
- `J:\osu-workspace\_private\tools\release\workspaces\douyin-ai-card\.agents\skills\douyin-interest-card-design\assets\component\button\example.css`
适配方案：只保留「一级按钮 + 按下蒙层」的层级与反馈；不使用 Svg 图标、spinner 和多按钮行。主按钮底色用品牌粉 `#ff66ab`、字白 `#f4f6fa`；次按钮透明底 + 1px 白 34% 边。浮层底色 `rgba(21,18,29,0.86)`，圆角 2.2vh，内部纵向间距用 vh。
背景：按 widget.md 写入 feed-card.json（设计稿不写 URL）。

## MicroApp（兴趣卡落地页）

风格：深色游戏页，底 `#15121d`，主色粉 `#ff66ab`，辅色青 `#36cbe2`，字白 `#f4f6fa`；强互动，表现化。
页面结构（单页状态切换，不新增页面）：
1. 介绍态：`CustomNavSpace` → 品牌字「su!webo」+ 副标「节奏点圈 · 完整配乐版」→ 玩法三步（看外圈 / 收缩时点 / 连击加分）→ 判定说明（四档色块）→ 曲目卡（曲名、BPM、时长、「配乐在本机实时合成」）→ 主按钮「开始游戏」。一屏内放下，不滚动。
2. 准备态：主按钮变为「正在合成配乐…」禁用。
3. 游戏态：`CustomNavSpace` 下方整块画布，右上角一个 44px 暂停按钮。
4. 暂停 / 结算态：画布上居中浮层，结算给档位、总分、准确率、最大连击、四档计数，「再来一局」「回到介绍」。
首屏背景关系：导航避让区、标题区与首屏内容同属一个深色视觉面（页面根背景），不另做头部色块；`navigationBarTextStyle` 为 `white`。
与兴趣卡共享的主题和组件：同一套配色、同一份节拍表（服务端 `/api/rhythm/song`）、同一套判定与计分规则、同一画布绘制。
