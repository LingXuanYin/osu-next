<script lang="ts">
  // #50：osu! 头像（官方 `UpdateableAvatar`）。只画 `trustedAvatarUrl` 认过的 `https://a.ppy.sh/…`；没有地址或图片加载失败时画占位。
  // 官方的访客头像是 osu-resources 里的贴图（不可抄），占位是本仓自绘的无彩色剪影。尺寸、圆角由父级的 CSS 定（本组件铺满父级）。
  interface Props {
    url: string | null
  }
  let { url }: Props = $props()
  let failedUrl = $state<string | null>(null)
  const shown = $derived(url !== null && url !== failedUrl ? url : null)
</script>

{#if shown !== null}
  <img class="avatar-img" src={shown} alt="" draggable="false" data-testid="osu-avatar-img" onerror={() => (failedUrl = shown)} />
{:else}
  <svg class="avatar-placeholder" viewBox="0 0 32 32" aria-hidden="true" data-testid="osu-avatar-placeholder">
    <circle cx="16" cy="12.5" r="5.5" />
    <path d="M6 28c0-5.5 4.5-9 10-9s10 3.5 10 9z" />
  </svg>
{/if}

<style>
  .avatar-img,
  .avatar-placeholder {
    display: block;
    width: 100%;
    height: 100%;
  }

  .avatar-img {
    object-fit: cover;
  }

  .avatar-placeholder {
    background: var(--surface-4);
    fill: var(--text-muted);
  }
</style>
