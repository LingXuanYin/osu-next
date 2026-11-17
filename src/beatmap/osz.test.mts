/**
 * `osz.ts` 的行为测试：全部用 `fflate.zipSync` 现造的合成归档（MIT，不依赖任何真实社区谱面），
 * 不依赖 DOM——`yieldToEventLoop` 在 Node 里天然退回 `setTimeout(resolve, 0)`（见其文档），这正是
 * 本文件用来断言"主线程确实让出过"的钩子。
 *
 * 覆盖 10 号票验收清单里落在本文件的三条：
 *   1. 大包导入不冻结页面——断言让出次数随归档体积增长（`yields-large-archive`）。
 *   2. 同一谱面集的多个难度不会同时常驻解析结果——`DifficultyHandle.load()` 不做 memoization
 *      （每次调用返回不同的对象引用）。
 *   3. 坏 .osu 或坏难度不中断整包导入——一个难度解析失败，其余难度仍然正常出现在结果里。
 * 另外覆盖：星级计算器是可选注入依赖（缺省不阻塞、抛错不阻塞）、`loadOszNarrow` 只解压
 * .osu/.osb/被引用的背景音频而跳过视频与未被引用的 storyboard 贴图、`loadOszDifficulty`
 * 只解析点名的那一个难度（43d R6a 第 11 条）、`getArchiveFile` 的大小写/斜杠归一化查找。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { loadOsz, loadOszDifficulty, loadOszNarrow, getArchiveFile, LOAD_OSZ_CHUNK_BYTES } from './osz.ts'

const encoder = new TextEncoder()

/** `validOsu` / 窄解压用例那份谱面的官方主故事板文件名：`Artist - Title (Creator).osb`（`WorkingBeatmapCache.cs:354-361`）。 */
const MAIN_OSB = 'Test Artist - Test Track (Test Creator).osb'

function validOsu(overrides: Partial<{ title: string; version: string; beatmapSetId: number }> = {}): Uint8Array {
  const title = overrides.title ?? 'Test Track'
  const version = overrides.version ?? 'Normal'
  const beatmapSetId = overrides.beatmapSetId
  const lines = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.mp3',
    'Mode: 0',
    '',
    '[Metadata]',
    `Title:${title}`,
    'Artist:Test Artist',
    'Creator:Test Creator',
    `Version:${version}`,
    ...(beatmapSetId !== undefined ? [`BeatmapSetID:${beatmapSetId}`] : []),
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,2,0,50,1,0',
    '',
    '[HitObjects]',
    '100,100,1000,1,0,0:0:0:0:',
    '200,100,1500,1,0,0:0:0:0:',
    '',
  ]
  return encoder.encode(lines.join('\n'))
}

/** 长度用例的谱面：头部与 validOsu 同一套参数（SliderMultiplier 1.4，唯一 timing point beatLength 500，
 *  即 SV 1 时滑条速度 0.28 px/ms），物件表由调用方给。 */
function beatmapWithObjects(mode: 0 | 3, objectLines: string[]): Uint8Array {
  const lines = [
    'osu file format v14', '', '[General]', 'AudioFilename: audio.mp3', `Mode: ${mode}`, '',
    '[Metadata]', 'Title:Length', 'Artist:Test Artist', 'Creator:Test Creator', 'Version:Len', '',
    '[Difficulty]', 'HPDrainRate:5', 'CircleSize:4', 'OverallDifficulty:5', 'ApproachRate:5',
    'SliderMultiplier:1.4', 'SliderTickRate:1', '',
    '[TimingPoints]', '0,500,4,2,0,50,1,0', '', '[HitObjects]', ...objectLines, '',
  ]
  return encoder.encode(lines.join('\n'))
}

