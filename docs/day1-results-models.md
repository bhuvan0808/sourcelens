# Day-1 results: OpenRouter, Gemini and Groq calls

`DECISIONS.md` 0.1 items 2, 9 and 10, and the error shapes the 3.4 classifier keys on. Item 1 was not run (see section 6).

- **Scripts:** `scripts/day1-openrouter.ts`, `scripts/day1-gemini.ts` and `scripts/day1-groq.ts`. Fixtures, schemas, Zod checks and the printing helpers are in `scripts/day1-shared.ts`.
- **Command:** from the repository root, `node --env-file=.env --import tsx scripts/<name>.ts`, on 10 December 2026. Times below are when each run finished (UTC).

| Run | Finished | Model calls |
|---|---|---|
| `day1-gemini.ts` | 05:34 | 3 |
| `day1-groq.ts` | 05:34 | 3 slot calls, 1 over-size request, 32 minimal requests, 1 bucket check |
| `day1-openrouter.ts` (all seven paid slots) | 05:35 | 7 |
| `day1-openrouter.ts --key-only` | 05:41 and 05:42 | none |
| `day1-openrouter.ts --only or-judge-fb1` (3.2 had changed that slot to `effort: "minimal"`) | 05:48 | 1 |
| `day1-openrouter.ts --key-only` | 05:51 | none |

- **Keys:** key A (`OPENROUTER_API_KEY`), `GEMINI_API_KEY` and `GROQ_API_KEY`. Key B (`OPENROUTER_FREE_API_KEY`) was never read.
- **Inputs:** synthetic and fictional. A four-unit club handbook (P1.1, P1.2, P2.1, P2.2) with a question about it; a judge task with one supported and one unsupported statement; a three-turn planner conversation. The Groq limit checks used fictional filler text and "Reply with the single word OK."
- **Settings:** each slot exactly as 3.2 and 4.3 (provider options, reasoning setting, `maxOutputTokens`, `maxRetries: 0`, no streaming), with `Output.object({ schema: jsonSchema(…) })`. Schemas: the 5.2 writer schema at level 0 with the unit IDs as an enum, the 5.5 judge schema, the 4.3 planner shape and the 5.2 brief schema. Every output was then validated with Zod and checked against the fixture: unit IDs known, quotes exact, verdict labels as expected.
- **Printed:** statuses, finish reasons, latencies, token counts, costs, model IDs, upstream names, limit and rate-limit header values, error type names and codes, and counts. No key, prompt, completion or response body.
- **Latency:** measured from the developer machine (Windows 11, Node 24.16.0), not from Vercel `iad1`. One sample per call.
- **Spend:** key A usage went from $0.000000 to $0.004589 over 8 paid calls, equal to the sum of the costs OpenRouter reported. The cap was $0.05. The script's guard (skip a slot if the cost so far plus a worst-case estimate for the next call passes $0.045) skipped nothing.

| Item | Answer |
|---|---|
| 2: `data_collection: "deny"` admits the ZDR endpoints of Luna, Hydrogen, Flash-Lite and Haiku, and every slot works with its exact settings | **Yes** for key A's seven paid slots. All 8 calls returned 200 with `finishReason` `stop`, and every output parsed and passed the checks. `or-judge-fb1` works with both `effort: "low"` and `"minimal"`. The Gemini and Groq slots also worked (sections 2 and 3). `or-free` (key B) was not called. |
| 9: the Gemini key's project has free quota | **The call half, yes:** both models returned 200, never 403 or 429 (3 calls). The AI Studio rate-limit page was not checked. |
| 10: Groq's limits are per model, and what its errors look like | **Per model, yes:** each model has its own 1,000-request daily bucket and 8,000-token per-minute bucket. One 413 and one 429 were captured (3.3). |
| 1: a spent key A returns 403 or 402 with `limit_source` | **Not checked:** needs a temporary key from the user. |

## 1. OpenRouter, key A

### 1.1 Endpoints that `zdr: true` admits

From OpenRouter's public list, `GET /api/v1/endpoints/zdr` (no key sent; 1,044 endpoints at 05:35, 1,043 at 05:47). "Tier" is the list's `service_tier` (null shown as standard). The `max_tokens` column says whether the endpoint lists that parameter; the installed provider (3.1.0) always sends `max_tokens`.

