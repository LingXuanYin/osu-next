import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldDelayResultsForStoryboard } from './outro.ts'

test('outro: no storyboard (latestEventTime null) never delays', () => {
  assert.equal(shouldDelayResultsForStoryboard(null, 0, false), false)
  assert.equal(shouldDelayResultsForStoryboard(null, 999999, false), false)
})

test('outro: delays while trackTimeMs is still before latestEventTime', () => {
  assert.equal(shouldDelayResultsForStoryboard(5000, 0, false), true)
  assert.equal(shouldDelayResultsForStoryboard(5000, 4999, false), true)
})

test('outro: stops delaying once trackTimeMs reaches latestEventTime', () => {
  assert.equal(shouldDelayResultsForStoryboard(5000, 5000, false), false)
  assert.equal(shouldDelayResultsForStoryboard(5000, 6000, false), false)
})

test('outro: skipRequested short-circuits to "do not delay" even mid-storyboard', () => {
  assert.equal(shouldDelayResultsForStoryboard(5000, 100, true), false)
})
