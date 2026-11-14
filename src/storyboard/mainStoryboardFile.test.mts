// 48t：游玩屏组装故事板时，独立的 `.osb` 只读文件名等于「主故事板文件名」的那一份（大小写不敏感）。
// 官方：`WorkingBeatmapCache.cs:306-312`（按 `getMainStoryboardFilename` 找 `.osb`，找不到就只用 `.osu` 自带的故事板事件）、
// `:354-361`（`Artist` 非空 ? `Artist - Title` : 音频文件名去扩展名；`Creator` 非空加 ` (Creator)`；加 `.osb`；再 `GetValidFilename`）。
// 预期文件名全部由官方公式手写成字面量，不从实现里反推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mainStoryboardFilename, pickMainStoryboardFile, type MainStoryboardMetadata } from './mainStoryboardFile.ts'

const META: MainStoryboardMetadata = { artist: 'Artist', title: 'Title', creator: 'Mapper', audioFilename: 'audio.mp3' }

test('主故事板文件名：Artist - Title (Creator).osb（WorkingBeatmapCache.cs:354-361）', () => {
  assert.equal(mainStoryboardFilename(META), 'Artist - Title (Mapper).osb')
})

test('艺术家为空：用音频文件名去扩展名；只去最后一个扩展名，目录部分不要（Path.GetFileNameWithoutExtension）', () => {
  assert.equal(mainStoryboardFilename({ ...META, artist: '', audioFilename: 'song.mp3' }), 'song (Mapper).osb')
  assert.equal(mainStoryboardFilename({ ...META, artist: '', audioFilename: 'a.b.mp3' }), 'a.b (Mapper).osb')
  assert.equal(mainStoryboardFilename({ ...META, artist: '', audioFilename: 'audio/sub/track.ogg' }), 'track (Mapper).osb')
  assert.equal(mainStoryboardFilename({ ...META, artist: '', audioFilename: 'noext' }), 'noext (Mapper).osb')
  // 艺术家为空时标题不参与。
  assert.equal(mainStoryboardFilename({ ...META, artist: '', title: 'ignored', audioFilename: 'song.mp3' }), 'song (Mapper).osb')
})

test('谱师为空：没有括号', () => {
  assert.equal(mainStoryboardFilename({ ...META, creator: '' }), 'Artist - Title.osb')
  assert.equal(mainStoryboardFilename({ ...META, artist: '', creator: '', audioFilename: 'song.mp3' }), 'song.osb')
})

test('标题含 ? : " 等官方非法文件名字符：按官方列表逐个删掉，其余（含空格、点）保留（ModelExtensions.cs:158-162、:179-184）', () => {
  assert.equal(mainStoryboardFilename({ ...META, title: 'What?: "Is" This' }), 'Artist - What Is This (Mapper).osb')
  assert.equal(mainStoryboardFilename({ ...META, artist: 'A/B\\C', title: '<x>|*y*' }), 'ABC - xy (Mapper).osb')
  assert.equal(mainStoryboardFilename({ ...META, title: 'Ti\u0001t\u001fle' }), 'Artist - Title (Mapper).osb', '控制字符 U+0001…U+001F 也删')
  assert.equal(mainStoryboardFilename({ ...META, title: 'Dr. Who...' }), 'Artist - Dr. Who... (Mapper).osb')
})

test('选 .osb：other.osb 排在前面时选相符的那份（不是遍历到的第一个）', () => {
  const files = ['diff.osu', 'other.osb', 'Artist - Title (Mapper).osb', 'audio.mp3']
  assert.equal(pickMainStoryboardFile(files, META), 'Artist - Title (Mapper).osb')
})

test('选 .osb：大小写不同也选中，返回的是归档里的原写法', () => {
  assert.equal(pickMainStoryboardFile(['artist - TITLE (mapper).OSB'], META), 'artist - TITLE (mapper).OSB')
})

test('选 .osb：只有不相符的 .osb 时返回 null（只用 .osu 自己的故事板事件）', () => {
  assert.equal(pickMainStoryboardFile(['other.osb', 'Artist - Title.osb', 'diff.osu'], META), null)
  assert.equal(pickMainStoryboardFile([], META), null)
})

test('选 .osb：艺术家为空时用音频文件名；谱师为空时没有括号；标题含非法字符时按删字符后的名字匹配', () => {
  assert.equal(pickMainStoryboardFile(['Artist - Title (Mapper).osb', 'song (Mapper).osb'], { ...META, artist: '', audioFilename: 'song.mp3' }), 'song (Mapper).osb')
  assert.equal(pickMainStoryboardFile(['Artist - Title (Mapper).osb', 'Artist - Title.osb'], { ...META, creator: '' }), 'Artist - Title.osb')
  assert.equal(pickMainStoryboardFile(['Artist - What Is This (Mapper).osb'], { ...META, title: 'What?: "Is" This' }), 'Artist - What Is This (Mapper).osb')
})

test('选 .osb：子目录里的同名文件不算（官方比的是集内完整文件名，主故事板文件名里没有路径分隔符）；多份大小写不同的同名取归档里先出现的', () => {
  assert.equal(pickMainStoryboardFile(['sub/Artist - Title (Mapper).osb', 'sub\\Artist - Title (Mapper).osb'], META), null)
  assert.equal(pickMainStoryboardFile(['ARTIST - TITLE (MAPPER).osb', 'Artist - Title (Mapper).osb'], META), 'ARTIST - TITLE (MAPPER).osb')
})
