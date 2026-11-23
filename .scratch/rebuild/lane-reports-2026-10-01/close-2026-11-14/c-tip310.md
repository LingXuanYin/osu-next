# 310 主菜单提示卡：灯泡图标、标题行与正文分段、外宽 620u、圆角 10、半透明底

票面：`.scratch/rebuild/issues/310-menu-tip-card-icon-font.md`（Agent Brief，2026-11-22 分诊）。分支 `impl/c-tip310`；代码提交 `15f82c8c1`；并入集成分支 `rebuild/lanes-2026-10-01`（至 `f351ff71d`）的合并提交 `1971beac9`；边框恢复与底色写法的代码提交 `8c970afb1`；本报告是其后的提交。

## 结论

- 票面 AC 全部满足。领导裁定的四处改动都已做完：1px 描边恢复（有意偏离，§5.1）、亮背景验证（§8）、底色改为 `color-mix`（§3）、报告更正（§3、§10）。
- `npm run check` 在 `8c970afb1` 上退出 0。
- 远端 GPU（NVIDIA GeForce RTX 4090 D）回归 85 通过、0 失败：`c-tip310-gate-3`（9 行清单，82 通过）、`c-tip310-gate-4`（3 通过）。
- 描边在默认背景上只有约 1.8–2.6:1。WCAG 1.4.11 要 3:1，本段没有达到，§5.1 写明。亮背景上卡的边界与字都清楚（描边 4.9–5.6:1，正文 5.17:1，标题 5.85:1）。
- impeccable 重跑无发现，没有加任何忽略项。不需要所有者裁定的事，见 §10。

## 1. 票面 AC 对照

| AC | 结果 | 证据 |
|---|---|---|
| 灯泡；正文与标题行不同行；字号 16；外宽 620u | 满足 | `tests/310-menu-tip-card.spec.ts`（15 用例，本地 15/15，远端 gate-3 通过）；`shots/round4-*` |
| 117 的 520u 断言改为新值（原值 → 新值 + 理由） | 满足 | `tests/117-main-menu-ux.spec.ts:99`、`:126-127` |
| 启动预编副本与正式组件一致 | 满足 | `src/boot/bootPrecompileTipCard.test.mts`（4/4） |
| 四种语言不溢出；05b-menu-tips 与 A-19 包络仍绿 | 满足（A-19 的断言有改动，见 §5.6） | 310 的四语言用例；远端 gate-3 |
| 截图（改边框前三轮，§8；改边框后一轮）；impeccable | 满足 | `shots/round1-*` 至 `round3-*`；`shots/round4-*`；`impeccable-detect-r4.json` |
| 回归：05b-menu-tips、05b-main-menu-overlay-gating、117、202、260、46a、46d2b、icons.test.mts | 满足 | 远端 gate-3（82 通过）；`icons.test.mts` 在 test:unit 内 |
| 领导裁定：默认背景上卡的边界看得出（恢复 1px 描边） | 满足（回归下限 1.5；WCAG 3:1 未达到，§5.1） | 310 默认背景用例；`shots/round4-default-*` |
| 领导裁定：亮背景上卡的边界与字都清楚 | 满足（描边 4.9–5.6；正文 5.17；标题 5.85） | 310 亮背景用例；`shots/round4-bright-*` |

## 2. 官方对照

官方参照：`pinned-b11b274d`（osu）。框架 `osu.Framework` 参照树 HEAD `a0b031e`（票面未给框架 pin）。

