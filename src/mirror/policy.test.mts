// 镜像选择策略（#31 所有者裁定，2026-12-01）的单测。期望值照 issue 正文逐条写。
import test from 'node:test'
import assert from 'node:assert/strict'
import { browseAutoLabel, createSessionPick, effectiveBrowseSetting, planDownload, planSearch, resolveDownloadMirrorSetting, sanitizeBrowseSetting, sanitizeMirrorSetting } from './policy.ts'

/** 可控随机：依次吐出给定的值（循环）。 */
function seq(...values: number[]): () => number {
  let i = 0
  return () => values[i++ % values.length]!
}

test('搜索：自动模式，本次会话挑中的先试，失败换另一个，两个都失败退到 SayoBot', () => {
  const pick = createSessionPick(seq(0.1))
  assert.deepEqual(planSearch('auto', pick), ['mino', 'osudirect', 'sayobot'])
  const pick2 = createSessionPick(seq(0.9))
  assert.deepEqual(planSearch('auto', pick2), ['osudirect', 'mino', 'sayobot'])
})

test('搜索：会话挑选是惰性的，第一次用到才抽一次，之后不变', () => {
  let calls = 0
  const pick = createSessionPick(() => (calls++, 0.9))
  assert.equal(calls, 0)
  assert.equal(pick.current(), 'osudirect')
  assert.equal(pick.current(), 'osudirect')
  assert.equal(calls, 1)
})

test('搜索：某个镜像成功后，它成为本会话的首选（不在每次搜索时重复等失败的那家超时）', () => {
  const pick = createSessionPick(seq(0.1))
  assert.equal(pick.current(), 'mino')
  pick.succeeded('osudirect')
  assert.deepEqual(planSearch('auto', pick), ['osudirect', 'mino', 'sayobot'])
  pick.succeeded('sayobot') // 兜底成功不改首选
  assert.equal(pick.current(), 'osudirect')
})

test('搜索：锁定一个镜像时只试它，不换', () => {
  const pick = createSessionPick(seq(0.1))
  assert.deepEqual(planSearch('osudirect', pick), ['osudirect'])
  assert.deepEqual(planSearch('mino', pick), ['mino'])
})

test('下载：没有视频的集合，随机选 Mino 或 osu.direct，失败换另一个，不去 SayoBot', () => {
  const a = planDownload({ setting: 'auto', hasVideo: false, noVideo: true, random: seq(0.1) })
  assert.deepEqual(a, [
    { mirror: 'mino', noVideo: false, notes: [] },
    { mirror: 'osudirect', noVideo: false, notes: [] },
  ])
  const b = planDownload({ setting: 'auto', hasVideo: false, noVideo: true, random: seq(0.9) })
  assert.deepEqual(
    b.map((x) => x.mirror),
    ['osudirect', 'mino'],
  )
})

test('下载：有视频且「无视频」开着，固定 Mino /d/<id>n → osu.direct（含视频、更大）→ SayoBot（很慢），不随机', () => {
  for (const r of [0.1, 0.9]) {
    const plan = planDownload({ setting: 'auto', hasVideo: true, noVideo: true, random: seq(r) })
    assert.deepEqual(plan, [
      { mirror: 'mino', noVideo: true, notes: [] },
      { mirror: 'osudirect', noVideo: false, notes: ['includesVideo'] },
      { mirror: 'sayobot', noVideo: true, notes: ['verySlow'] },
    ])
  }
})

test('下载：有视频但「无视频」关着，在 Mino 与 osu.direct 之间随机，各自要完整包', () => {
  const plan = planDownload({ setting: 'auto', hasVideo: true, noVideo: false, random: seq(0.9) })
  assert.deepEqual(plan, [
    { mirror: 'osudirect', noVideo: false, notes: [] },
    { mirror: 'mino', noVideo: false, notes: [] },
  ])
})

test('下载：镜像没给视频标记（SayoBot 搜索的卡片）时按「可能有视频」处理', () => {
  const plan = planDownload({ setting: 'auto', hasVideo: null, noVideo: true, random: seq(0.9) })
  assert.deepEqual(
    plan.map((x) => x.mirror),
    ['mino', 'osudirect', 'sayobot'],
  )
})

