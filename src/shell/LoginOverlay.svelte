<script lang="ts">
  // #50：登录浮层，照官方 `LoginOverlay` / `LoginPanel` 的结构（`pinned-b11b274d`）：
  //   · 屏幕右上、紧贴工具栏下沿（`OsuGame.cs:1234-1238`：`rightFloatingOverlayContent`，Anchor / Origin 都是 TopRight，没有外边距），宽 360（`LoginOverlay.cs:48`），
  //     底色是浮层配色的 Background4（`:55`，官方紫色方案；色值取本仓的 `--ov-background4`），上下内边距 14（`SettingsSection.ITEM_SPACING`，`:66`），
  //     左右 20（`SettingsPanel.CONTENT_MARGINS`），行距 14。
  //   · PopIn `FadeIn(400, OutQuint)`，PopOut `FadeOut(400)`（`LoginOverlay.cs:75-91`，缺省缓动 = 线性）；内容换状态时高度 400 ms OutQuint 自适应（`:62-63`）。
  //   · 弹出 / 收起样本跟着 `open` 播，声像 `SFX_STEREO_STRENGTH × 0.75`（`:23`）。Esc 关（`OsuFocusedOverlayContainer` 的 Back）。
  //   · 未登录（`LoginPanel.cs:84-89` → `LoginForm`）：「ACCOUNT」粗体标题（`LoginForm.cs:60-64`）。
  //     **有意偏离（#50）**：官方是账号密码表单 + 登录 / 注册按钮（`LoginForm.cs:65-129`，走官方客户端专用的 `password` 授权，第三方用不了）；
  //     这里换成一个「用 osu! 账号登录」按钮，跳 osu! 授权页（OAuth 授权码流程）。「记住用户名」「保持登录」「注册」「忘记密码」都没有。
  //   · 连接中（`LoginPanel.cs:95-150`）：加载指示 + 「Connecting...」+ 退出链接。
  //   · 已登录（`LoginPanel.cs:152-176`）：「Signed in」18 粗体居中、用户卡片（`UserRankPanel`：圆角 10，主体高 80、内边距 10、头像 60 圆角 6，下面一行全球排名）。
  //     **有意偏离（#50）**：官方卡片下面是在线状态下拉框（在线 / 勿扰 / 隐身 / 退出，`:174-202`）；本站没有在线状态，只留「退出」一个按钮。
  //   · 每种状态下都有一句隐私说明（官方没有）。
  import { untrack } from 'svelte'
  import { osuAccount, beginOsuSignIn } from '../online/appAccount.ts'
  import { osuApi } from '../online/appOsuApi.ts'
  import { t } from '../i18n/index.ts'
  import { AccountStrings } from '../i18n/strings/account.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { SFX_STEREO_STRENGTH } from '../audio/ui/uiSoundRules.ts'
  import { tweenTo } from './overlayMotion.ts'
  import { markKeyConsumedByOverlay } from './overlayGate.ts'
  import { followToolbarTop } from './toolbarFollow.ts'
  import { linearEase, outQuint } from '../design/officialEasing.ts'
  import OsuAvatar from './OsuAvatar.svelte'
  // #192：触屏上没有 Esc：浮层顶上加一条带 44 px × 的顶栏（`OverlayHeader`）；点浮层外面收起由 `Toolbar.svelte` 的外部点击处理。
  // 手机上浮层宽度不超过视口（左右各留 8 px 与安全区），顶边让开更高的触屏工具栏。
  import { phoneLayout, touchTargets } from './phoneLayout.ts'
  import OverlayHeader from './mobile/OverlayHeader.svelte'

  const POP_PAN = SFX_STEREO_STRENGTH * 0.75
  const TRANSITION_MS = 400

  interface Props {
    open: boolean
    onClose: () => void
    /** 浮层根元素，给 `Toolbar.svelte` 判断「点在浮层里还是外面」与 Tab 圈。 */
    element?: HTMLDivElement | null
  }
  let { open, onClose, element = $bindable(null) }: Props = $props()

  const phase = $derived($osuAccount.phase)
  const user = $derived($osuAccount.user)

  function handleWindowKeydown(e: KeyboardEvent): void {
    if (!open || e.key !== 'Escape') return
    e.preventDefault()
    markKeyConsumedByOverlay(e)
    onClose()
  }

  // 打开时按 TTL 取一次资料（缓存新鲜就不请求）。
  $effect(() => {
    if (open) untrack(() => void osuAccount.ensureUser())
  })

  let wasOpen = false
  $effect(() => {
    const o = open
    untrack(() => {
      if (o === wasOpen) return
      wasOpen = o
      uiSounds.play(o ? { sample: 'overlayPopIn', pan: POP_PAN, tag: 'login-pop-in' } : { sample: 'overlayPopOut', pan: POP_PAN, tag: 'login-pop-out' })
    })
  })

  // 进出场：挂上后从透明淡入；关掉后淡出走完才从 DOM 撤掉，收起期间 `inert`。
  let present = $state(false)
  let poseOpen = false
  $effect(() => {
    const o = open
    const root = element
    untrack(() => {
      if (o && !present) {
        present = true
        return
      }
      if (!root) return
      if (o && !poseOpen) {
        poseOpen = true
        void tweenTo(root, 'opacity', '1', TRANSITION_MS, outQuint)
      } else if (!o && poseOpen) {
        poseOpen = false
        void tweenTo(root, 'opacity', '0', TRANSITION_MS, linearEase).then((done) => {
          if (done && !open) {
            present = false
            element = null
          }
        })
      }
    })
  })

  $effect(() => {
    const root = element
    if (!root) return
    return followToolbarTop(root, $phoneLayout !== null && $touchTargets ? 'calc(var(--safe-top) + max(0px, 44px - var(--toolbar-height)))' : null)
  })

  // 内容换状态时高度自适应 400 ms OutQuint（官方 `AutoSizeDuration`）：量内容的高度写到外框上。
  let contentEl: HTMLDivElement | null = $state(null)
  let bodyEl: HTMLDivElement | null = $state(null)
  $effect(() => {
    const content = contentEl
    const body = bodyEl
    if (!content || !body) return
    let first = true
    const observer = new ResizeObserver(() => {
      const h = `${content.offsetHeight}px`
      if (first) {
        body.style.height = h
        first = false
      } else void tweenTo(body, 'height', h, TRANSITION_MS, outQuint)
    })
    observer.observe(content)
    return () => observer.disconnect()
  })

  let refreshing = $state(false)
  function refreshOnlineData(): void {
    if (refreshing) return
    refreshing = true
    void Promise.all([osuAccount.reloadUser(), osuApi.refresh()])
      .catch((error: unknown) => console.error('[osu account] refresh failed', error))
      .finally(() => (refreshing = false))
  }

  const rankText = $derived(user?.globalRank != null ? `#${user.globalRank.toLocaleString('en-US')}` : '-')
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if present}
  <div
    class="login-overlay"
    data-testid="login-overlay"
    data-open={open}
    data-phase={phase}
    bind:this={element}
    inert={!open}
    role="dialog"
    aria-label={t(AccountStrings.heading)}
    style="opacity: 0"
    data-phone-layout={$phoneLayout ?? undefined}
  >
    {#if $touchTargets}
      <OverlayHeader title={t(AccountStrings.heading)} onclose={onClose} safeTop={false} testid="login" />
    {/if}
    <div class="lo-body" bind:this={bodyEl}>
      <div class="lo-content" bind:this={contentEl}>
        {#if phase === 'signedIn'}
          <div class="lo-title">{t(AccountStrings.signedIn)}</div>
          <div class="lo-card" data-testid="login-user-card">
            <div class="lo-card-main">
              <span class="lo-card-avatar"><OsuAvatar url={user?.avatarUrl ?? null} /></span>
              <span class="lo-card-name" data-testid="login-username">{user?.username ?? ''}</span>
            </div>
            <div class="lo-card-rank">
              <span class="lo-rank-label">{t(AccountStrings.globalRank)}</span>
              <span class="lo-rank-value">{rankText}</span>
            </div>
          </div>
          <!-- #50 D2：「刷新」（官方没有）：无视缓存时长重取资料与已缓存模式的官方 Best（`osuApi.ts`）。拉取本身仍受每分钟限速。 -->
          <button type="button" class="lo-button" data-testid="login-refresh" disabled={refreshing} onclick={refreshOnlineData} use:hoverClickSounds={{ tag: 'login-refresh' }}>
            {t(AccountStrings.refresh)}
          </button>
          <button type="button" class="lo-button" data-testid="login-sign-out" onclick={() => void osuAccount.signOut()} use:hoverClickSounds={{ tag: 'login-sign-out' }}>
            {t(AccountStrings.signOut)}
          </button>
        {:else if phase === 'connecting'}
          <div class="lo-connecting" data-testid="login-connecting">
            <span class="lo-spinner" aria-hidden="true"></span>
            <span>{t(AccountStrings.connecting)}</span>
          </div>
          <button type="button" class="lo-link" data-testid="login-sign-out" onclick={() => void osuAccount.signOut()}>{t(AccountStrings.signOut)}</button>
        {:else}
          <div class="lo-heading">{t(AccountStrings.heading)}</div>
          <button type="button" class="lo-button is-primary" data-testid="login-sign-in" onclick={beginOsuSignIn} use:hoverClickSounds={{ tag: 'login-sign-in' }}>
            {t(AccountStrings.signIn)}
          </button>
        {/if}
        <p class="lo-privacy" data-testid="login-privacy">{t(AccountStrings.privacy)}</p>
      </div>
    </div>
  </div>
{/if}

<style>
  .login-overlay {
    position: fixed;
    top: var(--toolbar-height);
    right: 0;
    z-index: 55;
    width: calc(var(--s1) * 360);
    background: var(--ov-background4);
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 16);
    /* 官方 `EdgeEffect` 黑色阴影半径 10（`LoginOverlay.cs:32-38`）。 */
    box-shadow: 0 0 calc(var(--s1) * 10) hsl(0 0% 0% / 0.6);
  }

  .login-overlay[data-phone-layout] {
    right: calc(var(--safe-right) + 8px);
    max-width: calc(100vw - var(--safe-left) - var(--safe-right) - 16px);
  }

  .lo-body {
    overflow: hidden;
  }

  .lo-content {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 14);
    padding: calc(var(--s1) * 14) calc(var(--s1) * 20);
  }

  .lo-heading {
    font-weight: 700;
    text-transform: uppercase;
  }

  .lo-title {
    align-self: center;
    font-size: calc(var(--s1) * 18);
    font-weight: 700;
  }

  /* 官方设置按钮（`SettingsButton`）：满宽、高 30 上下，圆角 5。 */
  .lo-button {
    appearance: none;
    border: none;
    border-radius: calc(var(--s1) * 5);
    min-height: calc(var(--s1) * 36);
    padding: calc(var(--s1) * 6) calc(var(--s1) * 12);
    background: var(--ov-background2);
    color: var(--text-primary);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: filter 200ms;
  }

  .lo-button.is-primary {
    background: var(--accent-strong);
  }

  .lo-button:hover:not(:disabled) {
    filter: brightness(1.15);
  }

  .lo-button:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .lo-button:focus-visible,
  .lo-link:focus-visible {
    outline: 2px solid var(--accent-text);
    outline-offset: 2px;
  }

  .lo-link {
    appearance: none;
    align-self: center;
    border: none;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: calc(var(--s1) * 12);
    text-decoration: underline;
    cursor: pointer;
  }

  /* 官方 `UserRankPanel`：圆角 10，主体高 80、内边距 10，头像 60 圆角 6，下面一行排名（内边距 10）。 */
  .lo-card {
    border-radius: calc(var(--s1) * 10);
    overflow: hidden;
    background: var(--ov-background5);
  }

  .lo-card-main {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 10);
    height: calc(var(--s1) * 80);
    padding: calc(var(--s1) * 10);
    box-sizing: border-box;
    background: var(--ov-background3);
  }

  .lo-card-avatar {
    flex: none;
    width: calc(var(--s1) * 60);
    height: calc(var(--s1) * 60);
    border-radius: calc(var(--s1) * 6);
    overflow: hidden;
  }

  .lo-card-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(var(--s1) * 20);
    font-weight: 700;
  }

  .lo-card-rank {
    display: flex;
    flex-direction: column;
    padding: calc(var(--s1) * 10);
  }

  .lo-rank-label {
    color: var(--text-secondary);
    font-size: calc(var(--s1) * 12);
  }

  .lo-rank-value {
    font-size: calc(var(--s1) * 20);
    font-weight: 600;
  }

  .lo-connecting {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: calc(var(--s1) * 10);
    font-size: calc(var(--s1) * 12);
    font-weight: 700;
  }

  .lo-spinner {
    width: calc(var(--s1) * 24);
    height: calc(var(--s1) * 24);
    border: calc(var(--s1) * 3) solid hsl(0 0% 100% / 0.25);
    border-top-color: var(--text-primary);
    border-radius: 50%;
    animation: lo-spin 900ms linear infinite;
  }

  @keyframes lo-spin {
    to {
      rotate: 360deg;
    }
  }

  .lo-privacy {
    margin: 0;
    color: var(--text-muted);
    font-size: calc(var(--s1) * 12);
    line-height: 1.45;
  }
</style>
