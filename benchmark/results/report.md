# Measured benchmark report

Generated 2026-12-14T11:09:56.940Z; dataset SHA-256: 90ff613e13df006aa5f4ba0fda690bfe2eb1b24eb756e32ac7e23449af41d698. 200 synthetic conversations, 50 queries, top-5.

Runtime: Node v26.13.1; browser: Not measured (Node.js, fake-indexeddb); OS: win32 10.0.26300 x64; CPU: AMD Ryzen AI 7 350 w/ Radeon 860M               (16 logical CPUs); RAM: 23.0 GiB. Model: Xenova/paraphrase-multilingual-MiniLM-L12-v2; first model initialization and inference: 104099.86 ms.

| Method | Hit@1 | Hit@5 | Recall@5 | Precision@5 | MRR@5 | Warm mean ms | Warm median ms | Warm P95 ms | Cold index + first search ms | Token reduction | Coverage@5 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| semantic | 84.00% | 92.00% | 86.00% | 68.80% | 0.864 | 5.31 | 5.23 | 6.35 | 14.04 | 96.94% | 86.00% |
| bm25 | 40.00% | 40.00% | 40.00% | 32.00% | 0.400 | 2.38 | 2.31 | 3.23 | 8.80 | 98.78% | 40.00% |
| hybrid | 84.00% | 92.00% | 86.00% | 68.80% | 0.864 | 5.67 | 5.50 | 6.85 | 11.65 | 96.94% | 86.00% |

Hybrid relative Hit@5 change vs semantic: 0.00%; vs BM25: 130.00%. Hybrid relative mean latency change vs semantic: 6.82%; vs BM25: 138.44%. Negative values are decreases; latency decreases are improvements.

Full history alone: 12798 Xenova/paraphrase-multilingual-MiniLM-L12-v2 tokenizer tokens; each baseline also includes its query. The prompt includes the production context template and query. Coverage is labeled relevant IDs found / all labeled relevant IDs, averaged over queries; it measures retrieval coverage, not answer quality. Cold samples rebuild the keyword index and execute one query with the model already initialized; they are not cold model downloads or cold browser starts. Warm latencies are 50 per method, include the production handler's DB scan, and run in a Node process with an in-memory IndexedDB implementation and direct embeddings, without Chrome extension messaging. Do not present these as browser timings. Fetch observations by phase: [{"phase":"model_initialization","host":"huggingface.co","method":"GET"},{"phase":"model_initialization","host":"huggingface.co","method":"GET"},{"phase":"model_initialization","host":"huggingface.co","method":"GET"},{"phase":"model_initialization","host":"huggingface.co","method":"GET"}]. This instruments JavaScript fetch in this Node process only; inspect browser DevTools Network during model initialization and subsequent inference to verify browser traffic.

## Resume wording (adapt only after reviewing results)

- Built a reproducible 200-conversation, 50-query benchmark for semantic, BM25 and hybrid RAG retrieval, reporting relevance, latency and context-token use.
- Evaluated production ranking logic with labeled queries; measured hybrid Hit@5 at 92.00% and warm mean retrieval latency at 5.67 ms in Node on the stated hardware.

See README.md for methodology, limitations and metric definitions.