| 项 | 官方 | 本仓（改后） | 结论 |
|---|---|---|---|
| 卡片底 | `MenuTipDisplay.cs:47-62`：Masking，CornerExponent 2.5，CornerRadius 10，Box `#171A1C`，Alpha 0.75 | `color-mix(in srgb, var(--surface-2) 75%, transparent)`，`--surface-2` = `--gray-900`（`src/app.css:1144`、`:1125`） | 票面一致；色值与色相见 §3 |
| 外宽 | `:63-70`：文本宽 600，Margin 10 | `.mm-tip { width: 620u }` | 一致 |
| 正文 | `:90` 16 Regular | 16u，常规字重 | 一致 |
| 标题 | `:92-96` TorusAlternate 16 SemiBold，Pink0 | 16u 半粗，`--accent-subtle` | 字号一致；字体与颜色偏离，见 §3 |
| 灯泡 | `:101-105` AddIcon Lightbulb，size 16，Pink0 | `src/shell/icons.ts:90`（U+F0EB，352×512），1em = 16u | 图形一致；颜色偏离 |
| 标题与正文 | `:106-108` AddText(" ")、标题、AddParagraph(tip) | 标题行，正文另起一段 | 一致 |
| 段距 | `TextFlowContainer.cs:386`：ParagraphSpacing 默认 0.5 | 10.6u = 0.5 × 21.2u | 一致（推导） |
| 行距 | `:68` Spacing (0, 2)；SpriteText 行高 h | 21.2u = h + 2，h 取 19.2u（近似，§4） | 近似 |
| 圆角、超椭圆 | `:52` CornerRadius 10；CornerExponent 2.5 | `border-radius: 10u`；`style:corner-shape="superellipse(1.3219)"`（K = log2 2.5） | 一致；不支持时普通圆角 |
| 描边、阴影 | 无描边、无阴影（`:47-62` 只有 Box） | 1px 描边 `var(--border-strong)`（恢复，有意偏离，§5.1）；无外阴影 | 描边偏离；阴影一致 |
| 进出场 | `:110-118`：600、800 OutQuint、800 OutElasticHalf、1000 + 80×len、2000 | 未动；A-19 包络用例通过 | 一致 |

框架依据：`osu.Framework/Graphics/Containers/TextChunk.cs:39-46`（AddParagraph 前先结束当前行）；`TextFlowContainer.cs:64`（LineSpacing 默认 0）；`:386`（ParagraphSpacing 默认 0.5）。

brief 的说法与代码核对：「本仓标题与正文同一行内联（`MenuTipDisplay.svelte:76`）」「宽 520、另一种渐变」两条属实，没有不符的说法。

## 3. 颜色与字体（色值自选，依 SPEC §0）

| 元素 | 官方 | 本仓 | 说明 |
|---|---|---|---|
| 卡片底 | `#171A1C`（HSL 约 204°、10%、10%），alpha 0.75 | `color-mix(in srgb, var(--surface-2) 75%, transparent)`；`--surface-2` = hsl(245 10% 10%) | 明度与饱和度与官方一致，色相差 41°。票面引的 `src/app.css:1392` 是保色相的先例（46h 的 PERFECT 渐变：取本仓同一条色相走向，不抄色值）。本段有意取中性阶 `--surface-2`：本仓没有 204° 的中性 token，自建一个基本等于抄 `#171A1C`，违背 SPEC §0。同文件 `app.css:1390-1391`（46h 统计小牌底色）取的也是本仓中性阶 hsl(245 9% 13%)，与本段做法一致 |
| 灯泡与标题 | Pink0 = `#ff99c7`（`OsuColour.cs:409`） | `--accent-subtle` = hsl(268 45% 88%)（`src/app.css:1205`） | 强调色自选（SPEC §0） |
| 标题字体 | TorusAlternate（`MenuTipDisplay.cs:94`） | `--font-family-base`（Poppins） | 仓库没有 Torus-Alternate 字体资产。Poppins 代替它已在 `.scratch/rebuild/issues/46d-font-family.md:29` 登记：该行把 Torus-Alternate 的偏离记为同族、同字号；Poppins 在同票第 30 行的候选集里。 |

## 4. 度量推导（近似项）

- 官方 SpriteText 行高 h 取决于 Torus 字体的度量，仓库里没有。本段取 h = 1.2 × 16u = 19.2u 作为近似。
- 行距 = h + Spacing.Y（2）= 21.2u；段距 = ParagraphSpacing（0.5）× 21.2u = 10.6u。
- 一行正文的卡高 = 10 + 21.2 + 10.6 + 21.2 + 10 = 73u，另加上下各 1px 描边（§5.1）。spec 的「一行正文的卡高」用例验证。
- 误差：真实 h 与 19.2u 的偏差 δ，会让行距与卡高各偏 δ（每行一次）。精确值需要 Torus 度量，仓库外不可得，所以这一项只能标为近似。

