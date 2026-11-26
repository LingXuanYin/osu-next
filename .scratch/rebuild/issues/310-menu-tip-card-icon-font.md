# 310：主菜单提示卡补官方的灯泡图标，正文字号对齐 16

**Status:** done

**类别**：enhancement（观感 parity） · **区域**：主菜单提示卡
**来源**：2026-11-20，范围外发现。

## 现象

- 官方提示卡标题前有灯泡图标：`MenuTipDisplay.cs:101` `AddIcon(FontAwesome.Solid.Lightbulb…)`。本仓卡片没有，`src/shell/icons.ts` 里也没有 lightbulb。
- 官方正文字号 16（`:90`），本仓是 14 单位；没查到保留 14 的裁定。
- 官方卡片宽 600，底色 #171A1C、alpha 0.75，圆角 10（`:49-66`）。本仓宽 520，用的是另一种渐变。

## 待定

先逐项核对版式与配色常量（这些写在 C# 里，可抄），然后决定范围。图标自绘 SVG，不能用 FontAwesome 的字体文件。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** enhancement（观感 parity）
**Summary:** 主菜单提示卡照官方版式：灯泡图标、标题行下面另起一段的正文、16 字号、620u 外宽、圆角 10、半透明底。**排在 305 之后做**（都动 `src/boot/BootPrecompile.svelte`）。

**官方（`osu.Game/Screens/Menu/MenuTipDisplay.cs`）：** 底色 #171A1C、alpha 0.75，圆角 10，CornerExponent 2.5（`:47-62`）；文本宽 600、外边距 10，卡片外宽 620（`:63-70`）；正文 16 Regular（`:90`）；标题 16 SemiBold、Pink0（`:92-96`，`OsuColour.cs:409`）；顺序是灯泡图标（16、Pink0）→ 空格 → 标题「A tip for you:」→ `AddParagraph` 正文（`:101-108`）。`AddParagraph` 会先结束当前行（framework `TextChunk.cs:39-46`），所以正文在标题行下面另起一段；本仓现在是同一行内联（`MenuTipDisplay.svelte:76`）。进出场动画（`:110-118`）已做，不动。

**图标：** 照本仓做法，`src/shell/icons.ts` 加 Font Awesome Free 5.15.4 的 `lightbulb` path 数据，用 `Icon.svelte` 渲染；`THIRD-PARTY-NOTICES.md`「Bundled icon paths」一节的计数同步改。

**已知偏离：**
- 色值按 SPEC §0 的规则取同色相的 token，不抄 #171A1C（先例 `app.css:1392`），报告里列对照。
- 浏览器不支持 `corner-shape: superellipse` 时用普通圆角。
- 保留现有的 `text-wrap: balance`（官方没有）和视口窄时的 `max-width` 上限。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Acceptance criteria:**
- [ ] 卡片含灯泡；正文与标题行不同行；字号 16；外宽 620u（单位同 `--u`）。
- [ ] `tests/117-main-menu-ux.spec.ts:99,126` 的 520u 断言改成新值，写「原值 → 新值 + 理由」。
- [ ] 启动预编副本（`BootPrecompile.svelte:331-353`）与正式组件一致。
- [ ] 四种语言不溢出；05b-menu-tips 与 117 的 A-19 包络用例仍绿。
- [ ] 截图三轮（1280×720 与 1920×1080，中英文）；impeccable。
- [ ] 回归：05b-menu-tips、05b-main-menu-overlay-gating、117-main-menu-ux、202-compositor-tracks-start、`src/shell/icons.test.mts`。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `aafff3c64`。check 绿；远端 c-tip310-gate-3 82 过、gate-4 3 过。官方卡片无边框，本仓默认背景偏暗，去掉后卡内外对比 1.01，所以保留 1px 描边（已知偏离）。亮背景已验。
