# c-play3 段报告（57、70、66、72）

分支 `impl/c-play3`（基于集成分支 `rebuild/lanes-2026-10-01`），交付前最后并入的集成分支提交 `36429544`（合并提交 `176350fd`；更早一次并入 `882b37bb` 的合并提交是 `dc7e9f39`）。四张票都做完了，没有跳过、没有停下来等裁定。
本段提交（`git log --grep '^57\|^70\|^66\|^72'` 可追溯）：

| 票 | 提交 | 内容 |
| --- | --- | --- |
| 57 | `92fdf7d4`、`2f3fd1f6` | 游玩状态的「休息」判据补上开场之前与计分完成；34c / 39i / 40 三份夹具跟着落到开场之后（只改测试） |
| 70 | `66c72178`、`47f94a4d`、`<pruned>` | 暂停冷却只在本地游玩状态为 playing 时生效；两条「没有冷却」的用例改读状态机相位；远端先红后绿证据 |
| 66 | `2da85a96` | seek 不再抹掉「被挡按键」的红闪：`requestSeek` 落点后直接通知光标层 |
| 72 | `9e4503bb`、`59a2bf0c`、`b57a8508` | 低通与音高排在同一个锚点（`9e4503bb`）；谱面斜坡在 `playbackRate` 上改排指数斜坡（`59a2bf0c`，真正消掉超限的是这一步）；注释订正（`b57a8508`） |

证据目录：`close-2026-11-14/c-play3/{57,66,70,72}/`、`regression-remote.txt`、`impeccable-detect.txt`、`check-final-tail.txt`。远端日志在 `<repo>/<gate-dir>/c-play3-*`。

## 先说坏消息与出入

0. **66 票面要求的本机 `--gpu --repeat-each 10`（24c 被挡按键）是 19 / 20，不是全过。** 红的一次（SG，第 2 轮）死在 `gotoSongSelect` 里点 `menu-button-play`（`tests/helpers/navigation.ts:81`）：按钮在页面快照里存在、带 `is-expanded`，Playwright 30 s 里一直判「不稳定 / 不可见」，没走到 66 改的任何代码。同一批的远端 ×10 是 20 / 20。我想再跑一遍本机 ×10，浏览器锁前面排着 8 个段，估计要一个多小时，放弃了；这一遍的原始输出在 `66/e2e-local-24c-x10.txt`。这条红看起来是主菜单进场的偶发（见旁支 4），请你决定要不要再要一遍本机读数。
1. **72 的票面诊断只对了一半。** 票面（与 47n）说低通超前是「音高与低通锚点不同」。把两条排到同一个锚点（`9e4503bb`）之后，27-2 `:373` 仍然超限（本机 ×20 红 2、远端 ×20 红 3，与改前同一量级）。逐次记下音高的起点乘数 m₀ 与低通相对音高的时间差之后看到：差在每次运行内是一个常数，且恰好等于 τ·ln(1/m₀)（m₀ = 0.9877 / 0.9662 / 0.5884 对应 11.7 / 32.5 / 504.8 ms，各加一个量子）——音高的 `setTargetAtTime` 是**从旧值 1.0 而不是从 m₀ 起算**的，也就是 `setValueAtTime(m₀, now)` 这个起点值丢了。`AudioBufferSourceNode.playbackRate` 是 k-rate 参数，同一时刻的「`setValueAtTime` + `setTargetAtTime`」一对事件在本机 Chromium 里偶发丢起点：微基准里这一对写法 13 / 310 次出现「曲线从旧值起算」（另一个不带 `cancelScheduledValues` 的变体 13 / 150 次）；换成「`setValueAtTime` + `exponentialRampToValueAtTime`」0 / 310 次；a-rate 的低通同样一对写法 0 / 160 次。（这是观测到的现象，机理我没有去读 Chromium 源码核。）所以 `59a2bf0c` 把谱面斜坡在 source 上的衰减段改成指数斜坡（几何插值与 `setTargetAtTime` 逐点相同，斜坡终点在 16 个时间常数之外），低通仍是 `setValueAtTime` + `setTargetAtTime`，起点与音高同一个锚点。K = 3 没有放宽。
2. **72 改到了 `src/engine/AudioClock.ts`**（谱面斜坡的排法与一个返回值 / 重锚通知）。工单范围写的是「回放失败扫频需要的 `src/audio` 部分」，`AudioClock` 在 `src/engine`；这是扫频的音高那一半，不改它做不成。`src/replay/**` 没有动。
3. 72 的本机与远端读数一致（见下），没有出现一边绿一边红。远端回归里的红全部对过基线，不是本段引入（见「回归」）；47r 在远端红率很高，用 ×10 对照过，基线与本分支红率相同（见旁支 1）。

