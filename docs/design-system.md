# 设计系统：字体、表面、文字、圆角、斜切

全站视觉的统一基准。令牌的真值在 [`src/app.css`](../src/app.css)，[`design/_tokens.css`](../design/_tokens.css) 是它的同步副本（改令牌两处一起改，`src/designTokensSync.test.mts` 会核）；组件只用令牌，不各自写色值、圆角和字族（`src/designTokenUsage.test.mts`）。色值与素材的版权边界见 [`asset-rules.md`](asset-rules.md)：本页所有色值都是本站自选，已逐个核过不等于 `OsuColour.cs`、`OverlayColourProvider.cs` 里的任何 hex。

观感 parity 照结构不照像素：版式、比例、斜切、动效时序照官方；字体、色值、素材自绘。

## 字体

| 用途 | 字族 | 令牌 |
| --- | --- | --- |
| 拉丁字母与数字（唯一） | Manrope Variable（`@fontsource-variable/manrope`，OFL-1.1，字重 200–800，latin + latin-ext） | `--font-family-base`，`--font-family-display` 与 `--font-family-numeric` 同指它 |
| 中文 | Noto Sans SC Variable | 接在 `--font-family-base` 后面，按 `unicode-range` 切片 |
| 韩文 | Noto Sans KR Variable | 同上，只声明含谚文字形的切片 |

- Manrope 取代此前的 Poppins 与结算页的 Saira：一个拉丁字族，不再两套字族打架；可变字体带真实的 500 中字重（Poppins 只有静态四档，500 要落到 400），也带 `tnum`。
- 全站 `font-variant-numeric: tabular-nums`（写在 `body` 上，继承）：计分、连击、计时、表格里的数字位数变化时不左右抖。`FixedWidthText` 这类按参考字符量格宽的定宽原语仍保留，它管的是官方「一格一个字符」的格宽，不只是字形等宽。
- 字重阶梯用 `--font-weight-*`（300 / 400 / 500 / 600 / 700）。总分一类大字号用 300，标题与统计值 600，正文 400，小标签 500。行高取 `--line-height-normal`（1.5）、标题 `--line-height-tight`（1.2）。
- `font-display: block`：文字宽度参与按字宽算的位置（选歌页楔形、跑马灯、HUD），不能让首屏先用回落字体排版、字体到了再换而跳版面。Manrope 的 latin 文件约 24 KB，一个文件管全部字重。

## 表面（深石墨，冷中性）

五级表面，由底向上。颜色在 `--gray-950` … `--gray-600`，语义名是 `--surface-*`。

| 令牌 | 值 | 用在 |
| --- | --- | --- |
| `--surface-1`（`--gray-950`） | `#0d0e13` | 底幕、整屏背景 |
| `--surface-2`（`--gray-900`） | `#12141b` | 顶栏、底栏 |
| `--surface-3`（`--gray-800`） | `#161820` | 主面板 |
| `--surface-4`（`--gray-700`） | `#1e212b` | 次面板、分组底 |
| `--surface-5`（`--gray-600`） | `#272b38` | 高亮、芯片、悬停 |
| `--surface-0` | `#08090c` | 盖住整屏的浮层底（比它下面的屏幕更暗） |

没有暖色相：此前结算页主题屏的 `hue=38` 棕灰不是这套表面；#17 PR-B 起 `[data-theme='results']` 的 `--ov-hue` 换成 245（与石墨同族的冷相，`SCREEN_HUES.results` 同步），并在 `Results.svelte` 的 `main` 上把次级文字的 `--ov-light1..4` 覆盖成 `--text-*` 石墨文字阶（公式的 40% 饱和在冷相上会读成紫）。四个主题屏各自的 `--ov-*` 仍随屏幕换相，是官方 `OverlayColourProvider` 公式的落点，与这套全局外壳表面分层。

## 文字

