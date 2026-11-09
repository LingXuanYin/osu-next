// 43q：背景图的缓存键与面板取哪张图。选歌页大背景与面板条带用同一个键函数，所以两者是「同一份素材」（同一个集合内容哈希 + 同一个背景文件名）。
// 面板取图规则：谱面 id 最小的难度（官方 `MinBy(OnlineID)`，`PanelBeatmapSet.cs:202`），缺 id 按 −1，并列取顺序里第一个。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backgroundKey, panelBackgroundRequest } from './backgroundKey.ts'

const set = (diffs: Array<{ beatmapId: number; backgroundFile: string | null }>) => ({ id: 'set-9', contentHash: 'abc123', sets: diffs })

test('键 = 集合内容哈希|背景文件名', () => {
  assert.equal(backgroundKey('abc123', 'bg/a.jpg'), 'abc123|bg/a.jpg')
})

test('面板取谱面 id 最小的难度的背景', () => {
  const req = panelBackgroundRequest(
    set([
      { beatmapId: 300, backgroundFile: 'c.jpg' },
      { beatmapId: 100, backgroundFile: 'a.jpg' },
      { beatmapId: 200, backgroundFile: 'b.jpg' },
    ]),
  )
  assert.deepEqual(req, { key: 'abc123|a.jpg', setId: 'set-9', file: 'a.jpg' })
})

test('缺 id（−1）的难度排在有 id 的前面；并列取顺序里第一个', () => {
  const req = panelBackgroundRequest(
    set([
      { beatmapId: 5, backgroundFile: 'five.jpg' },
      { beatmapId: -1, backgroundFile: 'first-local.jpg' },
      { beatmapId: -1, backgroundFile: 'second-local.jpg' },
    ]),
  )
  assert.equal(req?.file, 'first-local.jpg')
})

test('选中的那个难度没有背景文件：面板没有图（不退到别的难度）', () => {
  assert.equal(panelBackgroundRequest(set([{ beatmapId: 1, backgroundFile: null }, { beatmapId: 2, backgroundFile: 'x.jpg' }])), null)
})

test('没有难度：null', () => {
  assert.equal(panelBackgroundRequest(set([])), null)
})
