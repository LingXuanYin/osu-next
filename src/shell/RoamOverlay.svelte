<script lang="ts">
  // #87 漫游浮层：主菜单 Play → Roam 打开。官方没有这个功能（本项目自己加的，偏离登记见 `PRODUCT.md`）；思路与推荐算法移植自 lEttEr93/OsuRoam（MIT，`THIRD-PARTY-NOTICES.md`），
  // 引擎在 `src/roam/`，这里只是界面。
  //
  // 外壳照谱面列表浮层（`BeatmapListingOverlay.svelte`，官方 `BeatmapListingOverlay` 的对应物）：全屏浮层在工具栏下面、从下方滑入，常驻的镜像提示条（同一批镜像、同一句隐私说明），
  // sticky 头部与关闭钮，Esc 收起，Tab 圈在浮层里，焦点浮层门（`overlayGate.ts` 的 `roam`）。
  // 新增的部分（官方没有）：只加不换的推荐列（卡片只在玩过 / 跳过 / Next 时离开），卡片上的推荐理由、时长、BPM、mania 键数与长条占比，▶ 与跳过。
  //
  // ▶：库里没有就先下载（来源 `roam`，不触发谱面列表的「下完自动跳转」），导入完写信箱 `{ beatmapId, start: true }`，屏幕路由（`App.svelte` 的 `routePresentRequest`）收起浮层、
  // 去选歌页选中那张难度，就绪后用选歌页当前的 mods 开局（`songSelectPresentStart.ts`）。当前 mods 非空时，头部列出缩写，玩家开局前就看得到。

  import { onMount, tick, untrack } from 'svelte'
  import Icon from './Icon.svelte'
  import RulesetIcon from '../screens/RulesetIcon.svelte'
  import { t, metadataText } from '../i18n/index.ts'
  import { RoamStrings } from '../i18n/strings/roam.ts'
  import { ListingStrings } from '../i18n/strings/listing.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { markKeyConsumedByOverlay } from './overlayGate.ts'
  import { followToolbarTop } from './toolbarFollow.ts'
  import { tweenTo } from './overlayMotion.ts'
  import { inQuad, inQuint, outQuint } from '../design/officialEasing.ts'
  import { ADAPTERS } from '../mirror/adapters.ts'
  import { currentLocalSetIds, currentMirrorSetting, downloads, subscribeLocalSetIds } from '../mirror/appMirror.ts'
  import type { DownloadView } from '../mirror/downloadManager.ts'
  import type { MirrorId } from '../mirror/types.ts'
  import { formatStarRating } from '../screens/songSelectStarRating.ts'
  import { starColour, starTextBand, starTextCss } from '../screens/songSelectStarColour.ts'
  import { activeModsStore } from '../mods/activeMods.ts'
  import { appRoam, currentRoamFilters, setRoamSessionAlive } from '../roam/appRoam.ts'
  import { lnRatio } from '../roam/filter.ts'
  import type { WaterResult } from '../roam/pool.ts'
  import type { RoamCard } from '../roam/types.ts'

  interface Props {
    /** 开着。关掉之后收起动画走完才从 DOM 撤掉，收起期间 `inert`。 */
    open: boolean
    onClose: () => void
  }
  let { open, onClose }: Props = $props()

  // ---- 会话 ----------------------------------------------------------------------------------------------------------------
  let cards = $state<readonly RoamCard[]>([])
  let filling = $state(false)
  let lastWater = $state<WaterResult | null>(null)
  /** ▶ 之后正在等下载 / 导入的那张（按在线难度号）。 */
  let pending = $state<number | null>(null)
  /** ▶ 失败的那张（库里仍然没有它）。 */
  let failedPlay = $state<number | null>(null)
  let unsubscribeSession: (() => void) | null = null

  function attachSession(): void {
    if (unsubscribeSession !== null) return
    const { session } = appRoam()
    cards = session.list()
    unsubscribeSession = session.subscribe(() => {
      cards = session.list()
    })
  }

  async function fill(): Promise<void> {
    if (filling) return
    const { session } = appRoam()
    filling = true
    try {
      lastWater = await session.fill()
    } catch (error) {
      console.error('[roam] filling the list failed', error)
      lastWater = 'failed'
    } finally {
      filling = false
    }
  }

  async function onOpened(): Promise<void> {
    attachSession()
    const { session } = appRoam()
    // 刷新后第一次打开：把快照里的列表摆回来（不发请求），再补满。
    await session.restore()
    if (session.list().length < 1 || lastWater === null || lastWater === 'failed') void fill()
  }

  async function playCard(card: RoamCard): Promise<void> {
    if (pending !== null) return
    const { session } = appRoam()
    pending = card.diff.beatmapId
    failedPlay = null
    setRoamSessionAlive(true)
    try {
      const result = await session.play(card.diff.beatmapId)
      if (result === 'failed') failedPlay = card.diff.beatmapId
      // `started`：信箱已写，屏幕路由会收起本浮层（`App.svelte` 的 `routePresentRequest`）。
    } catch (error) {
      console.error('[roam] starting the card failed', error)
      failedPlay = card.diff.beatmapId
    } finally {
      pending = null
    }
  }

  async function skipCard(card: RoamCard): Promise<void> {
    const { session } = appRoam()
    if (failedPlay === card.diff.beatmapId) failedPlay = null
    await session.skip(card.diff.beatmapId)
    // `skip` 已经从池里补了尾巴；池里没有了列表就会短一张，这时再向池要一次水。
    if (session.list().length < currentRoamFilters().listSize && !filling) void fill()
  }

  // ---- 库里已有、下载状态 ---------------------------------------------------------------------------------------------------
  let localIds = $state<ReadonlySet<number>>(currentLocalSetIds())
  let views = $state<Record<number, DownloadView | null>>({})
  onMount(() => {
    const offDownloads = downloads.subscribe((setId, view) => {
      views = { ...views, [setId]: view }
    })
    return () => {
      offDownloads()
      unsubscribeSession?.()
      unsubscribeSession = null
    }
  })
  $effect(() => {
    if (!open) return
    return subscribeLocalSetIds((ids) => (localIds = ids))
  })
  const viewOf = (card: RoamCard): DownloadView | null => views[card.set.setId] ?? downloads.viewOf(card.set.setId)

  type CardStatus = { kind: 'downloading' | 'importing' | 'failed' | 'local' | 'spent' | 'none'; progress: number | null }
  function statusOf(card: RoamCard): CardStatus {
    const view = viewOf(card)
    if (view?.phase === 'queued' || view?.phase === 'downloading') return { kind: 'downloading', progress: view.progress }
    if (view?.phase === 'importing') return { kind: 'importing', progress: 1 }
    if (failedPlay === card.diff.beatmapId || view?.phase === 'failed') return { kind: 'failed', progress: null }
    if (card.tier === 'spent') return { kind: 'spent', progress: null }
    if (localIds.has(card.set.setId)) return { kind: 'local', progress: null }
    return { kind: 'none', progress: null }
  }
  function statusText(s: CardStatus): string | null {
    switch (s.kind) {
      case 'downloading':
        return s.progress === null ? t(RoamStrings.stateDownloadingUnknown) : t(RoamStrings.stateDownloading, { percent: Math.round(s.progress * 100) })
      case 'importing':
        return t(RoamStrings.stateImporting)
      case 'failed':
        return t(RoamStrings.stateFailed)
      case 'local':
        return t(RoamStrings.stateInLibrary)
      case 'spent':
        return t(RoamStrings.stateSpent)
      case 'none':
        return null
    }
  }
  function reasonText(card: RoamCard): string {
    switch (card.reason) {
      case 'stars':
        return t(RoamStrings.reasonStars)
      case 'mapper':
        return t(RoamStrings.reasonMapper)
      case 'tags':
        return t(RoamStrings.reasonTags)
      case 'explore':
        return t(RoamStrings.reasonExplore)
    }
  }
  const formatLength = (sec: number): string => {
    const s = Math.max(0, Math.round(sec))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }
  /** 星级胶囊的字色：同谱面列表与选歌页。 */
  const starTextColour = (stars: number): string => starTextCss(stars) ?? (starTextBand(stars) === 'light' ? 'var(--star-text-light)' : 'var(--star-text-dark)')

  // ---- 头部：当前 mods 与镜像提示 -------------------------------------------------------------------------------------------
  const mods = $derived($activeModsStore.acronyms)
  const mirrorName = (id: MirrorId): string => {
    const a = ADAPTERS[id]
    return a.label === a.host ? a.label : `${a.label} (${a.host})`
  }
  // 漫游只用 Mino 与 osu.direct 搜索（`roam/query.ts` 的 `planRoamSearch`），下载按镜像设置。
  const noticeText = $derived.by(() => {
    const setting = currentMirrorSetting()
    const search = setting === 'mino' || setting === 'osudirect' ? mirrorName(setting) : t(ListingStrings.noticeUndecided)
    const dl = setting === 'auto' ? `${mirrorName('mino')} / ${mirrorName('osudirect')}` : mirrorName(setting)
    return t(ListingStrings.notice, { mirror: search, downloads: dl })
  })

  // ---- 进出场（同谱面列表：`WaveContainer.cs` / `WaveOverlayContainer.cs`）与焦点 --------------------------------------------
  let present = $state(false)
  let rootEl: HTMLDivElement | null = $state(null)
  let panelEl: HTMLDivElement | null = $state(null)
  let closeEl: HTMLButtonElement | null = $state(null)
  let poseOpen = false
  let opener: HTMLElement | null = null

  $effect(() => {
    const o = open
    const root = rootEl
    const panel = panelEl
    untrack(() => {
      if (o && !present) {
        opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
        present = true
        return
      }
      if (!root || !panel) return
      if (o && !poseOpen) {
        poseOpen = true
        void tweenTo(root, 'opacity', '1', 100, outQuint)
        void tweenTo(panel, 'translate', '0 0', 800, outQuint)
        void tick().then(() => {
          const first = panelEl?.querySelector<HTMLElement>('[data-testid="roam-play"]:not([disabled])') ?? closeEl
          first?.focus({ preventScroll: true })
        })
      } else if (!o && poseOpen) {
        poseOpen = false
        void Promise.all([tweenTo(root, 'opacity', '0', 500, inQuint), tweenTo(panel, 'translate', '0 100%', 500, inQuad)]).then((done) => {
          if (done.every(Boolean) && !open) {
            present = false
            rootEl = null
            panelEl = null
          }
        })
      }
    })
  })

  let wasOpen = false
  $effect(() => {
    const o = open
    untrack(() => {
      if (o === wasOpen) return
      wasOpen = o
      uiSounds.play(o ? { sample: 'overlayPopIn', tag: 'roam-pop-in' } : { sample: 'overlayPopOut', tag: 'roam-pop-out' })
      if (o) {
        void onOpened()
      } else {
        const back = opener
        opener = null
        if (back?.isConnected) back.focus({ preventScroll: true })
      }
    })
  })

  // 顶边跟着工具栏让位（同谱面列表）。
  $effect(() => {
    const root = rootEl
    if (!root) return
    return followToolbarTop(root)
  })

  /** 官方 `OsuFocusedOverlayContainer`：Back 键收起浮层（`OsuFocusedOverlayContainer.cs:109-111`）。 */
  function handleWindowKeydown(e: KeyboardEvent): void {
    if (!open || e.key !== 'Escape') return
    e.preventDefault()
    markKeyConsumedByOverlay(e)
    onClose()
  }

  function onRootClick(e: MouseEvent): void {
    if (e.target === rootEl) onClose()
  }

  /** Tab 圈在浮层里。 */
  function handleTab(e: KeyboardEvent): void {
    if (e.key !== 'Tab' || !panelEl) return
    const selector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    const focusable = Array.from(panelEl.querySelectorAll<HTMLElement>(selector)).filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (focusable.length === 0) return
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !panelEl.contains(active)) {
      e.preventDefault()
      first.focus()
    } else if (e.shiftKey && active === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const showLoading = $derived(cards.length === 0 && (filling || lastWater === null))
  const showEmpty = $derived(cards.length === 0 && !filling && lastWater === 'exhausted')
  const showFailed = $derived(cards.length === 0 && !filling && lastWater === 'failed')
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if present}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="roam-root" bind:this={rootEl} data-testid="roam-overlay" data-open={open} inert={!open} style="opacity: 0" onclick={onRootClick} onkeydown={handleTab}>
    <div class="roam-panel" bind:this={panelEl} role="dialog" aria-modal="true" aria-label={t(RoamStrings.title)} style="translate: 0 100%">
      <!-- 常驻提示条：同谱面列表（同一批第三方镜像，镜像站看得到搜索与 IP）。 -->
      <div class="roam-notice" data-testid="roam-notice" role="note">
        <span class="notice-icon"><Icon name="info-circle" /></span>
        <span class="notice-text">{noticeText}</span>
      </div>

      <div class="roam-scroll">
        <header class="roam-header">
          <div class="header-titles">
            <h2 class="header-title">{t(RoamStrings.title)}</h2>
            <p class="header-description">{t(RoamStrings.description)}</p>
          </div>
          <div class="header-side">
            {#if mods.length > 0}
              <span class="mods-active" data-testid="roam-mods">{t(RoamStrings.modsActive, { mods: mods.join(' ') })}</span>
            {/if}
            <button type="button" class="close-btn" bind:this={closeEl} onclick={onClose} aria-label={t(RoamStrings.close)} title={t(RoamStrings.close)} data-testid="roam-close" use:hoverClickSounds={{ tag: 'roam-close' }}>
              <Icon name="times" />
            </button>
          </div>
        </header>

        <section class="roam-list" aria-live="polite" aria-busy={filling} data-testid="roam-list">
          {#if showLoading}
            <p class="list-state" data-testid="roam-loading">{t(RoamStrings.loading)}</p>
          {:else if showFailed}
            <div class="list-state" data-testid="roam-failed">
              <p>{t(RoamStrings.failed)}</p>
              <button type="button" class="text-btn" onclick={() => void fill()} data-testid="roam-retry">{t(RoamStrings.retry)}</button>
            </div>
          {:else if showEmpty}
            <div class="list-state" data-testid="roam-empty">
              <p>{t(RoamStrings.empty)}</p>
              <button type="button" class="text-btn" onclick={() => void fill()} data-testid="roam-retry">{t(RoamStrings.retry)}</button>
            </div>
          {/if}

          {#if cards.length > 0}
            <ol class="cards" data-testid="roam-cards">
              {#each cards as card (card.diff.beatmapId)}
                {@const status = statusOf(card)}
                {@const sText = statusText(status)}
                {@const busy = pending === card.diff.beatmapId || status.kind === 'downloading' || status.kind === 'importing'}
                {@const title = metadataText(card.set.title, card.set.titleUnicode)}
                <li class="card" data-testid="roam-card" data-beatmap-id={card.diff.beatmapId} data-set-id={card.set.setId} data-status={status.kind} style:--card-star={starColour(card.diff.stars)}>
                  <div class="cover">
                    <img src={card.set.coverUrl} alt="" loading="lazy" decoding="async" draggable="false" />
                  </div>
                  <div class="card-body">
                    <div class="card-title" title={title}>{title}</div>
                    <div class="card-sub">
                      <span class="card-artist">{metadataText(card.set.artist, card.set.artistUnicode)}</span>
                      <span class="sep" aria-hidden="true">·</span>
                      <span class="card-mapper">{t(RoamStrings.mappedBy, { creator: card.set.creator })}</span>
                    </div>
                    <div class="card-meta">
                      <span class="mode-icon"><RulesetIcon mode={card.diff.mode} /></span>
                      <span class="star-pill" data-testid="roam-stars" style:background-color={starColour(card.diff.stars)} style:color={starTextColour(card.diff.stars)}><span class="star-icon"><Icon name="star" /></span>{formatStarRating(card.diff.stars)}</span>
                      <span class="diff-name" title={card.diff.version}>{card.diff.version}</span>
                      <span class="meta-chip">{formatLength(card.diff.lengthSec)}</span>
                      {#if card.diff.bpm > 0}<span class="meta-chip">{t(RoamStrings.bpm, { bpm: Math.round(card.diff.bpm) })}</span>{/if}
                      {#if card.diff.mode === 'mania'}
                        <span class="meta-chip">{t(RoamStrings.keys, { keys: card.diff.keys })}</span>
                        <span class="meta-chip" data-testid="roam-ln">{t(RoamStrings.lnPercent, { percent: Math.round(lnRatio(card.diff) * 100) })}</span>
                      {/if}
                    </div>
                  </div>
                  <div class="card-side">
                    <span class="reason" data-testid="roam-reason">{reasonText(card)}{#if card.relaxed}<span class="relaxed"> · {t(RoamStrings.relaxed)}</span>{/if}</span>
                    {#if sText !== null}
                      <span class="status" class:is-failed={status.kind === 'failed'} data-testid="roam-status">{sText}</span>
                    {/if}
                    {#if status.kind === 'downloading' || status.kind === 'importing'}
                      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={status.progress === null ? undefined : Math.round(status.progress * 100)} aria-label={sText ?? ''}>
                        <div class="progress-fill" class:is-indeterminate={status.progress === null} style:width={status.progress === null ? undefined : `${Math.round(status.progress * 100)}%`}></div>
                      </div>
                    {/if}
                  </div>
                  <div class="card-actions">
                    <button type="button" class="act act-play" disabled={busy || pending !== null} onclick={() => void playCard(card)} aria-label="{t(RoamStrings.play)}: {title} [{card.diff.version}]" title={t(RoamStrings.play)} data-testid="roam-play" use:hoverClickSounds={{ enabled: !busy, tag: 'roam-play' }}>
                      <span class="act-icon"><Icon name="play-circle" /></span><span class="act-label">{t(RoamStrings.play)}</span>
                    </button>
                    <button type="button" class="act act-skip" disabled={pending === card.diff.beatmapId} onclick={() => void skipCard(card)} aria-label="{t(RoamStrings.skip)}: {title}" title={t(RoamStrings.skip)} data-testid="roam-skip" use:hoverClickSounds={{ tag: 'roam-skip' }}>
                      <span class="act-icon"><Icon name="step-forward" /></span><span class="act-label">{t(RoamStrings.skip)}</span>
                    </button>
                  </div>
                </li>
              {/each}
            </ol>
            {#if filling}
              <p class="list-more" data-testid="roam-loading-more">{t(RoamStrings.loadingMore)}</p>
            {/if}
          {/if}
        </section>
      </div>
    </div>
  </div>
{/if}

<style>
  /* 外壳同谱面列表（`BeatmapListingOverlay.svelte` 的 `.listing-root` / `.listing-panel`，官方 `FullscreenOverlay.cs:36-40`）。 */
  .roam-root {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    top: var(--toolbar-height);
    z-index: 48;
    display: flex;
    justify-content: center;
    overflow: hidden;
    color: var(--text-primary);
    font-family: var(--font-family-base);
  }
  .roam-root[inert] {
    pointer-events: none;
  }
  .roam-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 85%;
    height: 100%;
    background: var(--surface-1);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }
  .roam-notice {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: calc(var(--s1) * 8);
    padding: calc(var(--s1) * 6) calc(var(--s1) * 20);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border-default);
    color: var(--text-secondary);
    font-size: calc(var(--s1) * 12);
    line-height: 1.4;
  }
  .notice-icon {
    flex: 0 0 auto;
    padding-top: 0.1em;
    color: var(--text-muted);
  }
  .notice-text {
    min-width: 0;
    text-wrap: balance;
  }
  .roam-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
  }
  .roam-header {
    position: sticky;
    top: 0;
    z-index: 4;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--s1) * 16);
    padding: calc(var(--s1) * 10) calc(var(--s1) * 50);
    background: var(--surface-3);
    border-bottom: 1px solid var(--border-default);
  }
  /* 标题左边一条斜切色条（同谱面列表头部：平行四边形、4px）。 */
  .header-titles {
    position: relative;
    padding-left: calc(var(--s1) * 16);
  }
  .header-titles::before {
    content: '';
    position: absolute;
    left: 0;
    top: calc(var(--s1) * 2);
    bottom: calc(var(--s1) * 2);
    width: calc(var(--s1) * 4 + var(--s1) * 38 * var(--shear-factor));
    clip-path: polygon(calc(var(--s1) * 38 * var(--shear-factor)) 0, 100% 0, calc(var(--s1) * 4) 100%, 0 100%);
    background: var(--accent);
  }
  .header-title {
    margin: 0;
    font-size: calc(var(--s1) * 24);
    font-weight: var(--font-weight-bold);
    line-height: 1.1;
  }
  .header-description {
    margin: calc(var(--s1) * 2) 0 0;
    font-size: calc(var(--s1) * 14);
    color: var(--text-muted);
  }
  .header-side {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 12);
  }
  .mods-active {
    position: relative;
    z-index: 0;
    padding: calc(var(--s1) * 3) calc(var(--s1) * 10);
    font-size: calc(var(--s1) * 13);
    font-weight: var(--font-weight-semibold);
    color: var(--text-primary);
  }
  .mods-active::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--radius-badge);
    background: var(--surface-5);
    box-shadow: inset 3px 0 0 var(--warning);
    transform: var(--shear-skew);
  }
  .close-btn {
    appearance: none;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: calc(var(--s1) * 20);
    padding: calc(var(--s1) * 8) calc(var(--s1) * 12);
    cursor: pointer;
  }
  .close-btn:hover {
    background: var(--surface-4);
    color: var(--text-primary);
  }

  .roam-list {
    padding: calc(var(--s1) * 16) calc(var(--s1) * 50) calc(var(--s1) * 40);
  }
  .list-state {
    margin: calc(var(--s1) * 60) 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--s1) * 10);
    text-align: center;
    font-size: calc(var(--s1) * 16);
    color: var(--text-muted);
  }
  .list-state p {
    margin: 0;
  }
  .list-more {
    margin: calc(var(--s1) * 14) 0 0;
    text-align: center;
    font-size: calc(var(--s1) * 13);
    color: var(--text-muted);
  }
  .text-btn {
    appearance: none;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-xs);
    background: var(--surface-3);
    color: var(--text-primary);
    font-family: inherit;
    font-size: calc(var(--s1) * 13);
    padding: calc(var(--s1) * 5) calc(var(--s1) * 14);
    cursor: pointer;
  }
  .text-btn:hover {
    background: var(--surface-4);
  }

  .cards {
    list-style: none;
    margin: 0 auto;
    padding: 0;
    max-width: calc(var(--s1) * 1100);
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 8);
  }
  /* 一张卡一行：左边封面，中间文字，右边理由与状态，最右两个动作。左缘一条斜切色条取星级色（同选歌页面板的 `.ss-edge-bar`）。 */
  .card {
    position: relative;
    display: grid;
    grid-template-columns: calc(var(--s1) * 120) minmax(0, 1fr) auto auto;
    align-items: center;
    gap: calc(var(--s1) * 16);
    height: calc(var(--s1) * 84);
    padding-right: calc(var(--s1) * 12);
    border-radius: var(--radius-sm);
    background: var(--surface-3);
    overflow: hidden;
  }
  .card::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 1;
    width: calc(var(--s1) * 5 + var(--s1) * 84 * var(--shear-factor));
    clip-path: polygon(calc(var(--s1) * 84 * var(--shear-factor)) 0, 100% 0, calc(var(--s1) * 5) 100%, 0 100%);
    background: var(--card-star);
  }
  .card[data-status='spent'] .card-body {
    opacity: 0.7;
  }
  .cover {
    position: relative;
    height: 100%;
    background: var(--surface-4);
    clip-path: polygon(0 0, 100% 0, calc(100% - var(--s1) * 84 * var(--shear-factor)) 100%, 0 100%);
  }
  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .card-body {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 3);
  }
  .card-title {
    font-size: calc(var(--s1) * 17);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-tight);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-sub {
    display: flex;
    gap: calc(var(--s1) * 6);
    font-size: calc(var(--s1) * 13);
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
  }
  .card-sub .sep {
    color: var(--text-tertiary);
  }
  .card-mapper {
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-meta {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 8);
    font-size: calc(var(--s1) * 12);
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
  }
  .mode-icon {
    display: inline-block;
    width: calc(var(--s1) * 14);
    height: calc(var(--s1) * 14);
    flex: none;
  }
  .star-pill {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 3);
    padding: 0 calc(var(--s1) * 6);
    border-radius: var(--radius-badge);
    font-size: calc(var(--s1) * 12);
    font-weight: var(--font-weight-semibold);
    line-height: calc(var(--s1) * 18);
    flex: none;
  }
  .star-icon {
    font-size: calc(var(--s1) * 9);
  }
  .diff-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-primary);
    font-weight: var(--font-weight-medium);
  }
  .meta-chip {
    flex: none;
    color: var(--text-muted);
  }
  .card-side {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: calc(var(--s1) * 4);
    min-width: calc(var(--s1) * 140);
    font-size: calc(var(--s1) * 12);
  }
  .reason {
    color: var(--text-secondary);
    font-weight: var(--font-weight-medium);
  }
  .relaxed {
    color: var(--text-muted);
  }
  .status {
    color: var(--text-muted);
  }
  .status.is-failed {
    color: var(--warning);
  }
  .progress {
    width: calc(var(--s1) * 120);
    height: calc(var(--s1) * 4);
    border-radius: var(--radius-badge);
    background: var(--surface-5);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 200ms var(--ease-out-quint);
  }
  .progress-fill.is-indeterminate {
    width: 35%;
    animation: roam-indeterminate 1.2s linear infinite alternate;
  }
  @keyframes roam-indeterminate {
    from {
      transform: translateX(-10%);
    }
    to {
      transform: translateX(200%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .progress-fill.is-indeterminate {
      animation: none;
    }
  }

  .card-actions {
    display: flex;
    gap: calc(var(--s1) * 6);
  }
  /* 动作钮：斜切石墨底（`::before` 转 `--shear-skew`）+ 左缘 3px 同斜度色条，字保持直立（同设置抽屉与确认框的按钮做法）。 */
  .act {
    appearance: none;
    position: relative;
    z-index: 0;
    display: inline-flex;
    align-items: center;
    gap: calc(var(--s1) * 6);
    height: calc(var(--s1) * 34);
    padding: 0 calc(var(--s1) * 14);
    border: 0;
    background: transparent;
    color: var(--text-primary);
    font-family: inherit;
    font-size: calc(var(--s1) * 14);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }
  .act::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--radius-xs);
    background: var(--surface-4);
    box-shadow: inset 3px 0 0 var(--text-tertiary);
    transform: var(--shear-skew);
    transition: background-color 150ms var(--ease-out-quint);
  }
  .act-play::before {
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .act:hover:not(:disabled)::before {
    background: var(--surface-5);
  }
  .act:disabled {
    cursor: default;
    color: var(--text-disabled);
  }
  .act-icon {
    font-size: calc(var(--s1) * 14);
    display: inline-flex;
  }
  .act-skip {
    color: var(--text-secondary);
  }
  .act:focus-visible,
  .close-btn:focus-visible,
  .text-btn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
</style>
