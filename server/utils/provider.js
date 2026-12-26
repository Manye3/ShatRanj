const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai/';

function endpoint(url, key) {
  if (key && /your-gemini-api-key|placeholder/i.test(key)) throw Error('Remove the example AI key');
  const base = new URL(url.replace(/\/?$/, '/'));
  const local = ['localhost','127.0.0.1','[::1]'].includes(base.hostname);
  if (!['https:', 'http:'].includes(base.protocol) || (!local && (base.protocol !== 'https:' || !key)) ||
      base.username || base.password || base.search || base.hash) {
    throw Error('Remote AI endpoints require HTTPS and an explicit key');
  }
  return {base,key};
}

function createProvider(env, request = fetch) {
  const custom = env.AI_BASE_URL?.trim();
  const key = custom ? env.AI_API_KEY : env.GEMINI_API_KEY;
  if (!custom && !key) return null;
  const chat = endpoint(custom || GEMINI, key);
  const model = env.AI_MODEL || (!custom && 'gemini-3.5-flash-lite');
  const embedding = env.AI_EMBEDDING_MODEL || (!custom && 'gemini-embedding-2');
  if (!model) throw Error('Set AI_MODEL for a custom endpoint');
  // Never forward credentials when an embedding host is configured separately.
  const vectors = env.AI_EMBEDDING_BASE_URL
    ? endpoint(env.AI_EMBEDDING_BASE_URL,env.AI_EMBEDDING_API_KEY) : chat;
  if (vectors !== chat && !env.AI_EMBEDDING_MODEL) throw Error('Set AI_EMBEDDING_MODEL for a separate endpoint');
  const limit = Number(env.AI_DAILY_REQUEST_LIMIT || 200);
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid AI_DAILY_REQUEST_LIMIT');
  let day, used;
  const usage = { calls:0, failures:0, promptTokens:0, completionTokens:0, withTokenCounts:0 };
  async function post({base,key},path,body,signal) {
    const today = Math.floor(Date.now() / 86400000);
    if (day !== today) { day = today; used = 0; }
    if (used >= limit) throw Error('Provider request limit reached');
    used++;
    usage.calls++;
    try {
      const response = await request(new URL(path,base), {
        method:'POST', redirect:'error', signal,
        headers:{'Content-Type':'application/json', ...(key && { Authorization:'Bearer ' + key })},
        body:JSON.stringify(body),
      });
      if (!response.ok) throw Error('Provider unavailable');
      const data = await response.json();
      if (Number.isSafeInteger(data.usage?.prompt_tokens)) {
        usage.withTokenCounts++;
        usage.promptTokens += data.usage.prompt_tokens;
        if (Number.isSafeInteger(data.usage.completion_tokens)) usage.completionTokens += data.usage.completion_tokens;
      }
      return data;
    } catch (err) {
      usage.failures++;
      throw err;
    }
  }

  return {
    model, embedding, usage:()=>({...usage}),
    async chat(messages,signal,tools) {
      const data = await post(chat,'chat/completions',{
        model,messages,max_tokens:150,temperature:0.2,...(tools && {tools}),
      },signal);
      const reply = data.choices?.[0]?.message;
      if (tools && reply?.tool_calls?.length) return reply;
      if (typeof reply?.content !== 'string' || !reply.content.trim()) throw Error('Empty model reply');
      return reply.content.trim().slice(0,3000);
    },
    embed: embedding ? async (input,signal) => {
      const data = await post(vectors,'embeddings',{model:embedding,input},signal);
      if (!Array.isArray(data.data) || data.data.length !== input.length) throw Error('Invalid embedding count');
      return data.data.sort((a,b)=>a.index-b.index).map(({index,embedding:v},i)=>{
        if (index !== i || !Array.isArray(v) || !v.length || v.length > 16384 || !v.every(Number.isFinite)) {
          throw Error('Invalid embedding response');
        }
        return v;
      });
    } : null,
  };
}

module.exports = { createProvider };
