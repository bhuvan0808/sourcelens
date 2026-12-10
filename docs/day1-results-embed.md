# Day-1 results: Workers AI embeddings

`DECISIONS.md` 0.1 item 4, checked with `scripts/smoke-embed.ts`.

- **Run:** once against the real API, 10 December 2026 at 05:33 UTC, from the repository root: `node --env-file=.env --import tsx scripts/smoke-embed.ts`.
- **Calls:** 17 (the script stops at 29).
- **Inputs:** all synthetic and fictional.
- **Output:** the script printed only statuses, error codes, latency, header names, limit and usage header values, shapes, sizes, L2 norms and cosines.
- **Latency:** measured from the developer machine, not from Vercel `iad1`.

The three open questions of item 4:

| Question | Answer |
|---|---|
| Is the response `{ result: { shape, data } }`? | Yes. Top level: `result`, `success`, `errors`, `messages`. `result`: `data`, `shape`, `pooling`, `usage`. |
| Is `pooling: "cls"` accepted? | Yes. HTTP 200, and `result.pooling` is `"cls"` on every call that sent it. |
| What does Workers AI do with a text over 512 tokens? | It returns HTTP 200 with no error and cuts the text silently to 512 tokens: [CLS], 510 tokens, [SEP]. |

## 0. Model schema (`GET /ai/models/schema`, no inference)

| | Observed |
|---|---|
| Input | `oneOf`: `{ text, pooling }` with `text` required, or `{ requests: [{ text, pooling }] }` (the async queue) |
| `text` | A string (`minLength` 1), or an array of strings (`minLength` 1 each, `maxItems` 100) |
| `pooling` | `"mean"` or `"cls"`, default `"mean"`. The description says cls and mean embeddings are not compatible. |
| `truncate_inputs` | Not in the schema |
| Output | `{ shape, data, pooling }`, or `{ request_id }` for the async variant |
| Rate-limit headers | `ratelimit: "default";r=1199;t=1` and `ratelimit-policy: "default";q=1200;w=300` (this endpoint only, see check 1) |

## 1. Response shape

Four short texts, the fourth repeating the first, `pooling: "cls"`.

| | Observed |
|---|---|
| HTTP status, `success` | 200, `true` |
| Top-level keys | `result`, `success`, `errors`, `messages` |
| `result` keys | `data`, `shape`, `pooling`, `usage` |
| `result.shape` | `[4,384]` |
| `result.pooling` | `"cls"` |
| Vectors | 4 for 4 inputs, 384 numbers each, all finite |
| L2 norm of the first vector | 0.999945 (this call: 0.999678 to 1.000335) |
| L2 norm, all 430 vectors of the run | 0.999506 to 1.000493 |
| `result.usage` | `prompt_tokens` 72, `completion_tokens` 0, `total_tokens` 72 |
| Response headers | `api-version`, `cache-control`, `cf-ai-neurons` (0.13), `cf-ai-req-id`, `cf-auditlog-id`, `cf-ray`, `connection`, `content-encoding`, `content-type`, `date`, `server`, `set-cookie`, `transfer-encoding`. No rate-limit headers on any `/ai/run` response. |

Workers AI normalises the vectors, but only to within 5e-4 of unit length.

## 2. Pooling

The same four texts, sent once with `pooling: "cls"` and once without the field.

| Request | HTTP | `result.pooling` |
|---|---|---|
| `pooling: "cls"` | 200 | `"cls"` |
| No `pooling` field | 200 | `"mean"` |

| Text | cos(cls, default) |
|---|---|
| 1 | 0.950078 |
| 2 | 0.963702 |
| 3 | 0.939287 |

The choice matters: the same text gets a different vector (1 - cos is 0.036 to 0.061).

## 3. Batch limits

| Texts | HTTP | Vectors | Error |
|---|---|---|---|
| 100 (two calls) | 200, 200 | 100, 100 | None |
| 101 | 200 | 101 | None |

The schema's `maxItems` of 100 was not enforced at 101 texts. There is no error code or message to report.

## 4. Long inputs

Each text sent alone, `pooling: "cls"`:

