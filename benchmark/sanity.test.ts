import 'fake-indexeddb/auto'
import { test, expect } from 'vitest'
import { readFile } from 'node:fs/promises'
import { db } from '../src/background/db'
import { hydrateSearchIndex, handleSearchMemories, miniSearch } from '../src/background/search'
import { formatRAGPrompt } from '../src/utils/rag'

test('dataset integrity and production search branch isolation', async () => {
  const data=JSON.parse(await readFile('benchmark/dataset.json','utf8'))
  expect(data.conversations).toHaveLength(200); expect(data.queries).toHaveLength(50)
  const ids=new Set(data.conversations.map((x:any)=>x.id)); expect(ids.size).toBe(200)
  for (const q of data.queries) expect(q.relevant_ids.every((x:string)=>ids.has(x))).toBe(true)
  expect(new Set(data.queries.map((x:any)=>x.category))).toEqual(new Set(['keyword','semantic','mixed']))
  const now=Date.now()
  await db.memories.bulkPut([
    {id:'a',sessionId:'a',content:'database deadlock',role:'user',provider:'openai',timestamp:now,createdAt:now,isPartial:false,isDeleted:false,isSuperseded:false,embedding:new Float32Array([1,0])},
    {id:'b',sessionId:'b',content:'banana fruit',role:'user',provider:'openai',timestamp:now,createdAt:now,isPartial:false,isDeleted:false,isSuperseded:false,embedding:new Float32Array([0,1])}
  ])
  await hydrateSearchIndex()
  const req:any={type:'SEARCH_MEMORIES',payload:{query:'banana',topK:5}}
  const original=miniSearch.search.bind(miniSearch)
  try {
    ;(miniSearch as any).search=()=>[]
    const semantic=await handleSearchMemories(req,async()=>new Float32Array([1,0]))
    expect(semantic.payload.results.map(x=>x.id)).toEqual(['a'])
  } finally { (miniSearch as any).search=original }
  const keyword=await handleSearchMemories(req,async()=>new Float32Array([0,0]))
  expect(keyword.payload.results.map(x=>x.id)).toEqual(['b'])
  const hybrid=await handleSearchMemories(req,async()=>new Float32Array([1,0]))
  expect(new Set(hybrid.payload.results.map(x=>x.id))).toEqual(new Set(['a','b']))
  expect(formatRAGPrompt('banana',hybrid.payload.results)).toContain('[User Query]\nbanana')
})