test('lengthMs: 滑条是最后一个物件且结尾最晚时，长度到滑条结束为止，不到它的起点（D324；官方 IBeatmap.cs:189-204）', async () => {
  // 滑条 1200ms、直线 98px ⇒ 时长 98 / (100·1.4/500) = 350ms，结束于 1550；首物件 1000。正确值 550。
  // 旧实现取最后一个物件（滑条）的起点 1200 ⇒ 200。
  const archive = await loadOsz(zipSync({
    'slider.osu': beatmapWithObjects(0, [
      '100,100,1000,1,0,0:0:0:0:',
      '100,100,1200,2,0,L|198:100,1,98',
    ]),
  }).buffer as ArrayBuffer)
  assert.equal(archive.difficulties.get('slider.osu')?.meta.lengthMs, 550)
})

test('lengthMs: mania 长条不是最后一个物件时，取所有物件结束时刻的最大值（长条 endTime 2500），不取最后一个物件（圆圈 2000）的起点（D324）', async () => {
  // 正确值 2500 − 1000 = 1500。旧实现取最后一个物件 2000 ⇒ 1000。
  const archive = await loadOsz(zipSync({
    'mania.osu': beatmapWithObjects(3, [
      '64,192,1000,128,0,2500:0:0:0:0:',
      '448,192,2000,1,0,0:0:0:0:',
    ]),
  }).buffer as ArrayBuffer)
  assert.equal(archive.difficulties.get('mania.osu')?.meta.lengthMs, 1500)
})

test('loadOsz: 一份归档里的多个难度都能正确解析出 meta', async () => {
  const archive = await loadOsz(
    zipSync({
      'easy.osu': validOsu({ version: 'Easy' }),
      'hard.osu': validOsu({ version: 'Hard' }),
      'audio.mp3': new Uint8Array([1, 2, 3]),
    }).buffer as ArrayBuffer,
  )

  assert.equal(archive.difficulties.size, 2)
  assert.equal(archive.difficulties.get('easy.osu')?.meta.version, 'Easy')
  assert.equal(archive.difficulties.get('hard.osu')?.meta.version, 'Hard')
  assert.equal(archive.difficulties.get('easy.osu')?.meta.mode, 'osu')
  assert.equal(archive.difficulties.get('easy.osu')?.meta.title, 'Test Track')
  // BPM 与时长确实是从 timingPoints/hitObjects 算出来的，不是留空的占位——夹具里唯一一条
  // timing point 是 beatLength=500（120 BPM），两个物件相隔 500ms。
  assert.equal(archive.difficulties.get('easy.osu')?.meta.bpmMin, 120)
  assert.equal(archive.difficulties.get('easy.osu')?.meta.bpmMax, 120)
  assert.equal(archive.difficulties.get('easy.osu')?.meta.lengthMs, 500)
  // meta 不含 hitObjects——只应包含浏览/排序需要的字段。
  assert.equal('hitObjects' in (archive.difficulties.get('easy.osu')?.meta as object), false)
})

test('loadOsz: 一份难度内容异常（连表头都没有的空字节）不影响其余难度正常收录', async () => {
  // parseBeatmap 本身是 CLAUDE.md 记录的"总函数"（08 号票的范围：坏行跳过、连空输入都回退成
  // 默认值而不是抛异常），所以在 osz.ts 这一层几乎不可能真的用纯文本内容触发它向上抛错——这里
  // 验证的是"即使某个难度的解析结果空得几乎没用（0 物件、标题是默认值），也照样被正常收录、不
  // 会被当成异常吞掉、也不会影响同一归档里其它难度"，与"坏 .osz 整档打不开"（见 storage/import.ts
  // 的测试，那里用真正非法的 zip 字节触发 unzipSync 抛错）互补，合起来覆盖 10 号票验收清单里
  // "坏 .osz 或坏难度不中断整包导入"这一条的两个子情形。
  const archive = await loadOsz(
    zipSync({
      'good.osu': validOsu({ version: 'Good' }),
      'empty.osu': new Uint8Array(0),
    }).buffer as ArrayBuffer,
  )

  assert.equal(archive.difficulties.size, 2)
  assert.equal(archive.difficulties.get('good.osu')?.meta.version, 'Good')
  assert.ok(archive.difficulties.has('empty.osu'))
})

