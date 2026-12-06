// 渠道构建（小红书小工具、Reddit Devvit）的内置谱面：小红书容器不能联网、文件选择器只能选图片与视频，玩家没有办法导入 .osz，
// Reddit 帖子里第一次打开也要能直接玩，所以随包带一首谱面。
//
// 《Halcyon》——音乐 Akako Hinami，CC BY-SA 4.0；背景 Lirodon，CC BY-SA 4.0；
// 谱面出自 OutFox Serenity Volume 2.5（CC BY 4.0），由 `tools/channels/make-bundled-beatmap.mjs` 转成 .osu，完整署名见包内 CREDITS.txt。
//
// 构建时音频与谱面包以 base64 进脚本（`virtual:channel-bundled`，容器不允许读包内文件），
// 启动时拼回一份 .osz，走与玩家导入完全相同的 `importOszFiles`。谱面库只在内存里，所以每次启动都导入一次。
import { audioBase64, chartsBase64 } from 'virtual:channel-bundled'
import { unzipSync, zipSync } from 'fflate'
import { importOszFiles } from '../storage/import.ts'
import { library } from '../storage/library.ts'
import { calculateStarRating } from '../storage/appImportFlow.ts'
import { hiddenDifficultiesStore, lastPlayedStore } from '../storage/libraryFlags.ts'

const OSZ_NAME = 'Akako Hinami - Halcyon.osz'
const AUDIO_NAME = 'audio.mp3'

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export async function seedBundledBeatmaps(): Promise<void> {
  if (!chartsBase64 || !audioBase64) return
  const files = unzipSync(decodeBase64(chartsBase64))
  files[AUDIO_NAME] = decodeBase64(audioBase64)
  const osz = zipSync(files, { level: 0 })
  const result = await importOszFiles(library, [{ filename: OSZ_NAME, data: osz.buffer as ArrayBuffer }], {
    calculateStarRating,
    hiddenStore: hiddenDifficultiesStore,
    lastPlayedStore,
  })
  console.info('[channel] bundled beatmaps imported:', result.outcomes)
}
