/**
 * Flag `support-prompt-cache` (Epic ETP-3504, 12-15): prompt caching through llm.etendo.software (LiteLLM, then
 * Anthropic). A native support turn sent 176k to 240k input tokens with none of them cached, because every step of
 * the turn re-sends the system prompt, the tool definitions and the whole history. Anthropic caches a PREFIX of the
 * request (tools, then system, then messages) when a block carries `cache_control: {type: "ephemeral"}`; the cached
 * part is read at a tenth of the price. Two breakpoints:
 *
 * 1. The stable system prompt (and, because the order is tools, system, messages, the tool definitions before it):
 *    the same for every turn and every user with the same flags and locale. What changes per turn (app context,
 *    diagnostics) goes in a second system message AFTER it, so it never breaks the prefix.
 * 2. The last message, through LiteLLM's `cache_control_injection_points`: the history and the tool results of the
 *    turn grow step by step, and each step re-reads all the previous ones from the cache.
 *
 * Provider in use: `@ai-sdk/openai-compatible` against LiteLLM's OpenAI-style endpoint, not `@ai-sdk/anthropic`. The
 * provider copies the keys of a message's `providerOptions.openaiCompatible` into that message and those of the
 * call's `providerOptions.opencodeGo` (its own name) into the request body, and LiteLLM turns both into Anthropic
 * `cache_control` blocks (verified against the real proxy: creation on the first call, read on the second).
 *
 * Off (the default): nothing here is used and the request is byte for byte the old one.
 */

const ON = new Set(['on', 'true', '1', 'yes']);

/** The flag. The core does not serve it yet (a new capability needs a core change): the core value if it ever does, else the env var. */
export function promptCacheOn(capabilities, env = process.env) {
  return capabilities?.promptCache === true || ON.has(String(env.AI_BFF_PROMPT_CACHE || '').trim().toLowerCase());
}

const EPHEMERAL = { cache_control: { type: 'ephemeral' } };

/** The `system` of the call: the stable prefix marked as a cache breakpoint, then the per-turn part (when there is one). */
export function cachedSystem({ stable, dynamic }) {
  const messages = [{ role: 'system', content: stable, providerOptions: { openaiCompatible: EPHEMERAL } }];
  if (dynamic && dynamic.trim()) messages.push({ role: 'system', content: dynamic });
  return messages;
}

/** The call-level provider options that put the second breakpoint on the last message of every step. */
export function cacheCallOptions() {
  return { cache_control_injection_points: [{ location: 'message', index: -1 }] };
}

/**
 * The provider's own options key (the provider is named "opencode-go" in server.js): the AI SDK copies the keys it does
 * not know of `providerOptions.<name in camelCase>` into the request body, while under `openaiCompatible` it only reads
 * the ones it knows (reasoningEffort...). A message's own `cache_control` does go through `openaiCompatible`.
 */
export const PROVIDER_KEY = 'opencodeGo';

/**
 * Merge the cache options into `chatProviderOptions()`'s result (which may carry `reasoningEffort`), without losing
 * what is already there.
 */
export function withCacheOptions(base = {}) {
  return {
    ...base,
    providerOptions: {
      ...(base.providerOptions || {}),
      [PROVIDER_KEY]: { ...(base.providerOptions?.[PROVIDER_KEY] || {}), ...cacheCallOptions() },
    },
  };
}

const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/**
 * Cached tokens of a usage object (one step's or the aggregate): `read` (served from the cache) and `write` (stored
 * in it). The SDK parses the read count; the write count is only in LiteLLM's raw usage (`cache_creation_input_tokens`,
 * or `prompt_tokens_details.cache_write_tokens`). Undefined when the provider did not report it.
 */
export function cacheTokens(usage) {
  const raw = usage?.raw;
  const read = num(usage?.inputTokenDetails?.cacheReadTokens)
    ?? num(raw?.cache_read_input_tokens) ?? num(raw?.prompt_tokens_details?.cached_tokens);
  const write = num(usage?.inputTokenDetails?.cacheWriteTokens)
    ?? num(raw?.cache_creation_input_tokens) ?? num(raw?.prompt_tokens_details?.cache_write_tokens);
  return { read, write };
}

/** Sum of {@link cacheTokens} over steps (the aggregate usage has no raw). */
export function sumCacheTokens(steps) {
  let read; let write;
  for (const step of steps || []) {
    const t = cacheTokens(step?.usage);
    if (t.read !== undefined) read = (read || 0) + t.read;
    if (t.write !== undefined) write = (write || 0) + t.write;
  }
  return { read, write };
}