| 令牌 | 值 | 压在 `#161820` 上 | 用在 |
| --- | --- | --- | --- |
| `--text-primary`（`--gray-50`） | `#f4f6fa` | 16.4:1 | 标题、数值、可交互文字 |
| `--text-secondary`（`--gray-300`） | `#a5acc0` | 7.8:1 | 副标题、说明 |
| `--text-muted`（`--gray-400`） | `#8a91a6` | 5.6:1 | 要读的小字、占位文字 |
| `--text-tertiary`（`--gray-500`） | `#6c7388` | 3.75:1 | 只给装饰性的辅助标注（序号、单位）与大字号，不用于要读的正文 |
| `--text-disabled` | `#4b5165` | — | 禁用控件（WCAG 对禁用控件不要求对比度） |

`#f4f6fa` / `#a5acc0` / `#6c7388` 是三档文字；`--text-muted` 是为要读的小字补的一档，因为第三档低于正文线 4.5:1。对比度按 WCAG 相对亮度手算。

分隔线与描边是半透明白，克制在 0.08–0.14：`--border-subtle` 0.08、`--border-default` 0.14；`--border-strong` 取 `--gray-500`，给要 3:1 非文字对比度的控件边。

## 圆角

| 令牌 | 值 | 用在 |
| --- | --- | --- |
| `--radius-badge` | 3px | 小徽标、芯片、星级标 |
| `--radius-xs` | 4px | 按钮、卡片 |
| `--radius-sm` | 6px | 较大的卡片、面板 |
| `--radius-md` / `--radius-lg` | 10px / 20px | 官方大容器（沿用，不扩大使用面） |

`--radius-pill`（999px）已弃用：新代码不得使用，现有消费点随结算页与选歌页的视觉重做、其余屏的边角清扫逐屏迁走。同一个元素上不混用直角头与圆角底。

## 斜切

官方 `OsuGame.SHEAR = 0.2`（`osu.Game/OsuGame.cs:113`），换算 `atan(0.2) ≈ 11.31°`。

- `--shear-factor: 0.2`（多边形计算用因子）、`--shear-angle: 11.31deg`；
- `--shear-skew: skewX(-11.31deg)`：斜切背景层 `transform: var(--shear-skew)`；
- `--shear-unskew: skewX(11.31deg)`：里面的文字层反向斜回，**文字保持直立，只斜底**。

选歌的左楔、搜索栏与右侧曲目条、结算页的各条、模组卡共用这一个角度，不各自取近似值。

### 斜切的三种做法

「文字不转，只斜底」在不同元素上有三种落地方式，选最省的那一种：

- **`clip-path: polygon()`**：宿主本身是平行四边形，不用变换，所以里面的文字与图层（封面、PanelLayers）都不受影响。选歌右列的面板与星级徽标用它：顶边内缩量 `--ss-sh` = 面板高 × `--shear-factor`（面板高见 `songSelectLayout.ts` 的 `PANEL_UNITS`，`songSelectShear.test.mts` 把两边钉在一起）。代价：`box-shadow` 与 `outline` 同被裁剪，左缘斜角处看不到。
- **`::before` + `transform: var(--shear-skew)`**：宿主与文字不变换，只斜一层底。小按钮、芯片、模组卡用它（`inset` 阴影随底一起斜，可以画斜的左色条）。
- **`skewX` + 反向 `skewX`**：只在上面两种做不到时用（文字层要反向斜回直立）。

左缘色条（4px，选中 5px）是一个同样斜度的平行四边形 `.ss-edge-bar`：难度面板取星级色，选中时换主文字色，集合面板取集内最高星级的色（明度抬到至少 0.62，免得最高档的近黑紫贴在石墨面上看不见）。

选歌右列的面板与官方 `Panel.cs` 不同：官方 V2 面板是圆角矩形（`CORNER_RADIUS = 10`），斜切是本站的视觉语言，不是官方移植；官方的折角白条、色块条、背景条带、三角纹、悬停与选中层都保留。

## 主菜单

