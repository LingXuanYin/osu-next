// #160 S2: what the play screen and the shell read from an arcade mode definition.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arcadeMeterWindows as coreMeterWindows } from '../core/hitWindows.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { arcadeModeDef } from '../registry.ts'
import { arcadeConsumesKey, arcadeGreatWindowMs, arcadeKeyCounterActions, arcadeMeterWindows, arcadeResultKinds, recorderConverterVersion, replayRefusal } from './gameplayArcade.ts'

const RAW = { hpDrainRate: 5, circleSize: 4, overallDifficulty: 8, approachRate: 9, sliderMultiplier: 1.4, sliderTickRate: 1 }

test('official modes get null everywhere (the play screen keeps its own tables)', () => {
  assert.equal(arcadeKeyCounterActions('osu'), null)
  assert.equal(arcadeMeterWindows('mania', RAW, []), null)
  assert.equal(arcadeResultKinds('taiko'), null)
  assert.equal(arcadeGreatWindowMs('osu', RAW, []), null)
  assert.equal(recorderConverterVersion('catch'), undefined)
  assert.equal(arcadeConsumesKey('osu', 'z'), false)
})

test('arcade key counter and result kinds come from the mode definition', () => {
  assert.deepEqual(arcadeKeyCounterActions('trace'), arcadeModeDef('trace').keyCounterActions)
  assert.deepEqual(arcadeResultKinds('dash'), arcadeModeDef('dash').resultKinds)
  assert.ok(arcadeResultKinds('trace')!.includes(HitResult.Miss))
})

test('arcade meter windows use the raw OD, and EZ halves it like the judge does', () => {
  const def = arcadeModeDef('trace')
  assert.deepEqual(arcadeMeterWindows('trace', RAW, []), coreMeterWindows(8, def.windowScale))
  assert.deepEqual(arcadeMeterWindows('trace', RAW, ['EZ']), coreMeterWindows(4, def.windowScale))
  const great = arcadeGreatWindowMs('trace', RAW, [])!
  assert.equal(great, Math.min(...coreMeterWindows(8, def.windowScale).map((w) => w.lengthMs)))
  assert.ok(arcadeGreatWindowMs('trace', RAW, ['EZ'])! > great, 'EZ widens the great window')
})

test('arcade modes keep their fixed keys from the shell', () => {
  const [first] = Object.values(arcadeModeDef('trace').keyBindings)[0]!
  assert.equal(arcadeConsumesKey('trace', first!), true)
  assert.equal(arcadeConsumesKey('trace', 'f12'), false)
})

test('replays: the mode must match the play mode, arcade replays also the converter version', () => {
  const version = arcadeModeDef('trace').converterVersion
  assert.equal(recorderConverterVersion('trace'), version)
  assert.equal(replayRefusal({ mode: 'osu' }, 'osu'), null)
  assert.deepEqual(replayRefusal({ mode: 'osu' }, 'trace'), { kind: 'mode', replayMode: 'osu' })
  assert.deepEqual(replayRefusal({ mode: 'trace', converterVersion: version }, 'dash'), { kind: 'mode', replayMode: 'trace' })
  assert.equal(replayRefusal({ mode: 'trace', converterVersion: version }, 'trace'), null)
  assert.deepEqual(replayRefusal({ mode: 'trace', converterVersion: version + 1 }, 'trace'), { kind: 'converter', recorded: version + 1, current: version })
  assert.deepEqual(replayRefusal({ mode: 'trace' }, 'trace'), { kind: 'converter', recorded: undefined, current: version })
})

test('desktop key hint: the first distinct default keys of the mode, readable; nothing for official modes', async () => {
  const { arcadeKeyHint } = await import('./gameplayArcade.ts')
  const { readableKeyName } = await import('../../settings/keybindEditorLogic.ts')
  assert.equal(arcadeKeyHint('osu'), '')
  const keys = [...new Set(Object.values(arcadeModeDef('trace').keyBindings).flat())]
  assert.equal(arcadeKeyHint('trace'), keys.slice(0, 3).map(readableKeyName).join(' / '))
  assert.equal(arcadeKeyHint('trace', 1), readableKeyName(keys[0]!))
})