## 5. 偏离清单

1. **外阴影去掉；1px 描边恢复（有意偏离，领导裁定）。** 官方卡片没有描边和阴影（`MenuTipDisplay.cs:47-62` 只有 Box）。去掉描边后，默认背景（暗渐变）上的卡与背景几乎同亮：改边框前的 `round3-en-1920x1080.png` 量得卡内 (23,22,28)、卡外 (25,23,28)，对比度 1.01，卡看不出边界。所以恢复原来的 `border: 1px solid var(--border-strong)`（`--border-strong` = `--gray-500` = hsl(245 6% 46%)，`src/app.css:1170`、`:1129`）。阴影照去。

   读数（截图与读数取自同一帧，见 §5.6；本地数据在 `shots/round4-readings.json`，远端数据在 `remote-gpu-tip-*.json`）：

   | 运行 | 视口 | 背景 | 描边对卡外 | 卡内对卡外 | 正文 / 标题对卡底 |
   |---|---|---|---|---|---|
   | 本地（`8c970afb1`） | 1280×720 | 默认 | 1.80（中文 1.86） | 1.01 | 11.1 / 12.6 |
   | 本地 | 1920×1080 | 默认 | 2.58 | 1.01 | 11.1 / 12.6 |
   | 本地 | 360×640 | 默认 | 3.45 | 1.01 | 11.1 / 12.6 |
   | 本地（2×） | 1920×1080 | 默认 | 3.54 | 1.01 | 11.1 / 12.6 |
   | 远端 GPU（RTX 4090 D） | 1280×720 | 默认 | 1.85 | 1.00 | 11.0 / 12.5 |
   | 远端 GPU | 1920×1080 | 默认 | 2.52 | 1.01 | 11.0 / 12.5 |
   | 本地 | 1280×720 | 亮（合成 #F2F0F6） | 5.56 | 7.40 | 5.17 / 5.85 |
   | 本地 | 1920×1080 | 亮 | 4.92 | 7.40 | 5.17 / 5.85 |
   | 本地（2×） | 1920×1080 | 亮 | 5.50 | 7.40 | 5.17 / 5.85 |
   | 远端 GPU | 1920×1080 | 亮 | 5.01 | 7.40 | 5.17 / 5.85 |

   **没有达到的部分（要知道）。** 按 WCAG 1.4.11（非文字对比，3:1），默认背景上的描边是 1.8–2.6:1，没有达到。`--border-strong` 的原色对卡外约 3.6:1，渲染出来的峰值列只有约一半的描边色（1280 时 `(68,68,77)` 对 `(25,23,28)`），左右邻列没有溢出。原因没有查清（小数像素位置、圆角路径的抗锯齿都是可能）。按领导裁定保留原 token。要达到 3:1，需要换更亮的描边 token，那是色板决定，本段没有擅自改。

   spec 里的 `BORDER_MIN_CONTRAST = 1.5` 是回归下限，不是设计目标：改动前是 1.01，现在是 1.8–2.6。

