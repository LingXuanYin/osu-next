import { test } from 'node:test'
import assert from 'node:assert/strict'
import { beatSnapTimeFor } from './beatSnapPart.ts'

test('beatSnapTimeFor：单键用 time', () => {
  assert.equal(beatSnapTimeFor('tap', { kind: 'tap', time: 1234 }), 1234)
})

test('beatSnapTimeFor：长条头用 headTime', () => {
  assert.equal(beatSnapTimeFor('holdHead', { kind: 'hold', headTime: 1000, tailTime: 1500 }), 1000)
})

test('beatSnapTimeFor：长条尾用结束时刻 tailTime（HoldNote.cs:37、:52）', () => {
  assert.equal(beatSnapTimeFor('holdTail', { kind: 'hold', headTime: 1000, tailTime: 1500 }), 1500)
})

test('beatSnapTimeFor：长条身不上色，返回 null（DrawableHoldNoteBody 没有染色代码）', () => {
  assert.equal(beatSnapTimeFor('holdBody', { kind: 'hold', headTime: 1000, tailTime: 1500 }), null)
})
