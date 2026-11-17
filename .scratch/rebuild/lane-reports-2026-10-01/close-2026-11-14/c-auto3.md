# c-auto3（收尾批次，2026-11-17）：168、167

分支 `impl/c-auto3`，基于集成分支 203cf130，交付前并入集成分支 dd69569c。证据在同名子目录 `c-auto3/168/`、`c-auto3/167/`。本段不改 `.svelte` / CSS，无 impeccable、截图项。

## 168 补「滑条头键松开、另一个键接管」的判定单测

**核对**：brief 成立。`OsuRuleset.ts:1595` 的 `isValidTrackingKeyAt` 在头判定时另一个键已按着的「锁定」情形已有两条单测（`OsuRuleset.test.mts` 24e 一节），没有覆盖「头判定时另一个键没按着」（官方 `SliderInputManager.cs:236-240` 立刻解锁）的接管，以及「头键松开、空档里没有任何键」的断开。

**做法**：只加测试，`OsuRuleset.test.mts` 两条，期望值对照 `SliderInputManager.cs:231-241`（`timeToAcceptAnyKeyAfter` 赋值）、`:258-261`（`Tracking = 位置 && 有有效键`）、`:281-290`（`isValidTrackingAction`）：
- 接管：Z 打头，X 在 +100 按下，Z 在 +200 `actionUp`，X 一直按到 tick ⇒ tick 命中、`slider.tracking` 为真。
- 断开：Z 打头后在 +100 松开（最后一个键松开发合并 `up`，与 `InputCapture`、autoplay 的 `toInputEvents` 同一信号），空档里没有键，tick 时刻判 `LargeTickMiss`、`tracking` 为假；X 在 tick 之后才按下也追不回已 miss 的 tick。
- 写测试时踩到一处：只发 `actionUp` 不发合并 `up` 时，合并区间仍开着（`cursorTrack.ts:116` 只关按键各自的区间），tick 会读到「还按着」。真实输入流不会这样（最后一个键松开必发合并 `up`），测试按真实信号写。

**拔线即红**（`168/mutation-red.txt`）：`isValidTrackingKeyAt` 首行加 `return true`，`OsuRuleset.test.mts` 5 条红，其中新的反例「滑条头键断开」红、既有的头限定键 / 晚按头批量追认 / 迟滞各条也红；还原后 43/43 绿。接管那条在恒 true 下仍绿，正常：它测的是「该继续」，恒 true 对它无害；能抓恒 true 的是断开那条。

**验证**：`npm run check` 退出 0，9712/9712（`168/check-tail20.txt`）。

## 167 osu! autoplay 的滑条跟随帧与抬键时刻照官方

**核对**：brief 成立。官方 `OsuAutoGenerator.cs:371-379`：`for (j = GetFrameDelay(StartTime); j < Duration; j += GetFrameDelay(StartTime + j))`，帧时刻 `StartTime + j`（不取整），末帧在 `slider.EndTime`；`GetFrameDelay(t)` = 1000/60 × 速率（`OsuAutoGeneratorBase.cs:80-81`）；抬键帧 `:297-299`、`:394-395`：结束 + `KEY_UP_DELAY`（50），转盘 + 1。

「8 ms 当初是为了什么」：`osu.ts` 头注释与 `sliderSamples` 注释写的是判定采样密度（跟随圈 2.4 倍半径容差远大于 8 ms 步长的路径位移），不是任何官方依据。判定路径用 `CursorTrack.positionAt` 在相邻帧之间插值，不依赖帧密度（`isTrackingAt`），所以 60 Hz 帧下判定仍成立；见下面的对拍。

**做法**（`src/replay/autoplay/osu.ts`）：
- `sliderSamples(slider, rateAt)`：逐行照官方循环，位置仍读 `ballPositionAt`（按时间折叠，与官方 `StackedPositionAt(j / Duration)` 同一条曲线）。删 `SLIDER_SAMPLE_STEP_MS`。
- 抬键帧的 `up` 就落在抬键帧上（圆圈 / 滑条结束 + 50 ms，转盘 + 51 ms）：删 `ClickObject.upTime`、`AutoFrame.up`、`toInputEvents` 末尾的稳定排序；抬键帧位置被 `moveToHitObject` 挪过时，`up` 直接带新位置（官方只有这一帧），不再另出一个 `move`。
- 头注释里「与官方仍有两处刻意的不同」一段删掉，改为 167 起逐帧一致。

**先红**（`167/red.txt`）：`osu.test.mts` 新增 4 条，改前 3 条红：滑条跟随帧（42 帧 + endTime 末帧、每帧时刻与位置、up 在结束 + 50）、DT 下 25 ms 间隔 28 帧、圆圈 up 1050 / 转盘 up 结束 + 51；折返滑条的位置按段折叠那条改前就绿（8 ms 网格恰好包含 6000，用来锁住折叠，不是红例）。期望值对着官方循环手推，过程写在用例前。

