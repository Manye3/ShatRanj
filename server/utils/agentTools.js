// The model may request evidence about the selected position only.
// Tool inputs are bound to the validated move, never to arbitrary model output.
const tools = [
  ['engine_evaluator', 'Get static scores before and after this move, in centipawns for White.'],
  ['strategy_retriever', 'Get candidate strategy documents for this position.'],
].map(([name, description]) => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties: {} } },
}));

let analyst;
async function analyze(provider, messages, evidence, signal) {
  if (!analyst) {
    const { entrypoint } = require('@langchain/langgraph');
    analyst = entrypoint('position-review', async ({ model, prompt, facts, abort }) => {
      const first = await model.chat(prompt, abort, tools);
      if (typeof first === 'string') return { analysis: first, mode: 'direct', tools: [] };
      const calls = first.tool_calls;
      if (calls.length > 2 || calls.some(c => !c.id || !Object.hasOwn(facts, c.function?.name))) {
        throw Error('Unexpected tool request');
      }
      const answers = calls.map(c => ({
        role: 'tool', tool_call_id: c.id, content: JSON.stringify(facts[c.function.name]),
      }));
      const analysis = await model.chat([...prompt, first, ...answers], abort);
      return { analysis, tools: calls.map(c => c.function.name), mode: 'agent' };
    });
  }
  return analyst.invoke({ model: provider, prompt: messages, facts: evidence, abort: signal }, { signal });
}

module.exports = { analyze };
