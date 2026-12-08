// 308：mod 卡悬停提示里的说明文字（`src/mods/modDescriptions.ts`）。
//
// 期望表 `OFFICIAL` 不手写：由一次性脚本从官方参照树 pinned-b11b274d 逐条读出每个 mod 类的 `Description =>` C# 字面量生成，
// 每条注明出处（官方文件:行号）。产品的英文原文在 `src/i18n/strings/modDescriptions.ts`，两边是两份来源，对不上就红。
// 按模式解析的规则与产品一致：该模式的官方类覆写了 Description 就用它，否则基类，否则第一个定义了它的模式。

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RulesetId } from '../beatmap/types.ts'
import { translate } from '../i18n/core.ts'
import { ModDescriptionStrings } from '../i18n/strings/modDescriptions.ts'
import { panelModsForRuleset } from './challengeCatalogue.ts'
import { modDescriptionMessage } from './modDescriptions.ts'

const MODES: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
const TRANSLATED = ['zh', 'ja', 'ko'] as const

/** 官方 `Description` 原文。键是 `模式:acronym`，基类写 `base:acronym`。 */
const OFFICIAL: Readonly<Record<string, { readonly en: string; readonly source: string }>> = {
  'base:HR': { en: 'Everything just got a bit harder...', source: 'osu.Game/Rulesets/Mods/ModHardRock.cs:18' },
  'base:NF': { en: 'You can\'t fail, no matter what.', source: 'osu.Game/Rulesets/Mods/ModNoFail.cs:20' },
  'base:HT': { en: 'Less zoom...', source: 'osu.Game/Rulesets/Mods/ModHalfTime.cs:21' },
  'base:DC': { en: 'Whoaaaaa...', source: 'osu.Game/Rulesets/Mods/ModDaycore.cs:20' },
  'base:SD': { en: 'Miss and fail.', source: 'osu.Game/Rulesets/Mods/ModSuddenDeath.cs:20' },
  'base:PF': { en: 'SS or quit.', source: 'osu.Game/Rulesets/Mods/ModPerfect.cs:20' },
  'base:DT': { en: 'Zoooooooooom...', source: 'osu.Game/Rulesets/Mods/ModDoubleTime.cs:21' },
  'base:NC': { en: 'Uguuuuuuuu...', source: 'osu.Game/Rulesets/Mods/ModNightcore.cs:30' },
  'base:FL': { en: 'Restricted view area.', source: 'osu.Game/Rulesets/Mods/ModFlashlight.cs:37' },
  'base:DA': { en: 'Override a beatmap\'s difficulty settings.', source: 'osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs:20' },
  'base:MU': { en: 'Can you still feel the rhythm without music?', source: 'osu.Game/Rulesets/Mods/ModMuted.cs:26' },
  'base:AT': { en: 'Watch a perfect automated play through the song.', source: 'osu.Game/Rulesets/Mods/ModAutoplay.cs:20' },
  'base:CN': { en: 'Watch the video without visual distractions.', source: 'osu.Game/Rulesets/Mods/ModCinema.cs:31' },
  'base:AS': { en: 'Let track speed adapt to you.', source: 'osu.Game/Rulesets/Mods/ModAdaptiveSpeed.cs:30' },
  'base:WU': { en: 'Can you keep up?', source: 'osu.Game/Rulesets/Mods/ModWindUp.cs:17' },
  'base:WD': { en: 'Sloooow doooown...', source: 'osu.Game/Rulesets/Mods/ModWindDown.cs:17' },
  'base:SY': { en: 'Colours hit objects based on the rhythm.', source: 'osu.Game/Rulesets/Mods/ModSynesthesia.cs:17' },
  'base:AC': { en: 'Fail if your accuracy drops too low!', source: 'osu.Game/Rulesets/Mods/ModAccuracyChallenge.cs:27' },
  'osu:EZ': { en: 'Larger circles, more forgiving HP drain, less accuracy required, and extra lives!', source: 'osu.Game.Rulesets.Osu/Mods/OsuModEasy.cs:12' },
  'osu:HD': { en: 'Play with no approach circles and fading circles/sliders.', source: 'osu.Game.Rulesets.Osu/Mods/OsuModHidden.cs:26' },
  'osu:MR': { en: 'Flip objects on the chosen axes.', source: 'osu.Game.Rulesets.Osu/Mods/OsuModMirror.cs:17' },
  'osu:RD': { en: 'It never gets boring!', source: 'osu.Game.Rulesets.Osu/Mods/OsuModRandom.cs:26' },
  'osu:SG': { en: 'You must only use one key!', source: 'osu.Game.Rulesets.Osu/Mods/OsuModSingleTap.cs:17' },
  'osu:RX': { en: 'You don\'t need to click. Give your clicking/tapping fingers a break from the heat of things.', source: 'osu.Game.Rulesets.Osu/Mods/OsuModRelax.cs:23' },
  'osu:AP': { en: 'Automatic cursor movement - just follow the rhythm.', source: 'osu.Game.Rulesets.Osu/Mods/OsuModAutopilot.cs:25' },
  'osu:SO': { en: 'Spinners will be automatically completed.', source: 'osu.Game.Rulesets.Osu/Mods/OsuModSpunOut.cs:22' },
  'osu:AL': { en: 'Don\'t use the same key twice in a row!', source: 'osu.Game.Rulesets.Osu/Mods/OsuModAlternate.cs:16' },
  'taiko:EZ': { en: 'Beats move slower, and less accuracy required!', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModEasy.cs:12' },
  'taiko:HD': { en: 'Beats fade out before you hit them!', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModHidden.cs:19' },
  'taiko:RD': { en: 'Shuffle around the colours!', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModRandom.cs:17' },
  'taiko:RX': { en: 'No need to remember which key is correct anymore!', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModRelax.cs:15' },
  'taiko:SG': { en: 'One key for dons, one key for kats.', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs:30' },
  'taiko:SW': { en: 'Dons become kats, kats become dons', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModSwap.cs:20' },
  'taiko:CS': { en: 'No more tricky speed changes!', source: 'osu.Game.Rulesets.Taiko/Mods/TaikoModConstantSpeed.cs:19' },
  'catch:EZ': { en: 'Larger fruits, more forgiving HP drain, less accuracy required, and extra lives!', source: 'osu.Game.Rulesets.Catch/Mods/CatchModEasy.cs:12' },
  'catch:HD': { en: 'Play with fading fruits.', source: 'osu.Game.Rulesets.Catch/Mods/CatchModHidden.cs:18' },
  'catch:MR': { en: 'Fruits are flipped horizontally.', source: 'osu.Game.Rulesets.Catch/Mods/CatchModMirror.cs:18' },
  'catch:RX': { en: 'Use the mouse to control the catcher.', source: 'osu.Game.Rulesets.Catch/Mods/CatchModRelax.cs:22' },
  // #158：tag 2026.1204.0-tachyon（不在 pinned-b11b274d 里），手抄。
  'catch:RF': { en: 'The fruit has gone bad... dodge it!', source: 'osu.Game.Rulesets.Catch/Mods/CatchModRottenFruits.cs:25' },
  'mania:EZ': { en: 'More forgiving HP drain, less accuracy required, and extra lives!', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModEasy.cs:14' },
  'mania:HD': { en: 'Keys fade out before you hit them!', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModHidden.cs:32' },
  'mania:MR': { en: 'Notes are flipped horizontally.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModMirror.cs:16' },
  'mania:RD': { en: 'Shuffle around the keys!', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModRandom.cs:18' },
  'mania:FI': { en: 'Keys appear out of nowhere!', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModFadeIn.cs:18' },
  'mania:CO': { en: 'Decrease the playfield\'s viewing area.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModCover.cs:21' },
  'mania:NR': { en: 'No more timing the end of hold notes.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModNoRelease.cs:27' },
  'mania:HO': { en: 'Replaces all hold notes with normal notes.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModHoldOff.cs:24' },
  'mania:IN': { en: 'Hold the keys. To the beat.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModInvert.cs:24' },
  'mania:CS': { en: 'No more tricky speed changes!', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModConstantSpeed.cs:21' },
  'mania:DS': { en: 'Double the stages, double the fun!', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModDualStages.cs:17' },
  'mania:1K': { en: 'Play with one key.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey1.cs:16' },
  'mania:2K': { en: 'Play with two keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey2.cs:16' },
  'mania:3K': { en: 'Play with three keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey3.cs:16' },
  'mania:4K': { en: 'Play with four keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey4.cs:16' },
  'mania:5K': { en: 'Play with five keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey5.cs:16' },
  'mania:6K': { en: 'Play with six keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey6.cs:16' },
  'mania:7K': { en: 'Play with seven keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey7.cs:16' },
  'mania:8K': { en: 'Play with eight keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey8.cs:16' },
  'mania:9K': { en: 'Play with nine keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey9.cs:16' },
  'mania:10K': { en: 'Play with ten keys.', source: 'osu.Game.Rulesets.Mania/Mods/ManiaModKey10.cs:16' },
}

/** 与产品同一条解析规则：模式自己的 → 基类 → 第一个定义了它的模式。 */
function resolveOfficial(mode: RulesetId, acronym: string): { readonly en: string; readonly source: string } | undefined {
  return OFFICIAL[`${mode}:${acronym}`] ?? OFFICIAL[`base:${acronym}`] ?? MODES.map((m) => OFFICIAL[`${m}:${acronym}`]).find((hit) => hit !== undefined)
}

test('每个模式的面板 mod 都解析到一条说明文字（新增 mod 没配描述时在这里红）', () => {
  for (const mode of MODES) {
    for (const mod of panelModsForRuleset(mode)) {
      assert.notEqual(modDescriptionMessage(mode, mod.acronym), null, `${mode} ${mod.acronym} 没有说明文字`)
    }
  }
})

test('英文原文逐字等于官方 Description（按 (模式, acronym) 解析后的那一条）', () => {
  for (const mode of MODES) {
    for (const mod of panelModsForRuleset(mode)) {
      const expected = resolveOfficial(mode, mod.acronym)
      assert.ok(expected !== undefined, `${mode} ${mod.acronym} 在期望表里没有官方原文`)
      const message = modDescriptionMessage(mode, mod.acronym)
      assert.ok(message !== null)
      assert.equal(translate('en', message), expected.en, `${mode} ${mod.acronym}（官方 ${expected.source}）`)
    }
  }
})

test('期望表与产品登记的条目一一对应', () => {
  assert.deepEqual(Object.keys(ModDescriptionStrings).sort(), Object.keys(OFFICIAL).sort())
})

test('zh / ja / ko 都有译文（缺译会回落英文，这里查出来）', () => {
  for (const mode of MODES) {
    for (const mod of panelModsForRuleset(mode)) {
      const message = modDescriptionMessage(mode, mod.acronym)
      assert.ok(message !== null)
      const english = translate('en', message)
      for (const lang of TRANSLATED) {
        assert.notEqual(translate(lang, message), english, `${lang} ${mode} ${mod.acronym} 缺译`)
      }
    }
  }
})
