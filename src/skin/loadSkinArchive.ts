
import { unzipSync } from 'fflate'
import { LoadedSkin, type SkinFileMap } from './LoadedSkin'
import { parseSkinIni, defaultSkinManifest } from './parser'
import type { SkinSource } from './types'

export function unzipSkinFiles(fileData: ArrayBuffer): SkinFileMap {
  const unzipped = unzipSync(new Uint8Array(fileData))
  return new Map(Object.entries(unzipped))
}

function findSkinIniText(files: SkinFileMap): string | null {
  for (const [name, bytes] of files) {
    if (name.toLowerCase().replace(/\\/g, '/').split('/').pop() === 'skin.ini') {
      return new TextDecoder('utf-8').decode(bytes)
    }
  }
  return null
}

/** skin.ini's [General] Name, falling back to `fallback` (typically the imported filename) if
 *  absent or left at the parser's own "Unknown" placeholder. Parses skin.ini independently of
 *  LoadedSkin's own (private) copy — a second cheap text-parse of a small file, not worth
 *  exposing LoadedSkin's internals over. */
export function extractSkinName(files: SkinFileMap, fallback: string): string {
  const iniText = findSkinIniText(files)
  const manifest = iniText !== null ? parseSkinIni(iniText) : defaultSkinManifest()
  return manifest.general.name && manifest.general.name !== 'Unknown' ? manifest.general.name : fallback
}

export interface LoadedSkinArchive {
  skin: LoadedSkin
  name: string
}

export function loadSkinArchive(fileData: ArrayBuffer, fallbackName: string): LoadedSkinArchive {
  const files = unzipSkinFiles(fileData)
  return { skin: new LoadedSkin([files]), name: extractSkinName(files, fallbackName) }
}

/** Composes an imported skin as the primary lookup layer with another SkinSource (the bundled
 *  default) as a fallback for anything the import doesn't provide — LoadedSkin's own layer stack
 *  only composes across raw `SkinFileMap`s (real skin.ini + asset archives), which the
 *  procedurally-generated DefaultSkin has no files to offer, so this is a second, thin
 *  composition level above it rather than a third LoadedSkin layer. */
export function withFallback(primary: SkinSource, fallback: SkinSource): SkinSource {
  return {
    getTextureUrl(name: string) { return primary.getTextureUrl(name) ?? fallback.getTextureUrl(name) },
    getSampleUrl(name: string) { return primary.getSampleUrl(name) ?? fallback.getSampleUrl(name) },
    getComboColour(index: number) { return primary.getComboColour(index) },
    getConfig<T>(key: string) { return primary.getConfig<T>(key) ?? fallback.getConfig<T>(key) },
  }
}