| Model | Provider (tag) | Tier | Safety Retention | `structured_outputs` | `max_tokens` | USD per M in / out |
|---|---|---|---|---|---|---|
| `openai/gpt-6-luna` | OpenAI (`openai`) | standard | yes | yes | yes | 0.10 / 0.50 |
| | OpenAI (`openai/flex`) | flex | yes | yes | yes | 0.05 / 0.25 |
| | OpenAI (`openai/fast`) | priority | yes | yes | yes | 0.20 / 1.00 |
| | Azure (`azure`) | standard | no | yes | no (lists `max_completion_tokens`) | 0.10 / 0.50 |
| `anthropic/claude-haiku-5.5` | Google (`google-vertex/global`) | standard | no | yes | yes | 0.10 / 0.50 |
| | Amazon Bedrock (`amazon-bedrock`) | standard | no | no | yes | 0.10 / 0.50 |
| `google/gemini-4-hydrogen` | Google (`google-vertex/global/priority`) | priority | yes | yes | yes | 2.70 / 13.50 |
| | Google (`google-vertex/global`) | standard | yes | yes | yes | 1.50 / 7.50 |
| `google/gemini-3.1-flash-lite` | Google (`google-vertex/global/priority`) | priority | yes | yes | yes | 0.45 / 2.70 |
| | Google (`google-vertex/global/flex`) | flex | yes | yes | yes | 0.125 / 0.75 |
| | Google (`google-vertex/global`) | standard | yes | yes | yes | 0.25 / 1.50 |

### 1.2 Slot calls

Every call sent `provider: { zdr: true, data_collection: "deny", require_parameters: true }`, `plugins: [{ id: "response-healing" }]`, `structuredOutputs: { strict: true }` and the slot's reasoning effort.

| Slot | Model | Effort | Max out | Upstream | Result | Check | Latency ms (cap) | Tokens in / out / reasoning | Cost USD |
|---|---|---|---|---|---|---|---|---|---|
| `or-planner` | Luna | none | 400 | OpenAI | 200, stop, parsed | intent `lookup`, 1 query | 1,244 (8,000) | 184 / 45 / 0 | 0.000041 |
| `or-writer` | Luna | low | 2,500 | OpenAI | 200, stop, parsed | 2 sentences; IDs 2/2 known; quotes 2/2 exact | 886 (25,000) | 506 / 97 / 0 | 0.000099 |
| `or-writer-fb1` | Haiku 5.5 | low | 2,500 | Google | 200, stop, parsed | 3 sentences; IDs 3/3; quotes 3/3 | 2,041 (25,000) | 1,053 / 226 / 0 | 0.000218 |
| `or-judge` | Hydrogen | low | 2,000 | Google | 200, stop, parsed | both labels as expected | 2,755 (20,000) | 624 / 298 / 207 | 0.003171 |
| `or-judge-fb1` | Flash-Lite | low | 1,200 | Google | 200, stop, parsed | both labels as expected | 1,743 (20,000) | 486 / 226 / 114 | 0.000461 |
| `or-judge-fb1` | Flash-Lite | minimal | 1,200 | Google | 200, stop, parsed | both labels as expected | 1,253 (20,000) | 488 / 108 / 0 | 0.000284 |
| `or-judge-economy` | Haiku 5.5 | low | 1,200 | Google | 200, stop, parsed | both labels as expected | 1,475 (20,000) | 842 / 121 / 0 | 0.000145 |
| `or-brief` | Luna | low | 3,000 | OpenAI | 200, stop, parsed | brief schema with `$defs`: 1 summary, 4 facts, 2 questions; IDs 6/6; quotes 5/5 | 1,961 (60,000) | 427 / 255 / 0 | 0.000170 |

- **Reported model** (`finalStep.response.modelId`): the requested ID, unchanged, in all 8 calls.
- **Upstream** (`providerMetadata.openrouter.provider`): `OpenAI` for Luna; `Google` for Haiku, Hydrogen and Flash-Lite.
- **Cost** (`providerMetadata.openrouter.usage.cost`): equal, to six decimals, to the tokens times the standard list price in 3.1, in all 8 calls. No flex or priority endpoint served them.
- No SDK warnings. No `x-ratelimit-*` or `retry-after` header on any OpenRouter response.
- `effort: "low"` for `or-judge-fb1` was the 3.2 setting when the scripts were written; 3.2 now says `minimal`, so the slot was called again with that.

### 1.3 Key A (`GET /api/v1/key`)

