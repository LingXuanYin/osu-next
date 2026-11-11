<script lang="ts">
  // 39i：皮肤布局 JSON（`SongSelect.json`、`Playfield.json`）的消费者（官方 `SkinnableContainer`，`pinned-b11b274d`）。
  //   - 选歌页：`SongSelect.cs:306-310` 的 `SkinnableContainer(SongSelect)`，居中、相对尺寸 Both；
  //   - 游玩场：`HUDOverlay.cs:134-135` 的 `PlayfieldSkinLayer`，大小与位置跟着玩法的 playfield（`HUDOverlay.cs:252-257`）。
  // 取布局：容器向整条皮肤链要（`SkinnableContainer.Reload`），最先给出这个容器、且有这个玩法条目（没有玩法就是全局条目，`SkinLayoutInfo.cs:42-49`）的那一层说了算（`Skin.cs:212-221`）。
  // 每个条目按它的类型挂上本站已有的部件：`SkinnableSprite`（皮肤里的图）；HUD 部件（分数、准确率、血条、连击、按键计数器、歌曲进度、误差条）
  // 只在有成绩可喂的游玩场里，由使用方用 `role` 片段画。本站没有的类型（文字、`BigBlackBox`、`ModDisplay` ……）忽略（规则表偏离）。
  // 位置的单位：官方单位，`unit` 给了就用它（选歌页的 `--ss-u`），否则读祖先的 `--hud-u`。
  import { onMount, type Snippet } from 'svelte'
  import { currentSkin, onSkinChanged } from '../../skin/currentSkin.ts'
  import { hudComponentOfType, layoutDrawables, type HudFamily, type HudRole, type SerialisedDrawable } from '../../skin/layout/skinLayoutInfo.ts'
  import { toPlacement } from './hudSkinPlan.ts'
  import SkinnableSprite from './SkinnableSprite.svelte'

  interface Props {
    container: 'SongSelect' | 'Playfield'
    /** 玩法短名（`osu`、`taiko`、`fruits`、`mania`）；选歌页没有玩法，传 null。 */
    ruleset: string | null
    unit?: string
    /** 外框的内联样式（游玩场按 playfield 的矩形给）；省略铺满父级。 */
    frame?: string
    role?: Snippet<[SerialisedDrawable, { role: HudRole; family: HudFamily }]>
  }
  let { container, ruleset, unit, frame = '', role }: Props = $props()

  let version = $state(0)
  onMount(() => onSkinChanged(() => version++))

  const entries = $derived.by((): readonly SerialisedDrawable[] => {
    void version
    for (const layer of currentSkin.legacyLayers()) {
      const layout = layer.getLayout(container)
      const list = layout === null ? undefined : layoutDrawables(layout, ruleset)
      if (list !== undefined) return list
    }
    return []
  })

  /** `sprite_name` 带不带扩展名都认（`ppy_logo-2.png` / `ppy_logo-2`）。 */
  function spriteSource(name: string): { url: string; scale: number } | null {
    const bare = name.replace(/\.(png|jpe?g)$/i, '')
    for (const layer of currentSkin.legacyLayers()) {
      for (const candidate of name === bare ? [name] : [name, bare]) {
        const url = layer.getTextureUrl(candidate)
        if (url !== null) return { url, scale: layer.getTextureScale?.(candidate) ?? 1 }
      }
    }
    return null
  }
  const sprites = $derived.by(() => {
    void version
    return entries.map((entry) => (entry.type === 'SkinnableSprite' && typeof entry.settings.sprite_name === 'string' ? { name: entry.settings.sprite_name, source: spriteSource(entry.settings.sprite_name) } : null))
  })
</script>

{#if entries.length > 0}
  <div class="skin-layer" data-testid={`skin-layer-${container}`} style={`${unit === undefined ? '' : `--hud-u:${unit};`}${frame}`}>
    {#each entries as entry, i (i)}
      {@const sprite = sprites[i]}
      {#if sprite}
        {#if sprite.source}
          <SkinnableSprite url={sprite.source.url} scale={sprite.source.scale} name={sprite.name} placement={toPlacement(entry)} />
        {/if}
      {:else}
        {@const component = hudComponentOfType(entry.type)}
        {#if component && role}
          {@render role(entry, component)}
        {/if}
      {/if}
    {/each}
  </div>
{/if}

<style>
  .skin-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
</style>
