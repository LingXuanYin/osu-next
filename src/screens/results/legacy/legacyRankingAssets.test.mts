// #198 档 2：旧版皮肤结算页与评级徽章的素材查找——候选顺序、取第一帧、缺图回退（皮肤层是真实的 `LegacySkinLayer`，文件是合成的占位字节）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LegacySkinLayer } from '../../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../../skin/ini/legacySkinDecoder.ts'
import { ScoreRank } from '../../../scoring/rank.ts'
import {
  REPLAY_BUTTON_NAMES,
  RETRY_BUTTON_NAMES,
  firstSkinTexture,
  legacyResultsAvailable,
  legacyScoreFont,
  legacySkinVersion,
  rankingGradeTextureName,
  rankingSmallBadgeTextureName,
  skinElementTexture,
  skinTexture,
} from './legacyRankingAssets.ts'

function skin(names: readonly string[], ini?: string): LegacySkinLayer {
  const files = new Map<string, Uint8Array>(names.map((n, i) => [n, new Uint8Array([i + 1])]))
  if (ini !== undefined) files.set('skin.ini', new TextEncoder().encode(ini))
  return new LegacySkinLayer({ files, ini: ini === undefined ? null : parseSkinIni(ini), comboColours: null })
}

test('重试钮先找 ranking-retry 再找 pause-retry，回放钮先 ranking-replay 再 pause-replay（LegacyRankingButton.cs:93-106）', () => {
  assert.deepEqual(RETRY_BUTTON_NAMES, ['ranking-retry', 'pause-retry'])
  assert.deepEqual(REPLAY_BUTTON_NAMES, ['ranking-replay', 'pause-replay'])
  const both = skin(['ranking-retry.png', 'pause-retry.png', 'pause-replay.png'])
  assert.equal(firstSkinTexture(both, RETRY_BUTTON_NAMES)?.name, 'ranking-retry')
  assert.equal(firstSkinTexture(both, REPLAY_BUTTON_NAMES)?.name, 'pause-replay')
  assert.equal(firstSkinTexture(skin(['pause-retry.png']), RETRY_BUTTON_NAMES)?.name, 'pause-retry')
  assert.equal(firstSkinTexture(skin(['hit300.png']), RETRY_BUTTON_NAMES), null)
})

test('@2x 的贴图记下 ScaleAdjust 2，显示尺寸按它折算', () => {
  const hd = skin(['ranking-panel@2x.png', 'ranking-panel.png'])
  assert.equal(skinTexture(hd, 'ranking-panel')?.scale, 2)
  assert.equal(skinTexture(skin(['ranking-panel.png']), 'ranking-panel')?.scale, 1)
  assert.equal(skinTexture(skin([]), 'ranking-panel'), null)
})

test('判定图取动画的第一帧（name-0），没有帧才取单张（GetTextures 的 animatable，LegacyRankingPanel.cs:495）', () => {
  const animated = skin(['hit300-0.png', 'hit300-1.png', 'hit300.png'])
  const frame = skinElementTexture(animated, 'hit300')
  assert.equal(frame?.name, 'hit300-0')
  assert.equal(frame?.url, animated.getAnimationFrameUrls('hit300')[0])
  assert.equal(skinElementTexture(skin(['hit300.png']), 'hit300')?.name, 'hit300')
  assert.equal(skinElementTexture(skin(['hit100.png']), 'hit300'), null)
})

test('大评级 ranking-{评级}，小徽章 ranking-{评级}-small；银色用 XH / SH（LegacyRankingGrade.cs:71）', () => {
  assert.equal(rankingGradeTextureName(ScoreRank.XH), 'ranking-XH')
  assert.equal(rankingGradeTextureName(ScoreRank.S), 'ranking-S')
  assert.equal(rankingSmallBadgeTextureName(ScoreRank.SH), 'ranking-SH-small')
  assert.equal(rankingSmallBadgeTextureName(ScoreRank.D), 'ranking-D-small')
  // 文件名大小写不论（皮肤包里常见 `Ranking-X-Small@2x.png`）
  assert.equal(skinTexture(skin(['Ranking-X-Small@2x.png']), rankingSmallBadgeTextureName(ScoreRank.X))?.scale, 2)
})

test('旧皮肤结算页只在皮肤带 ranking-panel 时启用；缺它整页回退本仓的结算页', () => {
  assert.equal(legacyResultsAvailable(skin(['ranking-panel.png'])), true)
  assert.equal(legacyResultsAvailable(skin(['ranking-A.png', 'ranking-retry.png'])), false)
})

test('Version 读 skin.ini；分数字体前缀与字距读 [Fonts]，皮肤没有 {前缀}-0 时不用皮肤字体', () => {
  assert.equal(legacySkinVersion(skin([], '[General]\nVersion: 1.0\n')), 1)
  assert.equal(legacySkinVersion(skin([])), undefined)
  const fonts = skin(['fonts/num-0.png', 'fonts/num-5.png'], '[General]\nVersion: 2.5\n[Fonts]\nScorePrefix: fonts/num\nScoreOverlap: 3\n')
  assert.deepEqual(legacyScoreFont(fonts), { prefix: 'fonts/num', overlap: 3 })
  assert.deepEqual(legacyScoreFont(skin(['score-0.png'])), { prefix: 'score', overlap: 0 })
  assert.equal(legacyScoreFont(skin(['score-1.png'])), null)
})
