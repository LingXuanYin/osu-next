# c-judge 报告：127 判定色改用官方 OsuColour.ForHitResult

分支 `impl/c-judge`，基于集成分支 45b4bde7（交付时集成分支 tip 仍是 45b4bde7，无需合并）。证据目录 `c-judge/`。

## 核对

- 官方 `OsuColour.cs:118-143` 的 `ForHitResult` 分支与 brief 一致；hex 取 `:319-332`（Blue 66ccff、BlueLight 99eeff、Yellow ffcc22、Green 88b300、GreenLight b3d944）与 `:464`（Red ed1121）；`Color4.Gray` 是 osuTK 的 128/128/128（#808080，osuTK 不在参照树里，凭其定义）。
- 官方各处用法核实：误差条（`HitErrorMeter.cs:60` → `BarHitErrorMeter` / `ColourHitErrorMeter`）、Argon 判定字（osu / taiko / mania 的 `ArgonJudgementPiece`）、`ArgonJudgementCounter.cs:68`（基础判定 `ForHitResult`）都走 `ForHitResult`，不另有分支色，本仓所有消费点都经 `judgementColourVar`，所以只改令牌与映射表。
- 本仓现状与 brief 相符：令牌是自选 hsl；`judgementColourVar` 的 default 原来落到 miss（官方是 BlueLight）；osu 判定层的灰读 `--gray-500`（官方是 Color4.Gray）。

## 改动

- `src/app.css`、`design/_tokens.css`：`--judgement-*` 8 个令牌改为官方 hex，新增 `--judgement-ignore-miss: #808080`；注释重写（旧注释的「逐档与官方不同」整段作废）。
- `src/screens/resultsBreakdown.ts` `judgementColourVar`：逐分支照 `ForHitResult`（tick / 滑条尾 → great，IgnoreMiss / SmallTickMiss → ignore-miss，ComboBreak → combo-break，default → perfect）。
- `src/modes/osu/osuJudgementLayer.ts`：灰改读 `--judgement-ignore-miss`（17b spec、feedback 单测的桩同步）。
- `design/tokens-judgement.html` 同步为 8 档。
- 测试：`tests/50i-results-tile-contrast.spec.ts` 的 Miss 一档下限放宽到 3:1；`tests/20h-mania-judgements.spec.ts` 的颜色解析认 `#rgb`（生产构建把 `#99eeff` 压成 `#9ef`）。

## 先红

`src/screens/judgementColours.test.mts`（3 条）：令牌值逐档等于手抄的官方 hex、`judgementColourVar` 对 `None` 与 16 个 HitResult 解析出的颜色等于官方、`statisticColourVar` 同。改前 3 条全红（`127-red.txt`），改后绿。

## 回归

- `npm run check` 退出 0，9533 / 9533（尾 20 行见 `check-tail20.txt`）。
- 远端（RTX 4090 D）876316d9：127 截图 spec + 20h + 50i 18/18 绿（`remote-a2*.log.txt`）。
- 远端 c4e4169c 第一轮（`remote-a1*.log.txt`）：10 份 spec 69 过 3 红 2 跳（跳过的 2 条在 46e 的视觉取证用例里，与本票无关）。3 红：20h 的 E2E-4 与「颜色」两条是本票引出的（`#9ef` 解析，已修）；20h E2E-1 是 `ageMs` 读到 1.5000015 对 `< 1.5` 的边界，同一用例在 45b4bde7 上远端 9/9 绿（`remote-base-20h-1.log.txt`），改后 a2 也绿，判为时序抖动，不是本票引入。
- 另一批 5 份存量 spec（17d、18g、39i、local-scores、results-screen）27/27 绿（`remote-b1-1.log.txt`）。
- impeccable `detect --json`（`src/app.css`、`design/tokens-judgement.html`）：`[]`，无发现（静态模式只覆盖一部分规则）。

## 视觉（元件级 DPR 2，远端 1280×720；改前 = 用 `!important` 把令牌盖回旧值，等价旧构建）

`shots-r1/`（before / after 成对）：osu GREAT / OK / MEH / MISS、误差条左右、taiko GREAT / OK / MISS、mania PERFECT / GREAT / GOOD / OK / MEH / MISS、结算页明细。`shots-r2/` 是改完 20h 解析之后重跑的 after，结算页明细与第一轮逐字节相同。亲眼看过：结算页明细（GREAT / 滑条 tick / 滑条尾天蓝，OK 黄绿，MEH 黄，MISS 红）、osu 判定字与误差条（天蓝 / 黄绿 / 黄 / 红的色带，改前是紫 / 绿 / 橙）、taiko GREAT 由暗紫变天蓝可读、taiko MISS 红、mania PERFECT 浅青蓝、MEH 黄、MISS 红。第二、三轮没有代码上的视觉改动（只改了测试文件），所以只重看了 taiko OK 与比对结算页逐字节，没有新发现。catch 没有判定飘字（官方也没有），只在结算页明细里出现。

## 需要 leader 知道的

1. **Miss 对比度**：官方 Red #ed1121 压在统计小牌底（--stat-title-bg 约 #1f1e24）上约 3.7:1，低于 50i 定的 4.5:1。官方同一结构压在 #222 上更低。按所有者裁定用官方值，50i 的 Miss 一档降到 3:1 并写明原因；其余各档仍 ≥ 4.5。若要恢复 4.5，只能动小牌底色（本票范围外）。
2. `--judgement-miss` 另有一处使用：`src/shell/NotificationTray.svelte:717` 错误卡边框，随之变为官方红，没有单独截图。

## 范围外发现

- `src/modes/osu/osuJudgementLayer.ts:347-352` `colourOf` 把 Perfect 并进 great、Good 并进 ok，与官方 `ForHitResult` 不同（osu 标准模式里不产生这两档，无现象）。
- `docs/SPEC.md:18`（§0）「具体色值原创选取，不精确复制官方任何已知蓝色系 hex」没有写判定色的豁免，应加一句 2026-11-16 所有者裁定（判定色取官方值）。
