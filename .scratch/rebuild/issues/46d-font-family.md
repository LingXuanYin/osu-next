# 46d：基础字族的选型（追加票，46 的子票）

**Status:** done

**阻塞**：无。**性质**：设计选型（观感 parity 的自由区）。**起因**：46 号票的代码级审计（P3），DEBTS **D235**。

## 问题与证据

`src/app.css:152` 的 `--font-family-base: Inter, system-ui, …` 没有 `@font-face`，仓库里也没有字体文件。没装 Inter 的机器落到 `system-ui`——Windows 上中文是雅黑、拉丁是 Segoe UI，与设计稿不一致。令牌注释自己写着「字族未定，占位」。官方用 Torus，不属于可分发素材（`osu-resources` 边界）。

## 要做的

1. 找 3–5 个候选：**许可证允许随源码分发**（OFL / Apache / MIT；⛔ 不能是 GPL 系——本项目许可证是 PolyForm Strict，见 `CLAUDE.md`），覆盖拉丁与简体中文，且有 Light / Regular / Medium 三档与真斜体（跑马灯标题要 Light + italics）。候选与许可证写进报告。
2. 用真实界面元素（跑马灯标题、选歌页楔形、HUD 数字、结算页标题）在 1280×720 与 1920×1080 各截一张**对照图**，不自作主张换；把候选交 leader 定，定完再改 `--font-family-base` 与 `THIRD-PARTY-NOTICES.md`。
3. 换字体后复核：字宽变化会不会让选歌页楔形、跑马灯、HUD 的按字宽算的位置（例如官方「文字宽」当宽度的地方）错位。

## 验收

1. 候选表（名称、许可证、字形覆盖、三档字重与斜体、文件大小）。
2. 对照截图；选定后 `--font-family-base` 与 `THIRD-PARTY-NOTICES.md` 同步，`design/_tokens.css` 与 `src/app.css` 逐字一致。
3. 视觉循环三轮；`npm run check` 退出 0。

## 第一段审查（2026-10-19，leader）

第一段交付已收（[报告](../lane-reports-2026-10-01/46-impeccable/46d/seg1-report.md)）。**结论：接受，进第二段（对照截图）。**

- **核过的官方事实**（`pinned-b11b274d`）：默认字族是 Torus，`GetFont` 默认 `Typeface.Torus` + Medium（`OsuFont.cs:90`），Torus 没有 Medium、落到 Regular（`:136-139`）；`getItalics()` 恒返回 false（`:96-101`），官方屏幕上**没有斜体**；加载的是 Torus 四档、Torus-Alternate 四档、Inter 四档带斜体、Noto 中日韩（`OsuGameBase.cs:473-497`）。**本仓把官方的回落字体 Inter 当成了默认字族。**
- **票面准入条件订正**：原写「Light / Regular / Medium 三档与真斜体（跑马灯标题要 Light + italics）」——官方两样都没有。改为：**300 / 400 / 600 / 700 四档，不要求斜体**；500 照官方落到 400。斜体的两处偏离已另行登记（05d 裁定第 3 条订正、D248 → 16b）。
- **有意偏离（登记在本票，不另开）**：官方标题令牌用 `Torus-Alternate`（`OsuFont.cs:26`），是风格化的备选字形（`g`、`H` 等），任何候选都没有对应字符集，只能同族同字号。
- **第二段的候选集**：baseline、**Poppins**（字重阶梯与比例最贴 Torus，偏宽 3–9%，没有 `tnum`）、**Outfit**（字重贴、有 `tnum`，x 高低约 11%）、**Quicksand**（形最像但每档都细，带 `--map 400:500,600:700` 跑一遍）、**Inter**（对照组）。**去掉 Nunito**（双层 `a`，结构偏离）与 **Comfortaa**（字重几乎不随档位变）。
- **数字**：官方 Argon 的计分与连击是位图纹理（`ArgonCounterTextComponent.cs:154-194`），不是字体；字体计数器靠 `fixedWidth`。候选有没有 `tnum` 进选型判据。
- **中文**：倾向方案 A（`@fontsource-variable/noto-sans-sc` 按 `unicode-range` 切片自托管，OFL-1.1），理由与报告一致：中文是界面主体、官方也是 Noto、系统字体在各平台字形与字重阶梯都不同。代价 `dist/` 约 +4.45 MB、首屏最坏约 645 KB。最终在第二段截图之后定。
- **画布文字**：Pixi 的命中圈数字与 taiko 判定文字写死 `sans-serif`，登记 D249，字体落地时一并改。
- **`.tmp/46d/research/` 里有从官方位图图集裁出的 Torus 字形**（只作结构比对）。osu-resources 不是 MIT，**这些图不得入库**；本票关票时按名删掉。

