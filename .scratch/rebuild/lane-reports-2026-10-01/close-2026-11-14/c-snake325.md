# c-snake325：325 滑条体照官方蛇形出现与收回

分支 `impl/c-snake325`，基于 `e0f09f52a`。提交：
- `fb361b4b0`：325 的实现、单测与 e2e spec。
- `9f1d520ae`：并入集成分支 `rebuild/lanes-2026-10-01` 的 `<pruned>`（无冲突）。
- `44257cb95`：`17b` 的跟随圈结束期望改为乘上滑条整体的淡出（见「回归」）。`npm run check` 与远端门禁的最终结果都在这个提交上。
- 本报告与证据的提交在它之后，只加 `.scratch/` 下的文件，代码不变。

证据在同名子目录 `c-snake325/`：`round1-red-base/`（基线，先红）、`round2-impl/`（实现后）、`round3-final/`（定稿，本机）、`round4-remote-gpu/`（远端 GPU，最终提交）、`e2e-red-base.txt`、`e2e-final-local.txt`、`gate-summary.txt`。

## 结论

- 滑条体的蛇形出现、收回、命中后 40 ms 淡出、折返箭头端点、Argon 跟随圈淡出，都照 pinned-b11b274d 的官方类实现。
- 先红：新 spec 在基线 src 上红，16 条软断言失败（见「先红」）；单测在基线上红 3 条。
- 实现后 spec 绿：本机工作机 1 passed；远端 GPU 门禁（最终提交 `44257cb95`）110 通过、0 失败、7 跳过（`22l` 自己的条件）。`npm run check` 在 `44257cb95` 上退出 0。

## 改动

- `src/engine/smoothPath.ts`：`smoothPathSubPath(points, cumulativeLength, distance, p0, p1, out)` 按路径进度切子路径，两端补插值点（对应官方 `SliderPath.GetPathToProgress` 与 `interpolateVertices`）。
- `src/modes/osu/osuSliderSnake.ts`（新）：蛇形段的纯逻辑。出现时长 preempt / 3；最后一程奇数从尾往回吃、偶数从头往前吃；头没打中不收回；SnakingIn / SnakingOut 关闭时整条留着；体在判定后 40 ms 线性淡出。
- `src/modes/osu/OsuPlayfieldRenderer.ts`：`updateSliderVisual` 按段画体，删掉「结束后按点数收」；命中后体的 alpha 再乘 `FadeOut(40)`，整体 240 ms 淡出不变；折返箭头取子路径端点；Argon 跟随圈乘滑条整体的淡出（照旧版皮肤分支的写法）。
- `src/modes/osu/osuSliderParts.ts`：`repeatArrowAngleRad` 接受 `count`（子路径的点数）。
- `src/modes/osu/osuFeedbackStats.ts`：滑条读数增加 `snakeStart` / `snakeEnd`，e2e 直接核对段的起止。
- `tests/325-slider-snaking-official.spec.ts`（新）：回放驱动的 e2e。每个时刻暂停，量截图里体的像素范围，并核对读数里段的起止。
- `tests/17b-osu-play-feedback.spec.ts`：E7 的跟随圈结束期望乘上滑条整体淡出（见「回归」）。
- 测试：`smoothPath.test.mts`、`OsuPlayfieldRenderer.feedback.test.mts`、`osuSliderSnake.test.mts`（新）。
- 设置：沿用既有的 `snakeIn` / `snakeOut`（默认开，`OsuRulesetConfigManager.cs:20-21`），没有新增设置项。

## 票面逐条

