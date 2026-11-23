# 310 主菜单提示卡：灯泡图标、标题行与正文分段、外宽 620u、圆角 10、半透明底

票面：`.scratch/rebuild/issues/310-menu-tip-card-icon-font.md`（Agent Brief，2026-11-22 分诊）。分支 `impl/c-tip310`；代码提交 `15f82c8c1`；并入集成分支 `rebuild/lanes-2026-10-01`（至 `f351ff71d`）的合并提交 `1971beac9`；本报告是其后的提交。

## 结论

- 票面 AC 全部满足。`npm run check` 在 `1971beac9` 上退出 0。
- 远端 GPU（NVIDIA GeForce RTX 4090 D）回归 82 通过、0 失败：标签 `c-tip310-gate-1`（79）、`c-tip310-gate-2`（3）。
- 三轮截图与窄视口检查通过；impeccable 无发现；没有加任何忽略项。
- 有两处超出票面的改动（§5.1、§5.6），以及两个只有所有者能定的问题（§10）。

## 1. 票面 AC 对照

| AC | 结果 | 证据 |
|---|---|---|
| 灯泡；正文与标题行不同行；字号 16；外宽 620u | 满足 | `tests/310-menu-tip-card.spec.ts`（12 用例，远端通过）；`shots/round1-*` |
| 117 的 520u 断言改为新值（原值 → 新值 + 理由） | 满足 | `tests/117-main-menu-ux.spec.ts:99`、`:126-127` |
| 启动预编副本与正式组件一致 | 满足 | `src/boot/bootPrecompileTipCard.test.mts`（3/3）；拔线验证见 §6 |
| 四种语言不溢出；05b-menu-tips 与 A-19 包络仍绿 | 满足（A-19 的断言有改动，见 §5.6） | 310 的四语言用例；远端 gate-1 |
| 截图三轮（1280×720 与 1920×1080，中英）；impeccable | 满足 | `shots/round1-*`、`round2-*`、`round3-*`；`impeccable-detect.json` |
| 回归：05b-menu-tips、05b-main-menu-overlay-gating、117、202、icons.test.mts | 满足 | 远端 gate-1；`icons.test.mts` 在 test:unit 内 |

## 2. 官方对照

官方参照：`pinned-b11b274d`（osu）。框架 `osu.Framework` 参照树 HEAD `a0b031e`（票面未给框架 pin）。

| 项 | 官方 | 本仓（改后） | 结论 |
|---|---|---|---|
| 卡片底 | `MenuTipDisplay.cs:47-62`：Masking，CornerExponent 2.5，CornerRadius 10，Box `#171A1C`，Alpha 0.75 | `--surface-2`（即 `--gray-900`，`src/app.css:1144`、`:1125`），alpha 0.75 | 票面一致；色值见 §3 |
| 外宽 | `:63-70`：文本宽 600，Margin 10 | `.mm-tip { width: 620u }` | 一致 |
| 正文 | `:90` 16 Regular | 16u，常规字重 | 一致 |
| 标题 | `:92-96` TorusAlternate 16 SemiBold，Pink0 | 16u 半粗，`--accent-subtle` | 字号一致；字体与颜色偏离，见 §3 |
| 灯泡 | `:101-105` AddIcon Lightbulb，size 16，Pink0 | `src/shell/icons.ts:90`（U+F0EB，352×512），1em = 16u | 图形一致；颜色偏离 |
| 标题与正文 | `:106-108` AddText(" ")、标题、AddParagraph(tip) | 标题行，正文另起一段 | 一致 |
| 段距 | `TextFlowContainer.cs:386`：ParagraphSpacing 默认 0.5 | 10.6u = 0.5 × 21.2u | 一致（推导） |
| 行距 | `:68` Spacing (0, 2)；SpriteText 行高 h | 21.2u = h + 2，h 取 19.2u（近似，§4） | 近似 |
| 圆角、超椭圆 | `:52` CornerRadius 10；CornerExponent 2.5 | `border-radius: 10u`；`style:corner-shape="superellipse(1.3219)"`（K = log2 2.5） | 一致；不支持时普通圆角 |
| 描边、阴影 | 无（`:47-62` 只有 Box） | 去掉了原来的 1px 边框、阴影和渐变 | 超出票面清单，见 §5.1 |
| 进出场 | `:110-118`：600、800 OutQuint、800 OutElasticHalf、1000 + 80×len、2000 | 未动；A-19 包络用例通过 | 一致 |

框架依据：`osu.Framework/Graphics/Containers/TextChunk.cs:39-46`（AddParagraph 前先结束当前行）；`TextFlowContainer.cs:64`（LineSpacing 默认 0）；`:386`（ParagraphSpacing 默认 0.5）。

brief 的说法与代码核对：「本仓标题与正文同一行内联（`MenuTipDisplay.svelte:76`）」「宽 520、另一种渐变」两条属实，没有不符的说法。