## 范围追加（2026-10-21，leader 关 05d 时，DEBTS D262）：全站文字的默认阴影

- **现象**：官方屏幕上的文字默认带一层很淡的投影，本仓只有主菜单跑马灯（05d）和另外 4 个文件有 `text-shadow`，其余文字都没有。
- **官方**：`OsuSpriteText` 构造时设 `Shadow = true`（`OsuSpriteText.cs:17-21`）；参数与统计见 DEBTS D262。
- **做法**：和字族一起定成全站的基础样式或令牌，换算照 05d 跑马灯那两行（`MainMenu.svelte` 的 `.mm-ticker-title, .mm-ticker-artist`：偏移 `0 0.06em`、不模糊、alpha = 0.2 × max(R,G,B)²，用相对色语法算）。官方显式关掉阴影的那些元素（27 个文件 35 处）逐处对照，对应的本仓元素也关掉。
- **验收**：视觉循环里抽查主菜单、选歌页、结算页的文字都带这层阴影；计算样式与 05d 的换算一致；官方关掉阴影的元素（如星级徽章 `StarRatingDisplay.cs:134`）本仓也没有。

## 第二段 2a 审查与选定（2026-10-22，leader）

交付：[seg2a/report.md](../lane-reports-2026-10-01/46-impeccable/46d/seg2a/report.md)（实现方 haiku max 的返回文本，leader 原样落盘）。同目录里有 10 张对照图、两张标本、11 份 manifest 与改过的截图脚本。这一步没改 `src/`。

leader 看过的图：10 张对照图里的跑马灯、选歌页、HUD、结算四张，`specimen-2a.png`，Poppins 与 Outfit 在 1920 下的选歌页原尺寸裁切，以及第一段 `research/specimen-agt.png` 里的 Torus 字形（官方字形只在被忽略的 `.tmp/` 下看，不入库）。

**选定：拉丁用 Poppins，中文用方案 A（自托管 Noto Sans SC）。** 实现方推荐的是 Outfit，这里没有采纳，理由如下：
- 本票要的是观感 parity：照结构，不照像素。决定字面观感的是比例和字重阶梯。
  - x 高：Poppins 0.78–0.80，Outfit 0.68–0.69，Torus 0.768。Outfit 的小写整体矮 11%，所有小写文字都会显小。
  - 四档笔画：Poppins 与 Torus 的偏差都在 0.011 以内；Outfit 的 700 是 0.217，Torus 是 0.250，粗体层级会变弱。
  - 原尺寸的选歌页标题上，Poppins 的圆、宽、大 x 高与官方的 Torus 标题同一路。
- Outfit 的长处是带 `tnum`，可这不是官方定宽数字的办法。官方的字体计数器用的是 `fixedWidth`：每个字形占参考字符的宽度，`. , :` 与空格保持自然宽（框架 `SpriteText.cs:34`、`:537-542`）。Argon 计数器的参考字符是 `5`（`ArgonCounterTextComponent.cs:141`）。
  - 所以不论选哪款，定宽都该照 `fixedWidth` 做，Poppins 没有 `tnum` 不构成障碍。
  - 第一段审查把「有没有 `tnum`」列进判据，这条判据就此作废。
- Quicksand 的形最像，但四档都细，map 之后 600 与 700 是同一张字。Inter 是双层 `a`。两者都不选。

**中文**：方案 A，`@fontsource-variable/noto-sans-sc`，按 `unicode-range` 切片自托管。理由同第一段审查：官方也用 Noto，系统字体在各平台的字形与字重阶梯都不一样。2a 的 noto 模式下，选歌页有 12 个中文字形回落到了雅黑，2b 先查清是哪些字、为什么回落。

**05-settings 的拉丁护栏 FAIL 不改规则。** FAIL 的原因是改键面板的 `.action-name` 与按键名显式用了等宽（`KeybindsPanel.svelte:406`、`:424`）。官方这一行用的是默认字族（`KeyBindingRow.cs:214`，`OsuFont.Style.Caption1` SemiBold）。⇒ 2b 把这两处改回基础字族，改完之后护栏照原判据（≥ 90%）要过。

**2b 的范围**：见 [seg2b-brief.md](../lane-reports-2026-10-01/46-impeccable/46d/seg2b-brief.md)。字体落地、定宽数字照 `fixedWidth`、改键面板改回基础字族、D262、D249，以及按字宽算的位置复核。浏览器通道先给 42 第二段，它交回之后放行 2b。

## 第二段 2b 审查（2026-10-23，leader）

