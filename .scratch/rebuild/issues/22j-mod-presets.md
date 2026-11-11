# 22j：mod 预设（追加票）

**Status:** done

**阻塞于**：**22i**（预设要存每个 mod 的具体 setting 值；没有那个数据模型，预设只能存 acronym 集合，故事 184 明确要求「含每个 mod 的具体 setting 值，例如 DA 调好的具体数值」）。
**性质**：功能补漏（功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 184、185、532、533 从未开票。Q30 裁定要做（F-MODS-021）。

## 现象

- 全仓无预设代码：`src/mods/` 下没有任何预存取用；`src/screens/SongSelect.svelte` 的 Mods 浮层没有预设列。故事 532「保存、应用、删除」与 533「入口挂在 mod 选择面板上」都没有承接。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：`osu.Game/Overlays/Mods/ModPresetColumn.cs`、`ModPresetPanel.cs`、`ModPresetRow.cs`、`AddPresetButton.cs` / `AddPresetPopover.cs`、`DeleteModPresetDialog.cs`、`EditPresetPopover.cs`、`ModPresetTooltip.cs`。覆盖：预设行的版式、新建/重命名/删除各自的入口与确认、预设名与内容的展示规则、预设与「当前选中」的关系（应用是覆盖还是合并）。
2. **数据模型**：预设 = 名字 + 选中集合 + 每个 mod 的设置值。
   - 存储走 IndexedDB（与既有设置/皮肤存储同一套封装），不是内存。
   - **本票的Q30 最小形态：不做撤销、不做回收站**（故事 185 明说删除直接生效）。
3. **UI**：Mods 浮层加一列预设（照官方版式）；保存 / 应用 / 删除三个动作。
4. **入口**：挂在 Mods 浮层上（故事 533），不藏进设置页。

## 验收条件

1. 规则表逐条带出处。
2. 单测：预设的序列化往返；同一个 mod 带非默认设置值时存取逐字段相等。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 打开 Mods → 保存预设 → 清空选中 → 应用预设 → 开局）：应用后**游玩中实际消费的设置值**等于保存时的值（读真实状态，不是只读面板）。拔线（应用时不恢复设置值）必须红。
4. 删除：删掉一个预设后它不再出现在列表里，且没有撤销入口。拔线必须红。
5. 回归：43 系列选歌页 spec、`tests/22c-mod-composition.spec.ts`；`npm run check` 退出 0。
6. 视觉循环 ≥3 轮：预设列在三档视口下的比例（与 43j 同一套视角）。

## 红线 / 约束

- port 块：**42250**。
- `src/screens/SongSelect.svelte` 排在 43j 与 22i 之后串行。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `de00957e`。impl/22j a2bfc8bb（原实现方两次 API 499，收尾方在原工作树接手）；leader 在合并树上 npm run check 8134/8134。实现方：22j spec 5/5（--gpu，合并后重建）；视觉四轮（三视口：r1 行高挤、+ 钮悬停盖色 → r2 修 → r3 下伸笔画被裁 → r4 修，无再改）；impeccable detect --json 四文件 []。先红：applyPreset 不带设置值、deleteModPreset 空操作两处在单测接缝取得；端到端首轮编辑改名真红（ 代理写不进 IndexedDB → .raw）。规则表官方行号按 pinned-b11b274d 逐条改正。已知差异：应用带 DA 的预设会自动展开定制区（ModSelectOverlay.cs:380-405）、预设列不占错峰序号（:497-507），列入待开 needs-triage。
