/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

// Internal endpoints called by Reddit (menu action, install trigger). The game's own
// endpoints live under /api/ (see server.ts): mirror proxy and saved stores.
export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
} as const

export const EndpointMethod = {
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}

/**
 * Hosts the mirror proxy may fetch. Must match devvit.json `permissions.http.domains`
 * and the README "Fetch Domains" section, and the game's `src/mirror/adapters.ts`.
 */
export const PROXY_HOSTS: readonly string[] = [
  'catboy.best',
  'osu.direct',
  'api.sayobot.cn',
  'dl.sayobot.cn',
  'assets.ppy.sh',
  'b.ppy.sh',
]