| Input | Size | HTTP | `usage.prompt_tokens` |
|---|---|---|---|
| Numeric table, rows like `Q3 2026: Revenue 1,284.5; Cost 902.1; Margin 29.8%` | 1,800 chars, 34 complete rows | 200 | 512 |
| Prose | 3,020 chars, 640 words and marks | 200 | 512 |
| Prose | 6,037 chars, 1,280 words and marks | 200 | 512 |

**Truncation test.** Each whole text was embedded again in one call with its own prefixes. The synthetic prose uses only common words, and each sentence is nine words and a full stop.

| Comparison, within one call | 1 - cos | Bitwise identical |
|---|---|---|
| 3,000-char prose vs its first 509 words and marks | 2.22e-4 | No |
| 3,000-char prose vs its first 510 (also 511, 512, 520) | 2e-16 | Yes |
| 6,000-char prose vs its first 509 | 2.24e-4 | No |
| 6,000-char prose vs its first 510 (also 511, 512, 520) | 0 | Yes |
| Table vs its first 22 rows (1,129 chars) | 4.84e-5 | No |
| Table vs its first 23 rows (1,182 chars) and every longer prefix | 0 | Yes |
| Prose vs its first 256 and 400; table vs its first 8 to 21 rows | 0.056 to 0.070; 3.6e-4 to 2.6e-2 | No |

**What the test shows:**

- **Where the cut falls.** The 509-unit prefix differs from the whole text, so it was not cut, and its 509 words and marks are 509 tokens. The 510th unit is a full stop, which is one token. Each whole text embeds exactly like its first 510 tokens, so the cut is [CLS] + 510 + [SEP], which matches `prompt_tokens` 512.
- **Numeric tables.** The table's 510th token falls inside row 23: 510 tokens span 1,129 to 1,182 characters. This format runs **2.21 to 2.32 characters a token, or 22.2 to 23.2 tokens a row**. The whole 1,800-character table is about 780 to 815 tokens, and its last 618 to 671 characters never reach the vector.
- **The build's estimator.** `estimateTokens` (`apps/api/src/ingest/chunk.ts` as of this run, imported read-only from a scratch script, no API calls) gives:
  - 536 for the first 22 rows (real: under 510);
  - 562 for 23 rows (real: 510 to about 532);
  - 865 for the whole table;
  - 683 to 685 for exactly 510 real tokens of the synthetic prose.

  So it over-counts this table format by about 5 to 10%, and the all-common-word prose by 34%.

## 5. Latency and usage

Wall time on the developer machine, network included.

| Texts | Run 1 | Run 2 | `usage.total_tokens` | `cf-ai-neurons` |
|---|---|---|---|---|
| 1 | 133 ms | 137 ms | 18; 23 | 0.03; 0.04 |
| 25 | 292 ms | 172 ms | 575 | 1.06 |
| 100 | 326 ms | 504 ms | 2,300 | 4.23 |
| 101 | 599 ms | | 2,323 | 4.28 |
| 22 prose texts and prefixes, 258 to 512 tokens | 190 ms | | 11,264 | 20.74 |
| 28 table texts and prefixes, up to 512 tokens | 263 ms | | 14,336 | 26.39 |
| The run's first inference call, 4 texts | 640 ms | | 72 | 0.13 |

- **Usage counts padded tokens:** the number of texts × the longest text in the call. The prose call's 22 texts run from 258 to 512 tokens, but it reported 11,264 tokens, which is 22 × 512. The table call reported 14,336, which is 28 × 512. The batches of 25, 100 and 101 short texts reported exactly 23 tokens a text.
- **Neurons:** `cf-ai-neurons` equals `total_tokens` × 0.001841, so 1,841 neurons a million tokens (11,264 tokens gave 20.74 neurons). That agrees with the 5.43M tokens a day in section 2.2.
- **This run:** 35,874 tokens and 66.02 neurons by the headers, 0.66% of the free 10,000 a day.

## 6. Determinism

