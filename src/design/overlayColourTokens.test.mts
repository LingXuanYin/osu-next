/**
 * `src/app.css` 里的 `--ov-*` 与 `overlayColourProvider.ts` 的对照测试。
 *
 * 25 个色槽的 (saturation, lightness) 在 CSS 侧是手写的 `hsl(var(--ov-hue) S% L%)`，
 * 四个主题屏的色相是手写的 `[data-theme='…'] { --ov-hue: N }`——两者都是从 TS 那份表预烘出去的。
 * `overlayColourProvider.test.mts` 只锁 TS 侧，`designTokensSync.test.mts` 只比两份 CSS 文件，
 * 于是 CSS 与 TS 之间没人对照，任何一边改了另一边都会静默漂移（2026-09-13 漏接审计）。
 *
 * 比较方式：同一个色相下，用 CSS 里读出的 S/L 走 `hslToRgb` 得到的 RGB，必须等于
 * `deriveOverlayColours` 给出的那个色槽——不在测试里再抄一遍 25 组常量。
 * `design/_tokens.css` 与 `src/app.css` 的一致性已由 `designTokensSync.test.mts` 保证，这里只读后者。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deriveOverlayColours, hslToRgb, OVERLAY_COLOUR_SLOTS, SCREEN_HUES } from './overlayColourProvider.ts';

const APP_CSS = readFileSync(fileURLToPath(new URL('../app.css', import.meta.url)), 'utf8');

const THEME_ATTRIBUTE_TO_SCREEN: Record<string, keyof typeof SCREEN_HUES> = {
  'main-menu': 'mainMenu',
  'song-select': 'songSelect',
  results: 'results',
  settings: 'settings',
};

/** 读出 CSS 里每个 `--ov-<slot>: hsl(var(--ov-hue) S% L%)` 的 S/L（0..1）。重复声明视为错误。 */
function readSlotFormulas(css: string): Map<string, [number, number]> {
  const formulas = new Map<string, [number, number]>();
  const pattern = /--ov-([a-z0-9]+):\s*hsl\(\s*var\(--ov-hue\)\s+([\d.]+)%\s+([\d.]+)%\s*\)/g;
  for (const match of css.matchAll(pattern)) {
    const [, slot, s, l] = match;
    assert.ok(!formulas.has(slot), `--ov-${slot} 在 app.css 里声明了不止一次`);
    formulas.set(slot, [Number(s) / 100, Number(l) / 100]);
  }
  return formulas;
}

/** 返回 CSS 与 TS 不一致的色槽列表（空数组 = 一致）。 */
function mismatchedSlots(css: string, hues: readonly number[]): string[] {
  const formulas = readSlotFormulas(css);
  const mismatches: string[] = [];
  for (const hue of hues) {
    const expected = deriveOverlayColours(hue);
    for (const slot of OVERLAY_COLOUR_SLOTS) {
      const formula = formulas.get(slot);
      if (!formula) {
        mismatches.push(`${slot}（CSS 缺失）`);
        continue;
      }
      const actual = hslToRgb(hue, formula[0], formula[1]);
      if (actual.r !== expected[slot].r || actual.g !== expected[slot].g || actual.b !== expected[slot].b) {
        mismatches.push(`${slot}@${hue}`);
      }
    }
  }
  return mismatches;
}

const HUES_UNDER_TEST = [0, 150, ...Object.values(SCREEN_HUES)];

test('app.css 恰好声明 25 个 --ov-* 色槽公式，名字与 OVERLAY_COLOUR_SLOTS 一一对应', () => {
  const slots = [...readSlotFormulas(APP_CSS).keys()].sort();
  assert.deepEqual(slots, [...OVERLAY_COLOUR_SLOTS].sort());
});

test('每个色槽的 CSS S/L 在各色相下推出的 RGB 与 deriveOverlayColours 逐槽相等', () => {
  assert.deepEqual(mismatchedSlots(APP_CSS, HUES_UNDER_TEST), []);
});

test('四个 [data-theme] 的 --ov-hue 与 SCREEN_HUES 一致，:root 兜底色相等于主菜单色相', () => {
  const themeHues: Record<string, number> = {};
  for (const match of APP_CSS.matchAll(/\[data-theme='([a-z-]+)'\]\s*\{\s*--ov-hue:\s*(\d+)\s*;\s*\}/g)) {
    const screen = THEME_ATTRIBUTE_TO_SCREEN[match[1]];
    assert.ok(screen, `app.css 里出现了未登记的主题 ${match[1]}`);
    themeHues[screen] = Number(match[2]);
  }
  assert.deepEqual(themeHues, { ...SCREEN_HUES });

  const fallback = /--ov-hue:\s*(\d+)\s*;\s*\/\*\s*默认兜底/.exec(APP_CSS);
  assert.ok(fallback, 'app.css 里找不到 --ov-hue 的默认兜底声明');
  assert.equal(Number(fallback[1]), SCREEN_HUES.mainMenu);
});

test('对照本身不是空转：把 CSS 里一个色槽的明度改掉 1% 必须被抓到', () => {
  const tampered = APP_CSS.replace(/(--ov-dark3:\s*hsl\(var\(--ov-hue\)\s+20%\s+)25%/, '$126%');
  assert.notEqual(tampered, APP_CSS, '篡改没有命中——--ov-dark3 的写法变了，更新这条测试');
  assert.ok(mismatchedSlots(tampered, HUES_UNDER_TEST).some((entry) => entry.startsWith('dark3@')));
});
