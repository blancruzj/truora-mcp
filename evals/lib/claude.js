'use strict';
// claude — asks the model, over plain HTTP since this repository has no dependencies.
//
// Every request carries the same tools and system text first, marked to be cached, so that after the
// first one they cost a twentieth. Nothing here is random but the waits between attempts. What each
// request used is added up in dollars, and past the most a run may spend no other one leaves.
const URL_OF_MESSAGES = 'https://api.anthropic.com/v1/messages';
const VERSION = '2026-10-21';
const MOST_TOKENS = 8000;
const TIMEOUT_MS = 120 * 1000;
const ATTEMPTS = 6;

// The run has spent what it may: what is left is not asked.
class SpentAll extends Error {}

function newClaude({ key, model, effort, usdPerMillionTokens: price, most, fetch = globalThis.fetch, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  const used = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  let requests = 0;
  const usd = (tokens = used) => Object.entries(tokens).reduce((sum, [kind, count]) => sum + (count * price[kind]) / 1e6, 0);

  // One request, sent again when the API is busy or does not answer. Its answer is the message.
  async function ask({ system, tools, messages }) {
    const body = JSON.stringify({
      model, max_tokens: MOST_TOKENS, output_config: { effort }, tools, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages,
    });
    let why = '';
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      if (usd() >= most) throw new SpentAll(`the run has spent $${usd().toFixed(2)} of the $${most} it may`);
      let after;
      try {
        const response = await fetch(URL_OF_MESSAGES, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': VERSION }, body, signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const text = await response.text();
        if (response.ok) {
          const message = JSON.parse(text);
          requests += 1;
          used.input += message.usage.input_tokens;
          used.output += message.usage.output_tokens;
          used.cacheWrite += message.usage.cache_creation_input_tokens || 0;
          used.cacheRead += message.usage.cache_read_input_tokens || 0;
          return message;
        }
        why = `the model's API answered ${response.status}: ${text.slice(0, 300)}`;
        // Only what may pass is asked again: a wrong request or key stays wrong.
        if (![408, 409, 429].includes(response.status) && response.status < 500) throw Object.assign(new Error(why), { final: true });
        after = Number(response.headers.get('retry-after')) * 1000 || undefined;
      } catch (error) {
        if (error.final) throw error;
        why = `the model's API could not be asked: ${error.message}`;
      }
      if (attempt < ATTEMPTS) await wait(after ?? Math.min(60000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2));
    }
    throw new Error(why);
  }
  return { ask, spent: () => ({ usd: usd(), requests, ...used }) };
}

module.exports = { newClaude, SpentAll };
