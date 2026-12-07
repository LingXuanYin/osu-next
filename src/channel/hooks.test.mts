// 渠道扩展点：主干只调这几个函数，注册表默认为空 ⇒ 主干行为不变；只有渠道（neta）注册后才多出东西。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  claimUnhandledFiles,
  extraDifficultyMenuEntries,
  extraPickerAccept,
  nowPlayingActions,
  registerDifficultyAction,
  registerFileClaimer,
  registerNowPlayingAction,
  resetChannelHooksForTest,
  runDifficultyAction,
} from './hooks.ts'

const file = (name: string) => ({ name, arrayBuffer: async () => new ArrayBuffer(0) })

test('没注册时：文件原样返回，菜单没有额外项，accept 不加东西，动作不认领', () => {
  resetChannelHooksForTest()
  const files = [file('a.osz'), file('b.mp3')]
  assert.deepEqual(claimUnhandledFiles(files), files)
  assert.deepEqual(extraDifficultyMenuEntries(), [])
  assert.deepEqual(extraPickerAccept(), [])
  assert.equal(runDifficultyAction('neta-rewrite', { setId: 's', difficultyFilename: 'd.osu' }), false)
})

test('认领器拿走它要的文件，其余文件原样还给主干', () => {
  resetChannelHooksForTest()
  const seen: string[][] = []
  registerFileClaimer({
    accept: ['.mp3', '.ogg'],
    claim: (files) => {
      seen.push(files.map((f) => f.name))
      return files.filter((f) => /\.(mp3|ogg)$/i.test(f.name))
    },
  })
  const rest = claimUnhandledFiles([file('a.osz'), file('b.MP3'), file('c.ogg'), file('d.osk')])
  assert.deepEqual(rest.map((f) => f.name), ['a.osz', 'd.osk'])
  assert.deepEqual(seen, [['a.osz', 'b.MP3', 'c.ogg', 'd.osk']])
  assert.deepEqual(extraPickerAccept(), ['.mp3', '.ogg'])
})

test('认领器抛错不影响主干导入：文件全部原样返回', () => {
  resetChannelHooksForTest()
  registerFileClaimer({
    accept: [],
    claim: () => {
      throw new Error('boom')
    },
  })
  const files = [file('a.osz')]
  assert.deepEqual(claimUnhandledFiles(files), files)
})

test('难度动作：菜单项前面带一条分隔线；按 id 分发，返回是否认领', () => {
  resetChannelHooksForTest()
  const calls: unknown[] = []
  registerDifficultyAction({ id: 'neta-rewrite', label: '让 Agent 重写', run: (target) => calls.push(target) })
  assert.deepEqual(extraDifficultyMenuEntries(), [
    { kind: 'spacer' },
    { kind: 'item', id: 'neta-rewrite', label: '让 Agent 重写', tone: 'standard' },
  ])
  assert.equal(runDifficultyAction('play', { setId: 's', difficultyFilename: 'd.osu' }), false)
  assert.equal(runDifficultyAction('neta-rewrite', { setId: 's', difficultyFilename: 'd.osu' }), true)
  assert.deepEqual(calls, [{ setId: 's', difficultyFilename: 'd.osu' }])
})

test('正在播放动作是一个 store：先订阅后注册也能收到', () => {
  resetChannelHooksForTest()
  const snapshots: number[] = []
  const unsubscribe = nowPlayingActions.subscribe((list) => snapshots.push(list.length))
  registerNowPlayingAction({ id: 'neta-rewrite', label: '让 Agent 重写', run: () => {} })
  unsubscribe()
  registerNowPlayingAction({ id: 'other', label: 'x', run: () => {} })
  assert.deepEqual(snapshots, [0, 1])
})
