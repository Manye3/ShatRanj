import { toast } from 'sonner'
import { serverOrigin } from './origin'

// Render can suspend the service after 15 quiet minutes. Only check on demand,
// before a new operation, so we never have to replay a write after a timeout.
const idleThreshold = 14 * 60 * 1000
let lastContact = Date.now()
let pending: Promise<void> | undefined

export function noteContact() {
  lastContact = Date.now()
}

async function waitForServer() {
  const controller = new AbortController()
  const deadline = window.setTimeout(() => controller.abort(), 90000)
  let notice: string | number | undefined
  const message = window.setTimeout(() => {
    notice = toast.loading('Waking the chess server. This can take about a minute.')
  }, 1500)
  try {
    while (!controller.signal.aborted) {
      const response = await fetch(serverOrigin + '/api/health', {
        signal: controller.signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
      })
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        if ((await response.json()).status !== 'ok') break
        noteContact()
        return
      }
      await response.body?.cancel()
      if (!response.ok && ![502, 503, 504].includes(response.status)) break
      await new Promise(resolve => window.setTimeout(resolve, 2500))
    }
  } catch {
    // A connection error leaves the original operation unsent.
  } finally {
    clearTimeout(deadline)
    clearTimeout(message)
    if (notice !== undefined) toast.dismiss(notice)
  }
  throw new Error('Could not reach the chess server. Check your connection and try again.')
}

export function ensureAwake(): Promise<void> {
  if (pending) return pending
  if (Date.now() - lastContact < idleThreshold) return Promise.resolve()
  pending = waitForServer().finally(() => { pending = undefined })
  return pending
}
