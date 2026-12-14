import 'fake-indexeddb/auto'
import { test, expect } from 'vitest'
import { performance } from 'node:perf_hooks'
import { writeFile, readFile, mkdir } from 'node:fs/promises'
import { cpus, totalmem, platform, release, arch } from 'node:os'
import { createHash } from 'node:crypto'
import { AutoTokenizer } from '@xenova/transformers'
import { embed, MODEL_NAME } from '../src/background/embedding'
import { db } from '../src/background/db'
import { miniSearch, hydrateSearchIndex, handleSearchMemories } from '../src/background/search'
import { formatRAGPrompt } from '../src/utils/rag'

const k = 5
const methods = ['semantic', 'bm25', 'hybrid'] as const
type Method = typeof methods[number]
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const quantile = (a: number[], q: number) => { const b = [...a].sort((x,y) => x-y); return b[Math.ceil(q*b.length)-1] }
const pct = (n: number) => `${(100*n).toFixed(2)}%`
const csv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

test('run isolated production retrieval benchmark', async () => {
  const dataBytes = await readFile('benchmark/dataset.json')
  const data = JSON.parse(dataBytes.toString('utf8'))
  const conversations: any[] = data.conversations, queries: any[] = data.queries
  expect(conversations).toHaveLength(200); expect(queries).toHaveLength(50)
  const ids = new Set(conversations.map(x => x.id))
  expect(ids.size).toBe(200)
  for (const q of queries) expect(q.relevant_ids.length > 0 && q.relevant_ids.every((id: string) => ids.has(id))).toBe(true)
  const requests: any[] = []
  let phase = 'model_initialization'
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async (input: any, init?: any) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
    requests.push({ phase, host: url.host, method: init?.method ?? input?.method ?? 'GET' })
    return nativeFetch(input, init)
  }
  console.log(`Loading production model ${MODEL_NAME}; first run may download model files.`)
  let start = performance.now()
  const first = await embed('Model initialization probe')
  const modelInitializationMs = performance.now() - start
  phase = 'tokenizer_initialization'
  if (!first.length) throw new Error('Empty model output')
  const tokenizer: any = await AutoTokenizer.from_pretrained(MODEL_NAME)
  const tokenCount = (s: string) => tokenizer.encode(s, null, { add_special_tokens: false }).length
  phase = 'embedding_inference_and_retrieval'
  const now = Date.now()
  const records = []
  for (const [i, c] of conversations.entries()) {
    const content = c.messages.map((m: any) => `${m.role}: ${m.content}`).join('\n')
    const embedding = await embed(content.slice(0,2000))
    records.push({ id:c.id, sessionId:c.id, role:'user' as const, provider:'openai' as const, content, timestamp:now, createdAt:now, isPartial:false, isDeleted:false, isSuperseded:false, embedding, hasEmbedding:1 })
    if ((i+1)%25===0) console.log(`Embedded ${i+1}/200 conversations`)
  }
  // fake-indexeddb is process-local: the production-named Dexie database cannot access browser data.
  await db.memories.bulkPut(records)
  const fullText = records.map(r => r.content).join('\n')
  const historyTokens = tokenCount(fullText)
  const originalSearch = miniSearch.search.bind(miniSearch)
  async function search(method: Method, query: string) {
    // Ablate one branch inside the real handler. Do not run these calls concurrently.
    if (method === 'semantic') (miniSearch as any).search = () => []
    try {
      return await handleSearchMemories({type:'SEARCH_MEMORIES',payload:{query,topK:k}} as any,
        method === 'bm25' ? async () => new Float32Array(first.length) : async text => embed(text.slice(0,2000)))
    } finally { (miniSearch as any).search = originalSearch }
  }
  const cold: Record<string, number> = {}
  // Cold index rebuild plus one search; model and database are already initialized.
  for (const method of methods) {
    miniSearch.removeAll(); start = performance.now(); await hydrateSearchIndex(); await search(method, queries[0].query); cold[method] = performance.now()-start
  }
  await hydrateSearchIndex()
  // Warm-up all routes before collecting timed samples. Rotate method order across queries.
  for (const method of methods) await search(method, queries[0].query)
  const results: any[] = []
  for (const [i,q] of queries.entries()) {
    for (let j=0;j<methods.length;j++) {
      const method=methods[(i+j)%methods.length]
      start=performance.now(); const response=await search(method,q.query); const latencyMs=performance.now()-start
      const found=response.payload.results.map(r=>r.id)
      const relevant=new Set<string>(q.relevant_ids)
      const hits=found.filter(id=>relevant.has(id)).length
      const rank=found.findIndex(id=>relevant.has(id))+1
      const prompt=formatRAGPrompt(q.query,response.payload.results)
      const injectedTokens=tokenCount(prompt)
      const baselineTokens=tokenCount(fullText+'\n'+q.query)
      results.push({ query_id:q.id,category:q.category,query:q.query,method, relevant_ids:q.relevant_ids,returned_ids:found, hit_at_1:rank===1?1:0,hit_at_5:rank>0?1:0,recall_at_5:hits/relevant.size,precision_at_5:hits/k,reciprocal_rank:rank?1/rank:0,latency_ms:latencyMs,full_history_tokens:baselineTokens,injected_tokens:injectedTokens,token_reduction:1-injectedTokens/baselineTokens,relevant_context_coverage:hits/relevant.size })
    }
    if ((i+1)%10===0) console.log(`Evaluated ${i+1}/50 queries`)
  }
  const metrics=['hit_at_1','hit_at_5','recall_at_5','precision_at_5','reciprocal_rank','token_reduction','relevant_context_coverage']
  const summary:any = {}
  for (const method of methods) {
    const rows=results.filter(r=>r.method===method), lat=rows.map(r=>r.latency_ms)
    summary[method]={...Object.fromEntries(metrics.map(m=>[m,mean(rows.map(r=>r[m]))])),latency_mean_ms:mean(lat),latency_median_ms:quantile(lat,.5),latency_p95_ms:quantile(lat,.95),cold_index_and_first_search_ms:cold[method]}
  }
  const report:any={generated_at:new Date().toISOString(),dataset_sha256:createHash('sha256').update(dataBytes).digest('hex'), dataset_size:records.length,query_count:queries.length,top_k:k,environment:{runtime:`Node ${process.version}`,browser:'Not measured (Node.js, fake-indexeddb)',platform:`${platform()} ${release()} ${arch()}`,cpu:cpus()[0]?.model,logical_cpus:cpus().length,memory_bytes:totalmem()},model:MODEL_NAME,model_initialization_ms:modelInitializationMs,tokenizer:MODEL_NAME,full_history_tokens:historyTokens,network_requests:requests,summary,results}
  const headers=Object.keys(results[0]); const csvContent=[headers.join(','),...results.map(r=>headers.map(h=>csv(Array.isArray(r[h])?JSON.stringify(r[h]):r[h])).join(','))].join('\n')+'\n'
  const table=methods.map(m=>{const s=summary[m];return `| ${m} | ${pct(s.hit_at_1)} | ${pct(s.hit_at_5)} | ${pct(s.recall_at_5)} | ${pct(s.precision_at_5)} | ${s.reciprocal_rank.toFixed(3)} | ${s.latency_mean_ms.toFixed(2)} | ${s.latency_median_ms.toFixed(2)} | ${s.latency_p95_ms.toFixed(2)} | ${s.cold_index_and_first_search_ms.toFixed(2)} | ${pct(s.token_reduction)} | ${pct(s.relevant_context_coverage)} |`}).join('\n')
  const improvement=(metric:string,base:Method)=>{const a=summary.hybrid[metric], b=summary[base][metric];return b===0?'undefined (baseline is zero)':`${((a-b)/b*100).toFixed(2)}%`}
  const md=`# Measured benchmark report\n\nGenerated ${report.generated_at}; dataset SHA-256: ${report.dataset_sha256}. ${records.length} synthetic conversations, ${queries.length} queries, top-${k}.\n\nRuntime: ${report.environment.runtime}; browser: ${report.environment.browser}; OS: ${report.environment.platform}; CPU: ${report.environment.cpu} (${report.environment.logical_cpus} logical CPUs); RAM: ${(totalmem()/1024**3).toFixed(1)} GiB. Model: ${MODEL_NAME}; first model initialization and inference: ${modelInitializationMs.toFixed(2)} ms.\n\n| Method | Hit@1 | Hit@5 | Recall@5 | Precision@5 | MRR@5 | Warm mean ms | Warm median ms | Warm P95 ms | Cold index + first search ms | Token reduction | Coverage@5 |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n${table}\n\nHybrid relative Hit@5 change vs semantic: ${improvement('hit_at_5','semantic')}; vs BM25: ${improvement('hit_at_5','bm25')}. Hybrid relative mean latency change vs semantic: ${improvement('latency_mean_ms','semantic')}; vs BM25: ${improvement('latency_mean_ms','bm25')}. Negative values are decreases; latency decreases are improvements.\n\nFull history alone: ${historyTokens} ${MODEL_NAME} tokenizer tokens; each baseline also includes its query. The prompt includes the production context template and query. Coverage is labeled relevant IDs found / all labeled relevant IDs, averaged over queries; it measures retrieval coverage, not answer quality. Cold samples rebuild the keyword index and execute one query with the model already initialized; they are not cold model downloads or cold browser starts. Warm latencies are 50 per method, include the production handler's DB scan, and run in a Node process with an in-memory IndexedDB implementation and direct embeddings, without Chrome extension messaging. Do not present these as browser timings. Fetch observations by phase: ${JSON.stringify(requests)}. This instruments JavaScript fetch in this Node process only; inspect browser DevTools Network during model initialization and subsequent inference to verify browser traffic.\n\n## Resume wording (adapt only after reviewing results)\n\n- Built a reproducible 200-conversation, 50-query benchmark for semantic, BM25 and hybrid RAG retrieval, reporting relevance, latency and context-token use.\n- Evaluated production ranking logic with labeled queries; measured hybrid Hit@5 at ${pct(summary.hybrid.hit_at_5)} and warm mean retrieval latency at ${summary.hybrid.latency_mean_ms.toFixed(2)} ms in Node on the stated hardware.\n\nSee README.md for methodology, limitations and metric definitions.\n`
  await mkdir('benchmark/results',{recursive:true})
  await writeFile('benchmark/results/results.json',JSON.stringify(report,null,2)+'\n')
  await writeFile('benchmark/results/results.csv',csvContent)
  await writeFile('benchmark/results/report.md',md)
  globalThis.fetch = nativeFetch
  console.log('Results written to benchmark/results')
}, 3600000)