**按新帧序列改的存量单测，语义不变**：
- `osu.test.mts` 166 四条：up 1061 → 1110、5521 → 5570、`slider.endTime + 1` → `+ 50`、转盘 4500 → 4551；「圆圈落在滑条里面」的圆圈从 5300 改到 5310（60 Hz 的第 18 帧恰好是 5300 整点，并列取决于浮点累加，避开它；官方同样有这个并列）。
- 153 两条（key-up 帧被拉到缓动曲线上）：`moveFrames` 同时收 `up`，因为那一帧现在在输出里是 `up`。
- `OsuRuleset.input.test.mts` U1：release 时刻 1001 → 1050、1501 → 1550。

**12 组计分夹具**（沿用 67 / 153 / 166 的 `measure67` 脚本）：判定、整圈数、bonus、总分、rank、累计旋转度数与 166 的 `fixture-after.txt` 逐字节相同（`167/fixture-after.txt`，`diff` 为空）。

**对拍**（沿用 166 的 `fuzz` 脚本，旧 = 166 的生成器，新 = 本票；`167/fuzz-*.txt`）：
| 组 | 张数 | 判定与总分 |
| --- | --- | --- |
| 物件互不重叠（seq） | 150 | 150 相同，0 更好，0 更差 |
| 物件结束后 0-120 ms 内接下一个（near） | 300 | 300 相同 |
| 重叠，2-3 个物件（overlap3） | 300 | 297 相同、1 更好、2 更差 |
| 重叠，最多 25 个物件（overlap） | 300 | 276 相同、5 更好、19 更差 |

「不出现更差」在重叠这两组不成立，原因查清了：更差的全是「滑条里夹了别的物件」。例：map 274 滑条 `400,208,2000,L|479:208,1,79`（结束 2282.86）+ 圆圈 `281,294,2219`。官方 `:321-325`「只跟随最近的物件」会删掉圆圈按下帧到抬键帧（2219–2269）之间的滑条跟随帧；8 ms 帧时 2272、2280、2282 还有帧留在尾部附近，60 Hz 时 k = 16（2266.67）被删后下一帧就是 2282.86 的末帧，光标从圆圈（281,294）在 64 ms 里线性滑向滑条尾（479,208），尾判定（结束前约 36 ms）时光标离球约 115 px（我手算的，没有逐行核该谱面的 CS），推断超出跟随圈、尾漏；这个推断由下面「改回 8 ms 总分恢复」支持。这是官方帧列表自己的结果（官方照这个帧列表放，判定同样会漏；166 报告里已经记过「官方只跟随最近的滑条 / 转盘」的更差类），不是接线问题。验证方法：把新代码的滑条帧与移动帧步长临时改回 8 ms，同一批谱面这两张的总分回到旧值（985391 / 622528），所以变量就是 60 Hz。不重叠与紧邻的 450 张一张没差，说明 60 Hz 帧在正常滑条上判定没有退化（含折返）。

**验证**：
- 单测与 `npm run check`：见末尾；9716/9716（168 的两条 + 167 的四条）。
- 远端回归：见末尾「远端」。

## 受影响面

`generateAutoplayFrames` 的所有使用方：游玩屏 AT / Cinema 的按键叠层（up 现在晚 50 ms，叠层按键多亮约 50 ms，官方同样）、AP 光标跟随（读帧 x / y）、`src/replay/**` 的往返 / 重放单测、`src/audio/runSamples`、`judgementCountSymmetry`、`mods22bScoreMultiplier` 的 autoplay 夹具。e2e：22g、27-2、106、47s、47t（票面要求），加 166 用过的 25e、47u、48w、122。

## 旁支

见返回消息。

## 远端（RTX 4090 D，合并后的提交 98c20432）

- 22g、27-2、106、47s、47t、25e、47u、48w、122 共 45 条：44 过 1 败（`167/remote-reg.txt`、`remote-reg-1.txt`）。败的是 `27-2-replay-fail.spec.ts:377`（低通与音轨频率按墙钟排程，最坏偏差 4.607 个量子对上限 3），音频排程的计时用例，与 autoplay 帧无关，47n 票管的那一类。
- 复核：该用例 `--repeat-each=3`，本提交 3/3 过、集成分支 dd69569c 基线 3/3 过（`remote-27-2-mine.txt`、`remote-27-2-base.txt`），首次那条是负载下的计时波动，不是本票引入。

## 验证（合并后）

`npm run check` 退出 0，9718/9718（`167/check-tail20.txt`）。本段没有跑本机浏览器。
