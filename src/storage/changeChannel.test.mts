/**
 * 300：改动通知通道（`createChangeChannel`）的登记与分发，以及「改动收尾」`after`：不论改动成功还是失败都通知一次。
 * 库的通道（`localLibraryChanged.ts`）与模组预设的通道（`mods/modPresetsChanged.ts`）都是它的实例，两条互不串台。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChangeChannel } from './changeChannel.ts'
import { onLocalLibraryChanged, notifyLocalLibraryChanged, afterLocalLibraryChange } from './localLibraryChanged.ts'
import { onModPresetsChanged, notifyModPresetsChanged, afterModPresetsChange } from '../mods/modPresetsChanged.ts'

test('通道：每个订阅者各收到一次；取消订阅后不再收到', () => {
  const channel = createChangeChannel()
  let a = 0
  let b = 0
  const offA = channel.subscribe(() => a++)
  const offB = channel.subscribe(() => b++)
  channel.notify()
  assert.equal(a, 1)
  assert.equal(b, 1)
  offA()
  channel.notify()
  assert.equal(a, 1)
  assert.equal(b, 2)
  offB()
})

test('通道：回调里取消订阅不影响这一轮（遍历的是快照）', () => {
  const channel = createChangeChannel()
  let later = 0
  let offLater: () => void = () => {}
  channel.subscribe(() => offLater())
  offLater = channel.subscribe(() => later++)
  channel.notify()
  assert.equal(later, 1)
  channel.notify()
  assert.equal(later, 1)
})

test('after：改动成功时返回改动的结果，并通知一次', async () => {
  const channel = createChangeChannel()
  let n = 0
  channel.subscribe(() => n++)
  assert.equal(await channel.after(async () => 42), 42)
  assert.equal(n, 1)
})

test('after：改动失败时仍通知一次（删到一半失败，订阅者要照已经变了的库重读），错误原样抛出', async () => {
  const channel = createChangeChannel()
  let n = 0
  channel.subscribe(() => n++)
  const boom = new Error('删到一半')
  await assert.rejects(
    channel.after(async () => {
      throw boom
    }),
    (err: unknown) => err === boom,
  )
  assert.equal(n, 1)
})

test('库的通道与模组预设的通道互不串台', () => {
  let library = 0
  let presets = 0
  const offLibrary = onLocalLibraryChanged(() => library++)
  const offPresets = onModPresetsChanged(() => presets++)
  notifyModPresetsChanged()
  assert.equal(library, 0)
  assert.equal(presets, 1)
  notifyLocalLibraryChanged()
  assert.equal(library, 1)
  assert.equal(presets, 1)
  offLibrary()
  offPresets()
})

test('afterLocalLibraryChange / afterModPresetsChange：各自只通知自己那条通道', async () => {
  let library = 0
  let presets = 0
  const offLibrary = onLocalLibraryChanged(() => library++)
  const offPresets = onModPresetsChanged(() => presets++)
  await afterModPresetsChange(async () => 'done')
  assert.equal(presets, 1)
  assert.equal(library, 0)
  await afterLocalLibraryChange(async () => 'done')
  assert.equal(library, 1)
  assert.equal(presets, 1)
  offLibrary()
  offPresets()
})
