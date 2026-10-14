# 18b：taiko 命中特效、小节线与命中动画设置（追加票）

**阻塞于**：**32c**（设置项的 UI 入口；32c 是设置页抽屉，本票的「命中动画」开关要接进去）。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 47、50、52 从未开票，故事 39、45、51、504 部分交付。

## 现象

`src/modes/taiko/TaikoPlayfieldRenderer.ts` 现在有飘字（`:127` 一带的 GREAT/OK/MISS），但缺：

- **命中爆炸**（故事 47、504）：taiko 目录零处爆炸渲染。要求按「判定档位 × 是否大音符双击 × 是否 kiai」三维叠加。渲染器**零 kiai 引用**，所以 kiai 那一维完全没有。
- **小节线**（故事 45）：数据**已生成**（`src/modes/taiko/convert.ts:195-215` 的 `generateBarLines`，注释写明「归档已核实与官方一致」，输出 `TaikoBarLineDef[]`），但渲染器不画——全 src 无 `barLines` 的消费者。
- **kiai 三层视觉**（故事 50）：KiaiFlash / 判定线渐显 / kiai 爆炸，一样都没有。
- **命中动画开关**（故事 51）：渲染器有 `hitAnimations` 字段（默认 true，见 `:87-93` 的常量与 `:182-183`、`:570` 的用处），但**无设置键、无人写入**，玩家关不掉。
- **弹跳时长随倍速**（故事 52）：`TaikoHitWindows` 的 `RateAdjustedHitAnimation` 完全没有实现，也没有设置键。
- **鼓卷亮度**（故事 39）：`TaikoPlayfieldRenderer.ts:606-611` 现在用**累计命中比例**近似（`:607` 的 `ratio`，`:611` 的 `0.45 + 0.55 * ratio`），官方是**随时间衰减的敲击速率**。这是近似不是实现。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableDrumRoll.cs`：**先逐行核实衰减模型**（故事 39 的近似替换成真实现之前必须读准），含敲击速率的时间常数、亮度上下限、消光曲线。
   - `osu.Game.Rulesets.Taiko/UI/HitExplosion.cs` 与 `KiaiHitExplosion.cs`（若路径不同，用 `git ls-files | grep -i explosion` 定位）；`Skinning/Default/DefaultHitExplosion.cs`、`DefaultKiaiHitExplosion.cs`、`Skinning/Argon/ArgonHitExplosion.cs`——**判定档位的亮度差、大音符的放大**，逐个常量。
   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableBarLine.cs` 与 `Skinning/Default/DefaultBarLine.cs`、`Skinning/Argon/ArgonBarLine.cs`：小节线的绘制（大节更粗、带三角）。bar line 的**生成**算法我方已一致，本票只做绘制。
   - `osu.Game.Rulesets.Taiko` 里 `HitAnimations` 设置键的定义位置与默认值；`RateAdjustedHitAnimation` 与倍速的关系（弹跳时长怎么随速率变）。
   - kiai 三层各自的触发与时长（判定线的渐显是 `KiaiHitExplosion` 还是判定线自己的？逐行读）。
2. **实现**：全部在 `TaikoPlayfieldRenderer.ts`，小节线数据复用 `convert.ts` 已有的 `barLines`（不重新生成）。
3. **设置项**：`taikoHitAnimations`（默认开，2.10 节已裁定）与它管着的 `rateAdjustedHitAnimation`（2.10 节裁定为「随 51 联动禁用」）。UI 入口在 32c 之后。
4. **kiai 状态**：渲染器需要读 kiai 区间——05b 已提供「谱面 → kiai 区间」模块，复用，不另写一份。

## 验收条件

1. 规则表逐条带出处，含鼓卷衰减模型（这一条是本票的第一件事）。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩 taiko）：
   - 打一个 Great 与一个 Ok，读两次爆炸的亮度不同；打大音符读它比普通音符大；拔线必须红。
   - 进入 kiai 段读三层视觉出现；拔线必须红。
   - 谱面里小节的边界处读小节线真的被绘制（大节更粗带三角）；拔线必须红。
   - 关掉命中动画开关后，命中不再弹跳；拔线必须红。
   - DT 下弹跳时长按倍速改变；拔线必须红。
   - 鼓卷的亮度随时间衰减（不是累计比例）：造一个「连敲后停手」的夹具，读停手后亮度下降；拔线必须红。
3. 回归：`tests/gameplay-four-modes.spec.ts`、`tests/gameplay-rate-wiring.spec.ts`（52 的倍速面）、`tests/19e-hit-lighting.spec.ts`（若有相邻视觉面）；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：Great/Ok 的爆炸对照、kiai 三层、小节线、鼓卷亮暗两态。

## 红线 / 约束

- port 块：**42410**。
- **素材边界**：`DefaultHitExplosion` / `ArgonHitExplosion` 里的**数值常量**（在 `.cs` 里字面出现）可抄；指向 `ppy.osu.Game.Resources` 的**贴图名与着色器名**永不可抄。爆炸与小节线全部自绘/合成。
- `TaikoPlayfieldRenderer.ts` 与 39d 的 taiko 面（`tests/39d-taiko-legacy-texture-sizes.spec.ts`）可能重叠，开工前确认。
