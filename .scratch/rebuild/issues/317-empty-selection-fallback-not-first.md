# 317：刷新后空选补位不落在首项（随机源钉成 0 时仍选中第 13 个集合）

**Status:** wontfix

**类别**：bug（待核） · **区域**：选歌页选中回落
**来源**：315（c-fav315，2026-11-20）范围外发现，见 `close-2026-11-14/c-fav315.md`。

## 现象

- 315 的诊断现场：`__ow35cRandom` 钉成 0，刷新页面后没有可恢复的选中，走空选补位；选中项落在 16 个集合里的第 13 个，不是首项。
- 相关代码在 `src/screens/SongSelect.svelte:1762-1795` 一带。官方空选补位的依据还没核（推断，不是结论）。

## 待定

先核官方 `SongSelect` 在无可恢复选中时的回落规则，再判断这是缺陷还是按官方随机。

## Comments

- 2026-11-22 leader 分诊：不是缺陷。那次选中没走空选补位：经主菜单刷新时，主菜单用 `Math.random` 起播并入队（`src/screens/menu/MainMenu.svelte:525`），`__ow35cRandom` 只钉选歌页自己的随机源；进选歌页时点唱机已有曲目，选中跟着点唱机走（`SongSelect.svelte:1710-1735`），`runEmptySelectionFallback` 因已有选中直接返回。与官方一致：`MainMenu.cs:392` → `MusicController.cs:145-160`；`SongSelect.cs:600-615` 只在 `Beatmap.IsDefault` 时随机。用例的痛点 315 已经修掉。
