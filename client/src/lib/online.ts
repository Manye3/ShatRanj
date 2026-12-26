// Only the public CDN build hands off to a different origin. Credentials, cookies
// and sockets always stay together on the full application.
export const guestSite = import.meta.env.MODE === 'static'
export const onlineOrigin = 'https://shatranj-i1dg.onrender.com'

let starting: Promise<void> | undefined
let readyAt = 0

async function checkOnline() {
  const deadline = AbortSignal.timeout(90000)
  while (!deadline.aborted) {
    try {
      const response = await fetch('/online-ready', {
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: deadline,
      })
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const result = await response.json()
        if (result.rated === true) {
          readyAt = Date.now()
          return
        }
      } else {
        await response.body?.cancel()
        if (response.status >= 400 && response.status < 500) break
      }
    } catch {
      if (deadline.aborted || !navigator.onLine) break
    }
    await new Promise(resolve => window.setTimeout(resolve, 3000))
  }
  throw Error('Online play is temporarily unavailable.')
}

// One check on a real visit. No recurring requests once the service is ready.
export function prepareOnline() {
  if (Date.now() - readyAt < 60000) return Promise.resolve()
  starting ??= checkOnline().finally(() => { starting = undefined })
  return starting
}
