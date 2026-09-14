// 28b-fix 号：opus 核实证伪的 catch 采样问题——`convertBeatmapToCatchObjects` 对 tinyDroplet/
// droplet/banana 三类物件的 `samples` 字段。逐条对照官方源码事实表见 `convert.ts` 文件头注释。
//
// 不改动 `convert.test.mts`（已存在的票据文件，不在本票所有权内）——本文件是新建的，只覆盖
// 28b-fix 号新增的采样正确性断言。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { convertBeatmapToCatchObjects } from './convert.ts'

function catchBeatmap(hitObjectsBlock: string, extra: { sliderMultiplier?: number; sliderTickRate?: number } = {}) {
  const sliderMultiplier = extra.sliderMultiplier ?? 1.4
  const sliderTickRate = extra.sliderTickRate ?? 1
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${sliderMultiplier}
SliderTickRate:${sliderTickRate}

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

test('tinyDroplet 恒不携带任何采样——官方 TinyDroplet 从不赋值 Samples（JuiceStream.cs:96-101）', () => {
  // 长滑条、密集 tick，保证既有 droplet 又有 tinyDroplet（span 500ms 以上时段间距>80ms 才生成）。
  const beatmap = catchBeatmap('100,200,1000,2,0,L|280:200,1,600', { sliderMultiplier: 1.4, sliderTickRate: 1 })
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const tinies = objects.filter((o) => o.kind === 'tinyDroplet')
  assert.ok(tinies.length > 0, '这条滑条应该至少生成一个 tiny droplet——用例本身要先测到东西')
  for (const t of tinies) assert.deepEqual(t.samples, [], `tinyDroplet@${t.time} 不应该携带任何采样`)
})

test('droplet 的采样名恒为 slidertick，其余字段透传原始滑条采样（JuiceStream.cs:81,121）', () => {
  // hitSound=8（clap）+ 显式 normalSet=2(soft) —— `2:0:0:0:` = normalSet:additionSet:index:volume:filename。
  const beatmap = catchBeatmap('100,200,1000,2,8,L|280:200,1,600,0:0,2:0:0:0:')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const droplets = objects.filter((o) => o.kind === 'droplet')
  assert.ok(droplets.length > 0, '应该至少生成一个 droplet')
  for (const d of droplets) {
    for (const s of d.samples) {
      assert.equal(s.name, 'slidertick', `droplet@${d.time} 的采样 name 应该被改成 slidertick`)
    }
    assert.ok(d.samples.length > 0, 'droplet 应该保留原始滑条采样组的条目数（只改 name，不清空)')
  }
})

test('banana：lookupNames 是本模块原创逻辑名（不是官方 Gameplay/... 字符串）、skinOnly=true、playbackRate 按 BananaIndex 递增', () => {
  const beatmap = catchBeatmap('256,200,1000,8,0,1300')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const bananas = objects.filter((o) => o.kind === 'banana')
  assert.ok(bananas.length >= 2, '这条 BananaShower 应该产生至少两个香蕉,用来验证递增的 playbackRate')

  for (let i = 0; i < bananas.length; i++) {
    const b = bananas[i]!
    assert.equal(b.samples.length, 1)
    const sample = b.samples[0]!
    assert.equal(sample.skinOnly, true, 'banana 采样应该跳过谱面自带归档解析')
    assert.deepEqual(sample.lookupNames, ['catch-banana-hit'])
    // 官方字符串不应该出现在任何候选名里——这是本条修复的版权判断核心。
    assert.ok(!sample.lookupNames!.some((n) => n.includes('Gameplay') || n.includes('metronomelow')))
    const expectedRate = 0.77 + i * 0.006
    assert.ok(Math.abs((sample.playbackRate ?? 1) - expectedRate) < 1e-9, `第 ${i} 个香蕉 playbackRate 应该是 ${expectedRate}，实际 ${sample.playbackRate}`)
  }
})

test('28c-B 号：fruit（head/tail/repeat）按节点各自的采样，不再统一用整条滑条的 samples（GetNodeSamples，IHasRepeats.cs:46-48）', () => {
  // 一次 repeat（slides=2）：三个节点 head/repeat/tail 各给不同的 hitSound，逐条边缘声用竖线分隔
  // （`edgeSounds`），逐条边缘 bank 用竖线分隔（`edgeSets`，`normalSet:additionSet`）。
  // head=clap(8)/soft(2)，repeat=whistle(2)/normal(1)，tail=finish(4)/drum(3)。
  const beatmap = catchBeatmap('100,200,1000,2,0,L|280:200,2,300,8|2|4,2:0|1:0|3:0,0:0:0:0:')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const fruits = objects.filter((o) => o.kind === 'fruit').sort((a, b) => a.time - b.time)
  assert.equal(fruits.length, 3, 'head + 1 repeat + tail = 3 个 fruit 节点')

  const head = fruits[0]!
  assert.ok(head.samples.some((s) => s.name === 'hitclap'), 'head 节点应该带 hitclap（edgeSounds 第 0 位）')
  assert.equal(head.samples.find((s) => s.name === 'hitnormal')?.normalSet, 'soft', 'head 节点 normalSet 应该是 soft（edgeSets 第 0 位）')

  const repeat = fruits[1]!
  assert.ok(repeat.samples.some((s) => s.name === 'hitwhistle'), 'repeat 节点应该带 hitwhistle（edgeSounds 第 1 位）')
  assert.equal(repeat.samples.find((s) => s.name === 'hitnormal')?.normalSet, 'normal', 'repeat 节点 normalSet 应该是 normal（edgeSets 第 1 位）')

  const tail = fruits[2]!
  assert.ok(tail.samples.some((s) => s.name === 'hitfinish'), 'tail 节点应该带 hitfinish（edgeSounds 第 2 位）')
  assert.equal(tail.samples.find((s) => s.name === 'hitnormal')?.normalSet, 'drum', 'tail 节点 normalSet 应该是 drum（edgeSets 第 2 位）')
})

test('28c-B 号：fruit 节点数越界（没有写 edgeSounds/edgeSets 时只有 2 个 NodeSamples）时退回整条滑条的 samples（GetNodeSamples 越界分支）', () => {
  // 不写 edgeSounds/edgeSets：nodeSoundTypes/nodeBanks 只有 [soundType, soundType] 两项
  // （parser.ts:861-862 的默认值），slides=3 有 4 个节点（head + 2 repeats + tail）——
  // 中间两个 repeat 节点的 nodeIndex（1、2）都 >= nodeSamples.length（2），应该退回整条滑条的 samples。
  const beatmap = catchBeatmap('100,200,1000,2,8,L|280:200,3,300')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const fruits = objects.filter((o) => o.kind === 'fruit').sort((a, b) => a.time - b.time)
  assert.equal(fruits.length, 4, 'head + 2 repeats + tail = 4 个 fruit 节点')
  for (const f of fruits) {
    assert.ok(f.samples.some((s) => s.name === 'hitclap'), `节点@${f.time} 越界应该退回整条滑条的 samples（hitclap）`)
  }
})

test('banana 采样的 bank/volume 继承自转盘自己的 hitnormal 条目（HitObject.CreateHitSampleInfo）', () => {
  // additionSet:0 normalSet:2(soft) —— hitSound=0（无 addition），确认 normalSet 透传。
  const beatmap = catchBeatmap('256,200,1000,8,0,1300,2:0:0:70:')
  const { objects } = convertBeatmapToCatchObjects(beatmap)
  const bananas = objects.filter((o) => o.kind === 'banana')
  assert.ok(bananas.length > 0)
  for (const b of bananas) {
    const sample = b.samples[0]!
    assert.equal(sample.normalSet, 'soft')
    assert.equal(sample.volume, 70)
  }
})