test('loadOsz: DifficultyHandle.load() 不做 memoization——每次调用都是新对象、重新解析', async () => {
  const archive = await loadOsz(zipSync({ 'diff.osu': validOsu() }).buffer as ArrayBuffer)
  const handle = archive.difficulties.get('diff.osu')
  assert.ok(handle)

  const first = await handle!.load()
  const second = await handle!.load()

  // 同一份归档、同一个难度、连续两次 load()：内容相等，但不是同一个对象引用——证明没有缓存
  // 已解析结果，"常驻的是字节，延迟的是解析"这条 2026-07 OOM 修法在类型/行为两层都站得住。
  assert.notStrictEqual(first, second)
  assert.deepEqual(first.hitObjects.length, second.hitObjects.length)
  assert.equal(first.metadata.title, second.metadata.title)
})

test('loadOsz: 星级计算器是可选注入——缺省时留 0，抛错时也不中断整包导入', async () => {
  const archiveNoCalculator = await loadOsz(zipSync({ 'diff.osu': validOsu() }).buffer as ArrayBuffer)
  assert.equal(archiveNoCalculator.difficulties.get('diff.osu')?.meta.starRating, 0)

  const archiveThrowing = await loadOsz(zipSync({ 'diff.osu': validOsu() }).buffer as ArrayBuffer, {
    calculateStarRating: () => {
      throw new Error('计算器坏了')
    },
  })
  assert.equal(archiveThrowing.difficulties.size, 1)
  assert.equal(archiveThrowing.difficulties.get('diff.osu')?.meta.starRating, 0)

  const archiveWithCalculator = await loadOsz(zipSync({ 'diff.osu': validOsu() }).buffer as ArrayBuffer, {
    calculateStarRating: async (beatmap) => (beatmap.metadata.title === 'Test Track' ? 4.2 : 0),
  })
  assert.equal(archiveWithCalculator.difficulties.get('diff.osu')?.meta.starRating, 4.2)
})

test('loadOsz: 大包导入让出主线程的次数比小包多（分块预算真的在起作用）', async () => {
  const originalSetTimeout = globalThis.setTimeout
  let yieldCalls = 0
  // yieldToEventLoop 在没有 requestAnimationFrame 的环境（Node）里退回 setTimeout(resolve, 0)——
  // 用这个钩子数"确实让出过几次"，不用真的量墙钟时间。
  // 测试用途的临时替身，签名故意比真实 setTimeout 窄。
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === 0) yieldCalls++
    return originalSetTimeout(fn, ms)
  }) as typeof setTimeout

  try {
    yieldCalls = 0
    await loadOsz(zipSync({ 'diff.osu': validOsu() }).buffer as ArrayBuffer)
    const smallArchiveYields = yieldCalls

    yieldCalls = 0
    const bigPayload = new Uint8Array(LOAD_OSZ_CHUNK_BYTES * 2)
    await loadOsz(
      zipSync({
        'diff.osu': validOsu(),
        'video.avi': bigPayload,
      }).buffer as ArrayBuffer,
    )
    const bigArchiveYields = yieldCalls

    // 小包也会让出（每个难度固定让出一次），但大包因为跨过字节预算线，必须多让出至少一次——
    // 否则说明分块预算根本没在生效，退化回了一次不可中断的整档 inflate。
    assert.ok(
      bigArchiveYields > smallArchiveYields,
      `大包应比小包让出更多次事件循环，实际 大包=${bigArchiveYields} 小包=${smallArchiveYields}`,
    )
  } finally {
    globalThis.setTimeout = originalSetTimeout
  }
})