| Read (UTC) | `limit_remaining` | `usage` | Reported cost of the calls so far |
|---|---|---|---|
| 05:35, before the seven slot calls | 5.000000 | 0.000000 | 0 |
| 5 s and 15 s after the last of them | 5.000000 | 0.000000 | 0.004305 |
| 05:41 and 05:42, about 6 minutes later | 4.995695 | 0.004305 | 0.004305 |
| 05:47, before the `or-judge-fb1` call | 4.995695 | 0.004305 | 0.004305 |
| 5 s and 15 s after it | 4.995695 | 0.004305 | 0.004589 |
| 05:51, about 3.5 minutes later | 4.995411 | 0.004589 | 0.004589 |

Every read: `limit` 5, `limit_reset` `monthly`, `is_free_tier` false, `free_model_daily_requests` limit 1,000 (remaining 1,000), `effective_budget.scope` `key_limit`; `usage_daily` equalled `usage`. Field names returned: `label`, `is_management_key`, `is_provisioning_key`, `limit`, `limit_reset`, `limit_remaining`, `include_byok_in_limit`, `budgets`, `effective_budget`, `usage`, `usage_daily`, `usage_weekly`, `usage_monthly`, `byok_usage` (also daily, weekly and monthly), `is_free_tier`, `expires_at`, `creator_user_id`, `organization_id`, `workspace_id`, `allowed_data_regions`, `free_model_daily_requests`, `rate_limit`. The label was not printed.

## 2. Gemini, direct (`GEMINI_API_KEY`)

Settings: `providerOptions.google: { structuredOutputs: true, thinkingConfig: { thinkingLevel: "low", includeThoughts: false } }`. Two calls per model at most.

| Slot, role | Model | Max out | Result | `modelVersion` | Check | Latency ms (cap) | Tokens in / out / reasoning |
|---|---|---|---|---|---|---|---|
| `gemini-a`, writer | `gemini-3.5-flash-lite` | 4,096 | 200, stop (`STOP`), parsed | `gemini-3.5-flash-lite` | 2 sentences; IDs 2/2; quotes 2/2 | 1,395 (25,000) | 420 / 106 / 0 |
| `gemini-b`, writer | `gemini-3.1-flash-lite` | 4,096 | 200, stop, parsed | `gemini-3.1-flash-lite` | 2 sentences; IDs 2/2; quotes 2/2 | **55,709** (25,000) | 418 / 265 / 120 |
| `gemini-b`, judge | `gemini-3.1-flash-lite` | 1,500 | 200, stop, parsed | `gemini-3.1-flash-lite` | both labels as expected | 7,688 (20,000) | 280 / 173 / 64 |

- The SDK reported the configured model ID. The response body's `modelVersion` (read in memory, only that field printed) was the same ID. `gemini-3.1-flash-lite` works without the `-preview` suffix that the installed `@ai-sdk/google` lists.
- `providerMetadata.google.serviceTier`: `standard` on all three.
- No rate-limit or `retry-after` header on any response. No 403 or 429, so no error details were seen.

## 3. Groq (`GROQ_API_KEY`)

### 3.1 Slot calls

Settings: `providerOptions.groq: { structuredOutputs: true, strictJsonSchema: true, reasoningEffort: "low" }`, plus `reasoningFormat: "hidden"` for `groq-judge`.

| Slot | Model | Max out | Result | Check | Latency ms (cap) | Tokens in / out / reasoning |
|---|---|---|---|---|---|---|
| `groq-planner` | `openai/gpt-oss-20b` | 600 | 200, stop, parsed | intent `lookup`, 3 queries | 798 (8,000) | 272 / 113 / 51 |
| `groq-writer` | `openai/gpt-oss-120b` | 2,000 | 200, stop, parsed | 2 sentences; IDs 2/2; quotes 2/2 | 752 (25,000) | 603 / 177 / 37 |
| `groq-judge` | `qwen/qwen3.8-27b` | 1,200 | 200, stop, parsed | both labels as expected | 691 (20,000) | 317 / 287 / 211 |

Each reported model ID equalled the requested one. `qwen/qwen3.8-27b` works, although the installed `@ai-sdk/groq` lists only `qwen/qwen3.6-27b`. `groq-judge-alt` (`gpt-oss-120b` with the judge schema) was not called separately; its model was checked through `groq-writer`.

### 3.2 Rate-limit headers

Every header name below starts with `x-ratelimit-`.

