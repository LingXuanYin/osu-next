// 120：选歌页进出场的时长（官方 `../ppy-osu-ref/osu` @ pinned-b11b274d）。App 与 `SongSelect.svelte` 共用的只有退场时长：
// App 据它决定多留选歌页多久再卸载，选歌页据它播淡出。其余进出场常数只在 `SongSelect.svelte` 的样式里用，就近写在那里。

/** 进游玩时选歌页淡出的时长：`SongSelect.cs:79` `fade_duration = 300`，`:691-695` `OnSuspending` → `this.FadeOut(fade_duration, Easing.OutQuint)`。 */
export const SONG_SELECT_EXIT_MS = 300