test('loadOszNarrow: 分块预算对窄解压同样生效——.osb 是窄路径唯一会被真正 inflate 的大 entry', async () => {
  // `importOszFiles`（storage/import.ts）导入时走的是 loadOszNarrow，不是 loadOsz——上一条测试只
  // 证明了 loadOsz 那条路径的分块预算在起作用，这一条专门补上"导入实际调用的那条路径"。用一个大
  // .osb 而不是大 video：video 从第一遍 filter 就被排除，永远不会进 unzipChunked 的产出字节统计；
  // .osb 会被 Pass 1 的窄 filter 选中（只是不解析其内容），是窄路径里唯一能真正撑起预算线的大 entry。
  const originalSetTimeout = globalThis.setTimeout
  let yieldCalls = 0
  // 测试用途的临时替身，签名故意比真实 setTimeout 窄。
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === 0) yieldCalls++
    return originalSetTimeout(fn, ms)
  }) as typeof setTimeout

  try {
    yieldCalls = 0
    await loadOszNarrow(zipSync({ 'diff.osu': validOsu() }).buffer as ArrayBuffer)
    const smallArchiveYields = yieldCalls

    yieldCalls = 0
    const bigStoryboard = encoder.encode('//'.repeat((LOAD_OSZ_CHUNK_BYTES * 2) / 2))
    await loadOszNarrow(
      zipSync({
        'diff.osu': validOsu(),
        'story.osb': bigStoryboard,
      }).buffer as ArrayBuffer,
    )
    const bigArchiveYields = yieldCalls

    assert.ok(
      bigArchiveYields > smallArchiveYields,
      `大 .osb 应比小包让出更多次事件循环，实际 大包=${bigArchiveYields} 小包=${smallArchiveYields}`,
    )
  } finally {
    globalThis.setTimeout = originalSetTimeout
  }
})

test('loadOszNarrow: 只解压 .osu/.osb 与被引用的背景音频，视频与未被引用的贴图不解压', async () => {
  const osu = encoder.encode(
    [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.mp3',
      'Mode: 0',
      '',
      '[Metadata]',
      'Title:Test Track',
      'Artist:Test Artist',
      'Creator:Test Creator',
      'Version:Normal',
      '',
      '[Difficulty]',
      'HPDrainRate:5',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:5',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[Events]',
      '0,0,"bg.jpg",0,0',
      'Video,0,"video.avi"',
      '',
      '[TimingPoints]',
      '0,500,4,2,0,50,1,0',
      '',
      '[HitObjects]',
      '100,100,1000,1,0,0:0:0:0:',
      '',
    ].join('\n'),
  )

  const archive = await loadOszNarrow(
    zipSync({
      'diff.osu': osu,
      [MAIN_OSB]: encoder.encode('[Events]\n'),
      'audio.mp3': new Uint8Array([1, 2, 3]),
      'bg.jpg': new Uint8Array([4, 5, 6]),
      'video.avi': new Uint8Array(2000), // 被引用为视频——绝不能被解压
      'sb-sprite.png': new Uint8Array([7, 8, 9]), // storyboard 贴图，没被 .osu 直接引用——不解压
    }).buffer as ArrayBuffer,
  )

  assert.equal(archive.difficulties.size, 1)
  assert.equal(archive.difficulties.get('diff.osu')?.meta.hasStoryboard, true)
  assert.ok(getArchiveFile(archive, 'diff.osu'))
  assert.ok(getArchiveFile(archive, MAIN_OSB))
  assert.ok(getArchiveFile(archive, 'audio.mp3'))
  assert.ok(getArchiveFile(archive, 'bg.jpg'))
  assert.equal(getArchiveFile(archive, 'video.avi'), undefined)
  assert.equal(getArchiveFile(archive, 'sb-sprite.png'), undefined)
})

test('getArchiveFile: 大小写与反斜杠差异不影响查找', async () => {
  const archive = await loadOsz(zipSync({ 'Sub\\BG.JPG': new Uint8Array([1, 2, 3]) }).buffer as ArrayBuffer)
  assert.deepEqual(getArchiveFile(archive, 'sub/bg.jpg'), new Uint8Array([1, 2, 3]))
})

