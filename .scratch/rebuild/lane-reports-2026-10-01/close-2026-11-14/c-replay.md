# 收尾批 c-replay 段报告（2026-11-14）

分支 `impl/c-replay`（基底 74757b15），两张票按 61 → 67 提交。证据在同名目录 `c-replay/`。

| 票 | 处置 | 先红的用例 |
| --- | --- | --- |
| 61 | 做完 | 单测 `src/replay/watchBanner.test.mts` 五条新用例（`bannerSpawn` / `bannerFrame`，改前模块没有这两个导出）；e2e `tests/61-watch-banner-scroll.spec.ts` 两条，改前 1920×1080 读到速度 ÷ u = 0.03555（应为 0.05），换视口后位置跳 347 个单位 |
| 67 | 做完 | 单测 `src/replay/autoplay/osu.test.mts` 两条新用例：改前一步 0.4189 rad（3°/ms × 8 ms）、计入的累计旋转 8976°（应落在 8571.45°–8594.37° 之内） |

## 61：回放横幅的滚动速度与出生偏移按官方单位算

**核对（官方 `ScrollingMessage.cs`、本仓代码）**：票面说法成立。官方 `:33-34` 判断在前、`X -= ElapsedFrameTime × 0.05f`，`:41` 复位 `DrawWidth + 10`，`:26` 挂载时同样复位；X 与 DrawWidth 都是屏幕层单位，屏幕层按 1024×768 取短边缩放，等于本仓 `--hud-u`。本仓改前 `WatchBanner.svelte` 的 x、步长、出生偏移都是屏幕像素，而顶边（96·u）与字号（16·u）已乘 u（50a）。无与代码不符的地方。

**改动**：
- `src/replay/watchBanner.ts`：新增 `bannerSpawn(widthPx, u)`、`bannerFrame(x, elapsedFrameMs, widthPx, textWidthPx, u)`，返回 `{ x（官方单位）, screenX（= x·u） }`；`bannerScrollStep` 一字未改（float 语义、先判断再移动），参数与返回值在注释里明确为官方单位。`u` 不是正数（浮层还没布局）时不产生 NaN / Infinity。常量改名 `SCROLL_UNITS_PER_MS`（只有名字与注释）。
- `src/replay/WatchBanner.svelte`：X 在帧循环里按官方单位保存，渲染写 `translateX(X·u px)`；`u` 用回放浮层（本组件的父元素）的 `clientWidth / clientHeight` 算 `hudUnit()`，取法同 `WatchControls.svelte` 的 `unitPx()`；`drawWidth = 横幅宽 / u`、`textWidth = 文字宽 / u`。出生挂在第一个 u > 0 的帧（等价于官方 `LoadComplete` 的复位）。时钟（墙钟 rAF）、2000 ms OutQuint 淡入、文字、Y、字号都没动。游玩中改窗口大小，X 在官方单位里连续，下一帧起按新 u 走。
- `tests/61-watch-banner-scroll.spec.ts`：存档回放夹具（不是 Autoplay，Cinema 不会收起浮层）。rAF 采样 `.message` 的计算样式 translateX 与帧时间戳，取「最后一次回绕之后」那段的最小二乘斜率（比首尾相减稳，本机 `--gpu` rAF 只有约 32 fps），要求速度 ÷ u = 0.05 ±3%：1024×768（对照）、1920×1080、2560×1440；另一条在同一局里从 1024×768 换到 1920×1080，换完后第 4 帧的 X（官方单位）与换前外推值相差 < 5 个单位、换完 1 s 以上的速度 ÷ u 仍是 0.05 ±3%。

**先红（远端 RTX 4090 D，旧 `WatchBanner.svelte` / `watchBanner.ts` + 新用例，×3，6 条全红）**：
- 速度：1920×1080 读到 0.03555 / 0.03556 / 0.03555（票面预告约 0.0356），期望 > 0.0485；
- 换视口：前 1216.0 / 1235.9 / 1216.5 单位，后 854.6 / 871.1 / 856.8，预期 1201.8 / 1225.1 / 1204.9，跳变 347–354 单位。
- 单测先红：旧 `watchBanner.ts` 下整份测试文件加载失败（`does not provide an export named 'bannerFrame'`）。证据 `61/remote-red-x3.txt`、`61/remote-red-x3-failures.txt`、`61/unit-red.txt`。
- 侧分支：先红用 `git commit-tree` 在当前提交上只把那两个源文件换回基线，做成侧分支 `tmp/c-replay-red61`（仅为让远端取得提交，不并入，收尾已删）。

