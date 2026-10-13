// 43f：`formatMatchCount` 对应官方格式串 `{0:#,0} match|{0:#,0} matches`（`SongSelectStrings.cs:275`）里的 `#,0`：
// 整数、千分位、无小数。选歌页的 e2e 夹具只有几行，够不到千位——千分位这条只有在这里能直接证。
import test from 'node:test'
import assert from 'node:assert/strict'
import { formatMatchCount } from './songSelectMatchCount.ts'

test('formatMatchCount：个位到百位不分组', () => {
  assert.equal(formatMatchCount(0), '0 个匹配')
  assert.equal(formatMatchCount(1), '1 个匹配')
  assert.equal(formatMatchCount(999), '999 个匹配')
})

test('formatMatchCount：千位起用逗号分组（`#,0`），每三位一组', () => {
  assert.equal(formatMatchCount(1000), '1,000 个匹配')
  assert.equal(formatMatchCount(12345), '12,345 个匹配')
  assert.equal(formatMatchCount(1234567), '1,234,567 个匹配')
})

test('formatMatchCount：不依赖运行环境的区域设置（固定 en-US 分组符）', () => {
  assert.ok(!formatMatchCount(1234).includes('.'), '不得出现小数点式分组（德语等区域设置的 1.234）')
  assert.ok(!formatMatchCount(1234).includes('\u00a0'), '不得出现不换行空格式分组（法语等区域设置）')
})

test('formatMatchCount：负数与小数按「个数」夹成非负整数（防御，调用方本来就只传 length）', () => {
  assert.equal(formatMatchCount(-3), '0 个匹配')
  assert.equal(formatMatchCount(2.9), '2 个匹配')
})