## 57 本地游玩状态的「休息」判据

**核对 brief**：与代码和官方一致。`BreakTracker.cs:54-68` 三支（在间奏内 / 谱面时间 < 开场时刻 / 计分完成）与 `Player.cs:547-559` 的三态读过；本仓已有完整判据 `isBreakTimeFor`（背景压暗在用），游玩状态没用它——brief 描述成立。brief 里「开场时刻 = 首物件 − 2000，osu! 取 max(2000, preempt)」读 `DrawableRuleset.cs:64`、`DrawableOsuRuleset.cs:82-91` 核过。没有偏离。

**做法**：`deriveLocalPlayingState` 的 inBreak 走 `isBreakTimeFor` 再并上暂停；输入加 `gameplayStartMs`、`scoreCompleted`；`Gameplay.svelte` 里背景压暗与游玩状态共用同一份 `breakTimeContext`，不另算第二份。过时的模块头注释已改。

**先红**：
- 单测 `src/screens/localPlayingState.test.mts`「57：开场时刻之前是 break，开场时刻本身起是 playing」「57：计分已完成且 playState=playing → break」两条红（`57/unit-red.txt`）。
- 端到端：基线源码（`.tmp` 变异副本）+ 新用例，`32b-settings-reach-game.spec.ts:364`（开场之前是 break，通知照常显示，走过开场时刻变 playing 并收走）红（`57/e2e-red-local.txt`）。

**改后**：`localPlayingState` 单测全绿；brief 点名的 32b、34c、38h、39e、40、shell-toolbar-jukebox 以及 39i 在远端 `92fdf7d4` / `2da85a96` / `dc7e9f39` 的回归批次里逐条对过基线，没有本票引入的红；39e `:508` 在基线上同样红（票 82 第 4 条已记）。

**回归**：brief 点名的 32b P1、HUD hideDuringGameplay、34c E7 / E9e、38h D251 按 brief 改成先 seek 进判定区间再断言（`92fdf7d4`）。远端回归里另有 34c / 39i / 40 三份夹具在开场之前成了 break 而变红（基线上绿），`2f3fd1f6` 修（34c 夹具改成 4000–11000 每秒一个圆、HP 0；40 先断言 break + 展开再 seek 断言折叠；39i `startOsz` 先 seek 到开场之后）。

## 70 暂停冷却只在 playing 时生效

**核对 brief**：官方 `Player.cs:1046-1047` `PauseCooldownActive => LocalUserPlaying.Value == LocalUserPlayingState.Playing && ...` 核过；本仓原先判游玩屏状态机相位 `playState === 'playing'`，间奏里也冷却。成立。brief 引的 57 的三态已在前一张票落地。

**做法**：新增 `isPauseCooldownActive`（`localPlayingState.ts`），`Gameplay.svelte` 的 `dispatch` 读三态；冷却时长 1000 ms、严格小于不变。

**先红**：
- 单测 `isPauseCooldownActive`：playing 内 5000 / 5999 被挡、6000 放行；break 与 notPlaying 不冷却（`70/unit-red.txt`）。
- 端到端 `tests/70-pause-cooldown-break.spec.ts`：间奏里（`:83`）、开场之前（`:99`）能立刻再暂停，判定区间里（`:112`）被挡、过 1000 ms 谱面时间放行。远端先红：修复前的 `Gameplay.svelte` + 本 spec，间奏里和开场之前各 3 / 3 次红、判定区间 3 / 3 绿；修复后 9 / 9 绿（`70/e2e-red-green.txt`）。
- **一处自己的错**：第一版 spec 的两条「没有冷却」用例在没有修复时也是绿的——点「继续」之后旧暂停菜单还要淡出 200 ms，仍在 DOM 里，`toBeVisible` 读到的是它。`47f94a4d` 改成断言 `data-play-state` 变为 `paused`（被冷却吞掉时留在 `playing`），插桩证实修复前 `cooldownActive` 确为 true、暂停确被挡下。

