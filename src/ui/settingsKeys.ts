// storage/db.ts `settings` KV-store key names, shared between Settings.svelte (which writes
// them) and App.svelte (which reads them back to construct AudioClock/InputManager for real
// gameplay — see Settings.svelte's own header comment on why that split exists).
export const AUDIO_OFFSET_KEY = 'audioOffsetMs'
export const KEYMAP_OSU_KEY = 'keymapOsu'
// --- 音量（src/audio/AudioManager.ts 的三条总线）--------------------------------------------------
// 与渲染偏好同一套桥接模式：唯一真相是 AudioManager 这个模块级单例（audio/ 层不碰 IndexedDB），
// App.svelte 启动时读一次灌进去、订阅变更写回；Settings.svelte 只改单例，不自己写 KV。
// 取值一律是线性振幅 0..1（与官方 BASS 的 volume 语义一致，非 dB）。
/** 总音量，乘在所有声音上（number, 0..1）。 */
export const VOLUME_MASTER_KEY = 'volumeMaster'
/** 音乐总线：游玩曲目 + 预览点唱机（number, 0..1）。 */
export const VOLUME_MUSIC_KEY = 'volumeMusic'
/** 音效总线：hitsound / UI 音效 / 校准节拍器（number, 0..1）。 */
export const VOLUME_EFFECT_KEY = 'volumeEffect'
export const KEYMAP_TAIKO_KEY = 'keymapTaiko'
export const SKIN_KEY = 'skinId'

// --- 渲染 / 性能（engine/PixiApp.ts 的 RenderPrefs）-----------------------------------------------
// 由 Settings.svelte 写入；App.svelte 启动时读一次并推给 PixiApp 的模块级单例 —— PixiApp 自己不碰
// IndexedDB，引擎层因此不依赖存储层。Settings 改动时会同时 setRenderPrefs()，所以是即时生效的。

/** 渲染帧率上限（number，单位 fps）。0 = 不限制，跑满显示器刷新率 —— 见 PixiApp.ts 文件头的实测说明。 */
export const FRAME_LIMIT_KEY = 'frameLimitFps'
/** 游玩/编辑画面右下角的实时帧率读数开关（boolean）。 */
export const FPS_METER_KEY = 'showFpsMeter'

// --- mania 滚动速度 / 方向（modes/mania/ManiaRuleset.ts 的 ManiaRulesetOptions）--------------------
// 由 Settings.svelte 写入；App.svelte 启动时读一次并传给 createRuleset() → ManiaRuleset 构造参数，
// 其它三个模式忽略这两个 key（registry.ts 只在 'mania' 分支转发）。

/** 滚动速度（number）。对应官方 ManiaRulesetSetting.ScrollSpeed：1.0–40.0，步进 0.1，默认 8.0。
 *  速度→可见时长的换算见 ManiaRuleset.ts 对官方 DrawableManiaRuleset.ComputeScrollTime 的移植。 */
export const MANIA_SCROLL_SPEED_KEY = 'maniaScrollSpeed'
/** 滚动方向（'down' | 'up'）。对应官方 ManiaRulesetSetting.ScrollDirection，默认 'down'
 *（音符从顶部往下落）；'up' 音符从底部往上升，判定线随之移到顶部。纯视觉翻转，不影响判定。 */
export const MANIA_SCROLL_DIRECTION_KEY = 'maniaScrollDirection'

// --- 背景暗化 / 模糊（GameplayScreen.svelte 的 backdrop filter，PARITY #12）----------------------
// 对应官方 OsuConfigManager 的 OsuSetting.DimLevel / BlurLevel / LightenDuringBreaks。由
// Settings.svelte 写入；GameplayScreen.svelte 在自己 mount 时读一次（两屏互斥挂载，见其自身注
// 释，不需要像 renderPrefs/AudioManager 那样再起一个跨屏单例）。

/** 背景暗化强度（number，0..1 线性存储，UI 显示成 0-100%）。对应官方 DimLevel，默认 0.7；
 *  换算到 CSS 是 `brightness(1 - 值)`，见 GameplayScreen.svelte 的 `backdropBrightness`。 */
export const BACKGROUND_DIM_KEY = 'backgroundDimLevel'
/** 背景模糊强度（number，0..1 线性存储，UI 显示成 0-100%）。对应官方 BlurLevel，默认 0
 *（官方默认完全不模糊）；换算到 CSS 是 `blur(值 × 25px)`，25 即官方 USER_BLUR_FACTOR。 */
