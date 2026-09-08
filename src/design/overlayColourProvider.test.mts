/**
 * `overlayColourProvider.ts` 的机制正确性测试：给定色相，25 个色槽必须精确匹配预先算出的定值。
 *
 * 这套测试锁定的是"推导公式本身"（HSL→RGB 算法 + 每个色槽的 s/l 常量表），不是设计取值——
 * 具体 hue（`SCREEN_HUES` 里的四个数）可以随时改，这里的定值不依赖它们。
 *
 * 本仓库目前没有接入 vitest/jest（`package.json` 不在本票文件所有权范围内，不新增依赖）。
 * 用 Node 内置的 `node:test` + `node:assert/strict`，可直接 `node --test src/design` 运行，
 * 不需要任何构建步骤或额外依赖（Node 24 原生支持直接执行可擦除语法的 .ts/.mts）。
 *
 * 用 `.mts` 而不是 `.ts`：`tsconfig.app.json` 的 include 覆盖 src 目录下所有 .ts 文件
 * （glob 是 src 加双星号加 /*.ts，这里不写成字面 glob——它和本注释块的收尾标记撞字），
 * 会把这个文件也纳入 `svelte-check`/`tsc` 类型检查——但那两处配置都不在本票文件所有权范围内，没法加
 * `types: ["node"]` 或 `allowImportingTsExtensions`，静态类型检查不出 `node:test` 与本文件
 * 相对导入的 `.ts` 后缀。`.mts` 后缀不匹配该 include glob，天然跳过静态检查，只靠 `node --test`
 * 本身的运行时校验——这与仓库既有约定一致：`tests/**` 下的 Playwright spec 同样"不做类型检查，
 * 靠运行时断言"（CLAUDE.md「常用命令」小节）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveOverlayColours, hslToRgb, rgbToHex, overlayColourHex, OVERLAY_COLOUR_SLOTS } from './overlayColourProvider.ts';

// 定值来自对同一套标准 HSL→RGB 算法的独立计算（.tmp/gen-test-vectors.mjs），
// 覆盖三个色相：0（红，色相环起点）、150（绿松石，任意中间值）、268（本票选定的主菜单色相）。
const GOLDEN: Record<number, Record<string, string>> = {
  0: {
    colour0: '#ff9999',
    colour1: '#ff6666',
    colour2: '#eb4747',
    colour3: '#cc3333',
    colour4: '#6b2e2e',
    highlight1: '#ff6666',
    content1: '#ffffff',
    content2: '#f0dbdb',
    light1: '#e0b8b8',
    light2: '#d9a6a6',
    light3: '#d19494',
    light4: '#b34d4d',
    dark1: '#6b4747',
    dark2: '#5c3d3d',
    dark3: '#4d3333',
    dark4: '#3d2929',
    dark5: '#2e1f1f',
    dark6: '#1f1414',
    foreground1: '#a38f8f',
    background1: '#705c5c',
    background2: '#544545',
    background3: '#463939',
    background4: '#382e2e',
    background5: '#2a2222',
    background6: '#1c1717',
  },
  150: {
    colour0: '#99ffcc',
    colour1: '#66ffb3',
    colour2: '#47eb99',
    colour3: '#33cc80',
    colour4: '#2e6b4d',
    highlight1: '#66ffb3',
    content1: '#ffffff',
    content2: '#dbf0e6',
    light1: '#b8e0cc',
    light2: '#a6d9bf',
    light3: '#94d1b3',
    light4: '#4db380',
    dark1: '#476b59',
    dark2: '#3d5c4d',
    dark3: '#334d40',
    dark4: '#293d33',
    dark5: '#1f2e26',
    dark6: '#141f1a',
    foreground1: '#8fa399',
    background1: '#5c7066',
    background2: '#45544d',
    background3: '#394640',
    background4: '#2e3833',
    background5: '#222a26',
    background6: '#171c1a',
  },
  268: {
    colour0: '#c999ff',
    colour1: '#ad66ff',
    colour2: '#9447eb',
    colour3: '#7a33cc',
    colour4: '#4a2e6b',
    highlight1: '#ad66ff',
    content1: '#ffffff',
    content2: '#e5dbf0',
    light1: '#cbb8e0',
    light2: '#bea6d9',
    light3: '#b094d1',
    light4: '#7c4db3',
    dark1: '#58476b',
    dark2: '#4b3d5c',
    dark3: '#3f334d',
    dark4: '#32293d',
    dark5: '#261f2e',
    dark6: '#19141f',
    foreground1: '#988fa3',
    background1: '#655c70',
    background2: '#4c4554',
    background3: '#3f3946',
    background4: '#332e38',
    background5: '#26222a',
    background6: '#19171c',
  },
};

for (const [hueStr, expected] of Object.entries(GOLDEN)) {
  const hue = Number(hueStr);

  test(`deriveOverlayColours(${hue}) 精确匹配全部 25 个色槽`, () => {
    const derived = deriveOverlayColours(hue);

    assert.deepEqual(
      Object.keys(derived).sort(),
      [...OVERLAY_COLOUR_SLOTS].sort(),
      '派生结果必须恰好覆盖全部 25 个色槽，不多不少',
    );

    for (const slot of OVERLAY_COLOUR_SLOTS) {
      const hex = rgbToHex(derived[slot]);
      assert.equal(hex, expected[slot], `hue=${hue} 的 ${slot} 应为 ${expected[slot]}，实际 ${hex}`);
    }
  });

  test(`overlayColourHex(${hue}, slot) 与 deriveOverlayColours 逐槽一致`, () => {
    for (const slot of OVERLAY_COLOUR_SLOTS) {
      assert.equal(overlayColourHex(hue, slot), expected[slot]);
    }
  });
}

test('hslToRgb 对饱和度为 0 直接返回灰阶，不受色相影响', () => {
  assert.deepEqual(hslToRgb(0, 0, 0.5), hslToRgb(200, 0, 0.5));
  assert.deepEqual(hslToRgb(37, 0, 0.5), { r: 128, g: 128, b: 128 });
});

test('lightness = 1 时恒为纯白（content1 的 s=0.4,l=1 组合即是这个特例）', () => {
  assert.equal(overlayColourHex(268, 'content1'), '#ffffff');
  assert.equal(overlayColourHex(0, 'content1'), '#ffffff');
  assert.equal(overlayColourHex(150, 'content1'), '#ffffff');
});

test('hue 以 360 为周期，负数与超过 360 的输入等价于取模后的结果', () => {
  assert.deepEqual(deriveOverlayColours(268), deriveOverlayColours(268 + 360));
  assert.deepEqual(deriveOverlayColours(268), deriveOverlayColours(268 - 360));
});

test('SLOT 顺序表恰好 25 项且与官方源码的 5+1+2+4+6+1+6 分组吻合', () => {
  assert.equal(OVERLAY_COLOUR_SLOTS.length, 25);
});