**回归**：gameplay-pause-fail、21b-1 在 `dc7e9f39` 远端全过（21b-1 的一次偶发红见「回归」）；16d、48m、21b-2 在 `2da85a96` 的整批里偶发红，单跑基线与本分支都绿（`regression-remote.txt`）。

## 66 seek 不再抹掉被挡按键的红闪

**核对 brief**：与代码一致。光标层靠帧内「谱面时间倒退 > 1 ms 或前进 > 1000 ms」识别 seek，识别后清空队列与 `flashStartMs`；官方红闪是游戏时钟上的 transform（`InputBlockingMod.cs:27` flash_duration 1000、`:98` `FlashColour(Red, 1000, OutQuint)`），seek 不移除。brief 的旁支「注释里的官方行号改成 `:27` / `:98`」已做（`OsuRuleset.ts`、`cursorVisuals.ts`、`types.ts` 与两份测试里的注释）。

**做法**：`ModeRenderer` 新增可选 `onSeek(ruleset, landingMs)`，`requestSeek` 在 `performSeek` 报告 `rulesetMoved` 时调用（`gameplaySeek.requestSeek` 的返回值新增 `rulesetMoved`）；`osuCursorLayer.onSeek` 按落点重置队列与按下状态、把 `lastTrackMs` 设为落点，起点在落点之前（含）的红闪原样保留。帧内跳变检测保留为兜底。

**先红**：`OsuPlayfieldRenderer.cursor.test.mts` 新增 4 条（`66/unit-red.txt`，4 条红）：通知后下一帧前到达的被拦按下照常闪红且从自己的时刻起算；普通按下照常计数 / 放大 / 涟漪；通知前排队未消化的记录丢掉；落点之前开始的闪红保留、起点在落点之后的才清掉。拔线核对：去掉 `onSeek` 的变异副本上这 4 条红（`66/unit-mut.txt`）。24c 去掉「seek 后先等一帧」的绕行。

**改后**：单测全绿；24c 被挡按键远端 ×10 是 20 / 20（`regression-remote.txt` 的 fin-s3），本机 `--gpu` ×10 是 19 / 20，红的一次与 66 无关（见「先说坏消息」第 0 条）；17c、27-3 ×3 全文件远端全过。

## 72 回放失败扫频：低通与音高排在同一个锚点

**核对 brief**：官方 `ReplayFailIndicator.cs:127-141` 两条补间在同一个绝对序列里读同一个游戏时钟，读过；本仓分两条路排、锚点不同，成立。**但根因不止锚点**，见「先说坏消息」第 1 条。

**做法**（两步）：
1. `9e4503bb`：`rampFrequencyByGameTime` 返回排给 source 的锚点、起点乘数与时间常数（`GameRampAnchor`）；低通 = 300 + (S − 300)·m³ 是对 300 Hz 的指数趋近，`scheduleReplayLowpass` 用同一个锚点排它；速率中途改变（观看倍速、变速 mod）时 `onGameRampReanchor` 通知，低通同锚点重排；删掉每帧重排的墙钟折线。曲线形状、1000 ms、OutCubic、终值（音轨频率 0、低通 / 高通 300 Hz、音量 0.5）不变。
2. `59a2bf0c`：`AudioClock.scheduleGameDecay`——谱面斜坡在 `playbackRate` 上排「`setValueAtTime(起点)` + 指数斜坡」，不再排 `setTargetAtTime`（`rampFrequencyByGameTime` 与 `applyBaseRate` 重锚两处共用）。

