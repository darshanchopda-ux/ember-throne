// OpenAI-compatible provider adapter. Lets Ember Throne run on free tiers and local models
// (Google Gemini's OpenAI-compatible endpoint, Groq, OpenRouter ":free" models, Ollama, LM Studio, ...).
//
// It exposes the same tiny surface the rest of the server already uses, `client.messages.create(params, opts)`,
// and returns an Anthropic-shaped response, so the storyteller and director do not care which vendor is behind it.

/** Pull one JSON object out of whatever a model returned (fences, <think> blocks, chatter around it). */
export function extractJson(raw) {
  let t = String(raw || '');
  t = t.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fenced) t = fenced[1];
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end <= start) return t.trim();
  return t.slice(start, end + 1);
}

function messageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) return message.content.map((p) => (typeof p === 'string' ? p : p && p.text) || '').join('');
  return '';
}

/**
 * jsonMode: 'object' (default; widest support), 'schema' (strict json_schema, for providers that support it), 'none'.
 * The schema is always also written into the prompt, because 'object' mode does not enforce it.
 */
export function createOpenAICompatClient({ baseURL, apiKey = '', jsonMode = 'object', reasoningEffort = '', fetchImpl } = {}) {
  const base = String(baseURL || '').replace(/\/+$/, '');
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  return {
    messages: {
      async create(params, opts = {}) {
        const schema = params.output_config && params.output_config.format && params.output_config.format.schema;
        let system = String(params.system || '');
        if (schema) {
          system += `\n\nOUTPUT FORMAT: respond with ONLY one JSON object, no markdown fences and no commentary, that matches this JSON Schema:\n${JSON.stringify(schema)}`;
        }
        const body = {
          model: params.model,
          messages: [{ role: 'system', content: system }, ...params.messages],
          max_tokens: params.max_tokens,
          stream: false,
        };
        if (jsonMode === 'object') body.response_format = { type: 'json_object' };
        else if (jsonMode === 'schema' && schema) body.response_format = { type: 'json_schema', json_schema: { name: 'ember', schema, strict: true } };
        if (reasoningEffort) body.reasoning_effort = reasoningEffort;

        const headers = { 'content-type': 'application/json' };
        if (apiKey) headers.authorization = `Bearer ${apiKey}`;

        let res;
        try {
          res = await doFetch(`${base}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: opts.timeout ? AbortSignal.timeout(opts.timeout) : undefined,
          });
        } catch (err) {
          // Only the class of failure is kept: never the URL, headers or body (they can carry a key).
          const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
          throw Object.assign(new Error(timedOut ? 'timeout' : 'connection'), { name: timedOut ? 'APIConnectionTimeoutError' : 'APIConnectionError' });
        }
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { name: 'APIStatusError', status: res.status });

        let data;
        try { data = await res.json(); } catch { throw Object.assign(new Error('bad json'), { name: 'APIResponseError' }); }
        const choice = data && data.choices && data.choices[0];
        if (!choice) throw Object.assign(new Error('no choices'), { name: 'APIResponseError' });

        const finish = choice.finish_reason;
        return {
          stop_reason: finish === 'length' ? 'max_tokens' : finish === 'content_filter' ? 'refusal' : 'end_turn',
          content: [{ type: 'text', text: extractJson(messageText(choice.message)) }],
          usage: data.usage ? { input_tokens: data.usage.prompt_tokens, output_tokens: data.usage.completion_tokens } : null,
        };
      },
    },
  };
}
