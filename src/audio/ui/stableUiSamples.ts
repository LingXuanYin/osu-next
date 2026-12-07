// #198「对齐 stable」：界面音效换成皮肤里的文件——生产接线（解码用全站的 AudioContext，当前层读 `legacyFidelity.ts`）。
// 查找与回退规则在 `stableUiSampleBank.ts`，映射表在 `stableUiSampleMap.ts`；播放在 `uiSounds.ts` 的输出端。

import { audioManager } from '../AudioManager.ts'
import { onSkinChanged } from '../../skin/currentSkin.ts'
import { activeStableLegacyLayer, stableLegacyActive } from '../../skin/legacyFidelity.ts'
import { STABLE_UI_SILENT_MAX_MS, StableUiSampleBank } from './stableUiSampleBank.ts'

/** 皮肤层给的是 `data:` URI（`LegacySkinLayer.getSampleUrl`），直接解出字节交给 `decodeAudioData`。 */
async function decodeSkinSample(url: string): Promise<AudioBuffer> {
  const comma = url.indexOf(',')
  const binary = atob(url.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return audioManager.context.decodeAudioData(bytes.buffer)
}

/** 皮肤文件名：data URI 只带 MIME，扩展名照 `getSampleUrl` 探测的三种还原。 */
function skinFileName(name: string, url: string): string {
  const mime = url.slice(5, url.search(/[;,]/))
  const ext = mime === 'audio/ogg' ? 'ogg' : mime === 'audio/mpeg' ? 'mp3' : mime === 'audio/wav' || mime === 'audio/x-wav' ? 'wav' : null
  return ext === null ? name : `${name}.${ext}`
}

export const stableUiSampleBank = new StableUiSampleBank<AudioBuffer>({
  activeLayer: activeStableLegacyLayer,
  decode: decodeSkinSample,
  durationMs: (buffer) => buffer.duration * 1000,
  reportError: (name, error) => console.error(`Skin interface sound "${name}" could not be decoded.`, error),
  reportSilenced: (name, url, reason) =>
    console.warn(
      `Skin interface sound "${skinFileName(name, url)}" is muted: ${
        reason === 'empty' ? `it is shorter than ${STABLE_UI_SILENT_MAX_MS} ms (an empty file mutes this sound)` : 'the file could not be decoded'
      }.`,
    ),
})

if (typeof window !== 'undefined') {
  // 换皮肤、切开关时预解码；查找时也会自己核对一次当前层（`lookup` 里的 `sync`），这里只是让第一下点击就能用上皮肤的音。
  stableLegacyActive.subscribe(() => stableUiSampleBank.sync())
  onSkinChanged(() => stableUiSampleBank.sync())
}
