// 39b 号票 U14 单测：mania `[Mania]` 段从 skin.ini 到 `LegacySkinLayer` / 全局 `currentSkin`
// 的完整查询链路。官方语义（`ManiaLegacySkinTransformer.GetConfig`，方法体见参照树，不在此复述
// 具体行号——上一版写的行号已经漂移过一次，见 `maniaSkinConfig.ts` 头注释的更正记录）：按
// `beatmap.TotalColumns` **精确**匹配 `Keys`；查不到时，若这一层允许 mania 配置查找（已导入的
// `.osk` 皮肤默认允许），现造并缓存一份旧版默认配置而不是回落"没有皮肤"的版式（39c-mania L1，
// leader 2026-09-23 裁定，`LegacySkin.cs:136-139` + `LegacyManiaSkinConfiguration.cs:67-80`）；
// 完全没有导入皮肤时才是 `null`，回落默认是调用方职责。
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
import { DEFAULT_COLUMN_SIZE, DEFAULT_HIT_POSITION, POSITION_SCALE_FACTOR, parseManiaSkinIni } from '../../skin/ini/legacyManiaSkinDecoder.ts'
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

test('b. getConfig("Mania:4") 回落旧版默认（48/124.8）——绝不把 7K 配置错配给 4K 查询', () => {
  const layer = buildLayer()
  // L1（leader 2026-09-23 裁定）：这份皮肤没有 4K 段，不再是 undefined——`LegacySkin.cs:136-139`
  // 现造一份旧版默认配置（`LegacyManiaSkinConfiguration.cs:67-80`）。核心断言仍然是「按 Keys 精确
  // 分流」：4K 查询绝不能拿到 7K 的字段值。
  const config4 = layer.getConfig<LegacyManiaSkinConfig>('Mania:4')
  assert.notStrictEqual(config4, undefined)
  assert.strictEqual(config4!.keys, 4)
  assert.deepStrictEqual(config4!.columnWidth, [DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE])
  assert.strictEqual(config4!.hitPosition, DEFAULT_HIT_POSITION)
  assert.notDeepStrictEqual(config4!.columnWidth, EXPECTED_COLUMN_WIDTH.slice(0, 4))
  assert.notStrictEqual(config4!.hitPosition, EXPECTED_HIT_POSITION)
  // 同一实例上 7K 仍然命中真正的 7K 段，证明是"按 Keys 精确分流"，而不是整个 Mania: 查询都失效了。
  const config7 = layer.getConfig<LegacyManiaSkinConfig>('Mania:7')
  assert.notStrictEqual(config7, undefined)
  assert.deepStrictEqual(config7!.columnWidth, EXPECTED_COLUMN_WIDTH)
})

test('c. resolveManiaSkinConfig 走全局 currentSkin 单例：7K 命中、4K 回落旧版默认（导入皮肤时）/ null（未导入皮肤时）', () => {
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

    // L1（leader 2026-09-23 裁定）：已导入皮肤（`layer` 只有 7K 段）查 4K 时不再是 null——
    // 官方 `LegacySkin.cs:136-139` 现造并缓存一份旧版默认配置（`LegacyManiaSkinConfiguration.cs:67-80`，
    // ColumnWidth 全填 DEFAULT_COLUMN_SIZE=48、HitPosition=DEFAULT_HIT_POSITION=124.8）。
    const fallback4 = resolveManiaSkinConfig(4)
    assert.notStrictEqual(fallback4, null)
    assert.strictEqual(fallback4!.hitPosition, DEFAULT_HIT_POSITION)
    assert.deepStrictEqual(fallback4!.columnWidth, [DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE, DEFAULT_COLUMN_SIZE])
  } finally {
    // 绝不能让全局单例的残余状态污染同进程里其它测试文件。
    currentSkin.setUserSkin(null)
  }

  // 清理确实生效：清空后（没有导入任何皮肤）再查 7K/4K 都回到 undefined/null——`ComposedSkin`
  // 落到 `DefaultSkin.getConfig`，那里没有任何 `Mania:` 键，L1 的回落逻辑只存在于 `LegacySkinLayer`
  // 内部，完全没有导入皮肤时根本不会走到它。
  assert.strictEqual(currentSkin.getConfig<LegacyManiaSkinConfig>('Mania:7'), undefined)
  assert.strictEqual(resolveManiaSkinConfig(7), null)
  assert.strictEqual(resolveManiaSkinConfig(4), null)
})
