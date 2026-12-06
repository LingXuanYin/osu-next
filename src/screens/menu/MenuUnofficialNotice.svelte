<script lang="ts">
  // 348：主菜单常驻的一行说明：本项目是 osu! 的非官方网页复刻，与 ppy 无关，并指路官方站。官方主菜单没有对应物（这是开源发布时加的），
  // 所以它不是版式照搬的结果，只是位置与字号照本屏的既有元素取。常驻、不设关闭钮。
  //
  // 挂在 `.mm-content` 里、排在按钮行之后（按钮行整屏 `inset: 0`，排在它前面就会被盖住，点不到链接）。进场淡入随 `.mm-content`。
  // 两层：外层 `.mm-notice` 只跟退场的整组底部元素走（`--mm-bottom-scale` / `--mm-bottom-alpha`，与提示卡同一组变量、同一帧、不带过渡）；
  // 里层 `.mm-notice-body` 管平时的半透明（0.5）与悬停、聚焦时到 1 的过渡。过渡只能放在里层：放在外层的话，退场时每帧写入的 alpha 会被过渡
  // 再插值，说明会比提示卡淡得慢（`tests/348-…` 的退场用例逐帧守着它）。
  //
  // 官方站点地址不随 `VITE_HIDE_PROJECT_LINKS` 隐藏（那个开关只管本项目仓库的外链）。
  import { t } from '../../i18n/index.ts'
  import { MenuStrings } from '../../i18n/strings/menu.ts'
  import { APP_NAME } from '../../settings/buildInfo.ts'
  import { IS_REDNOTE } from '../../rednote/platform.ts'

  const OFFICIAL_OSU_URL = 'https://osu.ppy.sh'
</script>

<p class="mm-notice" data-testid="menu-unofficial-notice">
  <span class="mm-notice-body" data-testid="menu-unofficial-notice-body">
    <span class="mm-notice-text">{t(MenuStrings.unofficialNotice, { name: APP_NAME })}</span>
    {#if IS_REDNOTE}
      <!-- 小红书小工具版：容器里不能打开站外链接，照样写出官方站地址。 -->
      <span class="mm-notice-link">osu.ppy.sh</span>
    {:else}
      <a class="mm-notice-link" href={OFFICIAL_OSU_URL} target="_blank" rel="noopener noreferrer">{t(MenuStrings.officialLink)}</a>
    {/if}
  </span>
</p>

<style>
  /* 位置：底边正中，贴在提示卡（宽 620u，居中，下沿在底边以上 24u）的正下方：底边距 7u、行高 14u。读数：框顶与提示卡下沿之间 2.8 px（1280×720）、
   * 4.2 px（1920×1080）；框底与屏幕底边之间 6.6 px、9.8 px（字形比框小，视觉上更远）。
   * 一行放得下整句加链接（英文约 520 px，1280×720 视口，按宽度推算），所以它横向落在提示卡的宽度之内。
   * 左下角做过两版（读数与截图见报告）：zh 一行贴着提示卡的左下角，英文版按宽度推算会压到提示卡下面；收窄宽度后 CJK 字中间折行。右下角不做：那里是 FPS 计数器。
   * 窄屏才折行（`text-wrap: balance`）。字号 12u：照本屏的单位换算，与 `--font-size-caption2`（12px）同一档。
   * 平时半透明（0.5），悬停或键盘聚焦到链接时到不透明。链接保留下划线，颜色之外另有标记（WCAG 1.4.1）。 */
  .mm-notice {
    position: absolute;
    left: 50%;
    bottom: calc(var(--u) * 7);
    width: max-content;
    max-width: calc(100% - var(--u) * 30);
    margin: 0;
    font-size: calc(var(--u) * 12);
    line-height: calc(var(--u) * 14);
    text-align: center;
    text-wrap: balance;
    color: var(--text-secondary);
    transform-origin: 50% 100%;
    transform: translateX(-50%) scale(var(--mm-bottom-scale, 1));
    opacity: var(--mm-bottom-alpha, 1);
  }
  .mm-notice-body {
    opacity: 0.5;
    transition: opacity var(--duration-fast) linear;
  }
  .mm-notice:hover .mm-notice-body,
  .mm-notice:focus-within .mm-notice-body {
    opacity: 1;
  }
  .mm-notice-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    white-space: nowrap;
  }
</style>
