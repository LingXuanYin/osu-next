# c-mania（收尾批次，2026-11-17）：81、92

分支 `impl/c-mania`，基于集成分支 85e7beeb。证据在同名子目录 `c-mania/`。

| 票 | 处置 | 先红用例 |
| --- | --- | --- |
| 81 旧版皮肤 mania 长条断开后头、身、尾变暗 | 做了 | `ManiaRuleset.holdMissing.test.mts`（整份导不到 `holdMissingStartMs`）；`ManiaPlayfieldRenderer.legacyPieces.test.mts` 的「长条变暗」5 条 |
| 92 autoplay 转盘起始角、转向、坐标公式、步长 | 做了 | `src/replay/autoplay/osu.test.mts` 的 92 系列 7 条 + 改过的 67 步长用例 1 条 |

## 81

**核对**：票面「头 / 身 / 尾都变暗」与官方一致，分诊的 file:line 以当前代码核过：`git grep 'DarkGray|missingStart|0xa9a9a9' src/modes/mania` 无命中，旧版分支 `visual.body.tint = 0xffffff`（改前 ManiaPlayfieldRenderer.ts:2090）。官方三处同一段 `BeginAbsoluteSequence(MissingStartTime) → FadeColour(DarkGray, 60)`（`LegacyBodyPiece.cs:173-179`、`LegacyHoldNoteHeadPiece.cs:31-44`、`LegacyHoldNoteTailPiece.cs:32-45`）。

**做法**
- `ManiaHoldState` 加三个字段 `headMissedAtMs / bodyBrokenAtMs / tailMissedAtMs`（各记那次判定的处理时刻 = 官方 `Result.TimeAbsolute`，`JudgementResult.cs:55`：头 `headTime + min(偏移, miss 窗)`；身体上限 0，`tailTime + min(判定时刻 − tailTime, 0)`；尾 `tailTime + min(偏移, miss 窗 × 1.5)`），导出 `holdMissingStartMs()` 取最小 = 官方 `MissingStartTime`（`DrawableHoldNote.cs:222-230` 的 `??=`；同帧里身体被上限 0 钳在尾结束时刻之前，取最小与官方先来后到一致）。
- 没有写成「单个 missingStartMs 字段」的原因：三个判定各有自己的撤销闭包，三项独立清回 `null` 就让 `seekTo` 弹栈即得正确值，不必在 `recomputeHoldingState` 里另起一套推导；倒到发生之前三项全 `null`。
- 渲染（新文件 `holdMissingDim.ts`）：只在导入旧版贴图的件上（`paintColumnTexture` 返回 scale 的头 / 身 / 尾各自判断），起点之后 60 ms 线性乘 `169/255`，乘在原有 tint 上（头、尾带节拍色，身体白）；内置外观与 Argon 不动；与 77 的判定后淡出（alpha）互相独立。高光（Argon 才画）不受影响。

**先红**：`81-red-ruleset.txt`（导入失败）、`81-red-renderer.txt`（5 条红，全程命中那条本来就绿）。
**改后**：mania 单测 666/666（`src/modes/mania/*.test.mts`）。
**受影响的存量 e2e**：`tests/39k-mania-legacy-stage.spec.ts:152`（48i 高窗口用例）不按键，头判 Miss，3600 时身体暗到底，读到 `169,0,85`（= `255,0,128` × 169/255），期望色随官方改成 `HOLD_BODY_DIMMED`（远端首次回归 `remote-81-reg-first.log` 抓到这一条，其余 4 份 spec 全绿）。改后远端 `remote-all-reg.log`：9 份 spec 60 通过 7 跳过 0 失败（跳过的 7 条是 22l 的 osu / catch 用例，本来就 skip，与本段无关）。

## 92

**核对**：分诊的现状核对成立（`osu.ts` 旧版起始角恒 0、方向恒正、`(sin, cos)`、步长 8 ms）。**票面一处与官方不符，按官方做**：票面写「`GetFrameDelay(t)=1000/60/rate(t)`」，官方 `OsuAutoGeneratorBase.cs:80` 是 `ApplyModsToRate(time, 1000.0/60)`，`ModRateAdjust.cs:26` 是 `rate * SpeedChange`，即 **乘**：DT 下谱面步长 25 ms、HT 下 12.5 ms，真实时间恒 60 Hz。按官方乘。