## 3. 颜色与字体（色值自选，依 SPEC §0）

| 元素 | 官方 | 本仓 | 说明 |
|---|---|---|---|
| 卡片底 | `#171A1C`（HSL 约 204°、10%、10%），alpha 0.75 | `--surface-2` = hsl(245 10% 10%)，alpha 0.75 | 明度与饱和度与官方一致，色相差约 41°。票面写「取同色相的 token」，本段按先例 `src/app.css:1390-1391`（取本仓中性阶、不抄色值）取 hue 245。要 204° 需要新增 token，见 §10.1 |
| 灯泡与标题 | Pink0 = `#ff99c7`（`OsuColour.cs:409`） | `--accent-subtle` = hsl(268 45% 88%)（`src/app.css:1205`） | 强调色自选（SPEC §0） |
| 标题字体 | TorusAlternate（`MenuTipDisplay.cs:94`） | `--font-family-base`（Poppins 等） | 仓库没有 Torus 字体资产。不在票面清单内，标题字形与官方不同，见 §10.2 |

## 4. 度量推导（近似项）

- 官方 SpriteText 行高 h 取决于 Torus 字体的度量，仓库里没有。本段取 h = 1.2 × 16u = 19.2u 作为近似。
- 行距 = h + Spacing.Y（2）= 21.2u；段距 = ParagraphSpacing（0.5）× 21.2u = 10.6u。
- 一行正文的卡高 = 10 + 21.2 + 10.6 + 21.2 + 10 = 73u（`tests/310-menu-tip-card.spec.ts:156` 验证）。
- 误差：真实 h 与 19.2u 的偏差 δ，会让行距与卡高各偏 δ（每行一次）。精确值需要 Torus 度量，仓库外不可得，所以这一项只能标为近似。

## 5. 偏离清单

1. **去掉描边（1px）与外阴影。** 超出票面「已知偏离」清单。票面规定「未写细节以官方为准」，官方卡片只有 Box（`:47-62`），所以去掉。`46d2b-shadow` 只钉文字阴影，不冲突（已通过）。
2. 卡片底取中性阶 hue 245（见 §3）。
3. 标题字体用 `--font-family-base`（见 §3）。
4. 保留票面列出的两项：`text-wrap: balance`（官方没有）、`max-width: calc(100% - 64u)`（窄视口兜底）。
5. 超椭圆写在 `style:corner-shape` 指令上，不写进 `<style>`：本仓 svelte-check 的 CSS 词表还不认 `corner-shape`，`--fail-on-warnings` 会失败。指令的效果相同，不支持的浏览器忽略它。
6. 测试断言的改动（原值 → 新值 + 理由）：
   - `tests/117-main-menu-ux.spec.ts:99,126-127`：提示条宽 520u → 620u，理由 `MenuTipDisplay.cs:63-70`（票面要求）。
   - `tests/117-main-menu-ux.spec.ts:400,416-418`（A-19）：正文从「卡片文字去掉标题与分隔符」改为「`.mm-tip-body` 的文字」。首次绿跑时，它把标题行算作一行（各行字数 [3,27]，比值 0.11 < 0.5）而失败。envelope 时长仍按正文字数（`:459`）对得上。
   - `tests/310-menu-tip-card.spec.ts:144-145`：标题行高、标题到正文距离的容差 0.5 → 1 px。首次绿跑时标题到正文量得 43，应为 42.39（1920×1080）。原因是 `offsetTop` 取整；1 px 只放过取整误差，10 px 级的真实偏差仍会报。

## 6. 红绿证据

| 用例 | 红（改动前） | 绿 |
|---|---|---|
| 117 A-01 提示条宽 620u（1920×1080、800×600） | 693 px、385 px（即旧的 520u） | 通过（远端 gate-1） |
| `tests/310-menu-tip-card.spec.ts`（12 用例） | 12/12 红：`.mm-tip-title`、`.mm-tip-body` 不存在 | 12/12 通过（远端 gate-1） |
| `src/shell/icons.test.mts` 的 lightbulb 用例（宽高、path 的 sha256、首尾） | `TypeError: Cannot read properties of undefined (reading 'width')`，用基线的 `icons.ts` 复现（`red-icons.txt`）。同一次运行另有两项失败，是临时副本缺仓库文件（ENOENT），与本改动无关 | 5/5 通过（`green-icons.txt`） |
| `src/boot/bootPrecompileTipCard.test.mts`（3 用例） | 3/3 红：用基线的 `BootPrecompile.svelte` 与 `MenuTipDisplay.svelte` 复现（`red-guard.txt`） | 3/3 通过（`green-guard.txt`） |
| 拔线：临时副本的 `.mm-tip-card` 字号 16 → 14（不动工作树） | — | 守卫报 `.mm-tip-card 的声明与正式组件不同`，1 项失败（`pullwire-guard-mutated.txt`）；原样时 3/3 |

本地 e2e 的首次绿跑是 20/22，失败的两例即 §5.6 的 A-19 与 310 容差，已修。