| Response | `limit-requests` | `remaining-requests` | `reset-requests` | `limit-tokens` | `remaining-tokens` | `reset-tokens` |
|---|---|---|---|---|---|---|
| `gpt-oss-20b`, first call | 1000 | 999 | 1m26.4s | 8000 | 7549 | 3.382s |
| `gpt-oss-120b`, first call | 1000 | 999 | 1m26.4s | 8000 | 7013 | 7.402s |
| `qwen3.8-27b`, first call | 1000 | 999 | 1m26.4s | 8000 | 7493 | 3.802s |
| `gpt-oss-120b`, 1 ms after `gpt-oss-20b`'s 429 | 1000 | 998 | 2m52.8s | 8000 | 7844 | 1.17s |

- **Separate buckets.** Each model showed 999 remaining after its own first call; one shared bucket would have shown 998 and 997 for the second and third. While `gpt-oss-20b` was being refused, `gpt-oss-120b` answered with its own counters.
- **Daily requests refill continuously.** In every response, `reset-requests` = (1,000 − remaining) × 86.4 s: 1m26.4s at 999, 2m52.8s at 998, 44m38.4s at 969. One request comes back every 86.4 s (1,000 a day); there is no reset at a fixed time.
- **Tokens refill continuously** at 8,000 a minute: in every response, `reset-tokens` = (8,000 − remaining) ÷ 133.3 per second (for example 451 used, 3.382 s).
- No header gives requests per minute or tokens per day.
- Tokens used according to the headers (8,000 − remaining) against the reported input + output: 451 against 385 (`gpt-oss-20b`), 987 against 780 (`gpt-oss-120b`), 507 against 604 (`qwen3.8-27b`).

### 3.3 One 413 and one 429

| | 413 | 429 |
|---|---|---|
| Request | One prompt of 44,881 characters (about 11,220 tokens, 1.4 × the 8,000 TPM) to `gpt-oss-20b`, max out 16 | Minimal requests to `gpt-oss-20b` in parallel batches of 4: requests 1 to 29 got 200, 30 and 31 got 429, 32 (same batch) got 200; then the script stopped |
| Latency | 82 ms | 48 and 49 ms |
| SDK error | `AI_APICallError`, `isRetryable` false | `AI_APICallError`, `isRetryable` true |
| Keys of the body's `error` | `message`, `type`, `code` | `message`, `type`, `code` |
| `error.type` | `tokens` | `requests` |
| `error.code` | `rate_limit_exceeded` | `rate_limit_exceeded` |
| Keys of `APICallError.data.error` | `message`, `type` (the SDK drops `code`) | `message`, `type` |
| `retry-after` | `20` | `2` |
| Other headers | all six `x-ratelimit-*`: remaining-requests 999, remaining-tokens 7892, reset-tokens 810ms | `limit-requests` 1000, `remaining-requests` 969, `reset-requests` 44m38.4s; no token headers |

- The 413 was not charged: remaining tokens read 7,892 on the 413 itself, not about 11,000 less.
- The 429 came with 969 daily requests left and `type: "requests"`, so it was a per-minute request limit (3.1 lists 30 RPM), which no header reports.

## 4. Error shapes against the 3.4 classifier

| Case | What 3.4 keys on | Observed | Handled as written? |
|---|---|---|---|
| Groq 429, per-minute requests | status; `x-ratelimit-remaining-requests` 0 means `quota_exhausted`, otherwise `wait` with `retry-after` | 429, remaining 969, `retry-after: 2` | Yes: `wait`, one retry after 2 s if time allows. |
| Groq 413 | status, `too_large` | 413 with `retry-after: 20` | Yes, if the status is read before any generic `retry-after` rule. Waiting the 20 s does not help. |
| Groq `error.code` | 3.4 says Groq has none | the body has `code: "rate_limit_exceeded"` on 413 and 429; `@ai-sdk/groq` 4.0.93 drops it from `data` | Nothing to change: the classifier does not need it, and `data.error.type` (`requests` or `tokens`) survives. |
| `maxRetries: 0` | errors reach the classifier unwrapped | both Groq errors arrived as `APICallError` with `statusCode`, `responseHeaders` and `responseBody`, not as `RetryError` | Yes. |
| OpenRouter 402, 403, 404, 429, schema 400 | `error.code`, `metadata.limit_source`, `reason` | none occurred | Not checked. |
| Gemini 429, 403, 400 | `QuotaFailure`, `RetryInfo`, `ErrorInfo` | none occurred | Not checked. |
| Groq 429 for tokens, or with `remaining-requests: 0` | status and headers | not provoked | Not checked. |

