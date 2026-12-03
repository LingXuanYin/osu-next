/**
 * 点唱机跟着库走（`jukeboxLibrarySync.ts`）：库已变通知到了，就读出现在库里的集合 id，交给点唱机 `retainPresent`。
 * 读的结果按发出的先后落定：先发出的读后回来时，它的结果已经过期，不覆盖后发出的那次。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { syncJukeboxToLibrary } from './jukeboxLibrarySync.ts'
import type { JukeboxTrack } from './jukebox.ts'

/** 让 `readSetIds().then(...)` 链上的微任务跑完。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

test('库已变：读出库里现在的集合 id，交给点唱机 retainPresent', async () => {
  let listener: (() => void) | null = null
  const applied: string[][] = []
  const off = syncJukeboxToLibrary({
    subscribe: (l) => {
      listener = l
      return () => {
        listener = null
      }
    },
    readSetIds: async () => new Set(['c', 'a']),
    player: { retainPresent: (ids) => applied.push([...ids].sort()) },
    report: () => {},
  })
  listener!()
  await settle()
  assert.deepEqual(applied, [['a', 'c']])
  off()
  assert.equal(listener, null, '取消订阅后不再接收库已变')
})

test('先发出的读后回来：过期的结果不覆盖后发出的那次', async () => {
  let listener: (() => void) | null = null
  const applied: string[][] = []
  const resolvers: Array<(ids: Set<string>) => void> = []
  syncJukeboxToLibrary({
    subscribe: (l) => {
      listener = l
      return () => {}
    },
    readSetIds: () => new Promise<Set<string>>((resolve) => resolvers.push(resolve)),
    player: { retainPresent: (ids) => applied.push([...ids].sort()) },
    report: () => {},
  })
  listener!() // 第一次读
  listener!() // 第二次读（更新）
  resolvers[1]!(new Set(['b'])) // 后发出的先回来
  resolvers[0]!(new Set(['a', 'b'])) // 先发出的后回来，已经过期
  await settle()
  assert.deepEqual(applied, [['b']])
})

test('retainPresent 自己抛错：report 接住它（.then(ok).catch(report)），不冒成未处理的拒绝', async () => {
  let listener: (() => void) | null = null
  const reported: unknown[] = []
  const boom = new Error('retainPresent 抛错')
  syncJukeboxToLibrary({
    subscribe: (l) => {
      listener = l
      return () => {}
    },
    readSetIds: async () => new Set(['a']),
    player: {
      retainPresent: () => {
        throw boom
      },
    },
    report: (err) => reported.push(err),
  })
  listener!()
  await settle()
  assert.deepEqual(reported, [boom])
})

test('给了 readTracks：先 retainPresent 拿掉库里没有的，再 addMissing 把库里新增的追加进队列（导入 / 下载之后队列跟着库增长）', async () => {
  let listener: (() => void) | null = null
  const calls: string[] = []
  const newTrack = { id: 'new' } as unknown as JukeboxTrack
  syncJukeboxToLibrary({
    subscribe: (l) => {
      listener = l
      return () => {}
    },
    readSetIds: async () => new Set(['a', 'new']),
    readTracks: async () => [newTrack],
    player: {
      retainPresent: (ids) => calls.push(`retain:${[...ids].sort().join(',')}`),
      addMissing: (tracks) => calls.push(`add:${tracks.map((t) => t.id).join(',')}`),
    },
    report: () => {},
  })
  listener!()
  await settle()
  assert.deepEqual(calls, ['retain:a,new', 'add:new'])
})