2. 卡片底取中性阶 hue 245（见 §3）。
3. 标题字体用 `--font-family-base`（见 §3）。
4. 保留票面列出的两项：`text-wrap: balance`（官方没有）、`max-width: calc(100% - 64u)`（窄视口兜底）。
5. 超椭圆写在 `style:corner-shape` 指令上，不写进 `<style>`：本仓 svelte-check 的 CSS 词表还不认 `corner-shape`，`--fail-on-warnings` 会失败。指令的效果相同，不支持的浏览器忽略它。
6. 测试断言的改动（原值 → 新值 + 理由）：
   - `tests/117-main-menu-ux.spec.ts:99,126-127`：提示条宽 520u → 620u，理由 `MenuTipDisplay.cs:63-70`（票面要求）。
   - `tests/117-main-menu-ux.spec.ts:400,416-418`（A-19）：正文从「卡片文字去掉标题与分隔符」改为「`.mm-tip-body` 的文字」。首次绿跑时它把标题行算作一行（各行字数 [3,27]，比值 0.11 < 0.5）而失败。envelope 时长仍按正文字数（`:459`）对得上。
   - `tests/310-menu-tip-card.spec.ts`（本轮为边框改动）：
     - 一行卡高：73u → 73u 加上下各 1px（`2 × BORDER_PX`）。
     - 正文宽：600u → 600u 减左右各 1px。
     - 「无描边」（borderW = 0）→ 「1px solid，颜色等于 `--border-strong` 的计算值」。「无外阴影」保留。
     - 新增默认背景用例：描边对卡外 ≥ 1.5（回归下限）；正文、标题对卡底 ≥ 4.5（WCAG AA）。
     - 新增亮背景用例：合成纯色 `menu-background`（`buildMenuBackgroundOsk([242,240,246])`，经设置页导入 `menu-bright.osk`，不用真实皮肤资源）。导入后重新载入并展开，步骤同默认用例，断言同上。
     - 测量：`captureSteady` 等卡完全显示（卡与父层的不透明度都是 1），截图前后各读一次几何与不透明度，一致才算数。描边列取卡左缘附近对卡外对比度最大的一列（不取右侧，那是卡的底）。读数与截图存到 `OW_ARTIFACT_DIR/310/`（与 117 同一约定）。
     - 为什么要这样量：入场与退场是卡片上的一条 Web Animation（`MenuTipDisplay.svelte` 里写，关键帧来自 `tips.ts` 的 `tipEnvelopeKeyframes`），一条提示在挂载或开关打开时放一次，中途不重放。短提示的完整显示只有几百毫秒，所以不能先等再量（§6 的两次失败）。
   - `src/boot/bootPrecompileTipCard.test.mts`：新增第 4 用例：两处的 `.mm-tip-card` 都是 `color-mix` 底、有 `1px solid var(--border-strong)` 描边、无 box-shadow。
   - 其余被触及的 spec 没有改断言：`46d2b-shadow` 只读 text-shadow（与描边不冲突）；`05b-menu-tips`、`46d2b-tip-wrap`、`46a-a11y`、`33d-i18n`、`202`、`260` 只读可见性、文字行或副本的编译计数，本轮远端全部通过。

## 6. 红绿证据

| 用例 | 红（改动前） | 绿 |
|---|---|---|
| 117 A-01 提示条宽 620u | 693 px、385 px（即旧的 520u） | 通过（远端 gate-1、gate-3） |
| `tests/310-menu-tip-card.spec.ts`（上一轮 12 用例） | 12/12 红：`.mm-tip-title`、`.mm-tip-body` 不存在 | 12/12 通过（远端 gate-1） |
| 310 本轮的新断言（边框、高度、正文宽、默认背景对比） | 改动前的代码：15 用例中 8 失败、7 通过（`red-r4-310.txt`）。8 失败即每个视口 4 项：正文宽 533 vs 531.2（1280）与 800 vs 797.8（1920）；一行卡高 65 vs 66.87（1280）与 97 vs 99.31（1920）；描边宽 0 vs 1；默认背景描边对卡外 1.00–1.01 vs ≥ 1.2。亮背景用例在改动前就通过，它是验证项，不是红绿项。 | 15/15（`green-r4-310.txt`；远端 gate-3 中 310 通过） |
| `src/boot/bootPrecompileTipCard.test.mts` | 上一轮 3/3 红（`red-guard.txt`）；本轮新增第 4 用例，改动前 1/4 红：`MenuTipDisplay.svelte 的卡片底不是 color-mix 写法`（`red-r4-guard.txt`） | 4/4 通过（`green-r4-guard.txt`） |
| `src/shell/icons.test.mts` 的 lightbulb 用例 | `TypeError`（基线 `icons.ts`，`red-icons.txt`）；同次另两项是 ENOENT（临时副本缺文件，与本改动无关） | 5/5（`green-icons.txt`） |
| 拔线：临时副本的 `.mm-tip-card` 字号 16 → 14（不动工作树） | — | 守卫报 `.mm-tip-card 的声明与正式组件不同`（`pullwire-guard-mutated.txt`） |

