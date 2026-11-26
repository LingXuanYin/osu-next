# 2026-09-13 全仓漏接审计（只读，opus）

**不是票。** 这是一次审计的原始结论，供 leader 切追加票用；票面以 `issues/` 为准。

**起因**：同一天连续查出 28 号票 `SamplePlayer` 零调用点（游戏里没有打击音）、osu 被动掉血从未生效。
leader 用两个粗糙脚本（未引用导出 / 无人 import 的生产文件）扫出线索，opus 审计方从 `src/main.ts` → `App.svelte` → 各屏幕逐条顺调用链核实。

**结构性结论（审计方原话要点）**：每一处漏接都是同一个形状——模块头注释写着"接线代码见最终报告 / 交给 leader 接"，
票凭模块单测勾了完成，报告里的接线从未被应用；而这些功能**没有任何一条从真实入口出发的端到端**，所以一直是绿的。
两个跨多条的根因：① `ModeRuleset.loadBeatmap(beatmap)` 从不接收 mods；② 全应用没有"当前皮肤"状态。

以下审计时 26b+28b 与 29/38 修复轮仍在写对应目录，结论需在它们提交后复核。

---

## U1 src/scoring/modScoreMultiplier.ts (Osu/Taiko/Catch/ManiaScoreMultiplierCalculator) -> ScoreProcessor.setScoreMultiplier()
- **ticket**: 22 (wiring) / 24 (golden) / 11 (tables)
- **acceptanceQuote**: 22 body: "玩家能在开局前勾选 mod，mod 真实改变玩法与分数" + "**分数倍率**已在 11 号票用官方 210+ 条 golden 验过，本票只负责接线"; 24: "- [ ] 分数倍率与 11 号票的 golden 一致"
- **playerVisibleEffect**: No mod ever changes the score. setScoreMultiplier has zero callers, so scoreProcessor.ts:262 always multiplies by 1. A DT/HR/HD run gets exactly the nomod score, EZ/HT/NC get no penalty, and AP gets no x0.1. The wrong number reaches the HUD score, the Results page and the saved local leaderboard record, so leaderboard order is wrong too.
- **wireInto**: In each src/modes/*Ruleset.ts loadBeatmap (or a new ModeRuleset method such as setMods(mods, rawDifficulty)), build the matching calculator and call this.scoreProcessor.setScoreMultiplier(calc.calculateFor(mods)). The ModeRuleset interface (src/modes/types.ts) has no score-processor accessor and loadBeatmap takes no mods, so an interface addition is needed. Gameplay.svelte armRulesetForRun() must pass effectiveMods plus the RAW beatmap.difficulty (the official context is difficultyWithoutMods), not playedBeatmap.difficulty.
- **officialSource**: osu.Game/Rulesets/Scoring/ScoreProcessor.cs:181 (scoreMultiplier=1), :401 (TotalScore = Round(TotalScoreWithoutMods * scoreMultiplier)), :418-424 (updateScoreMultiplier -> Ruleset.CreateScoreMultiplierCalculator(new ScoreMultiplierContext(BeatmapInfo.Difficulty)).CalculateFor(Mods)); osu.Game/Rulesets/Ruleset.cs:216
- **inFlightCaveat**: src/scoring/ and src/modes/*Ruleset.ts belong to the 26b+28b fix round (in progress); judge by the post-commit state. This item is NOT one of the three issues they already know about.
- **evidence**: rg setScoreMultiplier: only the definition at src/scoring/scoreProcessor.ts:77 and a comment in scoreMultiplier.ts:16. The file-level orphan scan confirms nothing imports modScoreMultiplier.ts. No production code constructs any *ScoreMultiplierCalculator. Gameplay.svelte never passes mods to the ruleset (loadBeatmap(playedBeatmap) only).

## U2 src/storyboard/index.ts (loadStoryboard, StoryboardView, StoryboardSamplePlayer/collectStoryboardSamples, isPassingHealth, shouldDelayResultsForStoryboard)
- **ticket**: 36 (marked done in the ledger)
- **acceptanceQuote**: "- [ ] 故事板可播放，seek 到任意时刻后画面正确" / "- [ ] 故事板音频、Fail/Pass 图层、尾声延迟均生效"
- **playerVisibleEffect**: Storyboards never appear. Importing a mapset with a storyboard (.osb or inline [Events]) shows only the static background or video in gameplay. No storyboard sprites, no storyboard audio samples, no Fail/Pass layer switch, and no delay before Results for the outro. The whole ticket is unreachable from the game.
- **wireInto**: src/screens/Gameplay.svelte: add a storyboard prop (or osuText/osbText plus an archive asset resolver) and mount <StoryboardView storyboard trackTimeMs passing={isPassingHealth(scoreState.health)} resolveAsset> between BackgroundLayer and .stage. Start StoryboardSamplePlayer on audioManager.effectGain. On the 'complete' transition, gate on shouldDelayResultsForStoryboard. The data has to come from src/screens/SongSelect.svelte start(), which holds the archive (.osu/.osb text + image bytes), through App.svelte PlayContext.
- **officialSource**: osu.Game/Screens/Play/Player.cs:172, :445 (DimmableStoryboard = new DimmableStoryboard(GameplayState.Storyboard, Mods)), :412 (HasStoryboardEnded -> checkScoreCompleted), :483, :514; osu.Game/Screens/Play/DimmableStoryboard.cs:110-113
- **inFlightCaveat**: Gameplay.svelte belongs to 26b+28b, and App.svelte/SongSelect.svelte belong to the 29/38 fix round; judge by the post-commit state.
- **evidence**: rg 'storyboard/' outside src/storyboard hits only a comment at src/beatmap/parser.ts:473. Gameplay.svelte imports (lines 22-64) contain no storyboard module. No tests/*.spec.ts mentions storyboard. The header of index.ts says wiring is for Gameplay.svelte and '接线代码见最终报告', and it was never applied. The only live output is the hasStoryboard flag (src/beatmap/osz.ts:202).

## U3 src/skin/import/ComposedSkin.ts + LegacySkinLayer.ts + beatmapSkinLayer.ts (exported via src/skin/import/index.ts; missed by the orphan scan because index.ts re-exports them)
- **ticket**: 39 (marked done in the ledger)
- **acceptanceQuote**: "- [ ] 导入 `.osk` 后纹理与音效逐元素生效，未配置的元素回落到默认外观" / "- [ ] 谱面自带素材能覆盖玩家皮肤，三个开关可用"
- **playerVisibleEffect**: Importing a .osk in Settings only parses it and shows a toast that literally says "已解析皮肤「X」——应用到游玩画面需要额外的接线". Gameplay textures, combo colours and hitsounds stay on the built-in default. Beatmap-provided skin elements never override anything. The three beatmap-skin switches do not exist in the UI.
- **wireInto**: Create a single app-wide ComposedSkin instance (with defaultSkin as the fallback) and have src/settings/SettingsScreen.svelte handleSkinFileChange call its player-skin setter with result.skin. Point the four src/modes/*/skinTextureBridge.ts files (they call defaultSkin.getTextureUrl), OsuPlayfieldRenderer.ts:139/175/205/300 (defaultSkin.getComboColour) and SamplePlayer (deps.skin ?? defaultSkin, SamplePlayer.ts:134) at that instance. Set the beatmap layer via buildBeatmapSkinLayer from the archive in SongSelect start() -> Gameplay.
- **officialSource**: osu.Game/Skinning/SkinManager.cs:54-56, :120-122 (CurrentSkinInfo -> CurrentSkin); osu.Game/Skinning/BeatmapSkinProvidingContainer.cs:13-19 (BeatmapSkins/BeatmapColours/BeatmapHitsounds default true)
- **inFlightCaveat**: SettingsScreen.svelte belongs to the 29/38 fix round and src/audio/ to 28b (their hitsound wiring should take the composed skin, not defaultSkin); judge by the post-commit state.
- **evidence**: rg 'new ComposedSkin|setPlayerSkin|composedSkin' in production code: 0 hits. rg defaultSkin: all renderers and SamplePlayer read the defaultSkin singleton directly. SettingsScreen.svelte:14-18 comment: '不实现"把导入的皮肤接进渲染管线"……是 39 号票的范围'. :66 pushInfo admits it is not applied. Only tests/shell-toolbar-jukebox.spec.ts touches .osk, and only the failure toast.

