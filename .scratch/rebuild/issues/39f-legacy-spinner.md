# 39f：osu 转盘的旧版皮肤渲染（LegacyNewStyleSpinner / LegacyOldStyleSpinner）（追加票）

**阻塞于**：39d（同一渲染器 `src/modes/osu/OsuPlayfieldRenderer.ts` 与 `src/skin/**` 在 39d 手上；复用 39d 落地的「贴图显示尺寸」helper）。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：39d 首轮实现（2026-09-26）逐元素查表时查实：本仓转盘的导入皮肤贴图
（`spinnerdisc` / `spinnerring` / `spinnerglow`）按写死比例 0.85 / 1 / 0.7 × `300*scale` 画（`OsuPlayfieldRenderer.ts:319-322` 附近，开工时对着当前树复核），
而官方旧版皮肤转盘是一整套独立实现。DEBTS D24。

## 官方怎么做（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，只读，逐行复核后再动手）

- `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacySpinner.cs`：共用基类——`SPRITE_SCALE = 0.625f`（:21）、`SPINNER_TOP_OFFSET = 45f - 16f`（:28）、`SPINNER_Y_CENTRE = SPINNER_TOP_OFFSET + 219f`（:30）、spin / clear 文字精灵的位置与缩放（:70-95 起）、
  相关的淡入淡出与命中后动画。
- `LegacyNewStyleSpinner.cs`：`spinner-glow` / `spinner-bottom` / `spinner-top` / `spinner-middle` / `spinner-middle2` 各层、`scaleContainer`、进度驱动的缩放与颜色。
- `LegacyOldStyleSpinner.cs`：`spinner-background` / `spinner-circle` / `spinner-metre`（按进度裁切的计量条）/ `spinner-approachcircle`。
- 新旧两套的**选择条件**（皮肤里有哪张贴图时用哪套）在 skin transformer 里（`OsuLegacySkinTransformer.cs`），以源码为准。

## 要建什么

1. 回参照树逐层列表：每张贴图的尺寸规则（显示尺寸 × SPRITE_SCALE × 容器缩放）、位置（SPINNER_Y_CENTRE 等在本仓坐标系里的换算）、动画（旋转、进度缩放、metre 裁切、淡入淡出），**每行一个出处**。
2. 按表实现新旧两套与选择条件；没有导入皮肤时的默认转盘不受影响。
3. 与本仓转盘判定 / 进度（spinner 的旋转量、RPM、完成度）接线，动画读同一份状态。

## 验收条件

1. 🔴 端到端（真实入口导入自造 `.osk` → 游玩到转盘）：新式与旧式各一套自造皮肤，关键层的屏幕尺寸与位置等于**从官方公式独立手算**的常数；旧式 metre 随进度裁切（两个进度点像素断言）。每处接线拔线整份精确红。
2. 默认皮肤转盘不变（截图对比既有观感 + 既有 spec 绿）。
3. 视觉验证 ≥3 轮、独立目录、预测先于 PNG；对照官方观感（结构，不照像素）。
4. `npm run check` 退出 0；回归面：全部 `tests/39*.spec.ts` 与 osu gameplay spec。

## 红线

- 常量只认源码；夹具自绘自合成，不许提交真实社区皮肤；`src/skin/default/` 不许出现二进制。
