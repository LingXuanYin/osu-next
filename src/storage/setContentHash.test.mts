/** `computeSetContentHash` 的行为测试：内容相同 ⇒ 哈希相同（且与 entry 顺序无关），内容不同 ⇒
 *  哈希不同，只看 .osu 字节（背景/音频变化不影响它）。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { loadOsz } from '../beatmap/osz.ts'
import { computeSetContentHash } from './setContentHash.ts'

const encoder = new TextEncoder()

function osuBytes(version: string): Uint8Array {
  return encoder.encode(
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
      `Version:${version}`,
      '',
      '[Difficulty]',
      'HPDrainRate:5',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:5',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[HitObjects]',
      '100,100,1000,1,0,0:0:0:0:',
      '',
    ].join('\n'),
  )
}

test('computeSetContentHash: 内容相同的两份归档哈希相同，与 entry 插入顺序无关', async () => {
  const easy = osuBytes('Easy')
  const hard = osuBytes('Hard')

  const archiveA = await loadOsz(zipSync({ 'easy.osu': easy, 'hard.osu': hard }).buffer as ArrayBuffer)
  // 同样两个难度，打包顺序反过来。
  const archiveB = await loadOsz(zipSync({ 'hard.osu': hard, 'easy.osu': easy }).buffer as ArrayBuffer)

  assert.equal(computeSetContentHash(archiveA), computeSetContentHash(archiveB))
})

test('computeSetContentHash: 任意一个难度的字节变化，哈希就必须变化', async () => {
  const archiveA = await loadOsz(zipSync({ 'easy.osu': osuBytes('Easy') }).buffer as ArrayBuffer)
  const archiveB = await loadOsz(zipSync({ 'easy.osu': osuBytes('Easy (edited)') }).buffer as ArrayBuffer)

  assert.notEqual(computeSetContentHash(archiveA), computeSetContentHash(archiveB))
})

test('computeSetContentHash: 只看 .osu 字节，背景/音频内容变化不影响哈希', async () => {
  const easy = osuBytes('Easy')
  const archiveA = await loadOsz(
    zipSync({ 'easy.osu': easy, 'audio.mp3': new Uint8Array([1, 2, 3]) }).buffer as ArrayBuffer,
  )
  const archiveB = await loadOsz(
    zipSync({ 'easy.osu': easy, 'audio.mp3': new Uint8Array([9, 9, 9, 9]) }).buffer as ArrayBuffer,
  )

  assert.equal(computeSetContentHash(archiveA), computeSetContentHash(archiveB))
})