## 7. 检查与回归

- `npm run check`（`1971beac9`）退出 0。svelte-check 0 错误、0 警告；test:unit 9716 个，9715 通过，0 失败，1 跳过（既有的「真实谱面 801165」，默认跳过，需 `OW_NET_FIXTURES=1`）；test:tools 9/9。摘要见 `check-final-summary.txt`（完整日志约 1.5 MB，未入库）。
- 远端 GPU（NVIDIA GeForce RTX 4090 D，`PASS-NVIDIA-WEBGL`，见 `remote-gpu-probe.txt`）：
  - `c-tip310-gate-1`，9 行清单：`tests/310-menu-tip-card.spec.ts`、`117-main-menu-ux`、`05b-menu-tips`、`05b-main-menu-overlay-gating`、`46d2b-tip-wrap`、`46d2b-shadow`、`202-compositor-tracks-start`、`260-boot-precompile`、`46a-a11y.spec.ts:354`。**79 通过，0 失败**，13.1 分钟。
  - `c-tip310-gate-2`：`tests/33d-i18n.spec.ts:214`（en/ja/ko 主菜单提示）。**3 通过**。
  - 合计 82 通过，0 失败。
- 本地功能回归（工作机，`15f82c8c1`）：310、117、05b ×2、46d2b ×2 共 66 通过；46a:354 与 33d:214 子集 5 通过。本地的时序数字不作证据，时序以远端为准。
- 受影响的 spec 面：新增 `310`；改 `117`（A-01、A-19）；回归 `05b-menu-tips`、`05b-main-menu-overlay-gating`、`46d2b-tip-wrap`、`46d2b-shadow`、`46a-a11y`（装饰性：提示自身与祖先都不是 live region）、`33d-i18n`（en/ja/ko 主菜单）、`202-compositor-tracks-start`、`260-boot-precompile`（副本改动后，编译计数限额照常通过）、`icons.test.mts`、`bootPrecompileTipCard.test.mts`。

## 8. 视觉三轮与窄视口

- 第一轮（`shots/round1-*`，8 张）：1280×720 与 1920×1080，中/英，全幅加提示卡特写。卡片在底部居中；灯泡在标题行；正文另起一段；英文长句两行平衡；没有压到 logo 或按钮。
- 第二轮（`shots/round2-*`，4 张）：卡片 2× 特写。灯泡与标题同行、视觉居中对齐；正文分行正确。无需修改。
- 第三轮（`shots/round3-*`，4 张）：合并后的代码（`1971beac9`）全幅，与第一轮一致。
- 窄视口 360×640（`shots/narrow-*`，中/英各 1 张）：提示卡 y 约 598–632，logo y 287–363，互不叠压；英文两行，中文一行。
- 已知：en 1280×720 的 `real-` / `time.` 在连字符处断开。这是浏览器的默认断行，没有改；官方 SpriteText 是否在连字符处断行，没有核对。

## 9. impeccable

- `detect --json` 对 `src/screens/menu/MenuTipDisplay.svelte` 与 `src/boot/BootPrecompile.svelte`：`[]`，exit 0（`impeccable-detect.json`）。
- 正控：一个含 side-tab、overused-font、bounce-easing、gradient-text 的 Svelte 文件命中 4 类（`impeccable-positive-control.json`），说明检测器确实读 .svelte。项目 `.impeccable/` 只有 `critique/`，没有 `config.json`，没有生效的忽略规则。
- 没有加任何忽略项。

## 10. 需要裁定（只有所有者能定）

1. 卡片底的色相。现在用本仓中性阶（hue 245，与 `app.css:1390-1391` 的先例一致，这是我的推荐）。要用官方的约 204°，需要新增一个 token，属于色板决定。
2. 标题字体。仓库没有 TorusAlternate（`MenuTipDisplay.cs:94` 用的字体）。要不要引入它，涉及授权，只能所有者定；不引入则保持 Poppins。

## 11. 旁支（范围外，本段未改）

1. `src/app.css:1434-1437`：注释说官方按钮（`OsuAnimatedButton.cs:60`，`CornerExponent = 2.5f`）用超椭圆，本仓按钮却因「corner-shape 支持面太窄」而用普通圆角。本段的卡片按票面用了超椭圆（有普通圆角兜底），两处口径不一。要不要统一，另开票。
2. 票 144（`.scratch/rebuild/issues/144-loader-narrow-viewport-overlap.md:1`）讲的是过渡屏在 360×640 下的重叠，与本段无关。本段的提示卡在 360×640 不叠压（§8）。
3. 连字符断行（§8）：没有核对官方的断行规则，未改。

## 12. 证据

`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-tip310/`：`red-*`、`green-*`、`pullwire-guard-mutated.txt`、`check-final-summary.txt`、`remote-gate-*`、`remote-gpu-probe.txt`、`impeccable-*.json`、`shots/`。
