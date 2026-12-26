const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai/';

function createProvider(env, request = fetch) {
  const custom = env.AI_BASE_URL?.trim();
  const key = custom ? env.AI_API_KEY : env.GEMINI_API_KEY;
  if (!custom && !key) return null;
  if (key && /your-gemini-api-key|placeholder/i.test(key)) throw Error('Remove the example AI key');
  const base = new URL((custom || GEMINI).replace(/\/?$/, '/'));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (!['https:', 'http:'].includes(base.protocol) || (!local && (base.protocol !== 'https:' || !key)) || base.username || base.password || base.search || base.hash) {
    throw Error('Remote AI endpoints require HTTPS and an explicit key');
  }
  const model = env.AI_MODEL || (!custom && 'gemini-3.5-flash-lite');
  const embedding = env.AI_EMBEDDING_MODEL || (!custom && 'gemini-embedding-2');
  if (!model) throw Error('Set AI_MODEL for a custom endpoint');

  const limit = Number(env.AI_DAILY_REQUEST_LIMIT || 200);
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid AI_DAILY_REQUEST_LIMIT');
  let day, used;
  async function post(path, body, signal) {
    // Count actual upstream calls, including retries, embeddings and tool follow-ups.
    const today = Math.floor(Date.now() / 86400000);
    if (day !== today) { day = today; used = 0; }
    if (used >= limit) throw Error('Provider request limit reached');
    used++;
    const response = await request(new URL(path, base), {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Provider unavailable');
    return response.json();
  }
  return {
    model,
    async chat(messages, signal, tools) {
      const data = await post('chat/completions', {
        model, messages, max_tokens: 450, ...(tools && { tools }),
      }, signal);
      const reply = data.choices?.[0]?.message;
      if (tools && reply?.tool_calls?.length) return reply;
      if (typeof reply?.content !== 'string' || !reply.content.trim()) throw Error('Empty model reply');
      return reply.content.trim().slice(0, 3000);
    },
    embed: embedding ? async (input, signal) => {
      const data = await post('embeddings', { model: embedding, input }, signal);
      const vectors = data.data.sort((a, b) => a.index - b.index).map(x => x.embedding);
      if (vectors.length !== input.length || vectors.some(v => !Array.isArray(v) || !v.length || !v.every(Number.isFinite))) {
        throw Error('Invalid embedding response');
      }
      return vectors;
    } : null,
  };
}

module.exports = { createProvider };
