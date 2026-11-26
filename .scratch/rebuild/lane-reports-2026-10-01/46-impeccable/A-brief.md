# 46：Impeccable critique 的 Assessment A（设计评审）brief

你是 Assessment A，档位 sonnet xhigh。槽位 `46-a`，端口 **42252**。你和 Assessment B（检测器扫描）是**互相隔离**的两个评审：你**不跑** `impeccable detect`，**不读** `.tmp/46-b*` 下的任何东西，也不读 `46-impeccable/` 下 B 的产物。你的判断必须在没见过检测器输出的情况下形成。

分两段：
- **第一段不开浏览器**：读产品与规则、读要评审的界面的源码、写好截图脚本（干跑语法检查）。做完回报「已就绪」，结束这一轮。
- **第二段开浏览器**：只在 leader 用消息放行之后开跑。放行窗口约 30 分钟，窗口内你和 B 可能同时在截图，但不会有跑 e2e 的道。

## 先读

1. `PRODUCT.md`（仓库根）。**设计判断的权威顺序**：`PRODUCT.md` 的原则与官方源码在前，Impeccable 的通用审美在后。官方 osu!lazer 是设计权威（照结构不照像素）；这是游戏界面，动态重要。
2. `CLAUDE.md` 的「项目定位」「素材版权边界」「本机 GPU 与视觉验证循环」。
3. Impeccable 的 critique 规定：`~/.claude/plugins/cache/impeccable/impeccable/4.6.0/skills/impeccable/reference/critique.md` 的「Assessment A: Design Review」以及它引用的「Cognitive Load Assessment」「Heuristics Scoring Guide」「Persona-Based Design Testing」三节。

## 评审对象

整站的多视图目标，按下面这组屏幕评（每屏 1280×720 与 1920×1080 各一张，必要时加状态）：

1. 主菜单：初始态（只有 logo）与展开态（点 logo 之后）。
2. 选歌页：导入谱面后的轮播与详情。
3. 过渡屏（选中难度、开始游玩后到游玩开始前）。
4. 游玩屏：osu! 模式进行中的 HUD；taiko 一张。
5. 暂停菜单（游玩中按 Escape）。
6. 结算页。
7. 设置面板。

进屏的方法照既有 spec（`tests/helpers/navigation.ts`、`tests/helpers/menu05b.ts` 与 `tests/05b-*`、`tests/43*`、`tests/gameplay-pause-fail.spec.ts`、结算相关 spec），你的截图脚本是 `shot.mjs` 驱动的 `.tmp.mjs`（读 `OW_BASE_URL`，PNG 写进 `OW_SHOT_DIR`），夹具只用上面那四个 CC0 演示谱面。

对照官方：每个屏幕先在参照树里找到对应的官方实现（`git -C ../ppy-osu-ref/osu show pinned-b11b274d:<path>`，只读；例如 `osu.Game/Screens/Menu/`、`Screens/Select/` 或 `Screens/SelectV2/`、`Screens/Play/`、`Screens/Ranking/`、`Overlays/Settings/`），评审时把「本仓照官方做的、Impeccable 通用审美可能不认同的」与「本仓自有、或与官方不一致的」分开写。

## 第二段要产出的（照 critique.md 的 Assessment A 返回项）

- 设计具体性判断（在没看检测器之前）；
- Nielsen 十项 0–4 评分（模式适用规则允许时标 `n/a`）；
- 认知负荷：清单失败项、可见选项多于 4 个的决策点；
- 情绪曲线（峰终、低谷、高风险时刻的安抚）；
- 2–3 条做得好的；
- 3–5 条优先问题，每条：屏幕、`file:line`、截图路径、为什么影响用户、它属于「本仓照官方」「本仓自有」「与官方不一致」哪一类（后两类要给官方 `file:line`）、建议的 Impeccable 命令；
- 人物画像红旗（按 critique.md 选 3 个相关画像；本项目的主交互是键盘与鼠标，主要用户是会玩 osu! 的玩家，也要有第一次打开的人）；
- 次要观察与值得追问的问题。

## 跑法

- 每条 Bash 命令开头都带：`mkdir -p '.tmp/46-a/tmp' && export TEMP='<repo>/.tmp/46-a/tmp' TMP='<repo>/.tmp/46-a/tmp' TMPDIR='<repo>/.tmp/46-a/tmp' npm_config_cache='<repo>/.tmp/46-a/tmp/npm-cache'`。
- 截图（只在第二段）：`node tools/local/shot.mjs 46-a 42252 .tmp/46-a/<脚本>.tmp.mjs --gpu --from <放行消息给的副本>`。亲眼看每一张 PNG，**看了要写出看到了什么**，不要只列路径。
- 不跑 `npx playwright test`，不占 4173，不用 `force: true`，同一时刻只起一个浏览器。
- 一次性文件只放 `.tmp/46-a*`；收尾只按名删你自己建的东西，**绝不 `rm -rf .tmp`**；不往工区外写任何东西。

## 交付

返回文本，不写 .md 文件。第一段：截图脚本的路径与进屏方案、你读过的源码与官方对照清单，最后一行「已就绪」。第二段：上面的完整评审，PNG 路径逐条列在对应发现下；最后写「浏览器已交还」，确认你起的进程都已退出、42252 不再监听。

**不许**：git 写操作；改任何仓库文件；跑 `impeccable detect` 或读 B 的产物；跑 Impeccable 的 telemetry、install、update。