两点说明。第一，上表 310 红轮的对比度 1.00–1.01 来自早期的单列取样（取卡左缘外侧的像素，读到的是卡外），后来改为取描边列的峰值；卡内对卡外的 1.01 两种取法都一致，与 round3 的读数相同。第二，本轮首绿前亮背景用例失败两次：第一次等 800 ms 再量，入场淡入还没走完；第二次等几何停下，却在设置页来回之后卡已放完、不再重放。现已改为截取完全显示的那一帧，并在导入皮肤后重新载入（§5.6）。

上一轮的本地 e2e 首绿是 20/22，失败的两例即 §5.6 的 A-19 与 310 容差，已修。

## 7. 检查与回归

- `npm run check`（`8c970afb1`）退出 0。svelte-check 0 错误、0 警告；test:unit 9717 个，9716 通过，0 失败，1 跳过（既有的真实谱面用例，默认跳过，需 `OW_NET_FIXTURES=1`）；test:tools 9/9。摘要见 `check-r4-summary.txt`（完整日志约 1.5 MB，未入库）。
- 远端 GPU（NVIDIA GeForce RTX 4090 D，`PASS-NVIDIA-WEBGL`，见 `remote-gpu-probe.txt`）：
  - `c-tip310-gate-3`（`8c970afb1`，9 行清单：`tests/310-menu-tip-card.spec.ts`、`117-main-menu-ux`、`05b-menu-tips`、`05b-main-menu-overlay-gating`、`46d2b-tip-wrap`、`46d2b-shadow`、`202-compositor-tracks-start`、`260-boot-precompile`、`46a-a11y.spec.ts:354`）：**82 通过，0 失败**，13.5 分钟。`remote-gate-3-summary.txt`、`remote-gate-3-chunk.txt`。
  - `c-tip310-gate-4`（`tests/33d-i18n.spec.ts:214`）：**3 通过**。`remote-gate-4-summary.txt`、`remote-gate-4-chunk.txt`。
  - 合计 85 通过，0 失败。远端 GPU 的读数（`remote-gpu-tip-*.json`）与本地一致，见 §5.1。
- 本地：310 15/15（`green-r4-310.txt`），守卫 4/4。117 与 260 在远端 gate-3 中通过，本地没有另跑（时序以远端为准）。
- 合并：`8c970afb1` 在集成合并 `1971beac9` 之上；集成分支的 `f351ff71d` 是它的祖先（已核）。
- 上一轮的本地功能回归（`15f82c8c1`）：310、117、05b ×2、46d2b ×2 共 66 通过；46a:354 与 33d:214 子集 5 通过。
- 受影响的 spec 面：新增 `310`（15 用例）；改 `117`（A-01、A-19）；回归 `05b-menu-tips`、`05b-main-menu-overlay-gating`、`46d2b-tip-wrap`、`46d2b-shadow`（只读 text-shadow）、`46a-a11y`（装饰性：提示自身与祖先都不是 live region）、`33d-i18n`（en/ja/ko 主菜单）、`202-compositor-tracks-start`、`260-boot-precompile`（副本改动后，编译计数限额照常通过）、`icons.test.mts`、`bootPrecompileTipCard.test.mts`（4 用例）。

## 8. 视觉轮次与窄视口

- 改边框前（无描边）：
  - 第一轮（`shots/round1-*`，8 张）：1280×720 与 1920×1080，中/英，全幅加提示卡特写。卡片在底部居中；灯泡在标题行；正文另起一段；英文长句两行平衡；没有压到 logo 或按钮。
  - 第二轮（`shots/round2-*`，4 张）：卡片 2× 特写。灯泡与标题同行、视觉居中对齐；正文分行正确。无需修改。
  - 第三轮（`shots/round3-*`，4 张）：合并后的代码（`1971beac9`）全幅，与第一轮一致。
  - 窄视口 360×640（`shots/narrow-*`，中/英各 1 张）：提示卡 y 约 598–632，logo y 287–363，互不叠压；英文两行，中文一行。
