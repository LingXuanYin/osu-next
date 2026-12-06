// #160 S1: the arcade registry. Trace and Dash are shipped (provisional until their lanes land), Scanline and Bounce are not.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARCADE_MODES, arcadeModeDef, availableArcadeModes } from './registry.ts'
import { ARCADE_MODE_IDS } from './core/types.ts'
import { ARCADE_MODS } from './core/mods.ts'

test('every arcade id is registered under its own id', () => {
  for (const id of ARCADE_MODE_IDS) assert.equal(arcadeModeDef(id).id, id)
  assert.deepEqual(Object.keys(ARCADE_MODES).sort(), [...ARCADE_MODE_IDS].sort())
})

test('available: trace, dash and scanline; bounce is reserved', () => {
  assert.deepEqual(availableArcadeModes(), ['trace', 'dash', 'scanline'])
})

test('definitions are complete: converter version, keys for every counted action, window scale 1', () => {
  for (const id of ARCADE_MODE_IDS) {
    const def = arcadeModeDef(id)
    assert.ok(Number.isInteger(def.converterVersion) && def.converterVersion > 0, id)
    assert.equal(def.windowScale, 1, id)
    for (const action of def.keyCounterActions) assert.ok((def.keyBindings[action]?.length ?? 0) > 0, `${id} ${action}`)
    assert.ok(def.resultKinds.length > 0, id)
    assert.ok(def.meterWindows(5).length > 0, id)
  }
  assert.equal(ARCADE_MODS.length, 5)
})
