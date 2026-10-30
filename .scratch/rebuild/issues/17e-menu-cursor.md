# 17e：应用级菜单光标（追加票）

**阻塞于**：17c（游玩光标与系统指针的交接要先定下来）。**性质**：功能 parity、观感 parity。**起因**：DEBTS **D363**（2026-10-30 leader 审 17c 第一阶段时开）。

## 现象

- 官方在应用启动时就隐藏系统指针（`osu.Game/OsuGame.cs:369`），全站画自己的菜单光标（`osu.Game/Graphics/Cursor/MenuCursorContainer.cs`）。哪个光标显示由 `GlobalCursorDisplay.cs:60-92` 按悬停的提供者切换：
  - 游玩区提供游玩光标；
  - 叠层盖住游玩区、或者在回放里时，换成菜单光标。
- 设置「用户界面 → 通用」里有光标旋转（`CursorRotation`）与菜单光标大小（`MenuCursorSize`），见 `UserInterface/GeneralSettings.cs:25-34`；默认值在 `OsuConfigManager.cs`。
- 本仓全站用系统指针。17c 只在游玩区、正在游玩、不是回放时隐藏它，其余地方的系统指针暂代菜单光标。
- spec 没有对应故事。盘点见 `restart-2026-09/inventory/settings_full_dump.txt` 的 F-SET-016。

## 要建什么

开工时先只读出规则表（`file:line`）：
- `MenuCursorContainer.cs`：外观结构、按下与拖动、旋转跟随；
- `GlobalCursorDisplay.cs`：提供者的切换、触屏；
- 两个设置键的默认值与范围。

再定分段。

## 约束

- 素材自绘：官方的菜单光标贴图名不可抄。
- 与 17c 的交接：17c 段 D 定下的「何时隐藏系统指针」由本票换成「全站隐藏、按提供者切换」。17c 的端到端要跟着改。
