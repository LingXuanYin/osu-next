# c-ux-hud：票 122（HUD 与判定）

分支 `impl/c-ux-hud`。证据在 `c-ux-hud/122/`（`red/` 改前、`green/` 改后、`shots/` 元件截图、`check-tail.txt`、`impeccable-detect.json`）。

## 逐条核对与处置

四条发现都对着当前代码与官方源码核过，说法成立，全部修了。

| 编号 | 核对 | 处置 |
|---|---|---|
| D-01 按键计数器回放不显示 | `KeyCounter.svelte` 可见性只看 `keyCounterEnabled`；官方 `KeyCounterDisplay.cs:55-56,72` `AlwaysVisible = HasReplayLoaded`、可见 = AlwaysVisible \|\| 配置。成立 | `KeyCounter` 加 `alwaysVisible`，`ArgonHud` 加 `replayLoaded`，`Gameplay.svelte` 传 `isWatching`（回放与 Autoplay 同一条路）。实况仍按设置 |
| D-02 taiko 判定字 | 官方 `ArgonJudgementPiece.cs:47-166` 与 `TaikoPlayfield.cs:157-163`（判定容器 = FillMode.Fit 的方块）。成立 | 新 `taikoJudgementMotion.ts`（曲线与环参数，纯函数）；渲染器按官方摆放：x = 判定线，Y 相对方块中心 −0.6 → −1.0（OutQuint 800 ms），缩放 1 → 1.4，整块 `FadeOutFromOne(800, OutQuint)`；Miss 整块 1.6 → 1（100 ms In）、文字下坠 100 个方块高（InQuint）、旋转 40°；Regular 20、字距 10、加色混合；Great 8 环 / Ok 4 环（起点 0.6 倍，600 ms OutQuint 外扩，1000 ms OutQuint 淡出），环在新层 `taiko-judgement-rings`（紧跟 `taiko-judgement`）。画布字体预加载同步改 400（原来加载 700，改成 Regular 之后首次栅格化会回落系统字体；46d2b 的断言同步） |
| D-03 开局血条 | 官方 `HealthDisplay.cs:105-123`、`ArgonHealthDisplay.cs:181-186`。成立 | `healthDisplayModel.ts` 补 `startInitialAnimation`：每 150 ms 一步、`Current` +0.05（线性 150 ms）、每步闪一次，第 20 步（3000 ms）到顶，血量第一次变化时提前结束，结束后主条 500 ms / 发光值 250 ms OutQuint（再叠阻尼，与官方「变换在前、阻尼在后」同序）。taiko 血量从 0 起不演。时钟用墙钟（官方 `:107` 的 TODO 也没接游玩时钟） |
| D-04 命中闪光、损伤段 | 官方 `ArgonHealthDisplay.cs:188-232`。成立 | 模型补：命中闪光（光晕 30 ms OutQuint 变白、300 ms OutQuint 回基色，失误显示期间不闪）、失误时损伤段颜色白 → (255,147,147) 100 ms OutQuint → (255,93,93) 800 ms OutQuint（第一帧就不透明）、光晕立刻全红、500 ms 后 300 ms `Easing.In` 回基色、发光值 300 ms OutQuint 走回当前值。光晕位置改在发光条末端（失误时落在损伤段远端，官方 `ProgressRange.Y`） |

## 先红（c2717724，远端 c-ux-hud-red-1：4 红 1 绿）

- D-01：回放里 `key-counter` 不存在。
- D-03：与官方曲线最大偏差 **0.871**（517 ms 处；旧实现 250 ms 到 95%）。
- D-04：旧代码没有光晕读数（红是「缺属性」，不是曲线偏差；曲线偏差由 D-03 的旧读数与审计的 33 ms alpha 0.09 佐证）。
- D-02：旧代码没有判定字读数钩子。
- 单测：`healthDisplayModel.initial.test.mts`、`taikoJudgementMotion.test.mts` 先因导出不存在而红；taiko 渲染器的 4 条用例（800 ms 淡出、几何、Miss、失败掉落里的飘字 alpha）改后红。
- 那个提交里血条三个节点只加了 testid，行为没动。唯一绿的一条是「实况默认不显示计数器」（回归保护）。

## 改后（远端 c-ux-hud-green-2，<pruned>：122 spec 6 条 + 截图 spec 4 条，10/10）