| 票面要求 | 处置 | 证据 |
| --- | --- | --- |
| 1. 子区间 `[p0, p1]` 插值：直线、贝塞尔、多段，端点在段中间 | 做了。子区间接口在 `smoothPathSubPath`，不在 `SmoothPathQuads.build` / `setPath` 的参数里：渲染器先切好子路径，再调 `setPath(points, count, radius)`（`count` 本来就有）。旧版皮肤的体也走这同一个 `setPath`。行为一致，形式与票面字面不同，特此说明。 | `smoothPath.test.mts` 的子区间用例（直线、多段、两端都在第二段、夹紧、端点落在顶点上、贝塞尔与 `positionAtProgress` 对照） |
| 2. 照 `UpdateProgress` 算 `[start, end]`，删「结束后按点数收」 | 做了 | `osuSliderSnake.test.mts`：出现、最后一程奇数、偶数三条分支 |
| 3. 命中后体乘 `FadeOut(40)`；头没打中不收回，只做 240 ms 淡出 | 做了 | 单测「命中后 40 ms…」（基线红）、「头没打中…」（基线绿，护栏）；e2e 的 hit90、hitEnd20、missEnd60 |
| 4. 折返箭头跟蛇形两端 | 做了：箭头端点取子路径端点，判定后冻结 | 存量单测 `OsuPlayfieldRenderer.argonSlider.test.mts` 的折返箭头用例全绿。没有蛇形中的箭头用例：箭头在蛇形走完后才淡入（延后 P/3），蛇形中 alpha 为 0，不可见 |
| 5. Argon 跟随圈乘滑条整体淡出，照旧版分支 | 做了 | 单测「跟随圈（内置）：滑条尾命中 → 结束…」（基线红）；e2e 的 E7（`17b`） |
| 6. 蛇形设置项照官方默认 | 沿用既有设置，默认开，不新增 | — |

## 先红

基线 = `e0f09f52a` 的 src，加本票的 spec（`e2e.mjs --from` 指向这个副本，跑的是工作树里的 spec；本机 `--gpu`）。

- e2e：16 条软断言失败，全文在 `c-snake325/e2e-red-base.txt`。像素或数值上真正的红：
  - 80% 时直滑条的体右端在 390（整条），应在 330（蛇形端点加圆头）。
  - 命中后 50%：球后面（x 105–115）的体 100%，应已吃掉。
  - 命中后 90%：球后面的体 100%，应没有。
  - 判定后 20 ms：离开尾端的体 100%，应没有；alpha 0.917，应为 0.458（整体 240 ms × 体 40 ms）。
  - 折返 90%：球与尾端之间的体 100%，应没有。
  其余的红是读数字段（`snakeStart` / `snakeEnd`）在基线上不存在。
- 头没打中：基线上像素本来就不收回（`rightAfter` = `rightFull` = 390），这一条在基线上只剩读数断言是红的。它是护栏，不是红测。
- 单测（`OsuPlayfieldRenderer.feedback.test.mts`，基线 src）：50 条里 3 条红：命中后 40 ms 淡出、蛇形出现、Argon 跟随圈淡出。
- 更早的一版 spec（只有 80% 的像素断言）也在基线上红，已被这一版替换，证据不入库。

## 截图（已用 Read 看过 PNG）

- 第一轮，基线（`round1-red-base/`）：80% 的帧里体仍是整条（看过 `miss-snake-80pct.png`）。
- 第二轮，实现（`round2-impl/`）：80% 的帧里体停在蛇形端点（`miss-snake-80pct.png`）；50% 的帧里球后面没有体（`hit-50pct.png`）。
- 第三轮，定稿（`round3-final/`）：折返 90% 的帧里，球左边（头端）留着一小段，右边（尾端）是干净的（`rev-90pct.png`）。
- 第四轮，远端 GPU，最终提交（`round4-remote-gpu/`）：读数与本机一致；`miss-snake-80pct.png` 看过，体停在蛇形端点。

第二轮 `hit-50pct.png` 的球后面那一带（x 105–115）有 6.3% 的像素不同。那是跟随圈的外缘，不是体：段的起点读数是精确的 0.5。所以「吃掉了」的判据取 0.25（整条体约 1.0，吃掉后只剩光晕的 0.06），注释写在 spec 的 `EATEN_MAX` 上。

