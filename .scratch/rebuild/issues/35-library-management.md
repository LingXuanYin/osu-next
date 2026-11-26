# 35: 谱面库管理：软隐藏、标记已游玩、重导入替换

**What to build:** 谱面库的管理粒度：难度**软隐藏**与恢复、手动**标记已游玩 / 未游玩**、删除谱面（带二次确认）、
以及**重导入直接替换**。

**Blocked by:** 34, 29

**Status:** done

- [ ] 软隐藏与恢复可用，隐藏的难度不出现在选歌列表
- [ ] 标记已游玩 / 未游玩可用
- [ ] 删除有二次确认

---

## 追加（2026-09-13，leader 核实）：官方语义

`$OW_REF_ROOT/osu` @ `pinned-b11b274d`：

| 事实 | 出处 |
| --- | --- |
| **软隐藏会拒绝"隐藏最后一个可见难度"**：`CanHide` = 同一谱面集里未隐藏的难度数 `> 1`，否则 `Hide()` 返回 false | `osu.Game/Beatmaps/BeatmapManager.cs:228-257` |
| `Restore(难度)` 单个恢复；`RestoreAll()` 恢复全库所有隐藏难度 | 同上 `:262-290` |
| 标记已游玩 = `LastPlayed = 现在`；标记未游玩 = `LastPlayed = null`（不是独立布尔字段——它与 `lastplayed` 搜索键、"最近游玩"排序是同一个字段） | 同上 `:579-596` |
| **普通导入遇到已存在的**：先按内容哈希查到已存在项，若 `CanReuseExisting`（OnlineID 相同且各难度 OnlineID 集合相同）→ **跳过导入、原样复用**（成绩不受任何影响）；否则把已存在的标 `DeletePending` 再导入新的 | `osu.Game/Database/RealmArchiveModelImporter.cs:395-430`；`osu.Game/Beatmaps/BeatmapImporter.cs:283-292` |
| 导入时若库里已有**同 OnlineID** 的谱面集，旧的被标 `DeletePending` 并解除 OnlineID 关联 | `BeatmapImporter.cs:207-221` |
| 官方另有一条"更新谱面"流程 `ImportAsUpdate`：**内容哈希没变的难度，成绩转移到新难度上**；变了的难度留在软删除的旧集里（成绩随之留下）；保留 `DateAdded`、转移收藏夹引用 | `BeatmapImporter.cs:44-135` |

**重导入一个内容完全相同的 `.osz` 必须是无操作**，成绩不受任何影响。