**先红**：
- 第一步：给一个每读一次 `currentTime` 走 8.71 ms 的假时钟，低通与音高的起点必须相同（`gameplayFailSequence.wall.test.mts`「72 回放低通与音高排在同一个锚点上」，`72/unit-red.txt`）。
- 第二步：`AudioClock.test.mts`「72：谱面斜坡在 playbackRate 上排『setValueAtTime(起点) + 指数斜坡』…不排 setTargetAtTime」与「72：基准速率为 2、谱面斜坡进行中 setUserRate 重锚…」两条红（`72/unit-red-ramp.txt`）；原来断言 `setTargetAtTime` 参数的九处改成断言折回的时间常数。绿：`72/unit-green-ramp.txt`（107 / 107）。
- 微基准（`72/ap-race-first-run.txt`、`72/ap-race-gap-run.txt`、`72/ap-race-gap.spec.ts.txt`）与逐次诊断（`72/diag-an-local30.txt`、`72/diag-m0-local30.txt`）是第 1 条判断的依据。

**e2e 读数**（27-2「低通与音轨频率按墙钟排程」，K = 3；逐次 worst-quanta 全在 `72/e2e-readings.txt`）：

| 条件 | 提交 | 结果 |
| --- | --- | --- |
| 远端 ×20 | 基线 `<pruned>` | 红 2（3.74、4.71 个量子） |
| 本机 `--gpu` ×20 | `9e4503bb` | 红 2（4.88、7.62） |
| 远端 ×20 | `9e4503bb` | 红 3（4.71、4.79、6.63） |
| 本机 `--gpu` ×30（带 AudioParam 调用日志的临时副本） | `9e4503bb` | 红 5（4.71、4.78、11.39、87.2、109.3），每次差都是常数 τ·ln(1/m₀) |
| **本机 `--gpu` ×20** | `dc7e9f39`（含 `59a2bf0c`） | **20 / 20，最坏 0.90 个量子** |
| **本机 `--gpu` 02k 段 B 负载（16 个忙等进程，拿到浏览器锁后才起、结束后按 PID 收）×10** | `dc7e9f39` | **10 / 10，最坏 0.97** |
| **远端 ×20 ×2 份** | `dc7e9f39` | **40 / 40，最坏 0.98** |

`b57a8508` 之后只改了一处注释。27-2 其余用例与回放失败相关 spec（21d-2、21e、21b-1、22e、27-3 ×3、gameplay-pause-fail）远端 73 / 74，唯一的红见「回归」。

## 回归

- **`npm run check` 退出 0，9344 / 9344**（交付前并入 `36429544` 之后的合并提交 `176350fd`；末 20 行见 `check-final-tail.txt`。并入前 `b57a8508` 上是 9336 / 9336）。
- **合并提交 `176350fd` 上的远端终读**（摘要在 `final-merge-remote.txt`）：本段各票涉及的 spec 两批 S1 85 / 86、S2 59 / 59；27-2「低通与音轨频率按墙钟排程」×20 为 **20 / 20**；27-2 + 回放失败相关一批 74 / 74。S1 的那 1 条红是 `32b-settings-reach-game.spec.ts:459`（F1 失焦淡出，回焦后等 50 ms 读 master 还停在 0.15）：同一用例远端 ×10，基线 `36429544` 10 / 10、`176350fd` 10 / 10，一次性波动；它走的是 `audioSettingsBridge` 的主总线渐变，不经过 72 改的游戏时间音轨变速与扫频。
  （27-2 ×20 的第一遍 `c-play3-final-72x20` 因远端槽位被别的会话占用、跑的是 `989950f9` 而被脚本判作废，没有读数；用 `c-play3-final-72x20b` 重跑。）
- 并入 `882b37bb` 时的远端 `dc7e9f39`：本段各票涉及的 spec 三批 86 + 59 + 20 全过；27-2 ×40 全过；27-2 + 回放失败相关一批 73 / 74。
- 远端唯一的红 `21b-1-fail-overlay.spec.ts:348`（暂停层淡出 200 ms 窗口里的按键 / 点击）：同一用例 ×10，基线 `882b37bb` 10 / 10、本分支 10 / 10，一次性波动。
- 57 / 70 / 66 各自的远端回归批次（33 + 32 项）的红逐条对过基线，明细见 `regression-remote.txt`：17e:361、39e:508、36c:238 在基线上同样红；16d:257 / :433、46i:162、48m:88、36c:189 在基线与本分支上单跑都绿（整批并发下偶发）；47r 见下。
- 本机 `--gpu`：27-2「低通与音轨频率按墙钟排程」×20 全过、02k 段 B 负载下 ×10 全过（`72/e2e-readings.txt`）；24c 被挡按键 ×10 为 19 / 20（`66/e2e-local-24c-x10.txt`，红的一次在主菜单导航里）。57 / 70 的本机先红见 `57/e2e-red-local.txt`；57 / 70 / 66 改后的各 spec 以远端读数为准（三批 86 + 59 + 20 全过），本机没有再逐个跑一遍（浏览器锁排队过长）。

