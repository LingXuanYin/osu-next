// 39b 号票 U14 单测：mania `[Mania]` 段从 skin.ini 到 `LegacySkinLayer` / 全局 `currentSkin`
// 的完整查询链路。官方语义（`ManiaLegacySkinTransformer.cs:30-35`）：按 `beatmap.TotalColumns`
// **精确**匹配 `Keys`，查不到就是这一层没有自定义配置（回落默认是调用方职责），不做最接近列数
// 之类的模糊匹配。
//
// 说明一处与派活说明的字面差异：`HitPosition: 450` 经解码器
// `(480 - clamp(value, 240, 480)) * POSITION_SCALE_FACTOR`（`legacyManiaSkinDecoder.ts` 的
// `applyManiaConfigLine`）得到 `(480 - 450) * 1.6 = 48`，不是 `450 * 1.6 = 720`——判定线位置是
// "距底部的偏移"语义，官方源码如此。断言写的是解码器实际产出的 48（且它确实不等于默认值
// `DEFAULT_HIT_POSITION = (480 - 402) * 1.6 = 124.8`），写 720 会红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import type { LegacyManiaSkinConfig } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import { DEFAULT_HIT_POSITION, POSITION_SCALE_FACTOR, parseManiaSkinIni } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { resolveManiaSkinConfig } from './maniaSkinConfig.ts'

/** 最小夹具：一个 7K `[Mania]` 段，`ColumnWidth`/`HitPosition` 都显式设成非默认值。 */
const SKIN_INI = [
  '[General]',
  'Name: Mania 7K Fixture',
  '',
  '[Mania]',
  'Keys: 7',
  'ColumnWidth: 40,40,40,50,40,40,40',
  'HitPosition: 450',
].join('\n')

const EXPECTED_COLUMN_WIDTH = [64, 64, 64, 80, 64, 64, 64]
const EXPECTED_HIT_POSITION = 48

function buildLayer(): LegacySkinLayer {
  const ini = parseSkinIni(SKIN_INI, { onWarning: () => {} })
  const maniaConfigs = parseManiaSkinIni(SKIN_INI, { onWarning: () => {} })
  return new LegacySkinLayer({ files: new Map(), ini, comboColours: null, maniaConfigs })
}

test('a. getConfig("Mania:7") 返回 7K 段，ColumnWidth/HitPosition 已按 POSITION_SCALE_FACTOR 缩放', () => {
  const layer = buildLayer()
  const config = layer.getConfig<LegacyManiaSkinConfig>('Mania:7')
  assert.notStrictEqual(config, undefined)
  assert.deepStrictEqual(config!.columnWidth, EXPECTED_COLUMN_WIDTH)
  assert.strictEqual(config!.hitPosition, EXPECTED_HIT_POSITION)

  // 期望值本身核对一遍（不是照抄解码器输出）：40/50 经 1.6 缩放后精确等于 64/80；
  // 450 是"距底部偏移"，`(480 - 450) * 1.6 === 48`，且确实不是默认判定线位置。
  assert.strictEqual(EXPECTED_COLUMN_WIDTH[0], 40 * POSITION_SCALE_FACTOR)
  assert.strictEqual(EXPECTED_COLUMN_WIDTH[3], 50 * POSITION_SCALE_FACTOR)
  assert.strictEqual(EXPECTED_HIT_POSITION, (480 - 450) * POSITION_SCALE_FACTOR)
  assert.notStrictEqual(config!.hitPosition, DEFAULT_HIT_POSITION)
})

test('b. getConfig("Mania:4") 严格返回 undefined——绝不把 7K 配置错配给 4K 查询', () => {
  const layer = buildLayer()
  assert.strictEqual(layer.getConfig<LegacyManiaSkinConfig>('Mania:4'), undefined)
  // 同一实例上 7K 仍然命中，证明是"按 Keys 精确分流"，而不是整个 Mania: 查询都失效了。
  assert.notStrictEqual(layer.getConfig<LegacyManiaSkinConfig>('Mania:7'), undefined)
})

test('c. resolveManiaSkinConfig 走全局 currentSkin 单例：7K 命中、4K 返回 null', () => {
  const layer = buildLayer()

  // 裸 ComposedSkin 实例（自带内置默认兜底层）先单独验证一次合成层接缝。
  const composed = new ComposedSkin()
  composed.setUserSkin(layer)
  const composedConfig = composed.getConfig<LegacyManiaSkinConfig>('Mania:7')
  assert.notStrictEqual(composedConfig, undefined)
  assert.strictEqual(composedConfig!.hitPosition, EXPECTED_HIT_POSITION)

  try {
    // `resolveManiaSkinConfig` 内部读的是全局单例，必须设到它身上。
    currentSkin.setUserSkin(layer)

    const config = resolveManiaSkinConfig(7)
    assert.notStrictEqual(config, null)
    assert.strictEqual(config!.hitPosition, EXPECTED_HIT_POSITION)
    assert.deepStrictEqual(config!.columnWidth, EXPECTED_COLUMN_WIDTH)

    assert.strictEqual(resolveManiaSkinConfig(4), null)
  } finally {
    // 绝不能让全局单例的残余状态污染同进程里其它测试文件。
    currentSkin.setUserSkin(null)
  }

  // 清理确实生效：清空后再查 7K 也回到 undefined/null。
  assert.strictEqual(currentSkin.getConfig<LegacyManiaSkinConfig>('Mania:7'), undefined)
  assert.strictEqual(resolveManiaSkinConfig(7), null)
})
