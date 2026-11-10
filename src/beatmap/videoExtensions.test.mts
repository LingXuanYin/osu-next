// 37b（D369）：视频扩展名白名单只有一份（`videoExtensions.ts`），三个接受视频的入口——谱面解析（[Events] 的 Video 行）、
// 故事板解析（故事板里的 Video 行）、背景播放（扩展名 → MIME）——接受的集合都与官方 `SupportedExtensions.VIDEO_EXTENSIONS` 一致
// （`osu.Game/Utils/SupportedExtensions.cs:8`）。期望集合是官方字面量，不从本仓常量推；扩展名大小写不敏感
// （`LegacyBeatmapDecoder.cs:462`、`LegacyStoryboardDecoder.cs:147` 都是 `Path.GetExtension(...).ToLowerInvariant()`）。
// 不在集里的（`.webm`、`.png`、无扩展名）：谱面解析把那一行当背景处理，故事板解析丢掉那一行，背景播放不走视频路径。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from './parser.ts'
import { parseStoryboard } from '../storyboard/parser.ts'
import { VIDEO_EXTENSIONS, guessVideoMimeType } from './videoExtensions.ts'

const OFFICIAL = ['.mp4', '.mov', '.avi', '.flv', '.mpg', '.wmv', '.m4v']
const NOT_VIDEO = ['.webm', '.png', '.jpg', '.mkv', '.ogv', '']

const osu = (events: string): string => `osu file format v14\n\n[General]\nAudioFilename: a.mp3\n\n[Events]\n${events}\n`
const beatmapVideoFile = (name: string): string | null => parseBeatmap(osu(`Video,0,"v${name}"`), { applyOffsets: false }).videoFile
const beatmapBackground = (name: string): string | null => parseBeatmap(osu(`Video,0,"v${name}"`), { applyOffsets: false }).backgroundFile
const storyboardVideos = (name: string): number => parseStoryboard(osu(`Video,0,"v${name}"`), null).layers.find((l) => l.name === 'Video')!.elements.filter((e) => e.kind === 'video').length

test('白名单集合 = 官方 SupportedExtensions.VIDEO_EXTENSIONS', () => {
  assert.deepEqual([...VIDEO_EXTENSIONS].sort(), [...OFFICIAL].sort())
})

test('三个入口都接受官方集合里的每个扩展名，大小写不敏感', () => {
  for (const ext of OFFICIAL) {
    for (const spelled of [ext, ext.toUpperCase()]) {
      assert.equal(beatmapVideoFile(spelled), `v${spelled}`, `谱面解析 ${spelled}`)
      assert.equal(storyboardVideos(spelled), 1, `故事板解析 ${spelled}`)
      assert.notEqual(guessVideoMimeType(`v${spelled}`), null, `背景播放 ${spelled}`)
    }
  }
})

test('三个入口都不把集合外的扩展名当视频：谱面解析当背景、故事板解析丢掉那一行、背景播放返回 null', () => {
  for (const ext of NOT_VIDEO) {
    assert.equal(beatmapVideoFile(ext), null, `谱面解析 ${ext || '无扩展名'}`)
    assert.equal(beatmapBackground(ext), `v${ext}`, `谱面解析当背景 ${ext || '无扩展名'}`)
    assert.equal(storyboardVideos(ext), 0, `故事板解析 ${ext || '无扩展名'}`)
    assert.equal(guessVideoMimeType(`v${ext}`), null, `背景播放 ${ext || '无扩展名'}`)
  }
})

test('扩展名取文件名里最后一个点起的部分：目录名里的点不算（Path.GetExtension）', () => {
  assert.equal(guessVideoMimeType('a.mp4/clip'), null)
  assert.equal(guessVideoMimeType('a.b/clip.MOV'), 'video/quicktime')
})