- D-03：逐帧对「Current 阻尼曲线」，3 s 内最大偏差 **0.011**（0.022 第一次跑）；20 步各闪一次（峰数 20）；500 ms 时 < 0.2。
- D-04：失误后 480 ms 内每一帧的损伤段 G 都落在官方 OutQuint 允许区间内（偏离帧数 0）；第一帧不透明、G > 200、光晕全红；850 ms 时回白。
- D-02：Great 191 帧 alpha 与 (1 − p)^5 最大偏差 5.6e-17，缩放与 `1 + 0.4·OutQuint` 一致、不旋转；Miss 149 帧无环、整块缩放 ≤ 1.6、下坠、倾斜、淡出。
- 帧间隔（远端 60 Hz，血条采样期间）：p50 16.7 / p95 16.7 ms；> 25 ms 的帧 1–3 帧，位置在载入阶段（≈ 750、1950 ms 等），改前同样有（改前最大 250–333 ms）。不比改前差。
- 本机 `--gpu` 截图 spec 4/4 通过（RDP 32 Hz，只用来确认 Windows 字体与版式，`.tmp/c-ux-hud-art-local/`）。

## 截图三轮

改前 / 改后各一张，`shots/before-*`、`shots/after-*`（DPR 2，元件级裁切；1280×720、1024×768、1920×1080）：

1. 第一轮看出 taiko 判定字比原来细、间距大、淡出快（+250 ms 已近乎看不见：官方 alpha 曲线如此，色值是本仓的 `--judgement-great` 令牌，加色混合叠在暗底上更暗）。
2. 第二轮对 Miss：字从 1.6 倍缩到 1、略倾斜、下坠，无环；Great 的环在 +60 ms 贴着判定圈、+250 ms 已淡成零星小点。
3. 第三轮血条：600 ms 约 0.1、1500 ms 约 0.38、3800 ms 满；失误时损伤段白 → 粉，光晕在损伤段远端变红。

## 受影响的存量 spec 面

`07b-hud-argon`、`18b-taiko-hit-effects`、`21e-fail-visuals`、`27-3-watch-controls`、`32b-settings-reach-game`、`33d-i18n`、`39i-legacy-hud-skin`、`46a-a11y`、`46d2b-canvas-font`、`47s-cinema`、`47u-replay-overlay-layout`、`48e-taiko-kiai-flash-explosion-frames`、`48j-hud-overlay`、`48l-replay-seek-keycount`、`22g-automation-mods`。

## 回归

- 远端 c-ux-hud-reg-1（<pruned>，上面 15 个文件，两块）：130 过 1 红。红的是 `46d2b-canvas-font` 的 taiko 用例，原因两层，都是我的改动引起的：① 判定字改 Regular 后画布字体预加载要 400（已改，断言同步）；② 字距让 Pixi 逐字符 `fillText`，观测的整词正则匹配不到（观测改成也记单个大写字母）。
- 远端 c-ux-hud-final-2（<pruned>，已含集成分支 726ca248）：`46d2b-canvas-font` 2 条 + `122-ux-hud` 6 条，8/8。
- 本机 `--gpu`（最新提交 <pruned> 的 spec）：`122-ux-hud` 6/6；`46d2b-canvas-font` + `122-ux-hud` 在 <pruned> 上 7/8，唯一一红是 D-03 的闪光峰判据（本机 RDP 32 Hz 采不到 30 ms 的 0.9 峰），判据改成过 0.5 的次数后本机 6/6（峰数 20）。远端与本机读数一致（20 个峰）。
- 本机已知环境红（`42-confirm-dialog`、`17e-menu-cursor`）没碰。

## impeccable

`detect --json`（`ArgonHealthDisplay.svelte`、`Gameplay.svelte`、`KeyCounter.svelte`、`ArgonHud.svelte`）：零发现（`impeccable-detect.json` = `[]`）。静态模式只覆盖部分规则，渲染态未跑 `--cdp`。

## check

`npm run check` 退出 0（9478/9478），末 20 行见 `check-tail.txt`。

## 与官方不同的取舍

- 光晕 / 损伤段颜色：形态和曲线照官方，色相取本仓 `--hud-health-glow`；失误红取官方 (253,0,0)，`Lighten(0.2)` 的 253 → 255 两级差忽略。
- 环爆是 Pixi 圆环（描边厚 4 画在圆内）+ 加色；方向随机量按判定键播种（回退再放结果一致）。
- 判定字文字用 2 倍字号栅格化再按 `unit/2` 缩放，保证 1080p 以上放大时清晰。
- 开局充满的时钟是墙钟，不接游玩时钟（官方同样没接）。

## 范围外发现

见返回结果。