**做法**（`src/replay/autoplay/osu.ts`）
- 起点 / 转向：`spinnerStartAndDirection` 逐行照抄 `calcSpinnerStartPosAndDirection`（`OsuAutoGenerator.cs:187-228`），C# float 运算每步 `Math.fround`；旋转切线那两行（`:211-212`）第二行用已被改写的 X，照抄并写了注释。该写法下起点并不精确落在圆上（前一个圆在 (256,500) 时距圆心 51.3，(100,100) 时 44.1），官方就是这样，用例按同一两行手写的双精度期望值核对。
- 起始角 `atan2(起点 − 圆心)`，每步 `angle += (Δt/rate(前一帧)) · 转向 · 0.05`，位置 `(cos, sin) · 50`，步长 `1000/60 × rate`，帧时刻 `trunc`，最后一帧在 endTime。
- 前一帧位置：本仓 autoplay 没有缓动光标帧，取谱面顺序里前一个出帧物件的末位置（圆自身 / 滑条尾 / 转盘末帧；第一个物件 (256,500)）。`spinsRequired == 0` 的转盘官方直接返回，本仓照做（不出帧、也不算「前一个物件」）；本仓有 `spinsRequired` 字段。
- 判定侧不动（`OsuRuleset.ts:1887` 有符号角度差折叠到 ±180，转向不影响计数）。

**夹具复核**（`92-fixture-before.txt` / `92-fixture-after.txt`，沿用 67 的 12 组脚本）：判定、整圈数、bonus 数、总分、rank **逐位不变**（去掉 `deg` 字段 diff 为空）；只有连续的累计旋转度数变了（无 mod 3 s 转盘 8571.45° → 8594.37°，= 150 rad 整；步长从 8 ms 变成 1/60 s，少吃的是起点那一步，HT / DT 同理）。
**先红**：`92-red.txt`（8 条红 = 7 条新增 + 改过的 67 步长用例）。**拔线**：方向恒改回 +1 → 3 条红（`92-mutation-direction.txt`）；公式改回 `(sin, cos)` → 8 条红（`92-mutation-sincos.txt`）。
**改过的 67 用例**：步长 0.4 rad / 8 ms 改成 0.8333 rad /（1000/60）ms，坐标读法改 `(cos, sin)`，累计旋转的下界按「最后一步被 ruleset 乘回速率」放宽到一个 DT 步。
**受影响的存量**：`src/replay/**`、`runSamples`、`OsuRuleset.input` 共 223 条单测全过；远端 `22g-automation-mods`（AT + HT 的 OD 10 转盘）、`27-2-replay-fail` 在 `remote-all-reg.log` 内全绿。

## 视觉验证（81）

三轮截图（本机 `--gpu`，一次性 spec 驱动真实入口：导入 `.osk` → 开局 → Esc 暂停 → 逐帧 seek，亲眼看过 PNG，脚本未入库；`81-shots/`）：
1. 第 1 轮（单列导入皮肤的头 / 身 / 尾）：头漏之前（`2-before-miss.png`）身体是 `#ff0080`；头漏判定后 30 ms（`5-miss-30ms.png`，读数 `#d4d4d4` 乘数）变成中间的深粉；60 ms 之后（`7-dimmed.png`，`#a9a9a9`）是 `(169,0,85)` 的暗粉，尾件（顶部青色）同步变暗。同一屏里缺 note2 贴图的第 2 列走自绘替身，灰色身体全程不变——「只对导入的贴图」成立。读数 0 / 15 / 30 / 60 ms = `#ffffff / #eaeaea / #d4d4d4 / #a9a9a9`，与手算一致。
2. 第 2 轮（四列全导入，不同头时刻）：`r2-4-col1-30ms.png` 只有头已漏的第 2 列身体在渐变中，其余三列（头还在窗口内）原色；`r2-6-all-dimmed.png` 全部暗到底。
3. 第 3 轮（上行）：`r3-up-6-all-dimmed.png`，上行时同样整体变暗，判定字 MISS 照常。
没有发现需要改的问题，三轮之间代码没动（视觉验证只抓到「读数没有被暂停」那一类脚本问题，已在脚本里改成 Esc 暂停再 seek）。

## 视觉验证（92）

真实入口：选歌页 AT mod → 开局，前一个圆在 (100,100)，转盘 3000 → 5000（OD 5）；转盘上光标的 DOM 取像素 + 逐帧读 `__owOsuCursorLayer().cursor`（`92-shots/`）。AT 局 Esc 会直接退出，所以没法暂停，改成按真实时间采样。
- `a-t3080.png` / `b-t3300.png`：光标（紫色圆）沿转盘外圈转，半径恒 74.5–75.5 px = 50 单位 × 1.5（舞台缩放）；转盘 RPM 读数 474–481，与 0.05 rad/ms ≈ 477 rpm 一致。
- `cursor.json`：相邻采样的角度增量全为负（逆时针，转向 −1，圈外进入），每个 1/60 s 步长 −0.83 rad（rAF 约 32 fps，所以多数相邻采样是两步 −1.67）。起点在圆左下方（不是旧版固定的 (256,242) 正下方）。
没有发现要改的问题。

## 门禁

- `npm run check` 退出 0，9609 / 9609（末 20 行 `c-mania/check-tail20.txt`）。
- impeccable `detect --json`：本段改的是 `.ts`（渲染器、仿真、测试），无 `.svelte` / CSS 改动；对 `ManiaPlayfieldRenderer.ts`、`holdMissingDim.ts` 跑过，输出 `[]`。