## 5. Implications for the build

1. **The 3.2 and 4.3 call shapes work as written; keep them.** Evidence: 8 OpenRouter calls, 3 Gemini calls and 3 Groq slot calls returned 200 and `stop`, with output that parsed and passed Zod (1.2, 2, 3.1). Luna accepted the strict brief schema with `$defs` and `$ref`.
2. **Privacy map in `llm/models.ts`, keyed on (model, upstream):** (`openai/gpt-6-luna`, `OpenAI`) is `safety_retention`; (`anthropic/claude-haiku-5.5`, `Google`) is `zdr`; (`google/gemini-4-hydrogen`, `Google`) and (`google/gemini-3.1-flash-lite`, `Google`) are `safety_retention`. These are the pairs seen in 1.2, classed by the list in 1.1. The key must include the model: the upstream `Google` serves a `zdr` endpoint (Haiku) and `safety_retention` ones (Hydrogen, Flash-Lite).
3. **Plan Luna's class as `safety_retention`.** Azure's ZDR endpoint for Luna does not list `max_tokens`, which the provider always sends, so `require_parameters: true` probably excludes it, and all 3 Luna calls went to OpenAI. Keep the (Luna, `Azure`) entry as `zdr` in case it is used. The exclusion is an inference, not verified.
4. **The upstream name does not show the tier, but the cost does.** `providerMetadata.openrouter.provider` reads `Google` or `OpenAI` whatever the tier, and the ZDR list has priority endpoints at 1.8 × (Hydrogen, Flash-Lite) and 2 × (Luna) the standard price. None served these calls: the cost equalled the standard price in 8 of 8. Record the reported `usage.cost`. The 1.1 margin in `canAfford` would not cover a priority endpoint; `provider.max_price` would cap it (not tested).
5. **`/key` lags the reported cost.** `usage` was unchanged 15 s after a call and had caught up within 3.5 and 6 minutes (1.3). So 4.5's `remaining = limit_remaining − Σ cost_usd since refreshed_at` misses calls made shortly before a refresh. Also subtract the rows of an overlap window before `refreshed_at` (for example 10 minutes); counting a call twice fails closed.
6. **Key A is $5 a month** (`limit` 5, `limit_reset` `monthly`, `effective_budget.scope` `key_limit`), as 0.2 question 2 and 3.3 now say. Key A's account shows `free_model_daily_requests.limit` 1,000, the figure 3.6 uses for `openrouter_free`.
7. **Groq quotas are per model,** so `groq:{model}` scopes are right; `groq-writer` and `groq-judge-alt` share one bucket because they share a model (3.2).
8. **Groq's daily request quota is a rolling bucket,** one request back every 86.4 s. A counter keyed on the UTC date can disagree with Groq for hours after 00:00 UTC. The headers are the truth: the 3.4 branch for `remaining-requests: 0` (circuit for `retry-after`) covers a refusal, and the counter can be corrected from `x-ratelimit-remaining-requests` on every response.
9. **Tell Groq's 429s apart with `APICallError.data.error.type`** (`requests` or `tokens`) and `x-ratelimit-remaining-requests`. Do not use the body's `code`: the SDK drops it, and 413 and 429 share `rate_limit_exceeded`. A per-minute 429 showed `remaining-requests` 969 and `retry-after: 2`, which the `wait` branch handles.
10. **Classify a Groq 413 on its status before reading `retry-after`.** It carries `retry-after: 20`, but waiting does not make an over-size request fit. It came back in 82 ms and was not charged, so the `too_large` path (`shrink()`, then the next slot) is cheap.
11. **Groq's token bucket is not the reported usage.** The headers counted 451, 987 and 507 tokens for calls that reported 385, 780 and 604 (input + output). A request inside 3.2's `input + maxOutputTokens ≤ 7,500` may still get a 413; the 413 path catches it. No request near the limit was measured.
12. **Parse Groq durations with units.** Seen: `1m26.4s`, `44m38.4s`, `3.382s`, `1.17s`, `810ms`. `retry-after` was whole seconds (`2`, `20`).
13. **Gemini sends no quota headers.** Daily counting rests on `reserve_quota` and on the 429 details, which were not seen.
14. **`gemini-b` can be slow.** One writer call took 55.7 s, over the 25 s writer cap and the 45 s deadline, while the judge call on the same model took 7.7 s and `gemini-a` 1.4 s. In the chain the writer cap cuts such a call and counts it `unavailable`. One sample only.
15. **Use the 3.1 IDs as the reported IDs in the 3.5 family-rule test.** Reported, unchanged: `openai/gpt-6-luna`, `anthropic/claude-haiku-5.5`, `google/gemini-4-hydrogen`, `google/gemini-3.1-flash-lite`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`. `gemini-3.1-flash-lite` and `qwen/qwen3.8-27b` work as written in 3.1, although the installed SDKs list other IDs; both providers accept any string ID. `meta/muse-ember-1.1:free` was not called.
16. **Reasoning tokens arrive in `usage.outputTokenDetails.reasoningTokens`:** Hydrogen 207; Flash-Lite 114 at `low` and 0 at `minimal`; Gemini direct 120 and 64; Groq 51, 37 and 211. Luna and Haiku at `low` reported 0 on these inputs. The largest output was 298 tokens (Hydrogen, out of 2,000), so no call came near its `maxOutputTokens`.
17. **Tokens per character differ by model.** For the same 2,060-character writer input (instructions, prompt and schema), the reported input tokens were 506 (Luna), 1,053 (Haiku), 603 (`gpt-oss-120b`) and 420 (Gemini direct). For the 1,588-character judge input: 624 (Hydrogen), 486 (Flash-Lite through OpenRouter), 842 (Haiku), 317 (Qwen) and 280 (Gemini direct). On these small inputs, characters ÷ 4 underestimated Haiku about 2 × and Hydrogen about 1.6 ×. Base `canAfford` and the 3.3 judge figures on measured `model_usage` rows as soon as they exist, as 3.3 plans; the ratio on long inputs was not measured.
18. **Nothing here bears on the embedding code.** Workers AI is covered in `docs/day1-results-embed.md`.

## 6. Not checked

- **Item 1** (a spent key A returns 403 or 402 with `limit_source`): needs a temporary key with a tiny limit from the user. Its key B half waits for item 14.
- **Key B and `or-free`:** key B was never read (0.2 question 3).
- **OpenRouter and Gemini error bodies:** no call failed, so no OpenRouter 402, 403, 404, 429 or schema-400 body and no Gemini `QuotaFailure`, `RetryInfo` or `ErrorInfo` was seen.
- **Item 9's AI Studio rate-limit page** (non-zero RPD): a console page the scripts cannot read.
- **Groq:** a 429 for tokens per minute; a 429 with `remaining-requests: 0` or at the 200K tokens a day; the judge schema on `gpt-oss-120b` (`groq-judge-alt`); item 7 (the ZDR toggle, a console setting).
- **Whether Luna is ever routed to Azure** under `require_parameters: true`.
- **Response healing:** every output was already valid JSON.
- **Long inputs:** every input was under 2,100 characters; no slot was tried near its input cap.
- **The `/key` lag:** only its bounds (more than 15 s; caught up within 3.5 and 6 minutes).
- **Latency from Vercel, and more than one sample per call.** The 55.7 s Gemini call may be an outlier.
- **The parse-failure paths** (`NoObjectGeneratedError`, `truncated`): no output failed.

## 7. Where the results differ from DECISIONS.md

1. **3.2, `or-judge-fb1`:** the reason given for `effort: "minimal"`, "OpenRouter lists only `none` and `minimal` for Flash-Lite", does not match OpenRouter's public model list on 10 December, where `google/gemini-3.1-flash-lite` has `reasoning.supported_efforts` `high`, `medium`, `low`, `minimal` and `none` (default `minimal`). `low` also worked (200, 114 reasoning tokens). Both settings work; `minimal` used no reasoning tokens.
2. **3.4, Groq:** the error body does have a `code` (`rate_limit_exceeded` on both 413 and 429); the SDK drops it from `APICallError.data`. The classifier does not need it.
3. **3.6, Groq reset time:** it is visible in the headers. The daily request bucket refills one request every 86.4 s and the token bucket at 8,000 a minute. A 413 also carries `retry-after` (20 s).
4. **4.5:** `/key` usage lags the reported cost by more than 15 s, which the calculation between refreshes does not allow for.
5. **3.1, Luna on Azure:** the Azure ZDR endpoint does not list `max_tokens`, so the `zdr (Azure)` class may never apply under `require_parameters: true` (not verified).
6. **3.3, judge cost:** Hydrogen reported about 1.6 × and Haiku about 2 × the characters ÷ 4 input estimate on small inputs.