test('下载：锁定 Mino 时只试它，无视频照用；锁定 osu.direct 且要无视频、集合有视频时明说它没有无视频版', () => {
  assert.deepEqual(planDownload({ setting: 'mino', hasVideo: true, noVideo: true, random: seq(0.5) }), [{ mirror: 'mino', noVideo: true, notes: [] }])
  assert.deepEqual(planDownload({ setting: 'osudirect', hasVideo: true, noVideo: true, random: seq(0.5) }), [
    { mirror: 'osudirect', noVideo: false, notes: ['noVideoUnavailable'] },
  ])
  // 没有视频的集合不需要无视频版，不提这件事。
  assert.deepEqual(planDownload({ setting: 'osudirect', hasVideo: false, noVideo: true, random: seq(0.5) }), [
    { mirror: 'osudirect', noVideo: false, notes: [] },
  ])
})

test('设置值：不认识的存储值回到 auto', () => {
  assert.equal(sanitizeMirrorSetting('mino'), 'mino')
  assert.equal(sanitizeMirrorSetting('osudirect'), 'osudirect')
  assert.equal(sanitizeMirrorSetting('sayobot'), 'auto')
  assert.equal(sanitizeMirrorSetting(42), 'auto')
})


test('下载：锁定且集合没有视频（hasVideo=false），无视频开着也不要无视频版，也不提无视频', () => {
  assert.deepEqual(planDownload({ setting: 'mino', hasVideo: false, noVideo: true, random: seq(0.5) }), [{ mirror: 'mino', noVideo: false, notes: [] }])
  assert.deepEqual(planDownload({ setting: 'osudirect', hasVideo: false, noVideo: true, random: seq(0.5) }), [{ mirror: 'osudirect', noVideo: false, notes: [] }])
})

test('下载：锁定且「无视频」关着，锁 Mino 要完整包，锁 osu.direct 不提无视频', () => {
  assert.deepEqual(planDownload({ setting: 'mino', hasVideo: true, noVideo: false, random: seq(0.5) }), [{ mirror: 'mino', noVideo: false, notes: [] }])
  assert.deepEqual(planDownload({ setting: 'osudirect', hasVideo: true, noVideo: false, random: seq(0.5) }), [{ mirror: 'osudirect', noVideo: false, notes: [] }])
})

test('下载：锁定且镜像没给视频标记（hasVideo=null）按「可能有视频」：Mino 请求无视频版，osu.direct 明说没有', () => {
  assert.deepEqual(planDownload({ setting: 'mino', hasVideo: null, noVideo: true, random: seq(0.5) }), [{ mirror: 'mino', noVideo: true, notes: [] }])
  assert.deepEqual(planDownload({ setting: 'osudirect', hasVideo: null, noVideo: true, random: seq(0.5) }), [{ mirror: 'osudirect', noVideo: false, notes: ['noVideoUnavailable'] }])
})

test('随机值的边界：正好 0.5 归 osu.direct（判据是 < 0.5），下载与会话首选一致', () => {
  const plan = planDownload({ setting: 'auto', hasVideo: false, noVideo: false, random: seq(0.5) })
  assert.deepEqual(
    plan.map((x) => x.mirror),
    ['osudirect', 'mino'],
  )
  assert.equal(createSessionPick(seq(0.5)).current(), 'osudirect')
  assert.equal(createSessionPick(seq(0.4999)).current(), 'mino')
})

test('下载源：存过就用存的值（与浏览源互不影响），读坏值回落自动', () => {
  assert.equal(resolveDownloadMirrorSetting('osudirect', 'mino'), 'osudirect')
  assert.equal(resolveDownloadMirrorSetting('auto', 'mino'), 'auto')
  assert.equal(resolveDownloadMirrorSetting('mino', 'auto'), 'mino')
  assert.equal(resolveDownloadMirrorSetting('sayobot', 'mino'), 'auto')
  assert.equal(resolveDownloadMirrorSetting(42, 'osudirect'), 'auto')
})