交付：
- [报告](../lane-reports-2026-10-01/46-impeccable/46d/seg2b-report.md)：实现方 haiku max 的返回文本，leader 原样落盘。
- 证据在 [seg2b/](../lane-reports-2026-10-01/46-impeccable/46d/seg2b/)：
  - `json/`、`run-logs/`（原名 `logs`，`.gitignore` 会忽略这个名字，所以改名）、`mutation-results/`、`probe-and-staging-source/`；
  - `shots-v4-final/`，以及第三轮的整套截图 `shots-v3/`。
  - 被忽略的扩展名（`.log`、`.tmp.*`）都加了 `.txt` 后缀。
- 代码 `4ed32fd`，并进集成分支 `be93511`。

**结论：接受。全量门禁过了就关票，核销 D235、D249、D262。**

**leader 复核**：
- **字体文件**：
  - 两份 `@font-face` 各 109 块，逐块一致；`--font-family-base` 两处相同。
  - 依赖是精确版本 5.3.0 与 5.3.1，包里的 `license` 都是 `OFL-1.1`。
  - `package-lock.json` 只增不删。
- **NOTICES**：
  - Poppins 包 LICENSE 的版权行原样照抄。另一行引自上游 `OFL.txt`，leader 取了上游文件，核过逐字相同。
  - Noto 包 LICENSE 的首行就是「Google Inc.」。
- **新 spec**：五个各跑 1 次，11/11 通过（`seg2b/leader/new-specs-x1.*`）。
- **拔线**：leader 另做了一根与实现方不同的：只删掉阴影的相对色那一行，留下常数 0.2 的退路。
  - 阴影 spec 2 红 1 绿：提示卡（max 0.847）与选歌页曲名（max 0.969）的 alpha 不再等于 0.2 × max²。
  - 可见换算对非白色文字是钉住的。
- **集成态检查链**（并进 46d 2b 之后）：退出 0，svelte-check 1183 个文件 0 错误，单测 4009/4009。
- **leader 亲眼看过的图**：
  - 1920×1080：HUD（`110,743`、`90.47%`、`2x`、`22 / 94` 的数字间距均匀）、结算页、选歌页；
  - 1280×720：改键面板（已是 Poppins）、`#1.2k` 名次裁切（字小，但可读）。

**接受的处理**：
- **12 个回落字形**：原因与处理接受。与 2a 的字逐个对应只是推断（2a 没留清单），不再追。
- **排行榜名次的分档字号**随 Poppins 重算：4 字符 13 单位、5 字符 10.5 单位。
  - 这延续 43p 已登记的做法：官方只用一档字号 Heading2，本仓字更宽，只能缩小。
  - 1280×720 下 `#1.2k` 约 9.3 px，不改。
- **实现方三处「未核对」的官方 `Shadow = false`**，leader 补核，本仓都没有对应，记「无」：
  - `HoldForMenuButton.cs:211`：「按住返回」按钮的图标，本仓没有这个按钮；
  - `GlowIcon.cs:44`：休息段的箭头（`BreakArrows.cs:40`、`:49`），本仓没有；
  - `LegacySpriteText.cs:46`：旧版皮肤的文字计数器，本仓导入皮肤后的计数器不是文字。

**审查中登记**：
- **D270 → 新开 [46f](46f-icon-glyphs.md)**：图标字形落到系统 emoji 与符号字体（实现方第 8 节第 10 条）。
- **D271 → 46e**：结算页评级字母照 `RankText.cs:45` 的 `Spacing = (-15, 0)`（字号 76，约 −0.2em）。
  - 实现方以「负字距会压字」为由没加，可官方「SS」两个字母本来就是叠着的。
  - 46e 重做结算页结构时一并做，要截一张 SS 的图。
- **D272 → 07b**：
  - HUD 底部「已判 / 总数」（`.hud-progress`）没套定宽：官方没有对应元素，但它逐判定变化，比例数字会抖。
  - Argon 计数器的 `Spacing = (-2, 0)` 用的是纹理单位，换算没查证，没有套。
- **D273 → 32c**：
  - 设置页滑条数值（`SettingsScreen.svelte` 的 `.slider-row span`）的 `tabular-nums` 在 Poppins 下不起作用，改用定宽原语；
  - FPS 面板的字号与字距没照官方（`FPSCounter.cs`，16 / 13，字距 −1 / −2）。
- **D274 → 43r**：官方还有一处条件式关阴影，`BeatmapLeaderboardScore.cs:729` 的 `Shadow = !darkText`：
  - 自己的成绩，名次用深色字、不带阴影。
  - 本仓的本地成绩算不算官方的 `HighlightType.Own`，没查清。
  - 字面 grep `Shadow = false` 查不出这类写法，D262 的 35 处对照表漏了它。
