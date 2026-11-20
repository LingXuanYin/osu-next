// 演示谱面的运行时合成。接缝是 `demoOsz` / `demoOsuText` 的输出：确定性、能被导入流程解开、谱面内容固定。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { parseBeatmap } from '../beatmap/parser.ts'
import { demoOsuText, demoOsz, type DemoMode } from './demoBeatmaps.ts'

const MODES: readonly DemoMode[] = ['osu', 'taiko', 'catch', 'mania']
const EXPECTED = { osu: { mode: 'osu', objects: 84 }, taiko: { mode: 'taiko', objects: 88 }, catch: { mode: 'catch', objects: 84 }, mania: { mode: 'mania', objects: 88 } } as const

for (const mode of MODES) {
  test(`${mode}：同一模式连续两次 demoOsz，字节完全相同`, () => {
    const a = demoOsz(mode)
    const b = demoOsz(mode)
    assert.equal(a.name, `osu-web-demo-${mode}.osz`)
    assert.ok(Buffer.from(a.buffer).equals(b.buffer))
  })

  test(`${mode}：zip 里是 ${mode}.osu 加一条 22 050 Hz 单声道 16-bit 的 48 s 拍点音，谱面里没有背景事件`, () => {
    const files = unzipSync(demoOsz(mode).buffer)
    assert.deepEqual(Object.keys(files).sort(), ['audio.wav', `${mode}.osu`])

    const wav = files['audio.wav']!
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF')
    assert.equal(view.getUint16(22, true), 1, '单声道')
    assert.equal(view.getUint32(24, true), 22_050)
    assert.equal(view.getUint16(34, true), 16)
    assert.equal(view.getUint32(40, true) / 2, 1_058_400, '总帧数')

    // 120 BPM：拍点（每 11 025 帧）处有声，两拍正中间静音。
    const pcm = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.byteLength))
    assert.ok(Math.max(...pcm.subarray(11_025, 11_025 + 600).map(Math.abs)) > 5_000, '拍点处应有声')
    assert.equal(Math.max(...pcm.subarray(11_025 + 2_000, 22_050 - 10).map(Math.abs)), 0, '拍间应是静音')

    const text = new TextDecoder().decode(files[`${mode}.osu`]!)
    assert.equal(text, demoOsuText(mode))
    assert.ok(!text.includes('bg.jpg'))
  })

  test(`${mode}：谱面解析出固定的模式与物件数`, () => {
    const beatmap = parseBeatmap(demoOsuText(mode), { onWarning: () => {} })
    assert.equal(beatmap.general.mode, EXPECTED[mode].mode)
    assert.equal(beatmap.hitObjects.length, EXPECTED[mode].objects)
  })
}
