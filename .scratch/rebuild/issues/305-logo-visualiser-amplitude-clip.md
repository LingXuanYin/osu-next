# 305：logo 频谱环振幅大于 1 时被画布边裁掉

**Status:** done

**类别**：bug（观感 parity，待核实） · **区域**：主菜单 logo 频谱环
**来源**：285（c-tri，2026-11-19）范围外发现，见 `close-2026-11-14/c-tri.md` 末尾的 285 一节。

## 现象

- 285 把频谱环改成单个画布之后，`src/screens/menu/LogoVisualiser.svelte:111` 的 `EXTENT` 把画布边放在满振幅处，振幅大于 1 的条会被裁掉。改前的 SVG 不裁。
- 官方 `LogoVisualisation.cs:104-117` 把各来源的振幅相加，没有钳到 1。
- 本仓的振幅会不会超过 1 尚未核实，05b 和 267 的读数里没有出现过。

## 待定

1. 先核实本仓各振幅来源相加后的上界，以及官方实际能达到的上界。
2. 会超过 1，就放大画布边距；不会，就关掉这张票。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** bug（观感 parity）
**Summary:** 主菜单 logo 频谱环的画布要容纳振幅大于 1 的条，不在画布边被裁成平头。

**Current behavior:** `src/screens/menu/LogoVisualiser.svelte:111` 的 `EXTENT = 0.5 + BAR_RATIO` 把画布边放在满振幅的条尖处（注释 `:74` 自己写了振幅超过 1 时被裁）。`src/boot/BootPrecompile.svelte:41` 有同样一份。本仓的振幅能超过 1：引擎不钳制（`logoVisualiser.ts:154-157`），归一化口径是「满幅 bin 对齐正弦 = 1.0」（`:285`），满幅方波各 bin 约 1.273，低频的 bin 0 可到 1.4–2.0。

**官方：** 振幅是各来源相加、不钳制（`LogoVisualisation.cs:99-120`、`:149-160`）；可视器的祖先没有 `Masking`（`OsuLogo.cs:155-166`），`Masking` 只套球（`:178`），条尖画在可视器外，不裁。

**Desired behavior:**
- 画布容纳到一个命名的最大绘制振幅。起步取 1.3（覆盖 4/π）；在几首真实曲目上量 kiai 时的峰值分布，bin 0–2 常超过 1.3 才上调。
- 主菜单和启动预编副本共用同一个常数。超过该值才裁，并在注释里记为已知偏离。
- 本票范围内，Desired behavior 没有逐条写出的细节，以上面引用的官方类在 `pinned-b11b274d` 的实现为准；与官方不同的地方只限这里明写的已知偏离。

**Acceptance criteria:**
- [ ] 用探针 `__owVisualiserProbeBars` 灌入振幅等于取值上限的条：尖端像素可见。
- [ ] 弄坏：把比例改回 `0.5 + BAR_RATIO`，这条断言变红。
- [ ] 单测记录「满幅方波读数大于 1」。
- [ ] 267 的主线程成本、260 的首访上限不退步，超出预算要说明。
- [ ] 截图三轮；改过的 `.svelte` 跑 impeccable `detect --json`。
- [ ] 285、267、05b-menu-kiai-visualiser、05b-r11-blend-additive、05b-r11-d28-arms、43n-triangles、260 远端全绿。

**Out of scope:** 归一化口径、`alpha` 脉冲、振幅钳制。
**文件：** `LogoVisualiser.svelte`、`BootPrecompile.svelte`，视需要 `logoVisualiser.ts`。合并排在 304 之后（回归要跑 260）。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `17c2c21c2`。c-viz305 已合并。主菜单与启动预编两处 logo 频谱的画布边界改为球半径的 1.3 倍（`LOGO_CANVAS_EXTENT`），频谱尖端不再被裁；上限按 leader 裁定保持 1.3。新 spec 测量前先隐去侧翼闪光，并检查两张无条基线是否稳定。远端读数：先红时增量 0.0，要求不低于 20；改后连跑 3 次，增量都是 128，基线差 0。285、267、260 与相关 spec 全过。报告见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-viz305.md`。