## U4 src/mods/mutedVolume.ts (computeMutedVolumes, normalizeMutedSettings, MUTED_TRANSITION_*)
- **ticket**: 24
- **acceptanceQuote**: "- [ ] 五个 mod 各自生效，且只在官方覆盖的模式里出现在面板上" (and 22: "面板里禁止出现可勾选却完全无效的 mod")
- **playerVisibleEffect**: Muted (MU) can be ticked in the mod panel for all four modes (challengeModsForRuleset), but the music volume never changes with combo, hitsounds are never dimmed, and there is no metronome. It is a selectable mod with no effect, which ticket 22 explicitly forbids.
- **wireInto**: src/screens/Gameplay.svelte loop(): after scoreState = ruleset.getScoreState(), when effectiveMods includes 'MU', ease computeMutedVolumes(scoreState.combo, normalizeMutedSettings({})) over 500ms OutQuint onto the track gain (a GainNode between failHighpass and musicGain, or clock output) and onto the effect bus when affectsHitSounds. The metronome half (enableMetronome default true) has no existing component (rg metronome: 0 hits) and needs a new one.
- **officialSource**: osu.Game/Rulesets/Mods/ModMuted.cs:61-63 (ApplyToTrack AddAdjustment Volume), :66-79 (MetronomeBeat + drawableRuleset.Audio adjustment), :82-93 (ApplyToScoreProcessor combo -> TransformBindableTo 500 OutQuint)
- **inFlightCaveat**: Gameplay.svelte, src/mods/ and src/audio/ belong to 26b+28b; judge by the post-commit state.
- **evidence**: rg "'MU'" in production code: only src/mods/challengeCatalogue.ts:39 (catalogue entry). Gameplay.svelte only checks mods for WU/WD/AS/AC (lines 414-420, 482). The orphan scan confirms nothing imports mutedVolume.ts. No e2e mentions 'MU'.

