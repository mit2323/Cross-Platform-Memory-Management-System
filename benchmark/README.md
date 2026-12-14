# Hybrid retrieval benchmark

This is a separate developer benchmark. It imports the existing code and never opens or modifies a browser's real IndexedDB: `fake-indexeddb` implements a fresh, in-memory database within the test process. No extension source or user conversations are changed. Run from the repository root:

```powershell
pnpm exec vitest run --config benchmark/sanity.config.ts
pnpm exec vitest run --config benchmark/vitest.config.ts
```

The second command requires the project's Node dependencies, a working ONNX runtime and sharp installation, and access to Hugging Face on the first run. The production model is large; indexing 200 conversations and 100+ query embeddings may take significant time. The run writes `benchmark/results/results.json`, `results.csv` and `report.md` only after all measurements succeed. Delete or rename previous results before a new run if you need to distinguish a failed run from a previous success. Generated artifacts include a timestamp and dataset SHA-256. A failing run is not a result. Do not treat the tiny fixed-vector sanity test as a performance benchmark.

## Production implementation map

- `src/background/search.ts`: `handleSearchMemories` implements the vector scan, 0.25 similarity threshold, time decay, top-50 vector pool, MiniSearch BM25 with AND and fuzziness 0.2, grouping, RRF with k=60, and result hydration. `hydrateSearchIndex` and `miniSearch` implement the keyword index.
- `src/background/embedding.ts`: `embed` uses the Transformers.js feature-extraction pipeline, `Xenova/paraphrase-multilingual-MiniLM-L12-v2`, mean pooling and normalization; `src/background/offscreen.ts` routes extension inference through an offscreen document and truncates to 2,000 characters.
- `src/background/db.ts`: Dexie `MemoryDatabase`, IndexedDB database `AIMemoryDB`, and its `memories` table. In the benchmark only, fake-indexeddb makes this a process-local database.
- `src/utils/recall-helpers.ts` performs retrieval and calls `formatRAGPrompt` from `src/utils/rag.ts`; content scripts such as `src/contents/chatgpt-injector.tsx` insert that formatted prompt into the chat UI.

## Dataset and relevance

`dataset.json` contains 50 distinct technical issues, each expanded into four short synthetic conversations, and 50 queries labeled keyword, semantic, or mixed. Each query has four explicitly listed relevant conversation IDs and an explanation. The dataset and labels were authored together and **have not been independently reviewed**. Four variants per issue are highly similar; this makes the dataset easier and less diverse than 200 independently written real conversations. Semantic queries may still share words with their targets; labels indicate intent, not a guarantee of no lexical overlap. Review the data and labels before making claims. Coverage is limited to these labels: unlisted relevant material is treated as irrelevant. One benchmark record contains the combined user and assistant turns of one synthetic conversation; production generally stores individual message records, so this is a conversation-level simplification rather than a faithful simulation of chunking and storage granularity.

## Methods and timing

All methods use the same 200 embedded records, the same 50 queries and top-5. They call the actual production handler. For the semantic-only ablation, the benchmark temporarily makes the production MiniSearch object return no keyword hits. For BM25-only, the embedding callback returns a zero vector, which the production similarity threshold rejects. The hybrid uses both real branches. These ablations leave the real ranking, grouping, candidate limits, decay and RRF code intact; the BM25 ablation avoids the cost of inference. Operations are sequential to prevent these overrides from affecting another query. The test uses one common timestamp for all synthetic records to minimize the effect of decay differences.

Each method gets a warm-up, and query order rotates the method order. Warm timing uses `performance.now()` around each whole search handler call, including its database read and query inference where applicable, but excludes indexing, token counting and report writing. Mean, nearest-rank median and nearest-rank P95 use 50 samples per method. The single **cold index + first search** number times index rebuild and the first query per method; it is not a statistical latency distribution or a fully cold application start. Corpus embeddings and the embedding model are already loaded. Model initialization plus one probe inference is reported separately, and may include a first download. For rigorous startup comparisons, run fresh processes multiple times and separately track cached vs uncached model files. Node's fake IndexedDB, direct inference and native runtime differ from Chrome's IndexedDB, WASM and offscreen messaging; these measurements are **not browser performance**. Browser version and Chrome end-to-end latency are not measured by this runner.

## Metrics in plain language

For each query, at most five results are inspected; metrics are averaged equally across queries.

- **Hit@1:** fraction of queries whose first result is labeled relevant.
- **Hit@5:** fraction of queries with at least one labeled relevant item among the first five.
- **Recall@5:** labeled relevant items found in the top five divided by all labeled relevant items for that query.
- **Precision@5:** labeled relevant items in the top five divided by five, including when fewer than five items are returned.
- **MRR@5:** reciprocal of the rank of the first relevant item, or zero if none is found in the top five, averaged across queries. First place scores 1, second place 0.5.
- **Relevant-context coverage:** identical to Recall@5 here because each result is a whole labeled synthetic conversation. It does not establish that an answer is correct.
- **Token reduction:** `1 - retrieved_prompt_tokens / full_history_plus_query_tokens`, averaged per query. The full baseline concatenates all 200 conversations and the query. The retrieved prompt includes the actual `formatRAGPrompt` wrapper, retrieved content and query. Negative values mean more tokens, not an improvement. Counts use the actual embedding model's tokenizer with special tokens disabled. This is a reproducible proxy, not the exact token count of a particular chat model, and omits provider-specific chat framing. The full-history baseline is a deliberately extreme comparison, not a claim that the extension normally sends all history.
- **Mean latency** is the arithmetic average; **median** is the middle nearest-rank sample; **P95** is the nearest-rank sample at the 95th percentile. Cold index timing is a single measurement.

The generated report computes relative percentage changes as `(hybrid - baseline) / baseline`; zero baselines are reported as undefined. A negative latency change means faster; a negative relevance change means worse. Relative changes on this small, synthetic and correlated dataset are not generalizable estimates. There are no confidence intervals. The report's resume examples must be checked against actual results and should include their Node and synthetic-dataset context.

## Network verification

Static inspection of `embedding.ts` shows that inference runs through a local Transformers.js/ONNX pipeline and contains no call to an external embedding API. The pipeline configuration explicitly allows **remote model downloads**, which may occur when model files are absent from cache. The runner records JavaScript `fetch` host, method and phase in its JSON: model initialization, tokenizer initialization, and later embedding/retrieval. It records neither queries nor response bodies. This is an observation of JavaScript fetch in this Node process, not proof that no other networking mechanism exists or a measurement of Chrome behavior.

For a browser-specific check, open DevTools Network for the extension offscreen document, preserve the log, clear or retain the model cache according to the scenario, initiate one embedding, and distinguish model file GETs during loading from requests during a second inference after loading. Check all request types and payloads. This repository's current environment could not perform that browser observation; do not claim measured zero network traffic without doing it. Model cache state and browser version should accompany any such observation.
