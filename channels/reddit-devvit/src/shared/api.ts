/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

// su!webo runs entirely in the client (bundled beatmap, local storage), so the
// server only creates posts: from the subreddit menu and when the app is installed.
export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
} as const

export const EndpointMethod = {
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
