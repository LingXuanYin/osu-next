import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DISCORD_APP_ID, DISCORD_URL_MAPPINGS, isDiscordActivity } from './discord.ts'

test('only this application\'s discordsays.com host counts as the Discord Activity', () => {
  assert.equal(isDiscordActivity(`${DISCORD_APP_ID}.discordsays.com`), true)
  assert.equal(isDiscordActivity(`${DISCORD_APP_ID}.DiscordSays.com.`), true)
  assert.equal(isDiscordActivity('123.discordsays.com'), false)
  assert.equal(isDiscordActivity(`x${DISCORD_APP_ID}.discordsays.com`), false)
  assert.equal(isDiscordActivity('example.com'), false)
  assert.equal(isDiscordActivity(''), false)
})

test('URL mappings match the Developer Portal checklist and have unique prefixes', () => {
  assert.deepEqual(
    DISCORD_URL_MAPPINGS.map((m) => `${m.prefix} -> ${m.target}`),
    [
      '/_mirror/mino -> catboy.best',
      '/_mirror/direct -> osu.direct',
      '/_mirror/sayo -> api.sayobot.cn',
      '/_mirror/sayo-dl -> dl.sayobot.cn',
      '/_ppy/assets -> assets.ppy.sh',
      '/_ppy/preview -> b.ppy.sh',
    ],
  )
  assert.equal(new Set(DISCORD_URL_MAPPINGS.map((m) => m.prefix)).size, DISCORD_URL_MAPPINGS.length)
})