**改后**：
- 单测 11/11（`61/unit-green.txt`）。
- 本机 `--gpu`（D3D11 独显，rAF ≈ 32 fps）`tests/61-watch-banner-scroll.spec.ts` 2/2 通过：三个视口速度 ÷ u 都是 0.05000；换视口前 1298.79 → 后 1284.71（预期 1284.71）。`61/local-green.txt`、`61/local-green-readings.txt`。（同一次运行里一次性截图脚本的第一版因回放结束把横幅带走而失败，已改成先暂停再截，见下文视觉验证。）
- 远端（Linux + RTX 4090 D，rAF ≈ 60 fps）×5 共 10 条全过（`61/remote-x5.txt`、`61/remote-x5-readings.txt`）：速度 ÷ u 全部 0.04999–0.05000；换视口跳变 ≤ 0.01 单位。本机与远端读数一致，没有不一致。

**回归（远端，提交 4c162b39，10 个 spec 共 71 条：69 过 / 1 跳过 / 1 红）**：`61`、`50a-watch-ui-scale`、`27-3-watch-controls`、`47u-replay-overlay-layout`、`33d-i18n`、`47s-cinema`、`21b-2-save-failed-score`、`22g-automation-mods`、`27-2-replay-fail`、`25e-playback-input-feedback`。
- 跳过的是 `21b-2:515`，用例自己的 `test.skip(!process.env.OW_21B_SHOTS)`。
- 红的是 `27-2-replay-fail.spec.ts:370`（低通与音轨频率按墙钟排程）。这是票 72 已记录的偶发红，与本段无关：同一条用例在本段提交上 ×20 红 3 次、在基线 74757b15 上 ×20 同样红 3 次（×6 对照：本段 1/6、基线 0/6），`27-2-flake/` 四份日志；整批的逐条结果在 `regression-remote-a.txt`、`regression-remote-a-nonpass.txt`。它不碰横幅、不碰 autoplay。
- 本机已知环境红 `42-confirm-dialog`、`17e-menu-cursor` R1 没有碰到。
- 终局复跑（合并集成分支 f7b359f0 之后的最终提交 60bcb1e7，远端）：`61`、`50a`、`27-3`、`47u`、`33d`、`47s`、`22g`、`25e` 八个 spec，50 条全过（`final-remote.txt`）。第二次同步集成分支（08766ff7）后在合并提交 de896b91 上再跑 `61`、`50a`、`27-3`、`47u`、`22g` 五个 spec，27 条全过（`final2-remote.txt`）。

**视觉验证三轮**（本机 `--gpu`，1920×1080，同一局暂停后让横幅自走，每轮两张图间隔约 1.4 s，我逐张看了 PNG，`61/shots/`）：横幅文字在顶边 96·u ≈ 135 px 处、字号与 HUD 同比例，从右向左滚；位移 94.5–109.9 px / 1.34–1.55 s = 70.4–70.9 px/s，官方 50 × u = 70.3 px/s（与票面「约 70 px / 秒」一致）。三轮之间源码没有改动（只有截图脚本的暂停与取数），没有要改的视觉问题。静态图只证明位置与速率，滚动本身的流畅度是看不出来的。

**impeccable**：对 `src/replay/WatchBanner.svelte` 跑 `detect --json`，输出 `[]`（`61/impeccable.txt`）。静态模式只覆盖一部分规则，「零发现」不等于通过了版式与无障碍检查；本票没有改样式块，只改了帧循环。

## 67：osu! autoplay 转盘角速度照官方 0.05 rad/ms

**核对**：票面说法成立。官方 `OsuAutoGenerator.cs:344-347`（pinned-b11b274d）`const float spin_rpm = 0.05f / (2 * MathF.PI) * 60000; float radsPerMillisecond = float.DegreesToRadians(spin_rpm * 360) / 60000;`，每帧 `angle += (float)(ApplyModsToTimeDelta(prev, next) * spinnerDirection) * radsPerMillisecond`。票面写的循环行号 `:357-370` 与固定树略有出入（我读到循环在 `:361-377`，`:344-347` 的常数行号对），内容相同，不影响做法。本仓 `osu.ts` 改前是 `SPINNER_ANGULAR_SPEED_DEG_PER_MS = 3`（500 rpm），47v 的 `ApplyModsToTimeDelta` 换算已在。

**改动（只动 `src/replay/autoplay/osu.ts` 与它的单测）**：`SPINNER_ANGULAR_SPEED_DEG_PER_MS` 换成 `SPINNER_RADS_PER_MS`，按官方那两行逐步 `Math.fround`（`float.DegreesToRadians(x) = x · π / 180` 的单精度写法；结果 0.05000019 rad/ms，与双精度 0.05 相差约 4e-6 相对量）；帧角度改用弧度、单精度累加（`angle += (float)t · radsPerMillisecond`）。47v 的「谱面时间差 ÷ 上一步时刻速率」保持。转向、起始角、半径、8 ms 步长不动。文件头与常数上的注释改成引官方这几行，删掉「故意远高于门槛」的说法（477 rpm 仍高于 OD10 的 430 rpm 门槛，这一点保留成一句事实）。

