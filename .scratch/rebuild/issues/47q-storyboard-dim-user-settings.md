# 47q：故事板 dim 开局从 0 渐到 0.7，官方载入时就按用户 dim 且不渐变

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：parity：故事板的 dim 在本仓按「载入时忽略用户设置」处理，开局 800 ms 从 0 渐到 0.7；官方 UserDimContainer.IgnoreUserSettings 缺省 false，只有 ModCinema 设真，故事板载入时就在用户 dim、开局不渐变。（门禁修 36b 报，未核观感）；收尾批量开票 2026-11-13，leader roster

## 现象

本仓故事板层在加载相位按 IgnoreUserSettings = true 算 dim（取值 0），进入游玩相位后 800 ms 渐到用户 dim（缺省 0.7）。官方 DimmableStoryboard 的 IgnoreUserSettings 缺省 false，载入起就是用户 dim。报告方未核观感。

## 证据

- src/screens/background/gameplayVisual.ts:57-63（现行号仍在 gameplayVisualTargets 内）：ignoreUserSettings = input.phase === 'loading'；storyboardDim = effectiveDim({ ..., ignoreUserSettings, dimWhenIgnored: base.dimOpacity })
- src/screens/background/backgroundVisuals.ts:20-40：loading 相位 dim 取 0（注释说明为针对背景的已知偏离）
- src/screens/Gameplay.svelte:399（backgroundPhase 初值 'loading'）、:2717（切 'playing'）、:448-451（相位变化走 setProductVisual，durationMs = BACKGROUND_FADE_DURATION_MS 即 800）
- 官方：pinned-b11b274d osu.Game/Graphics/Containers/UserDimContainer.cs:32、:87-90；osu.Game/Rulesets/Mods/ModCinema.cs:46（唯一把 DimmableStoryboard.IgnoreUserSettings 设真）；osu.Game/Screens/Play/Player.cs:1129、:1301 与 PlayerLoader.cs:440/:521/:532 只改背景的 IgnoreUserSettings

## 核实（2026-11-13，集成分支当前提交）

仍存在（代码层）：故事板 dim 在 loading 相位为 0、转 playing 后 800 ms 渐变。入场层（PlayerEntryLayers）在装配期遮住故事板，肉眼是否看得见这段渐变没有核，仍是未核观感。