## impeccable

改到的 `.svelte` 只有 `src/screens/Gameplay.svelte`，全部是脚本逻辑（状态判据、冷却、seek 通知、回放扫频接线），没有动标记、样式、版式、动效与文案。`impeccable detect --json` 静态模式 4.6.0 输出 `[]`（`impeccable-detect.txt`）。零发现不等于通过了渲染态检查，本段没有做 `--cdp`。

## 旁支（记下，不在本段范围）

1. **`tests/47r-exit-window-pageerror.spec.ts:90-99`（暂停层 / 失败层「退出」后改视口）在远端红率很高，与本段无关。** 失败信息都是 `menuGoneAtMs` 为 null（`:96`）。远端 ×10 对照：集成分支 `882b37bb` 11 / 20 红（`:109` 3 / 10、`:123` 8 / 10），本分支 `b57a8508` 12 / 20 红（6 / 10、6 / 10）；57 之前的 `74757b15` 也红；本机 `--gpu` ×3（6 条）全绿。推断（未单独验证）：`quitAndResize`（`:74-88`）在 8 次改尺寸返回后立刻读页内状态，远端 `setViewportSize` 往返很快，总耗时落在 200 ms 淡出窗口的边缘，读的时候菜单还没卸载；应当等到 `menuGoneAtMs` 非空再读。读数在 `regression-remote.txt`。
2. **`src/replay/failSequencer.ts:15`、`:62-63` 的注释仍说低通每帧跟随 / 墙钟折线**（72 之后只在扫频已走完时才落 300 Hz）。该目录在别的段，没有动。
3. **`AudioClock.rampFrequencyTo`（墙钟线性斜坡，实况失败演出用）同样是「`setValueAtTime` + 斜坡」的一对事件，排在 k-rate 的 `playbackRate` 上**。72 的微基准只测了 `setValueAtTime + setTargetAtTime`（丢）与 `+ exponentialRampToValueAtTime`（不丢），线性斜坡这一对没测，不知道会不会丢起点。21d-2 的实况失败读数目前没有出现这类超限，只是没证据说它不会。
4. **`gotoSongSelect`（`tests/helpers/navigation.ts:80-81`）在本机偶发卡死**：24c ×20 里 1 次，点 `menu-logo` 之后 `menu-button-play` 带 `is-expanded` 却 30 s 内都不「可见 / 稳定」（页面快照里按钮存在）。这一步在游玩之前，与 57 / 70 / 66 / 72 都不沾边；集成分支刚并入 49x 的主菜单时间线（`menuResumeTimeline.ts`），94 号票（05d 展开延迟远端稳定红）也在主菜单展开这一块，可能同源，我没有追。证据：`66/e2e-local-24c-x10.txt`（trace 关着，只有页面快照）。
5. 远端上早就红的：`36c-gameplay-framebuffer.spec.ts:238`（基线 `74757b15` 与 `<pruned>` 同样红，单跑也红）、`17e-menu-cursor.spec.ts:361`、`39e-skin-number-fonts.spec.ts:508`（票 82 第 4 条已记）。36c:238 我没有查到已有的票。

## 收尾

- 临时分支 `c-play3-tmp-red70`、`c-play3-tmp-dbg`、`c-play3-tmp-diag` 已删；`.tmp/c-play3-*` 的构建副本与变异副本已删，只留 `.tmp` 里被 git 忽略的脚本与输出。
- 02k 负载配方：16 个忙等进程只在 e2e 拿到浏览器锁之后才起，结束后按 PID 文件逐个收（PID 记在 `.tmp/c-play3-72-finload10.out` 里：`start=… N=16 … why=stopfile`）；收尾 `ps -ef` 没有留下的忙等进程、bash 循环与 node 子进程。
- 没有推送、没有改任何票面 Status、没有新建票文件。