- **未归因的一次红**：`gameplay-osu-tracer`「自然连续播放」在 14:23:36Z 前提红过一次，当时有两条单测道并行。之后复跑都绿：单条用例 ×3，整个文件 ×1。全量门禁里照常跑，再红就查。

## 全量门禁（2026-10-23，leader）

[门禁记录](../lane-reports-2026-10-01/gate-2026-10-23/README.md)：`tests/46d2b-control-font.spec.ts:15` 红，在门禁产物上复跑也是 5/5 红。

- **根因（DEBTS D276）**：`src/app.css` 的字体 URL 写成 `../node_modules/…`，路径相对 CSS 文件解析。
  - worktree 里没有自己的 `node_modules`，构建时 vite 报 109 条 `didn't resolve at build time`，产物里没有任何字体文件。
  - 所以这次门禁里，依赖字形的用例都是在系统回落字体下跑的，不能拿来关本票。
- **2b 审查时没查出来的原因**：leader 复跑那五个新 spec 时，构建用的是主仓；主仓根下有 `node_modules`，相对路径恰好解析得到。这一点是推断，当时的构建日志没有留下。
- **修复**：`app.css` 改成包名形式（`url(@fontsource/…)`）。vite 解析 CSS `url()` 时，相对路径找不到会再按包名解析，逐级向上找 `node_modules`。
  - `design/_tokens.css` 保留相对路径，因为它的读者是从磁盘直接打开的 `design/*.html`。
  - 另加守卫单测。
  - [brief](../lane-reports-2026-10-01/46-impeccable/46d/fontpath-brief.md)，haiku max。
- **关票条件改为**：修复并入之后，再跑一次带字体的全量门禁（worktree 构建无未解析警告、产物里有字体），过了才核销 D235、D249、D262、D276。

### D276 修复审查（2026-10-23，leader）

交付：
- [报告](../lane-reports-2026-10-01/46-impeccable/46d/fontpath-report.md)：实现方 haiku max 的返回文本，leader 原样落盘；
- 证据在 [fontpath/](../lane-reports-2026-10-01/46-impeccable/46d/fontpath/)；
- 代码 `14228a7`，并进集成分支 `f956934`。

**结论：接受。D276 改为「已修待门禁」。**

**读 diff**：
- `src/app.css`：只去掉了 109 处 `../node_modules/` 前缀，另加一句注释。
- `design/_tokens.css`：保留相对路径。头部注释原先写「两者逐字相同」，改成「只差字体 url() 前缀」。
- 新单测 `src/design/fontFaceSrc.test.mts`：
  - `createRequire` 从 `src/` 出发解析每个 src，并核文件存在；
  - 两份文件的块去掉前缀后逐块相同。

**读数**（实现方，证据入库）：

| 项 | 修复前 | 修复后 |
| --- | --- | --- |
| worktree 构建的未解析警告 | 109 | 0 |
| 产物里的 `.woff2` 文件 | 0 | 106 |

- 修复后另有 3 片小于 4 KB 的 Noto 切片，按 vite 默认的 `assetsInlineLimit` 内联成了 data URI。109 处引用全部落地，所以不改构建配置。
- 46d2b 的五个 spec：11/11。`control-font` 跑 ×3 全绿。
- 拔线：
  - 端到端把 109 个 URL 全部改回相对路径：警告重现，`control-font` 红；
  - 单测层只改回 1 个 URL：守卫单测红。
- 检查链退出 0，单测 4012/4012。

**leader 复核**：放在带字体的全量门禁里一起做。
- A 段的构建日志里，未解析警告应当是 0 条；
- 产物里应当有字体文件；
- `46d2b-*` 全绿。

**实现方提到的既有情况，不在本票范围**：`design/_tokens.css` 头注释说，这份文件会经 `design/README.md` 推到远端设计系统。那里同样解析不到 `../node_modules/`，远端的字体会缺。这是 46d 之前就有的局面，本仓的产品构建不受影响，所以不登记。

## 关票（2026-10-24，leader）

[带字体的全量门禁](../lane-reports-2026-10-01/gate-2026-10-24/README.md)，在 worktree 里构建：
- 构建日志里 `didn't resolve at build time` 为 0 条，产物里有 106 个 `.woff2`；
- 五个 `46d2b-*` spec 共 11 条全过，A、B 段全过；
- C 段唯一一条红是过渡屏退场的音频排程（`16b-loader-footer-stars:84`），与字体无关，另开 28e（DEBTS D278）；

**结论：关票。** 核销 D235、D249、D262、D276。`.tmp/46d/research/`（官方位图图集裁出的字形）已按名删掉。