## U5 src/mods/autopilotCursor.ts (createAutopilotCursorState, advanceAutopilotFrame)
- **ticket**: 24
- **acceptanceQuote**: "- [ ] 五个 mod 各自生效，且只在官方覆盖的模式里出现在面板上"
- **playerVisibleEffect**: Autopilot (AP) can be ticked for osu!, but the cursor never moves by itself and the player can still move it. It is a no-op mod (and it also misses its x0.1 score multiplier, see the multiplier item).
- **wireInto**: src/screens/Gameplay.svelte armRulesetForRun(): when 'AP' is in effectiveMods and the mode is osu, generate frames with generateAutoplayFrames('osu', ruleset) (already imported) and keep an AutopilotCursorState. In loop(), call advanceAutopilotFrame(state, frames, nowMs) and feed the position as an osu 'move' input, and suppress user pointer-move to cursor (official AllowUserCursorMovement=false) while clicks still come from the player. The module header's excuse ('等 25 号票生成器') is stale: the generator exists.
- **officialSource**: osu.Game.Rulesets.Osu/Mods/OsuModAutopilot.cs:43 (Update(Playfield) frame proximity), :61-65 (ApplyToDrawableRuleset -> inputManager.AllowUserCursorMovement = false)
- **inFlightCaveat**: Gameplay.svelte and src/replay/ belong to 26b+28b; judge by the post-commit state.
- **evidence**: rg "'AP'" in production code: challengeCatalogue.ts:36 and modScoreMultiplier.ts:148 only. The orphan scan confirms nothing imports autopilotCursor.ts. Gameplay.svelte has no AP branch.