**单测**（先红后绿，`67/unit-red.txt`、`67/unit-green.txt`）：
- 8 ms 一帧转 0.4 rad（速率 r 下 0.4 / r，r = 1、0.75、1.5），整段 375 步乘回 r 合计 150 rad（3 s × 0.05 rad/ms）；
- 整段 3 s 转盘经 ruleset 计入的累计旋转落在 [8571.45°, 8594.37°]（150 rad = 8594.37°，减去 `ReplayPlayer` 先 advance 后施加同刻输入而少吃的最后一步 0.4 rad = 22.92°），无 mod / HT / DT 相同。改前是 8976°。
- 改前 7 过 2 红（一步 0.4189 rad；8976°），改后 9/9。

**数值夹具改前改后**（`67/fixture-before.txt`、`67/fixture-after.txt`，脚本 `67/measure67.tmp.mts.txt`；OD 10 / OD 5，1 s / 3 s / 5 s 转盘，无 mod / HT / DT 共 12 组）：
- 变化：计入的累计旋转与整圈数。3 s：8976° / 24 圈 → 8571.45° / 23 圈（HT、DT 8571.49°）；1 s：2976° / 8 圈 → 2841.87° / 7 圈；5 s：14976° / 41 圈 → 14300.94° / 39 圈。原因：角速度 3°/ms → 0.05 rad/ms = 2.865°/ms。
- 不变：12 组的 bonus 命中数（8/8、10/10、2/2、15/15）、转盘判定（Great）、总分（如 OD 10、3 s、无 mod：1000530；HT 550291；DT 1230652）、rank，全部逐位相同。所以 autoplay 的分数与 bonus 数在这些夹具里没有变化；票面「bonus 数与分数因此和官方不同」在本仓这套夹具上读不出差别（整圈数多出的几圈本来就超过 bonus tick 总数，官方 `DrawableSpinner.updateBonusScore` 对超出部分只播提示音）。
- ppy 的测试向量：`npm run check` 全部单测 9253 条过，没有任何向量变化。

**回归**：单测 121 条（用到 `generateOsuAutoplayFrames` 的 11 个单测文件：`judgementCountSymmetry`、`runSamples`、`gameplaySeek.catchUp`、`resimulate`、`randomSeedCarry`、`modsReapplication`、`liveRecordPlaybackFidelity`、`OsuRuleset.input`、`mods22bScoreMultiplier`、`autoplay/osu`、`watchBanner`）全过。e2e 里 autoplay 与转盘同时出现的只有 `22g-automation-mods.spec.ts`（AT + HT 的 OD 10 转盘吃满 8 个 bonus、SO 转盘），远端 10 spec 那批里全过。其余用到 autoplay 的 spec（05b、10b、16b、25e、27-2、33d、43s、44d、46g、47s、47t、47u、48a、48m、48w、library-management）与有转盘的 spec（17 / 24 / 39f 等）不经过 autoplay 生成器的转盘路径：按文件名对过（含 autoplay 的 18 个文件与含转盘的 30 个文件，交集只有 22g），没有别的 spec 同时含转盘与 autoplay。

## 受影响的 spec 面（给 leader 的全量回归用）

- 61 的改动面（横幅）：`tests/61-watch-banner-scroll`、`50a-watch-ui-scale`、`27-3-watch-controls`、`47u-replay-overlay-layout`、`47s-cinema`、`33d-i18n`、`21b-2-save-failed-score`（含 `tests/helpers/saveFailed21b.ts` 里的横幅读数）。
- 67 的改动面（autoplay 转盘）：`tests/22g-automation-mods`；单测 `src/replay/autoplay/osu.test.mts` 及上面列的 10 个单测文件。

## 需要 leader 知道的

- `src/screens/Gameplay.svelte`：本段没改，也不需要那边接线。
- 范围外发现：见返回消息。

## 终局检查

`npm run check` 退出 0，**9304 / 9304**（`check-tail-final.txt`，第二次同步集成分支 08766ff7 之后在合并提交 de896b91 上跑的；第二次同步带来的改动不碰 `src/replay/`、`WatchBanner`、`hudLayout`）。更早两次：合并之前 9253 / 9253（`check-tail-before-merge.txt`）；第一次同步 f7b359f0 之后 9254 / 9254。
合并后的第一次 check 红过一条：`src/storage/import.test.mts:720`「importOszFiles 替换成功……」，两份 .osz 夹具先后打包、跨过 DOS 时间 2 秒边界（zip 头里修改时间差 1），是票 76 已记录的墙钟偶发，与本段无关（`check-first-run-import76.txt`）；该文件单独连跑 3 次 28 / 28，整条 check 重跑 9254 / 9254。
