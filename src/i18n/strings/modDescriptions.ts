// 308：mod 卡悬停提示里的说明文字（`ModButtonTooltip` 显示的 `mod.Description`，官方 `ModButtonTooltip.cs:68`）。
// 英文逐字照官方各 mod 类的 `Description` 原文（MIT，可抄）；每条后面注明出处（官方文件:行号，参照树 pinned-b11b274d）。
// 键是 `模式:acronym`：该模式的官方类覆写了 Description 的用 `<模式>:<ACR>`；没有覆写的用基类（`osu.Game/Rulesets/Mods/`）的 `base:<ACR>`。
// 按模式取文（缺项回落、没选歌时的扁平面板）在 `src/mods/modDescriptions.ts`。zh / ja / ko 是本仓自写的译文，见 `locales/<语言>/modDescriptions.ts`。

import { msg, registerTranslations, type Message } from '../core.ts'
import ja from '../locales/ja/modDescriptions.ts'
import ko from '../locales/ko/modDescriptions.ts'
import zh from '../locales/zh/modDescriptions.ts'

/** 说明文字的英文原文（键见文件头）。 */
export const ModDescriptionStrings: Readonly<Record<string, Message>> = {
  // osu.Game/Rulesets/Mods/ModHardRock.cs:18
  'base:HR': msg('mods.description.base.hr', 'Everything just got a bit harder...'),
  // osu.Game/Rulesets/Mods/ModNoFail.cs:20
  'base:NF': msg('mods.description.base.nf', 'You can\'t fail, no matter what.'),
  // osu.Game/Rulesets/Mods/ModHalfTime.cs:21
  'base:HT': msg('mods.description.base.ht', 'Less zoom...'),
  // osu.Game/Rulesets/Mods/ModDaycore.cs:20
  'base:DC': msg('mods.description.base.dc', 'Whoaaaaa...'),
  // osu.Game/Rulesets/Mods/ModSuddenDeath.cs:20
  'base:SD': msg('mods.description.base.sd', 'Miss and fail.'),
  // osu.Game/Rulesets/Mods/ModPerfect.cs:20
  'base:PF': msg('mods.description.base.pf', 'SS or quit.'),
  // osu.Game/Rulesets/Mods/ModDoubleTime.cs:21
  'base:DT': msg('mods.description.base.dt', 'Zoooooooooom...'),
  // osu.Game/Rulesets/Mods/ModNightcore.cs:30
  'base:NC': msg('mods.description.base.nc', 'Uguuuuuuuu...'),
  // osu.Game/Rulesets/Mods/ModFlashlight.cs:37
  'base:FL': msg('mods.description.base.fl', 'Restricted view area.'),
  // osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs:20
  'base:DA': msg('mods.description.base.da', 'Override a beatmap\'s difficulty settings.'),
  // osu.Game/Rulesets/Mods/ModMuted.cs:26
  'base:MU': msg('mods.description.base.mu', 'Can you still feel the rhythm without music?'),
  // osu.Game/Rulesets/Mods/ModAutoplay.cs:20
  'base:AT': msg('mods.description.base.at', 'Watch a perfect automated play through the song.'),
  // osu.Game/Rulesets/Mods/ModCinema.cs:31
  'base:CN': msg('mods.description.base.cn', 'Watch the video without visual distractions.'),
  // osu.Game/Rulesets/Mods/ModAdaptiveSpeed.cs:30
  'base:AS': msg('mods.description.base.as', 'Let track speed adapt to you.'),
  // osu.Game/Rulesets/Mods/ModWindUp.cs:17
  'base:WU': msg('mods.description.base.wu', 'Can you keep up?'),
  // osu.Game/Rulesets/Mods/ModWindDown.cs:17
  'base:WD': msg('mods.description.base.wd', 'Sloooow doooown...'),
  // osu.Game/Rulesets/Mods/ModSynesthesia.cs:17
  'base:SY': msg('mods.description.base.sy', 'Colours hit objects based on the rhythm.'),
  // osu.Game/Rulesets/Mods/ModAccuracyChallenge.cs:27
  'base:AC': msg('mods.description.base.ac', 'Fail if your accuracy drops too low!'),
  // osu.Game.Rulesets.Osu/Mods/OsuModEasy.cs:12
  'osu:EZ': msg('mods.description.osu.ez', 'Larger circles, more forgiving HP drain, less accuracy required, and extra lives!'),
  // osu.Game.Rulesets.Osu/Mods/OsuModHidden.cs:26
  'osu:HD': msg('mods.description.osu.hd', 'Play with no approach circles and fading circles/sliders.'),
  // osu.Game.Rulesets.Osu/Mods/OsuModMirror.cs:17
  'osu:MR': msg('mods.description.osu.mr', 'Flip objects on the chosen axes.'),
  // osu.Game.Rulesets.Osu/Mods/OsuModRandom.cs:26
  'osu:RD': msg('mods.description.osu.rd', 'It never gets boring!'),
  // osu.Game.Rulesets.Osu/Mods/OsuModSingleTap.cs:17
  'osu:SG': msg('mods.description.osu.sg', 'You must only use one key!'),
  // osu.Game.Rulesets.Osu/Mods/OsuModRelax.cs:23
  'osu:RX': msg('mods.description.osu.rx', 'You don\'t need to click. Give your clicking/tapping fingers a break from the heat of things.'),
  // osu.Game.Rulesets.Osu/Mods/OsuModAutopilot.cs:25
  'osu:AP': msg('mods.description.osu.ap', 'Automatic cursor movement - just follow the rhythm.'),
  // osu.Game.Rulesets.Osu/Mods/OsuModSpunOut.cs:22
  'osu:SO': msg('mods.description.osu.so', 'Spinners will be automatically completed.'),
  // osu.Game.Rulesets.Osu/Mods/OsuModAlternate.cs:16
  'osu:AL': msg('mods.description.osu.al', 'Don\'t use the same key twice in a row!'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModEasy.cs:12
  'taiko:EZ': msg('mods.description.taiko.ez', 'Beats move slower, and less accuracy required!'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModHidden.cs:19
  'taiko:HD': msg('mods.description.taiko.hd', 'Beats fade out before you hit them!'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModRandom.cs:17
  'taiko:RD': msg('mods.description.taiko.rd', 'Shuffle around the colours!'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModRelax.cs:15
  'taiko:RX': msg('mods.description.taiko.rx', 'No need to remember which key is correct anymore!'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs:30
  'taiko:SG': msg('mods.description.taiko.sg', 'One key for dons, one key for kats.'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModSwap.cs:20
  'taiko:SW': msg('mods.description.taiko.sw', 'Dons become kats, kats become dons'),
  // osu.Game.Rulesets.Taiko/Mods/TaikoModConstantSpeed.cs:19
  'taiko:CS': msg('mods.description.taiko.cs', 'No more tricky speed changes!'),
  // osu.Game.Rulesets.Catch/Mods/CatchModEasy.cs:12
  'catch:EZ': msg('mods.description.catch.ez', 'Larger fruits, more forgiving HP drain, less accuracy required, and extra lives!'),
  // osu.Game.Rulesets.Catch/Mods/CatchModHidden.cs:18
  'catch:HD': msg('mods.description.catch.hd', 'Play with fading fruits.'),
  // osu.Game.Rulesets.Catch/Mods/CatchModMirror.cs:18
  'catch:MR': msg('mods.description.catch.mr', 'Fruits are flipped horizontally.'),
  // osu.Game.Rulesets.Catch/Mods/CatchModRelax.cs:22
  'catch:RX': msg('mods.description.catch.rx', 'Use the mouse to control the catcher.'),
  // osu.Game.Rulesets.Catch/Mods/CatchModRottenFruits.cs:25（tag 2026.1204.0-tachyon，#158）
  'catch:RF': msg('mods.description.catch.rf', 'The fruit has gone bad... dodge it!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModEasy.cs:14
  'mania:EZ': msg('mods.description.mania.ez', 'More forgiving HP drain, less accuracy required, and extra lives!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModHidden.cs:32
  'mania:HD': msg('mods.description.mania.hd', 'Keys fade out before you hit them!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModMirror.cs:16
  'mania:MR': msg('mods.description.mania.mr', 'Notes are flipped horizontally.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModRandom.cs:18
  'mania:RD': msg('mods.description.mania.rd', 'Shuffle around the keys!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModFadeIn.cs:18
  'mania:FI': msg('mods.description.mania.fi', 'Keys appear out of nowhere!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModCover.cs:21
  'mania:CO': msg('mods.description.mania.co', 'Decrease the playfield\'s viewing area.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModNoRelease.cs:27
  'mania:NR': msg('mods.description.mania.nr', 'No more timing the end of hold notes.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModHoldOff.cs:24
  'mania:HO': msg('mods.description.mania.ho', 'Replaces all hold notes with normal notes.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModInvert.cs:24
  'mania:IN': msg('mods.description.mania.in', 'Hold the keys. To the beat.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModConstantSpeed.cs:21
  'mania:CS': msg('mods.description.mania.cs', 'No more tricky speed changes!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModDualStages.cs:17
  'mania:DS': msg('mods.description.mania.ds', 'Double the stages, double the fun!'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey1.cs:16
  'mania:1K': msg('mods.description.mania.1k', 'Play with one key.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey2.cs:16
  'mania:2K': msg('mods.description.mania.2k', 'Play with two keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey3.cs:16
  'mania:3K': msg('mods.description.mania.3k', 'Play with three keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey4.cs:16
  'mania:4K': msg('mods.description.mania.4k', 'Play with four keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey5.cs:16
  'mania:5K': msg('mods.description.mania.5k', 'Play with five keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey6.cs:16
  'mania:6K': msg('mods.description.mania.6k', 'Play with six keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey7.cs:16
  'mania:7K': msg('mods.description.mania.7k', 'Play with seven keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey8.cs:16
  'mania:8K': msg('mods.description.mania.8k', 'Play with eight keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey9.cs:16
  'mania:9K': msg('mods.description.mania.9k', 'Play with nine keys.'),
  // osu.Game.Rulesets.Mania/Mods/ManiaModKey10.cs:16
  'mania:10K': msg('mods.description.mania.10k', 'Play with ten keys.'),
}

registerTranslations({ zh, ja, ko })