## U6 src/mods/inputBlockingGate.ts (createAlternateGate, createSingleTapGate, buildNonGameplayPeriods)
- **ticket**: 24
- **acceptanceQuote**: "- [ ] 五个 mod 各自生效，且只在官方覆盖的模式里出现在面板上"
- **playerVisibleEffect**: Alternate (AL) and Single Tap (SG) can be ticked for osu! and are even mutually exclusive in the panel, but pressing the same key twice (AL) or alternating keys (SG) is never blocked. Both mods do nothing.
- **wireInto**: src/screens/Gameplay.svelte attachInputsForCurrentRun(): the InputCapture onAction callback already reports 'leftButton'/'rightButton' (InputCapture.ts:219-227, keybinds.ts:120-135). Map those to 'primary'/'secondary' and gate ruleset.applyInput with gate.checkAction before forwarding. Call gate.update(nowMs) each frame and reset it on seek. The module header's claim that there is no key identity is stale since 25b, although InputCapture currently calls onPress before or independently of onAction, so the gate has to be applied where both are known (inside attachInputCapture or a small wrapper).
- **officialSource**: osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:43 (ApplyToDrawableRuleset nonGameplayPeriods), :65 (Update reset), :76 (checkCorrectAction), :102-113 (InputInterceptor blocks); OsuModAlternate.cs:21; OsuModSingleTap.cs:21
- **inFlightCaveat**: Gameplay.svelte and src/engine/InputCapture.ts (in the modified set) belong to the 26b/25c rounds; judge by the post-commit state.
- **evidence**: createAlternateGate/createSingleTapGate appear only in their own file (grep -w count 1). rg "'AL'|'SG'" in production code: only challengeCatalogue.ts:37-38,61. No tests/*.spec.ts mentions them.

## U7 src/mods/taikoSingleTapGate.ts (buildTaikoNonGameplayPeriods, createTaikoSingleTapGate)
- **ticket**: 24
- **acceptanceQuote**: "- [ ] 五个 mod 各自生效，且只在官方覆盖的模式里出现在面板上"
- **playerVisibleEffect**: Single Tap (SG) is offered for taiko, but nothing stops the player from alternating don/kat keys. It has no effect.
- **wireInto**: src/modes/registry.ts attachModeSpecificInput (taiko branch) or src/modes/taiko input: when the mods include 'SG', wrap applyInput with createTaikoSingleTapGate(buildTaikoNonGameplayPeriods(starts, breaks, okWindow)).checkAction(action, t, nextUnjudgedIsStrongNonDrumRoll). Call update(nowMs) per frame from Gameplay loop(). Mods must be passed into the input attach call, which does not take them today.
- **officialSource**: osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs:53 (ApplyToDrawableRuleset), :76 (Update), :84 (checkCorrectAction), :112-123 (InputInterceptor)
- **inFlightCaveat**: src/modes/ and Gameplay.svelte belong to 26b+28b; judge by the post-commit state.
- **evidence**: The orphan scan confirms nothing imports taikoSingleTapGate.ts, and both exports appear only in their own file. taiko coverage for SG: challengeCatalogue.ts RULESET_COVERAGE SG: ['osu','taiko'].

## U8 src/mods/applyModsToBeatmap.ts maniaHitWindowDifficultyMultiplierForMods (not on the leader's list)
- **ticket**: 22
- **acceptanceQuote**: "- [ ] 勾选 HR/EZ 后谱面属性变化，且难度与判定窗随之变化"
- **playerVisibleEffect**: On mania, HR/EZ only change HP. Judgement windows stay the nomod width, so HR is not tighter and EZ is not more lenient. Song select still displays an adjusted OD for them (songSelectMods applyManiaOd), so the shown difficulty disagrees with what is actually judged.
- **wireInto**: src/modes/mania/hitWindows.ts windowFor/odToManiaHitWindows: replace the literal '* 1' with '* (speedMultiplier / difficultyMultiplier)', where difficultyMultiplier = maniaHitWindowDifficultyMultiplierForMods(mods). ManiaRuleset.loadBeatmap needs the mods (not passed today). The hitWindows.ts header comment that difficultyMultiplier is 'classic-only' contradicts the official modern branch.
- **officialSource**: osu.Game.Rulesets.Mania/Mods/ManiaModHardRock.cs:15,22 (HIT_WINDOW_DIFFICULTY_MULTIPLIER=1.4 set on HitWindows); ManiaModEasy.cs:16,23; osu.Game.Rulesets.Mania/Scoring/ManiaHitWindows.cs:58 (totalMultiplier = speedMultiplier / difficultyMultiplier), :154-159 (modern non-classic branch multiplies by totalMultiplier)
- **inFlightCaveat**: src/modes/mania/ManiaRuleset.ts and src/mods/ belong to 26b+28b; hitWindows.ts itself is not in their modified set. Judge by the post-commit state.
- **evidence**: Only its own file references the function (applyModsToBeatmap.ts:24 comment says '交给 leader 接进 src/modes/mania/hitWindows.ts'). hitWindows.ts:36 is 'Math.floor(difficultyRange(...) * 1) + 0.5'. applyModsToBeatmap.ts:81-82 bakes only HP for mania.

## U9 src/mods/catchHardRockOffset.ts + src/modes/catch/convert.ts option hardRockOffsets (not on the leader's list)
- **ticket**: 22
- **acceptanceQuote**: 22 body: "本票要把这批夹具接进来做位置回归，否则 HR 在 catch 上的位置扰动是「实现了但没有任何数字证明它对」" + "- [ ] 勾选 HR/EZ 后谱面属性变化"
- **playerVisibleEffect**: On catch with HR, fruit x positions are never offset (no HR jitter), and every downstream banana/droplet RNG stream stays in nomod order. Only CS/AR/OD/HP change. HR catch plays like an HR-scaled nomod map, and its layout disagrees with the fixtures the offset code was verified against.
- **wireInto**: src/modes/catch/CatchRuleset.ts loadBeatmap:106 should call convertBeatmapToCatchObjects(beatmap, { hardRockOffsets: mods.includes('HR') }). loadBeatmap receives no mods today, so the ModeRuleset interface or registry construction must carry effectiveMods from Gameplay.svelte.
- **officialSource**: osu.Game.Rulesets.Catch/Mods/CatchModHardRock.cs:13-16 (ApplyToBeatmapProcessor -> catchProcessor.HardRockOffsets = true); osu.Game.Rulesets.Catch/Beatmaps/CatchBeatmapProcessor.cs:18, :45, :62, :76
- **inFlightCaveat**: CatchRuleset.ts belongs to 26b (modified, but the convert call is unchanged); judge by the post-commit state.
- **evidence**: rg hardRockOffsets: only convert.ts:360,367,388 (the option definition), no caller passes it. CatchRuleset.ts:106 calls convertBeatmapToCatchObjects(beatmap) with no options. The working-tree diff of CatchRuleset.ts does not touch that call. applyModsToBeatmap.ts:143 reflects only for osu. catchHardRockOffset.ts:2 says '尚未接进真实转换链'.

## U10 src/settings/KeyCounter.svelte
- **ticket**: 32
- **acceptanceQuote**: "- [ ] 按键计数器可用"
- **playerVisibleEffect**: Settings has a 'key counter' checkbox (SettingsScreen.svelte:96), but turning it on shows nothing in gameplay. The component is mounted nowhere, even though Gameplay feeds KeyCounterStore on every press.
- **wireInto**: src/screens/Gameplay.svelte template inside .hud: <KeyCounter store={keyCounterStore} actionIds={...per-mode action ids}/>. The store already exists at Gameplay.svelte:152. The comment at Gameplay.svelte:149-151 hands this to '工具栏，38 号票范围', but ticket 38's text has no key counter and the official component lives in the gameplay HUD, not the toolbar.
- **officialSource**: osu.Game/Skinning/ArgonSkin.cs:278 (new ArgonKeyCounterDisplay() in the HUD layout), :164; osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:43
- **inFlightCaveat**: Gameplay.svelte belongs to 26b+28b and SettingsScreen.svelte to 29/38; judge by the post-commit state.
- **evidence**: The orphan scan confirms no production .svelte imports KeyCounter.svelte. No tests/*.spec.ts mentions key-counter. The SettingsScreen toggle writes SETTINGS_SCHEMA.keyCounterEnabled, which only KeyCounter.svelte reads.

## U11 src/settings/FpsMeter.svelte (+ FpsCounter.markRender)
- **ticket**: 32
- **acceptanceQuote**: "- [ ] FPS 表默认关闭、可开启、位于 DOM 层，渲染宿主下仍只有一个画布"
- **playerVisibleEffect**: Settings has an FPS meter checkbox (SettingsScreen.svelte:92), but enabling it shows nothing anywhere. Ticket 32 calls this the only way to take on-GPU-device measurements, so the real-device FPS check is impossible.
- **wireInto**: src/App.svelte: mount <FpsMeter counter={sharedFpsCounter}/> once at shell level, outside any canvas host (official mounts it game-wide). Export a shared FpsCounter and call counter.markRender(performance.now()) in src/screens/Gameplay.svelte loop() right after pixiApp.render().
- **officialSource**: osu.Game/OsuGame.cs:210 (private FPSCounter fpsCounter), :1161 (loadComponentSingleFile(fpsCounter = new FPSCounter ...))
- **inFlightCaveat**: App.svelte belongs to 29/38 and Gameplay.svelte to 26b+28b; judge by the post-commit state.
- **evidence**: The orphan scan confirms nothing imports FpsMeter.svelte. rg markRender in production code: only fpsCounter.ts itself. No e2e mentions fps-meter.

## U12 src/difficulty/workerClient.ts (calculateDifficulty; worker.ts never spawned)
- **ticket**: 12 / 34
- **acceptanceQuote**: 12 body: "**在 worker 里算**，主线程只发请求" + "- [ ] worker 去重/缓存策略已定并有测试"; 34: "- [ ] 大库（数百张图）下滚动流畅、不阻塞主线程"
- **playerVisibleEffect**: Star ratings are computed synchronously on the main thread during reconcileLibrary and every .osz import. The calculators default to NEVER_YIELD_GATE, so importing or reconciling many difficulties freezes the page (no input, no animation) for the whole calculation. The worker path, its dedup cache and the real chunk gate are all bypassed.
- **wireInto**: src/screens/SongSelect.svelte:111-118 calculateStarRating: replace getDifficultyCalculator(beatmap.general.mode).calculate(beatmap) with calculateDifficulty(beatmap, beatmap.general.mode) from '../difficulty/workerClient.ts'.
- **officialSource**: 无官方出处（浏览器架构裁定，见 12 号票正文与 src/difficulty/chunkYield.ts:10-14 注释）
- **inFlightCaveat**: SongSelect.svelte belongs to the 29/38 fix round; judge by the post-commit state.
- **evidence**: SongSelect.svelte:38 imports getDifficultyCalculator from registry.ts, and :113 calls it. registry.ts calculate -> calculateOsuDifficulty(beatmap, mods) with default gate NEVER_YIELD_GATE (osu/calculator.ts:72-78). The orphan scan confirms nothing imports workerClient.ts, and the only `new Worker(...worker.ts)` is at workerClient.ts:65.

## U13 src/settings/schema.ts audio-bus keys (volumeMaster/volumeMusic/volumeEffect/volumeInactive/gameplayScrollLocksVolume) + TRACKED_SETTING_KEYS (OSD toast whitelist; osd.ts named in schema.ts:17 does not exist)
- **ticket**: 32
- **acceptanceQuote**: 32 body: "**音量与音色随场景变化五件全做**，含设置变更时的屏幕提示" (acceptance: "- [ ] 设置改动即时生效并持久化")
- **playerVisibleEffect**: There is no volume control anywhere: no master/music/effect sliders, no fade when the window loses focus, and no on-screen toast when a tracked setting (e.g. the FPS meter toggle) changes. The setting keys exist in the schema, but nothing reads them and no UI writes them.
- **wireInto**: src/settings/SettingsScreen.svelte: add sliders writing SETTINGS_SCHEMA.volume*. In src/audio/AudioManager.ts, subscribeSetting(volume*) -> setVolumes() (setVolumes at AudioManager.ts:129 has no callers). Add an inactive-window fade on blur/visibilitychange using volumeInactive. Subscribe to TRACKED_SETTING_KEYS in src/shell/notifications.ts (or a new osd module) and push a toast.
- **officialSource**: osu.Game/OsuGame.cs:457 (Audio.AddAdjustment Volume inactiveVolumeFade), :1195 (VolumeOverlay), :1197 (OnScreenDisplay); osu.Game/Configuration/OsuConfigManager.cs:103 (VolumeInactive 0.25), :254 (CreateTrackedSettings); osu.Game/Overlays/OSD/TrackedSettingToast.cs
- **inFlightCaveat**: SettingsScreen.svelte and src/shell/ belong to 29/38, and src/audio/ to 28b; judge by the post-commit state. Ticket 32's checkbox list does not name volume explicitly (the body does), so the leader should decide whether this counts against 32 or becomes a new ticket.
- **evidence**: rg SETTINGS_SCHEMA.volumeMaster/volumeMusic/volumeEffect/volumeInactive/gameplayScrollLocksVolume in production code: 0 files. rg setVolumes callers: 0. rg TRACKED_SETTING_KEYS: only its definition at schema.ts:86. The SettingsScreen.svelte:2-5 header puts '音量总线滑块、失焦淡出、设置变更 OSD' out of scope ('已在最终报告里列成扩展点'). mouseButtonsEnabledInGameplay and hudVisibilityMode also have 0 consumers and no UI.

## U14 src/skin/ini/legacyManiaSkinDecoder.ts (parseManiaSkinIni)
- **ticket**: 39 (depth) / spec stories 137, 301 (F-SKIN-018)
- **acceptanceQuote**: 39 body: "**做满到最深一档**" + "回落只作用于纹理 / 音效 / 配置三类"; spec 301: "我想要皮肤能重新摆放列宽、列间距、命中线位置、计分/连击显示位置、整体上下方向这些版式"
- **playerVisibleEffect**: A mania skin's [Mania] section (ColumnWidth, ColumnSpacing, HitPosition, ScorePosition, per-column colours) is never read, so an imported mania skin cannot change the stage layout. This is on top of the fact that no imported skin is applied at all (see the ticket 39 item).
- **wireInto**: src/skin/import/loadOsk.ts:52: also run parseManiaSkinIni(iniText) and attach the configs to the LegacySkinLayer config lookup. src/modes/mania/ManiaPlayfieldRenderer.ts / columns.ts layout should query the composed skin for the exact Keys match and fall back to the default layout.
- **officialSource**: osu.Game/Skinning/LegacySkin.cs:72 (new LegacyManiaSkinDecoder().Decode(reader) in ParseConfigurationStream); osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:30-35 (LegacyManiaSkinConfigurationLookups)
- **inFlightCaveat**: No explicit checkbox in 39 names [Mania] layout, and ticket 15 is parse-only. This depends on the ticket 39 composition item being wired first. src/modes/mania/ManiaPlayfieldRenderer.ts is in the 26b modified set.
- **evidence**: The orphan scan confirms nothing imports legacyManiaSkinDecoder.ts. loadOsk.ts imports only parseSkinIni. ManiaPlayfieldRenderer.ts uses only getSkinTexture names, with no config lookups.

## implementedElsewhere
- src/replay/codec.ts (encodeReplay/decodeReplay): no user-visible caller because .osr interop is excluded (ticket 25). Local replays are persisted by src/scores/scoreStore.ts:54 via IndexedDB structured clone, which keeps NaN/Infinity, so the codec's finite-number guard is not needed on the real path. Ticket 25's round-trip acceptance is met at module level only. Keep it as the internal format or delete it; nothing player-facing depends on it.
- src/screens/songSelectFavorites.ts isFavorite: SongSelect uses loadFavoriteKeys + favoriteKey set membership (SongSelect.svelte:155-165), with identical behaviour. The per-key async isFavorite is dead and can be deleted.
- src/modes/mania/input.ts stageKeyLayoutSlots / buildBindings path: the dual-stage default keys moved to src/settings/keybinds.ts:244 maniaDualStageDefaults (used at :272). The file header (input.ts:20,49) says it is kept as a standalone documented algorithm.
- src/mods/catchHardRockOffset.ts INITIAL_HARD_ROCK_OFFSET_STATE: convert.ts:372 inlines the same literal { lastPosition: null, lastStartTime: 0 } (the offset path itself is unwired, see the unwired list).
- src/design/overlayColourProvider.ts: its 25 slot values are precomputed into src/app.css / design/_tokens.css --ov-* tokens (app.css:390-394, 523). The TS function is the oracle in overlayColourProvider.test.mts. No test compares CSS values against deriveOverlayColours (designTokensSync.test.mts only compares the two CSS files), so the tokens can drift silently. Harmless at runtime.
- src/modes/catch/geometry.ts catcherScale: CatchPlayfieldRenderer derives plate width from ruleset.catchWidthHalfForRender / ALLOWED_CATCH_RANGE (CatchPlayfieldRenderer.ts:201), which already includes the CS scale.
## harmless
- src/skin/svg/colourAudit.ts (auditAchromatic/assertAchromatic): used only by src/skin/svg/catalogue.test.mts as an automated check; no runtime role.
- src/storage/library.ts createLibraryStore: builds the exported `library` singleton in its own file (library.ts:53).
- src/screens/gameplayFailSequence.ts buildLowpassCutoffCurve / FAIL_FILTER_CUTOFF_HZ / FAIL_VOLUME_MULTIPLIER / outCubic: used inside startFailAudioSequence (lines 85-89), which Gameplay.svelte calls.
- src/screens/resultsHeatmap.ts findRelativeHitPosition / heatmapCellForRelativePosition: used internally (line 94) by the heatmap builder that Results consumes.
- src/screens/resultsHistogram.ts computeBinSizeMs / HISTOGRAM_*: internal (line 58).
- src/scoring/unstableRate.ts calculateUnstableRate / unstableRateValue: internal to computeUnstableRate, which Results.svelte:86 renders.
- src/modes/mania/scrollAlgorithm.ts buildMultiplierControlPoints / mostCommonBeatLength: internal (line 139).
- src/difficulty/osu/calculator.ts calculateOsuDifficultyTimed: ticket 12's per-timestamp golden test only.
- src/mods/timeRamp.ts applyTimeRampRateForDifficulty and src/mods/adaptiveSpeedRate.ts applyAdaptiveSpeedRateForDifficulty: official difficulty uses IApplicableToRate.ApplyToRate at the initial rate (ModTimeRamp.cs:91-94, ModAdaptiveSpeed.cs:160). WU/WD/AS have no configurable InitialRate panel and all default to 1.0, so the star rating is unaffected today. Becomes relevant only if rate settings are exposed.
- src/modes/catch/geometry.ts HYPER_DASH_TRANSITION_DURATION_MS: render-only constant for a hyperdash colour transition that the placeholder catcher does not animate (cosmetic, not a wiring gap).
- Test/reset hooks: resetSettingsStoreForTest, resetNotificationsForTest, resetTrayVisibilityForTest; src/settings/schema.ts TRACKED_SETTING_KEYS is only a whitelist (its missing consumer is covered in the unwired volume/OSD item).
- Internal helpers or constants used within their own file: controlPoints DIFFICULTY/EFFECT/SAMPLE_DEFAULT, ControlPointGroup, LOAD_OSZ_CHUNK_BYTES, PathType, difficultyRangeInt, SQRT2, ZERO, almostBigger, Skill, handleDifficultyWorkerRequest (worker entry), OSU_PLAYFIELD_BASE_SIZE, PREDEFINED_DIVISORS, columnFromAction, osuSliderSettings, MINIMUM_ASPECT/computeTaikoBarHeightRatio/computeTaikoTimeRangeMs, ACCURACY_CHALLENGE_* constants, ADAPTIVE_* constants, dampContinuously, FINAL_RATE_PROGRESS, CONSIDERED_APPROACHES/PITCH_PRESERVATION_STATUS (documentation data), affectsCombo/isTick, MAX_SCORE, LOADING_BLUR_AMOUNT/USER_BLUR_FACTOR/VIDEO_DRIFT_CORRECTION_THRESHOLD_SECONDS, PREVIEW_START_OFFSET_MS, MANIA_DUAL_STAGE_VARIANT_BASE/allGlobalDefaults/globalScopeId/rulesetScopeId/scopeId, decodeWavDataUri, bytesToBase64, MAX_COMBO_COLOUR_COUNT/parseByteStrict, LATEST_SKIN_VERSION, assertAscii/linearGradient, DEFAULT_VOLUMES, MINIMUM_SAMPLE_VOLUME_PERCENT, pathTypesEqual, catchHardRockOffset internals.
- src/skin/colours.ts NEUTRAL_NEAR_BLACK: unreferenced constant (dead but no behaviour).
- src/skin/ini/legacyManiaSkinDecoder.ts DEFAULT_COLUMN_SIZE / DEFAULT_HIT_POSITION / POSITION_SCALE_FACTOR: constants of the unwired decoder (covered in the unwired list).
## deferredToOpenTickets
- src/mods/adaptiveSpeedRate.ts revertHitResult: AS seek rollback, owned by the 26b fix round (the leader already knows).
- src/shell/jukebox.ts JukeboxPlayer / buildShuffleOrder / sequentialOrder / stepOrderPosition and src/shell/beatSync.ts beatPhase / resolveBeatSyncFrame: ticket 38 fix round (the singleton `jukebox` and attachBeatSync are the consumers; these are internal building blocks).
- src/settings/schema.ts gameplayLeaderboardEnabled: ticket 40 (in-game leaderboard HUD, not started).
- src/settings/schema.ts hudVisibilityMode / mouseButtonsEnabledInGameplay: no UI and no consumer. Not claimed by an explicit acceptance line (ticket 32's checkboxes cover keybinds, FPS and key counter only); the leader should decide whether they belong to 32 or 38.
- Seek UI for Gameplay.svelte requestSeek (no caller): ticket 27 (watch controls, not started); stated explicitly in Gameplay.svelte:538-540.
## notes
Read-only audit. The only file I created was the empty dir <repo>/.tmp/audit-wiring/, now removed with rmdir; nothing else in .tmp was touched. The leader's two scripts were read but not re-run; their outputs (orphans.tmp.txt, unused.tmp.txt) were used as-is, and every item was traced from main.ts -> App.svelte -> SongSelect/Gameplay/Results/SettingsScreen.

STRUCTURAL FINDING: every confirmed gap follows the same pattern. The module header says 接线代码见最终报告 / 交给 leader 接 / 写在报告里, the ticket was marked done on unit tests, and the report-only wiring was never applied. A sweep for those phrases (rg over src, excluding tests) is a better detector than the orphan scan. It found ticket 39's ComposedSkin/LegacySkinLayer/beatmapSkinLayer, which the orphan scan misses because src/skin/import/index.ts re-exports them. The same sweep also flags storyboard/audio.ts (effectGain wiring, part of the storyboard item), resultsRank.ts:5 (mods not carried; App now passes hasHiddenOrFlashlight, so it is resolved) and jukebox.ts:24 (38 fix round). None of the unwired features has any Playwright coverage: rg over tests/ for 'MU'|'AP'|'AL'|'SG'|storyboard|fps-meter|key-counter returns 0 files, and skin import is exercised only through its failure toast. That is why tickets 36, 39, 24 and 32 stayed green.

Two root causes span several items:
(1) ModeRuleset.loadBeatmap(beatmap) never receives the mods. As a result the score multiplier, mania HR/EZ windows, catch HR offsets, taiko SG and MU cannot be expressed inside the rulesets. One interface change (for example loadBeatmap(beatmap, { mods, rawDifficulty })) unblocks four items.
(2) There is no app-wide "current skin" state, so ticket 39's whole composition layer and ticket 15's mania decoder are dead, and 28b's hitsound wiring will also default to defaultSkin (SamplePlayer.ts:134) unless it takes the composed skin.

Priority by player impact: the mod score multiplier (every modded score is wrong and is saved to the leaderboard) > storyboard (ticket 36 entirely dead) > .osk skin never applied (ticket 39 entirely dead) > four selectable no-op mods MU/AP/AL/SG (ticket 22 forbids these outright) > mania HR/EZ windows and catch HR offsets > key counter and FPS meter toggles that show nothing > main-thread star calc > volume/OSD > mania skin layout.

Not re-reported, as instructed: osu passive drain, AS rollback (revertHitResult), SamplePlayer wiring. Every wireInto target falls under an in-flight ownership set (26b+28b: Gameplay, rulesets, scoring, mods, audio; 29/38: App, SongSelect, SettingsScreen, shell, scores), so the conclusions should be re-checked after those commits.

Doc correction worth recording: the src/modes/mania/hitWindows.ts header says difficultyMultiplier is set by a 'classic-only HardRock branch'. The official ManiaHitWindows.cs:154-159 modern branch multiplies by totalMultiplier = speed/difficulty, and ManiaModHardRock.cs:22 sets it unconditionally. The src/mods/inputBlockingGate.ts header saying there is no key identity is stale since 25b (InputCapture reports leftButton/rightButton).