| Comparison | 1 - cos | Max abs diff | Bitwise identical |
|---|---|---|---|
| Texts 1 to 3, the same 4-text call made twice | 0 (within 2e-16) | 0 | Yes |
| Text 1 vs its repeat in the same call | 0 | 0 | Yes |
| Text 1 alone vs text 1 in the 4-text call | 5.58e-7 | 1.83e-4 | No |
| Long texts alone vs the same texts inside the sweep calls | 1.6e-7 to 5.1e-7 | 9.2e-5 to 4.9e-4 | No |

Identical requests give identical vectors. A different batch around the same text changes only the low bits (cos at least 0.9999994). Differences of about 1e-4 per element suggest half-precision arithmetic, but that is an inference I did not check.

## 7. Query prefix

`DECISIONS.md` section 6 names the prefix `"Represent this sentence for searching relevant passages: "`. One call held:

- 3 questions, each sent plain and with the prefix;
- 3 matching answers;
- 3 same-topic distractors: each about its question's subject, without the fact asked for.

| Pair | Answer cos, plain / prefixed | Same-topic distractor, plain / prefixed | Margin over the best other passage, plain / prefixed | Answer rank of 6 |
|---|---|---|---|---|
| 1, ferry timetable | 0.8778 / 0.8380 | 0.7514 / 0.7296 | 0.1264 / 0.1084 | 1 / 1 |
| 2, lease signatory | 0.7584 / 0.7310 | 0.6390 / 0.6094 | 0.1194 / 0.1216 | 1 / 1 |
| 3, coolant boiling point | 0.9143 / 0.9000 | 0.6673 / 0.6644 | 0.2470 / 0.2356 | 1 / 1 |
| Mean | 0.8502 / 0.8230 | | 0.1643 / 0.1552 | |

With the prefix every cosine is a little lower, and the margin is no better. Three synthetic pairs show no benefit and no harm to ranking; they are not an evaluation.

## Where this differs from `DECISIONS.md`

- **Length.** Long inputs are cut silently, never refused. Section 6's "400: bisect and retry at half length" row assumed a refusal that does not happen.
- **Batch size.** 101 texts were accepted, although section 2.2 and the model schema say at most 100 a call.
- **Metering.** The service counts and reports neurons on padded tokens: texts × the longest text. If the `workers-ai` meter (3.6, section 6) sums each passage's estimate, it under-counts mixed-length batches.

## Not checked

- **429 with code 3036 (daily neurons spent) and 3040 (no capacity):** not triggered. Reaching 3036 means spending the day's 10,000 neurons, and 3040 cannot be caused on purpose.
- **Batch sizes above 101:** not probed, because the build sends at most 100.
- **An empty string or a non-string in `text`:** not sent. The schema says `minLength` 1.
- **Latency from Vercel `iad1`,** and behaviour under concurrency or sustained load.
- **Billing:** whether the Cloudflare dashboard bills the neurons the `cf-ai-neurons` header reports. The analytics API was not queried.
- **The general API rate limit:** whether the limit in the schema call's headers (1,200 requests per 300 s) also applies to `/ai/run`.
- **Retrieval quality:** cls against mean, and the query prefix, beyond three synthetic pairs.
- **The script's refusal branches:** the boundary probes, `truncate_inputs` and table bisection did not run, because nothing was refused. They were exercised only against an offline mock of `fetch`.
- **Token counts of real documents:** the estimator comparison covers one numeric table format and synthetic English prose only.

## Implications for the build

1. **Request and response.** Section 6's request works as written. Read `result.data`; in this run the top-level `data` fallback never applied (16 inference calls, 430 vectors). Check the vector count against the input count and 384 finite numbers per vector, as section 6 says. Every successful call passed that check here.
2. **Pooling.** Send `pooling: "cls"` on every call and check the echo. Without the field the service uses mean pooling (`result.pooling: "mean"`), and those vectors differ from cls vectors for the same text (cos 0.939 to 0.964). Treat a response whose `result.pooling` is not `"cls"` as a bad response, so mean vectors are never stored under the `:cls` model constant. (Check 2.)
3. **Normalisation.** Keep normalising in code. Returned vectors are within 5e-4 of unit length (0.999506 to 1.000493), not exactly 1. Normalising changes little, makes the norm exact, and the zero-vector check costs nothing. (Check 1.)
4. **Length never causes a 400.** A text over 512 tokens returns HTTP 200 and is cut to [CLS] + 510 tokens + [SEP] (check 4).
   - The section 6 bisect-and-halve path is never taken because of length. Keep it for other 400s; one plausible cause, an empty string, breaks the schema's `minLength` 1 and was not tested. Never send an empty text.
   - The service gives no signal when it cuts, and text past token 510 is invisible to vector search. Only the passage token cap prevents it.
