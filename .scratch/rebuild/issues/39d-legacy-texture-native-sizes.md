# 39d：osu / taiko / mania 的旧版皮肤贴图按贴图自身显示尺寸画（追加票）

**Status:** done

**阻塞于**：39c（catch 那一侧同类问题在 39c 修复轮 5 里收口；本票复用它落地的 `SkinSource.getTextureScale?` 等接口与裁切做法）。
**性质**：parity 修复（观感层）。**起因**：39c-catch 第 4 轮复核（opus，2026-09-23）核实 DEBTS D12 时查实，
见 `.tmp/39c-catch-report.md`「核实（第 4 轮复核）」第 4 项。欠账登记 `.scratch/DEBTS.md` D12。

## 现状（核实方读码结论，开工第一步对着当前树逐条复核）

本仓三个模式把导入皮肤的贴图**一律拉成几何量算出的固定尺寸**，贴图自身的显示尺寸（原生像素 ÷ `@2x` 的 ScaleAdjust）
不参与：

| 模式 | 本仓 | 官方（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`） |
| --- | --- | --- |
| osu 命中圈 | `OsuPlayfieldRenderer.ts:357-358` body 与 overlay 都拉成圆直径 | `LegacyMainCirclePiece.cs:80-98` `Sprite` 不设 Size ⇒ 按贴图显示尺寸画，`WithMaximumSize(OBJECT_DIMENSIONS*2)` 上限 256；外层 `Size = OBJECT_DIMENSIONS`（`:54`）再乘 CS 缩放 |
| taiko 鼓点 | `TaikoPlayfieldRenderer.ts:502` 拉成直径 | `LegacyCirclePiece.cs:24-25`（基准 128、上限 160）、`:58-60`、`:104-107`（`c.Scale = DrawHeight / 128`：底色与 overlay 各按自己的尺寸相对 128 缩放） |
| mania 音符 | `ManiaPlayfieldRenderer.ts:314-315` 高度写死 `TAP_HEIGHT = 22`（`:37`） | `LegacyNotePiece.cs:63-64` 宽 = 列宽，高 = `DisplayHeight × (WidthForNoteHeightScale ?? 列宽) / DisplayWidth`（跟随贴图宽高比） |

`@2x` 本身不会显示成两倍大（尺寸是显式赋值的），但**尺寸不标准、带留白、或宽高比不同的贴图都与官方不符**——
玩家自备皮肤里这很常见（大号 hitcircle、带光晕留白的 overlay、非 1:… 比例的 mania note）。

`WithMaximumSize` 是**居中裁切、1:1 显示**（`LegacySkinExtensions.cs:112-133`），不是缩放——39c-catch 第 4 轮在这一点上栽过。

## 要建什么

1. 三个模式逐元素（命中圈 / overlay / 滑条头尾与球 / 转盘各层；taiko 鼓点与 overlay、大鼓；mania note / hold 头身尾 / key 图）
   回参照树确认官方的尺寸规则，写成表放进报告，**每行一个出处**。
2. 按表改渲染：贴图显示尺寸参与计算、上限按官方裁切、底色与 overlay 各按自己的尺寸。
3. 没有导入皮肤时的默认绘制不受影响（默认纹理是本仓自绘，尺寸规则按既有票面）。

## 验收条件

1. 🔴 每个模式至少两条端到端（真实入口导入自造 `.osk` → 游玩）：一张非标准尺寸贴图（例如 osu hitcircle 160×160、
   overlay 带 32px 透明留白；taiko overlay 比底色小；mania note 宽高比 4:1）显示尺寸等于**从官方公式独立手算**的常数
   （期望值不许调被测函数）；一张超过上限的贴图被**裁切**而不是缩放（中心区域 1:1）。
2. 每条接线各一次服务器副本拔线（改回「拉成几何尺寸」），跑整份 spec，精确红。
3. 既有 39b / 39c-mania / 39c-catch spec 保持绿。
4. 视觉验证 ≥3 轮、每轮独立目录、预测写像素数（CLAUDE.md 硬规则）。
5. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为；尺寸规则只认源码。
- 夹具全部自绘自合成；不许提交真实社区皮肤。

## 关票（2026-10-07 对账补记）

已于 **2026-10-01 关闭**，提交 `9803e6f`（按官方 `WithMaximumSize` 裁切显示尺寸而非压缩，三个 ruleset 接入；顺带修 D31）。报告 `lane-reports-2026-10-01/39d-cloud-r4.md`。当时票表未打 ✅，2026-10-07 对账补记。
