import type { explainMove } from './api'

export function formatAnalysis(reply: Awaited<ReturnType<typeof explainMove>>) {
  const mode = reply.mode === 'local' ? 'Local evaluation' :
    [reply.model, reply.mode, reply.retrieval].filter(Boolean).join(' · ')
  const sources = !reply.references?.length && reply.sources?.length ? '\n\nStrategy references: ' + reply.sources.join(', ') : ''
  return mode + (reply.reason ? ' (' + reply.reason + ')' : '') + '\n' + reply.analysis + sources
}