5. **A cheap truncation alarm.** If `result.usage.total_tokens` equals the number of texts × 512, at least one text in the call reached the cap. The embed step can count such batches (a count, no content) to show whether the estimator ever lets a passage overflow. (Checks 4 and 5.)
6. **The 1,800-character cap does not bound numeric passages.** Rows in this format run 2.21 to 2.32 characters a token. A 1,800-character table passage is about 780 to 815 tokens, and only its first 1,129 to 1,182 characters are embedded. The token estimate (450 for passage and header) has to be the cap that binds. `estimateTokens`, as of this run:
   - over-counts this table format by about 5 to 10% (536 for 22 rows that hold under 510 tokens), which is the safe side;
   - over-counts prose made only of common whole words by 34% (683 to 685 for 510 real tokens), so passages like these, capped at 420 estimated tokens, hold about 310 real tokens. That is safe but leaves part of the window unused. Real prose with rarer words was not measured.
7. **Batch size.** Cap batches at 100 in code. 101 texts were accepted (HTTP 200, 101 vectors) despite the schema's `maxItems` of 100, so an oversized batch would not fail loudly. (Check 3.)
8. **Meter padded tokens.** Usage, and the neurons the response reports, equal the number of texts × the longest text in the call, at most 512. For example, 22 texts of 258 to 512 tokens were reported as 22 × 512 = 11,264 tokens.
   - **What to reserve:** before each batch, reserve the number of texts × min(512, largest estimate + 2) in `reserve_quota('workers-ai', …)`, not the sum of the estimates. The + 2 is [CLS] and [SEP], which usage counts and `estimateTokens` excludes.
   - **Why:** with sums, a mixed-length batch uses more neurons than the meter records, and the 4,300,000 cap stops guaranteeing use under 80% of 10,000 neurons.
   - **Conversion:** neurons = tokens × 0.001841, per the `cf-ai-neurons` header.
   - **Possible saving:** putting passages of similar length in one call should lower the padded cost. That follows from the padding rule but was not measured. (Check 5.)
9. **Log usage, not content.** Each response carries `result.usage.total_tokens`, a `cf-ai-neurons` header and a `cf-ai-req-id` header. All are counts or IDs, so invariant 15 allows them in logs. They let the meter be compared with what the service reports. (Check 5.)
10. **Classify errors by status and code.** `/ai/run` responses carry no rate-limit headers, so the 3036, 3040 and 5xx handling in section 6 cannot read the remaining quota from headers. It has to key on status and error code, as section 6 already does. (Check 1.)
11. **Timeouts have room.** The slowest call took 640 ms (the first inference call of the run), against section 6's 4 s query and 20 s ingest timeouts. 100 texts took 326 to 504 ms. These times are from the developer machine, not `iad1`. (Check 5.)
12. **Retries are safe; tests need a tolerance.** The same request returns bitwise-identical vectors. The same text in a different batch differs only in low bits (1 - cos at most 5.6e-7), so a retried batch changes nothing that matters. Tests that compare vectors should use a tolerance such as cos > 0.99999, never exact equality. (Check 6.)
13. **Query prefix.** Keep section 6's prefix, for queries only.
    - On three synthetic pairs it did not help: mean margin 0.155 with it and 0.164 without, and the answer ranked first both ways.
    - The golden-set eval should decide.
    - Switching it needs no re-embedding, because stored passage vectors never carry it. (Check 7.)
14. **No `truncate_inputs`.** The model schema has no such field, so do not send one. (Check 0.)

## Spend

- **OpenRouter key A:** not used; this check makes no OpenRouter calls.
- **Workers AI:** 66.02 neurons by the response headers.
