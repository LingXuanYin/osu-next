
import { unzipSync } from 'fflate'
import { parseSkinIni } from '../ini/legacySkinDecoder.ts'
import { parseManiaSkinIni } from '../ini/legacyManiaSkinDecoder.ts'
import { LegacySkinLayer, resolveUserSkinComboColours } from './LegacySkinLayer.ts'

export interface LoadOskSuccess {
  ok: true
  skin: LegacySkinLayer
  name: string
  creator: string
}

export interface LoadOskFailure {
  ok: false
  error: string
}

export type LoadOskResult = LoadOskSuccess | LoadOskFailure

function findSkinIniText(files: Map<string, Uint8Array>): string | null {
  for (const [path, bytes] of files) {
    if (path.toLowerCase().endsWith('skin.ini')) {
      try {
        return new TextDecoder('utf-8').decode(bytes)
      } catch {
        // 非法 UTF-8——当作"没有 skin.ini"处理，继续用一份空文本解析出默认配置，
        // 不因为一个文件解码失败就判定整个 .osk 导入失败。
        return null
      }
    }
  }
  return null
}

/**
 * 解压并解析一份 `.osk`（本质是 zip）皮肤包。**永不抛出**——`unzipSync` 遇到损坏字节会抛错，
 * 这里整体包一层 try/catch，返回 `{ ok: false, error }` 而不是让调用方也必须记得包一层。
 * `skin.ini` 缺失时仍然成功（`parseSkinIni('')` 产出一份带默认值的配置，等价于官方"没有自定义
 * 配置"的皮肤），只有 zip 本身解不开才算失败。
 */
export function loadOsk(data: ArrayBuffer | Uint8Array): LoadOskResult {
  try {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    const unzipped = unzipSync(bytes)
    const files = new Map<string, Uint8Array>(Object.entries(unzipped))

    const iniText = findSkinIniText(files)
    const ini = parseSkinIni(iniText ?? '', { onWarning: () => {} })
    const maniaConfigs = parseManiaSkinIni(iniText ?? '', { onWarning: () => {} })
    const comboColours = resolveUserSkinComboColours(ini)

    const skin = new LegacySkinLayer({ files, ini, comboColours, maniaConfigs })
    return { ok: true, skin, name: ini.general.name, creator: ini.general.creator }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
