// Shared default-skin singleton. Every mode ruleset that accepts a SkinSource should be handed
// this same instance (via modes/registry.ts) rather than each constructing its own DefaultSkin,
// so texture/sample resolution caching (see DefaultSkin's internal Maps) is actually shared.
import { DefaultSkin } from './DefaultSkin'

export const defaultSkin = new DefaultSkin()