- 改边框后（`8c970afb1`，最终一轮，`shots/round4-*`，读数见 `shots/round4-readings.json`）：
  - 整幅（默认与亮背景，1280×720 与 1920×1080，中/英，`round4-default-*`、`round4-bright-*`）：卡在底部居中。默认背景上卡的边是一条偏暗的细线，标题与正文都清楚；亮背景上卡是深灰实底，边界与字都清楚。
  - 2× 特写（英文 1920×1080，默认与亮背景，`round4-*-tip-2x.png`）：描边清楚，正文两行平衡。
  - 窄视口 360×640（默认背景，中/英，`round4-default-*-360x640.png`）：卡在视口之内、在底部，不压 logo 与按钮。
  - 远端 GPU 的亮背景 1920×1080 整幅（`round4-remote-gpu-bright-1920x1080.png`）：与本地一致。
  - 亮背景的底是合成纯色 `#F2F0F6`（不是真实皮肤资源），经设置页导入。
- 已知：en 1280×720 的 `real-` / `time.` 在连字符处断开。这是浏览器的默认断行，没有改；见 §11.3。

## 9. impeccable

- 重跑（`8c970afb1`）：`detect --json src/screens/menu/MenuTipDisplay.svelte src/boot/BootPrecompile.svelte` 返回 `[]`，exit 0（`impeccable-detect-r4.json`）。
- 正控（上一轮，同一检测器版本 4.6.0）：一个含 side-tab、overused-font、bounce-easing、gradient-text 的 Svelte 文件命中 4 类（`impeccable-positive-control.json`），说明检测器确实读 .svelte。本轮没有重做正控。
- 没有加任何忽略项。

## 10. 裁定事项

无。卡片底的色相（hue 245，而非官方的 204°）与标题字体（Poppins 代替 Torus-Alternate）都是本段的取舍，不需要所有者决定；理由见 §3，字体偏离的登记见 `46d-font-family.md:29`。默认背景上描边未达 3:1（§5.1）不是待裁定项，是按领导裁定保留原 token 后的已知结果，数值如实写在那里。

## 11. 旁支（范围外，本段未改）

1. `src/app.css:1434-1437`：注释说官方按钮（`OsuAnimatedButton.cs:60`，`CornerExponent = 2.5f`）用超椭圆，本仓按钮却因「corner-shape 支持面太窄」而用普通圆角。本段的卡片按票面用了超椭圆（有普通圆角兜底），两处口径不一。要不要统一，另开票。
2. 票 144（`.scratch/rebuild/issues/144-loader-narrow-viewport-overlap.md:1`）讲的是过渡屏在 360×640 下的重叠，与本段无关。本段的提示卡在 360×640 不叠压（§8）。
3. 连字符断行（§8）：没有核对官方的断行规则，未改。
4. 亮背景下，顶部的 hover 说明行（如「settings / change the way Suwebo behaves」）在某些帧里白字压在浅色渐变上，读不清。这是顶栏的既有样式，不是提示卡；本段没有查原因，也没有入库的证据帧。

## 12. 证据

`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-tip310/`：

- 改边框前（既有）：`red-*`、`green-*`、`pullwire-guard-mutated.txt`、`check-final-summary.txt`、`remote-gate-1-*`、`remote-gate-2-*`、`remote-gpu-probe.txt`、`impeccable-detect.json`、`impeccable-positive-control.json`、`shots/round1-*` 至 `round3-*`、`shots/narrow-*`。
- 改边框后（本轮）：
  - `red-r4-guard.txt`（守卫红：1/4 失败）、`red-r4-310.txt`（310 红：8 失败、7 通过，改动前代码）、`green-r4-guard.txt`、`green-r4-310.txt`（15/15）。
  - `check-r4-summary.txt`（`npm run check` 的关键行）、`impeccable-detect-r4.json`。
  - `remote-gate-3-summary.txt`、`remote-gate-3-chunk.txt`（82 通过）；`remote-gate-4-summary.txt`、`remote-gate-4-chunk.txt`（3 通过）；`remote-gpu-tip-default-1280x720.json`、`remote-gpu-tip-default-1920x1080.json`、`remote-gpu-tip-bright-1920x1080.json`。
  - `shots/round4-*.png`（12 张：默认与亮 × 中与英 × 1280×720、1920×1080；默认 360×640 中与英；2× 特写两张）、`shots/round4-remote-gpu-bright-1920x1080.png`、`shots/round4-readings.json`。

仓库的 gitignore 忽略 `*.log`，证据统一存为 `.txt`。
