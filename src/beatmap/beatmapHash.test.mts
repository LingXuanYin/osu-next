/**
 * `computeBeatmapMd5` 的核心不变量测试：哈希取自归档里的**原始字节**，绝不能从
 * `parseBeatmap` 解析出来的结构体重新计算——见 beatmapHash.ts 头注释与 10 号票验收清单第 4 条。
 *
 * 固化方式分两层，互相独立：
 *   1. 直接验证 `computeBeatmapMd5` 的返回值就是 `SparkMD5.ArrayBuffer.hash(原始字节)`，对**任意**
 *      字节都成立——包括根本不是合法 .osu 文本、`parseBeatmap` 都解析不出正经结构的垃圾字节。这
 *      证明函数从未在内部调用过 `parseBeatmap`：如果它真的间接依赖解析结果，垃圾字节要么会走一条
 *      不同的代码路径、要么该断言本身就无从谈起。
 *   2. 两份 `.osu` 字节只有 parseBeatmap 会当作可忽略差异的部分不同（本文件用"文件末尾多一个空
 *      行"）——解析出的结构体字段相同，但哈希必须不同。这条测试锁定的正是"回归成从解析/序列化输出
 *      重算"这个具体错误：一旦有人把实现改成那样，两份文件会因为解析结果相同而错误地得到相同哈希，
 *      这条断言就会从"通过"变"失败"，正好在错误的方向上报警。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import SparkMD5 from 'spark-md5'
import { zipSync } from 'fflate'
import { computeBeatmapMd5 } from './beatmapHash.ts'
import { loadOsz } from './osz.ts'
import { parseBeatmap } from './parser.ts'

const encoder = new TextEncoder()

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer
}

const validOsu = encoder.encode(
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
    '[TimingPoints]',
    '0,500,4,2,0,50,1,0',
    '',
    '[HitObjects]',
    '100,100,1000,1,0,0:0:0:0:',
    '',
  ].join('\n'),
)

test('computeBeatmapMd5: 就是原始字节的 MD5，对合法 .osu 内容成立', async () => {
  const archive = await loadOsz(zipSync({ 'diff.osu': validOsu }).buffer as ArrayBuffer)
  const hash = computeBeatmapMd5(archive, 'diff.osu')
  assert.equal(hash, SparkMD5.ArrayBuffer.hash(toArrayBuffer(validOsu)))
})

test('computeBeatmapMd5: 对完全无法解析成谱面结构的垃圾字节，仍然只是原始字节的 MD5', async () => {
  // 故意用一段 parseBeatmap 解析不出任何正经字段的乱码——如果 computeBeatmapMd5 内部真的绕经
  // parseBeatmap（哪怕只是"先试着解析一下"），这里也不会等于对原始字节直接算出的 MD5。
  const garbage = new Uint8Array([0xff, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x00, 0xff, 0x13, 0x37])
  const archive = await loadOsz(zipSync({ 'garbage.osu': garbage }).buffer as ArrayBuffer)
  const hash = computeBeatmapMd5(archive, 'garbage.osu')
  assert.equal(hash, SparkMD5.ArrayBuffer.hash(toArrayBuffer(garbage)))
})

test('computeBeatmapMd5: 归档里找不到这个文件名时返回 null', async () => {
  const archive = await loadOsz(zipSync({ 'diff.osu': validOsu }).buffer as ArrayBuffer)
  assert.equal(computeBeatmapMd5(archive, 'missing.osu'), null)
})

test('computeBeatmapMd5: 两份「解析结果相同、原始字节不同」的 .osu 必须得到不同哈希', async () => {
  const withTrailingBlankLine = encoder.encode(new TextDecoder().decode(validOsu) + '\n\n')

  // 先证明这个前提为真：两份字节解析出的谱面结构在关键字段上确实相同（末尾空行是解析器会忽略的
  // 差异）——这样"哈希不同"才真的是在验证"哈希来自原始字节"，而不是碰巧两份内容本来就不一样。
  const parsedA = parseBeatmap(new TextDecoder().decode(validOsu))
  const parsedB = parseBeatmap(new TextDecoder().decode(withTrailingBlankLine))
  assert.equal(parsedA.metadata.title, parsedB.metadata.title)
  assert.equal(parsedA.hitObjects.length, parsedB.hitObjects.length)
  assert.deepEqual(parsedA.hitObjects, parsedB.hitObjects)

  const archive = await loadOsz(
    zipSync({
      'a.osu': validOsu,
      'b.osu': withTrailingBlankLine,
    }).buffer as ArrayBuffer,
  )

  const hashA = computeBeatmapMd5(archive, 'a.osu')
  const hashB = computeBeatmapMd5(archive, 'b.osu')
  assert.notEqual(hashA, hashB)
})
