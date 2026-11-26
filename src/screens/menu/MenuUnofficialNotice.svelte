<script lang="ts">
  // 348：主菜单常驻的一行说明：本项目是 osu! 的非官方网页复刻，与 ppy 无关，并指路官方站。官方主菜单没有对应物（这是开源发布时加的），
  // 所以它不是版式照搬的结果，只是位置与字号照本屏的既有元素取。常驻、不设关闭钮。
  //
  // 挂在 `.mm-content` 里、排在按钮行之后（按钮行整屏 `inset: 0`，排在它前面就会被盖住，点不到链接）。进场淡入随 `.mm-content`；
  // 退场随 `.menu-stage` 写的 `--mm-bottom-scale` / `--mm-bottom-alpha`（D319，与提示卡同一组底部元素）。
  //
  // 官方站点地址不随 `VITE_HIDE_PROJECT_LINKS` 隐藏（那个开关只管本项目仓库的外链）。
  import { t } from '../../i18n/index.ts'
  import { MenuStrings } from '../../i18n/strings/menu.ts'
  import { APP_NAME } from '../../settings/buildInfo.ts'

  const OFFICIAL_OSU_URL = 'https://osu.ppy.sh'
</script>

<p class="mm-notice" data-testid="menu-unofficial-notice">
  <span class="mm-notice-text">{t(MenuStrings.unofficialNotice, { name: APP_NAME })}</span>
  <a class="mm-notice-link" href={OFFICIAL_OSU_URL} target="_blank" rel="noopener noreferrer">{t(MenuStrings.officialLink)}</a>
</p>

<style>
  /* 位置：底边正中，贴在提示卡（宽 620u，居中，下沿在底边以上 24u）的正下方：底边距 7u、行高 14u，与提示卡下沿之间约 4–6px、与屏幕底边之间约 8–12px（第三轮截图：4u 时字贴底边，7u 两边匀）。
   * 一行放得下整句加链接（英文约 520px，1280×720 视口），所以它横向落在提示卡的宽度之内，不与提示卡的左右缘交错；
   * 左下角与右下角都做过（读数见报告）：整行压到提示卡角下面、或在 CJK 字中间折行，都比居中一行差。窄屏才折行（`text-wrap: balance`）。
   * 字号 12u：照本屏的单位换算，与 `--font-size-caption2`（12px）同一档。平时半透明（0.5），悬停或键盘聚焦到链接时到不透明。
   * 链接保留下划线，颜色之外另有标记（WCAG 1.4.1）。 */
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
    opacity: calc(var(--mm-bottom-alpha, 1) * 0.5);
    transition: opacity var(--duration-fast) linear;
  }
  .mm-notice:hover,
  .mm-notice:focus-within {
    opacity: var(--mm-bottom-alpha, 1);
  }
  .mm-notice-link {
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    white-space: nowrap;
  }
</style>