impeccable 的 `detect`：本段没改 `.svelte` 或 CSS，没跑。

## 检查与单测

- `npm run check` 在 `44257cb95` 上退出 0；`9f1d520ae` 上也是 0。17b 的 E7 是 e2e，`check` 不跑它，它的红由远端门禁抓到。
- 合并前，`src/modes/osu`、`src/engine`、`src/beatmap` 的单测 1126 条全过；`OsuPlayfieldRenderer.feedback.test.mts` 50 条全过。

## 回归

远端门禁，标签 `c-snake325-impl-2`，最终提交 `44257cb95`，同一份清单 20 个文件，每块 10 个：块 1 为 53 通过、7 跳过、0 失败；块 2 为 57 通过。合计 110 通过、0 失败、7 跳过。7 条跳过都在 `22l-synesthesia`（V1–V7），是它自己的条件（`test.skip(!process.env.OW_22L_SHOTS, …)`，视觉取证专用），与本段无关。汇总在 `gate-summary.txt`。

更早的门禁 `c-snake325-impl-1`（提交 `9f1d520ae`）块 1 有 1 条红：`17b` 的 E7（`tests/17b-osu-play-feedback.spec.ts:719`）。滑条结束后 27 ms，跟随圈 alpha 是 0.329，原断言期望 0.371，差 0.042，超出容差 0.04。块 2 全过。

`17b` 的改动（原值 → 新值）：E7 在滑条结束后断言跟随圈 alpha，原值 `1 − OutQuint(dt/150)`，新值 `(1 − OutQuint(dt/150)) × max(0, 1 − dt/240)`。理由：票面第 5 条。跟随圈是滑条的孩子，乘滑条整体的 240 ms 淡出（`ArgonFollowCircle.cs:62-97`；整体 `FadeOut(240)` 在 `DrawableSlider.cs:351-366`）。原值差的正是这一层。修后本机单跑 E7 为 1 passed，远端 `44257cb95` 全过。`17b` 里的身体 alpha 断言（未命中的滑条，线性 1 − dt/240）不受影响。

受影响面：
- 本票：`325-slider-snaking-official`
- 滑条与体：`173-slider-edge-aa`、`17b-osu-play-feedback`、`17f-osu-argon-spinner`、`22h4-hd-alpha`、`22l-synesthesia`、`24e-slider-head-key-rule`、`48v-slider-keyboard-step`、`202-compositor-tracks-start`
- 皮肤与旧版：`39b-imported-skin-gameplay`、`39d-default-skin-unaffected`、`39d-osu-legacy-texture-sizes`、`39g-skin-ini-behaviour`、`39j-taiko-legacy-playfield`、`39m-osu-legacy-feedback`
- 游玩：`gameplay-four-modes`、`gameplay-hitsound-loops`、`gameplay-osu-pooling`、`gameplay-osu-slider-spinner-pooling`、`gameplay-osu-tracer`

旧版皮肤的滑条截图基线：没有要重截的。仓库里 `tests/` 下没有入库的滑条 PNG 基线；`173-slider-edge-aa`、`39d-osu-legacy-texture-sizes` 的截图只存图、不与基线比对，它们的断言在远端门禁上全过。

## 旁支（范围外，交 leader 开票）

- `src/modes/osu/OsuPlayfieldRenderer.ts:1203` 的 `traceSliderPath` 没有调用者，是死代码。官方滑条体只由 `SnakingSliderBody` 画（`osu.Game.Rulesets.Osu/Skinning/SnakingSliderBody.cs:73-100`），这个函数没有对应的官方路径。
- 工作机项目根的 `.impeccable/config.json`（未入库）多了一条 ignore：规则 `broken-image`、文件是本票 spec、理由「false positive」。原因是 spec 里的 `const shot = async …` 被误判为图片标签。这条是本段加的，要撤的话删掉这一项。