export const BACKGROUND_BLUR_KEY = 'backgroundBlurLevel'
/** 过图 break 段自动减弱暗化（boolean）。对应官方 LightenDuringBreaks，默认 true；生效时固定
 *  减弱 0.3（官方 BREAK_LIGHTEN_AMOUNT），不是插值到别的档位。 */
export const LIGHTEN_DURING_BREAKS_KEY = 'lightenDuringBreaks'

// --- mania / catch 键位重绑（PARITY #13）----------------------------------------------------------
// 与 KEYMAP_OSU_KEY/KEYMAP_TAIKO_KEY 同一套桥接模式：Settings.svelte 写入，App.svelte 启动真正
// 游玩会话时读回。mania 比 osu!/taiko 多一维「键数」——官方按变体（=键数）各存一整套独立键位
// （RealmKeyBinding 按 RulesetID+Variant），1K 和 4K 是两套完全不同的肌肉记忆，因此存成"按键数
// 分组的稀疏覆盖表"而不是单一一张 code->action 表。

/** mania 键位覆盖表：`Record<列数, Record<code, action>>`，只有用户实际改过的键数才会出现在这张表
 *  里；缺省键数回落到 `modes/mania/keymap.ts` 的 `buildManiaKeymap(该键数)` 现算默认值 —— 见
 *  该文件的 `mergeManiaKeymap`（App.svelte / Settings.svelte 共用的唯一读取入口）。 */
export const KEYMAP_MANIA_KEY = 'keymapMania'
/** catch 的左/右/冲刺键位（`Record<code, action>`），与 KEYMAP_OSU_KEY/KEYMAP_TAIKO_KEY 同构 ——
 *  catch 只有一套键位，不像 mania 那样按键数分组。默认值见 `modes/catch/input.ts` 的
 *  `DEFAULT_CATCH_KEYMAP`。 */
export const KEYMAP_CATCH_KEY = 'keymapCatch'

// --- 选歌页模式筛选 / 排序偏好（SongSelect.svelte 的 FilterControl 对照实现）--------------------
// 纯浏览体验状态，不影响判定/回放/计分，因此不像 audio/render/keymap 那些设置要经 App.svelte 转发
// 给某个引擎单例——SongSelect.svelte 自己读（进屏一次）写（改动即写）这两个 key，别的屏不关心。

/** 谱面集列表的模式筛选（RulesetId | 'all'），默认 'all'——不能让筛选默认值挡住"导入后立刻在
 *  列表里看到谱面"这条最基本的路径。 */
export const SONG_SELECT_MODE_FILTER_KEY = 'songSelectModeFilter'
/** 谱面集列表的排序方式，默认 'added'（导入时间新→旧，与筛选/排序功能加入前的隐式行为一致）。 */
export const SONG_SELECT_SORT_KEY = 'songSelectSortKey'

// --- osu! 游玩特效与光标设置（modes/osu/renderer.ts + OsuRuleset.ts）-----------------------------
/** osu! 滑条淡入动画（boolean），默认 true */
export const OSU_SNAKING_IN_KEY = 'osu.snaking.in'
/** osu! 滑条淡出动画（boolean），默认 true */
export const OSU_SNAKING_OUT_KEY = 'osu.snaking.out'
/** osu! 光标拖尾（boolean），默认 true */
export const OSU_CURSOR_TRAIL_KEY = 'osu.cursor.trail'
/** osu! 光标涟漪（boolean），默认 false */
export const OSU_CURSOR_RIPPLES_KEY = 'osu.cursor.ripples'
/** osu! 游玩区边框样式（'none' | 'corners' | 'full'），默认 'none' */
export const OSU_PLAYFIELD_BORDER_KEY = 'osu.playfield.border'
export type OsuPlayfieldBorderStyle = 'none' | 'corners' | 'full'

// --- 光标大小（跨模式）----------------------------------------------------------------------
/** 游玩光标大小倍率（number 0.5-2.0），默认 1.0 */
export const GAMEPLAY_CURSOR_SIZE_KEY = 'gameplay.cursor.size'
/** 按谱面 CS 自动缩放光标（boolean），默认 false */
export const AUTO_CURSOR_SIZE_KEY = 'gameplay.cursor.autoSize'

// --- HUD 可见性 ----------------------------------------------------------------------------
/** HUD 可见性模式（'always' | 'hideDuringGameplay' | 'never'），默认 'always' */
export const HUD_VISIBILITY_MODE_KEY = 'hud.visibility'
export type HudVisibilityMode = 'always' | 'hideDuringGameplay' | 'never'
/** 始终显示按键覆盖层（boolean），默认 false */
export const ALWAYS_SHOW_KEY_OVERLAY_KEY = 'gameplay.keyOverlay.alwaysShow'