- **logo 外圈**：球外有一条自绘的实心环（`MenuLogo.svelte` 的 `.menu-logo-rim`，几何见 `src/screens/menu/logoRim.ts`），内缘压进球里、外缘在球半径的 1.045 倍，盖住频谱条根部那一带的短条。官方的 logo 贴图比球大一圈、画在频谱环之上，推测是它盖住了这一带（贴图属 osu-resources、不在参照树里，没有核实）；本仓没有贴图，条根一带的短条裸在球边外，是一圈锯齿状灰边。ripple 圆盘因此也取贴图大小（球的 1 / 0.94），否则一拍最多放大 4% 的圆盘整条压在环底下。条的几何、死区一概不动。
- **字标**：`osu!next` 取 Manrope 可变轴最高的 800（`--font-weight-extrabold`），字号 = 球径 × 0.112（字宽约占球径一半），`line-height: 1`，投影用 `em`（随球缩放）。`BootPrecompile.svelte` 里的副本与它逐条相同（`bootPrecompileLogoFace.test.mts`）。
- **按钮**：官方的结构、宽度、悬停与时序不动，只换观感：斜切的深石墨底（`--surface-2`，悬停 `--surface-4`）、`--radius-xs` 圆角、5 个屏幕单位宽的实色色条（设置取灰、开始游玩取 `--accent`）。官方的「设置」在 logo 左、「开始游玩」在右，开始游玩的左缘整段压在 logo 底下，色条放在朝外的那条边上（设置在左缘、开始游玩在右缘）。

## 控件与确认框

- **开关与滑条**：设置抽屉、游玩前过渡屏的右栏（视觉 / 音频 / 输入）、回放设置面板用同一套平面样式，不再有官方 `Nub` 的 50 × 15 白边胶囊与悬停光晕：
  - 滑条是 4 高的细轨道加 8 × 18 的斜切指示块（`--shear-skew`，`--text-primary`），输入框自己 26 高作热区；
  - 开关是平的石墨槽（`--surface-5`、1px `--border-default`、`--radius-badge`）里一个斜切指示块，开着时槽填强调色、指示块走到右端换深色；
  - 过渡屏右栏与回放面板的强调色是 `--warning`（官方游玩前设置组的控件是黄色），设置抽屉用抽屉主题色；
  - 分组是 1px `--border-subtle`、`--radius-xs` 的石墨条。
- **确认框**（`ConfirmDialog.svelte`）：平的 `--surface-2` 框、`--radius-md`、1px `--border-default`、只用 `--shadow-lg`；不画渐变与发光。警示环收进框内（2px 淡红细边加 `--danger-surface` 平底），不探出框顶。按钮是平的斜切石墨层（`--surface-4`，悬停 `--surface-5`）加左缘 5 单位的同斜度色条：危险钮 `--danger`、确认钮 `--accent`、取消钮灰；按住确认的进度铺在斜切层里。

## 反 AI 味硬禁令

- 不用紫粉、紫蓝霓虹渐变，不用大面积外发光（`drop-shadow`、`box-shadow` 的霓虹光晕）。阴影只用 `--shadow-sm/md/lg` 的黑色柔影。
- 不做 `backdrop-filter: blur` + 细白边的半透明毛玻璃套娃卡片。
- 不给每个判定格四周画彩色全边框：用左侧 3px 实色斜切色条 + 干净的深石墨底。
- 不用装腔的全大写英文标签（如 `TELEMETRY`），用克制、地道的 osu! 术语。
- 不用 999px 大胶囊按钮（见「圆角」）。

## 改令牌的规矩

- 加令牌：`src/app.css` 与 `design/_tokens.css` 同时加，名字不多不少；组件里引用了没声明的令牌，`designTokenUsage` 会红。
- 新色值先对一遍官方 hex（`git -C ../ppy-osu-ref/osu show pinned-b11b274d:osu.Game/Graphics/OsuColour.cs`、`osu.Game/Overlays/OverlayColourProvider.cs`），不得与其中任何一个相同。
- 会被 ruleset `.tint` 的元素只能引用 `--tint-base-*`（无彩色），不引用本页这些带色相的表面与文字色。
- UI 改动走「改 → 截图 → 看图」至少三轮（[`asset-rules.md`](asset-rules.md)「视觉验证」）。