test('下载源迁移：没存过（拆分之前的老设置）时取浏览源的值，锁了 Mino 的人下载仍锁 Mino；新用户两项都是自动', () => {
  assert.equal(resolveDownloadMirrorSetting(null, 'mino'), 'mino')
  assert.equal(resolveDownloadMirrorSetting(undefined, 'osudirect'), 'osudirect')
  assert.equal(resolveDownloadMirrorSetting(null, 'auto'), 'auto')
  assert.equal(resolveDownloadMirrorSetting(null, 'garbage'), 'auto')
})

// ---- #133：官方搜索作为浏览源 ----

test('#133 浏览源设置值：多一个 official；老值不变，不认识的回到 auto', () => {
  for (const v of ['auto', 'mino', 'osudirect', 'official'] as const) assert.equal(sanitizeBrowseSetting(v), v)
  assert.equal(sanitizeBrowseSetting('sayobot'), 'auto')
  assert.equal(sanitizeBrowseSetting(undefined), 'auto')
  assert.equal(sanitizeBrowseSetting('OFFICIAL'), 'auto')
})

test('#133 中转没启用时存着的 official 按自动处理；启用时照旧', () => {
  assert.equal(effectiveBrowseSetting('official', false), 'auto')
  assert.equal(effectiveBrowseSetting('official', true), 'official')
  assert.equal(effectiveBrowseSetting('mino', false), 'mino')
  assert.equal(effectiveBrowseSetting('auto', true), 'auto')
})

test('#133 自动：已登录先官方，失败走镜像链（会话首选 → 另一个 → SayoBot）；未登录不含官方', () => {
  assert.deepEqual(planSearch('auto', createSessionPick(seq(0.1)), true), ['official', 'mino', 'osudirect', 'sayobot'])
  assert.deepEqual(planSearch('auto', createSessionPick(seq(0.9)), true), ['official', 'osudirect', 'mino', 'sayobot'])
  assert.deepEqual(planSearch('auto', createSessionPick(seq(0.1)), false), ['mino', 'osudirect', 'sayobot'])
  assert.deepEqual(planSearch('auto', createSessionPick(seq(0.1))), ['mino', 'osudirect', 'sayobot'])
})

test('#133 锁定官方：只试官方、不换（登没登录都一样：没登录时由调用方先显示登录提示，客户端也只会拿到「未登录」失败，不碰镜像）', () => {
  assert.deepEqual(planSearch('official', createSessionPick(seq(0.1)), true), ['official'])
  assert.deepEqual(planSearch('official', createSessionPick(seq(0.1)), false), ['official'])
  // 锁定镜像时登录与否不影响
  assert.deepEqual(planSearch('mino', createSessionPick(seq(0.1)), true), ['mino'])
})

test('#133 下载源不认 official：浏览源存的是 official、下载源没存过时，下载按自动', () => {
  assert.equal(resolveDownloadMirrorSetting(null, 'official'), 'auto')
  assert.equal(resolveDownloadMirrorSetting('official', 'mino'), 'auto')
  assert.equal(sanitizeMirrorSetting('official'), 'auto')
})

// ---- #136 浏览源「自动」一项的说法 ----

test('#136 浏览源「自动」：中转启用且已登录 → 官方优先；未登录或中转没启用 → 维持随机的说法', () => {
  assert.equal(browseAutoLabel(true, true), 'officialFirst', '中转启用、已登录：自动先走官方（planSearch 把 official 排在镜像链前）')
  assert.equal(browseAutoLabel(true, false), 'random', '中转启用、未登录：只走镜像链')
  assert.equal(browseAutoLabel(false, false), 'random', '中转没启用：没有官方源')
  assert.equal(browseAutoLabel(false, true), 'random', '中转没启用时残留的登录态不算（不会发官方请求）')
  // 与搜索计划一致：说「官方优先」的那一种，计划的第一项就是官方；说「随机」的，计划里没有官方。
  const pick = createSessionPick(() => 0.25)
  assert.equal(planSearch(effectiveBrowseSetting('auto', true), pick, true)[0], 'official')
  assert.ok(!planSearch(effectiveBrowseSetting('auto', true), pick, false).includes('official'))
})