test('loadOszDifficulty: 只解析点名的那个难度，找不到时返回 null', async () => {
  // 归档里同时有两个难度与一个 4KB 的假音频：点名 `hard.osu` 时另外两个条目一个字节都不该被
  // inflate（这条精简路径的存在意义就是不必为"看详情"解压整包）。
  const zip = zipSync({
    'easy.osu': validOsu({ version: 'Easy' }),
    'hard.osu': validOsu({ version: 'Hard' }),
    'audio.mp3': new Uint8Array(4096),
  })

  const hard = await loadOszDifficulty(zip.buffer as ArrayBuffer, 'hard.osu')
  // 返回的是**解析后的 Beatmap**（不是 `loadOszNarrow` 的 meta 快照），所以这里能读到
  // hitObjects；`Version` 用来确认取到的确实是点名的那一个，而不是归档里的第一个 `.osu`。
  assert.ok(hard)
  assert.equal(hard.metadata.version, 'Hard')
  assert.equal(hard.hitObjects.length, 2)
  assert.equal(hard.general.mode, 'osu')

  // 归档里没有这个名字的难度：返回 null，而不是随便给一个。
  assert.equal(await loadOszDifficulty(zip.buffer as ArrayBuffer, 'extra.osu'), null)
  // 大小写/斜杠方向归一化与 `getArchiveFile` 是同一套规则。
  assert.equal((await loadOszDifficulty(zip.buffer as ArrayBuffer, 'HARD.OSU'))?.metadata.version, 'Hard')
})

// 85：`hasStoryboard` 与游玩同一口径——游玩只读主故事板文件名的 `.osb`（48t，`WorkingBeatmapCache.cs:306-312`），
// 所以只有「存在相符的 .osb」或「.osu 自带内联故事板事件」才算有故事板。三条加载路径（完整 / 窄 / 惰性）结果必须一致。
async function hasStoryboardOnAllPaths(files: Record<string, Uint8Array>): Promise<boolean[]> {
  const buffer = zipSync(files).buffer as ArrayBuffer
  const stars = async () => 1
  const full = await loadOsz(buffer, { calculateStarRating: stars })
  const narrow = await loadOszNarrow(buffer, { calculateStarRating: stars })
  const lazy = await loadOsz(buffer)
  return [full, narrow, lazy].map((a) => a.difficulties.get('diff.osu')!.meta.hasStoryboard)
}

test('hasStoryboard: 只带文件名不相符的 .osb 时为 false（三条路径一致）', async () => {
  const result = await hasStoryboardOnAllPaths({
    'diff.osu': validOsu(),
    'story.osb': encoder.encode('[Events]\n'),
  })
  assert.deepEqual(result, [false, false, false])
})

test('hasStoryboard: 带相符主故事板文件名的 .osb 时为 true（三条路径一致）', async () => {
  const result = await hasStoryboardOnAllPaths({
    'diff.osu': validOsu(),
    [MAIN_OSB.toUpperCase().replace('.OSB', '.osb')]: encoder.encode('[Events]\n'),
  })
  assert.deepEqual(result, [true, true, true])
})

test('hasStoryboard: 只有 .osu 内联故事板事件、没有 .osb 时为 true（三条路径一致）', async () => {
  const inline = encoder.encode(
    new TextDecoder()
      .decode(validOsu())
      .replace('[TimingPoints]', '[Events]\nSprite,Background,Centre,"a.png",320,240\n F,0,0,100,0,1\n\n[TimingPoints]'),
  )
  const result = await hasStoryboardOnAllPaths({ 'diff.osu': inline })
  assert.deepEqual(result, [true, true, true])
})

test('hasStoryboard: 既无 .osb 也无内联事件时为 false', async () => {
  assert.deepEqual(await hasStoryboardOnAllPaths({ 'diff.osu': validOsu() }), [false, false, false])
})
