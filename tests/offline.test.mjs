import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { withDeadline } from '../lib/connectivity.ts';

const source = fs.readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const refreshCode = section('  const refreshData = async', '  const saveTransaction = async');
const flushCode = section('  const flushOfflineQueue = async', '  const accrueDailyInterest = async');
const applyCode = section('  const applySnapshot = async', '  const flushOfflineQueue = async');
const saveCode = section('  const saveTransaction = async', '  const saveFinancing = async');
const compile = code => ts.transpileModule(code, {compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.None}}).outputText;
const empty = () => ({accounts:[],transactions:[],categories:[],cards:[],budgets:[],recurrences:[],financings:[],primaryCurrency:'EUR'});

function harness({online=true, cached=true, failLoad=false, hangLoad=false, queue=[]}={}) {
  const state={busy:true,queue:structuredClone(queue),saved:cached?empty():null,applied:0,online,server:new Map(),events:[],modalOpen:true};
  const set = key => value => { state[key]=typeof value==='function'?value(state[key]):value; };
  const ctx={
    user:{id:'u1'},currentUserId:{current:'u1'},refreshRunning:{current:false},refreshAgain:{current:null},refreshSequence:{current:0},loadedLocalUser:{current:null},
    navigator:{onLine:online}, console:{error(){}},
    setDataBusy:set('busy'),setDataError:set('error'),setIsOnline:set('online'),setOfflinePendingCount:set('pending'),
    loadOfflineSnapshot:async()=>state.saved?{data:structuredClone(state.saved)}:null,
    saveOfflineSnapshot:async(_,data)=>{state.events.push('snapshot');state.saved=structuredClone(data);},
    listOfflineTransactions:async()=>structuredClone(state.queue),
    removeOfflineTransaction:async id=>{state.events.push('remove');state.queue=state.queue.filter(x=>x.id!==id);},
    applySnapshot:async data=>{state.applied++;state.display=data;},
    withDeadline:p=>withDeadline(p,25),
    getSupabaseBrowserClient:()=>({from:()=>({upsert:async(payload,options)=>{
      assert.equal(options.ignoreDuplicates,true);
      if(!state.server.has(payload.id))state.server.set(payload.id,payload);
      return {error:null};
    }})}),
    loadMoneyData:async()=>{if(hangLoad)return new Promise(()=>{});if(failLoad)throw Error('offline');return {...empty(),transactions:[...state.server.values()]};},
    accrueDailyInterest:async()=>false,
    modal:null,transactions:[],accounts:[{id:'a1',name:'Conto'}],categories:[],budgets:[],
    toIsoDate:()=> '2026-12-09',formatItalianDate:d=>d,
    enqueueOfflineTransaction:async item=>{state.events.push('enqueue');state.queue.push(item);},
    setTransactions:value=>{state.events.push('visible');state.transactions=typeof value==='function'?value(state.transactions||[]):value;},
    setModal:()=>{state.events.push('close');state.modalOpen=false;},
    setAccounts:()=>{}, accountsWithQueue:items=>items, isOnline:online,
  };
  vm.createContext(ctx);
  vm.runInContext(compile(flushCode+refreshCode+saveCode+'\nthis.refresh=refreshData;this.save=saveTransaction;'),ctx);
  return {state,ctx};
}

test('deadline rejects a request that never responds',async()=>{
  await assert.rejects(withDeadline(new Promise(()=>{}),10),/tempo di attesa/);
  assert.equal(await withDeadline(Promise.resolve(42),10),42);
});

test('airplane mode uses saved data and exits the logo',async()=>{
  const {ctx,state}=harness({online:false});await ctx.refresh();
  assert.equal(state.busy,false);assert.ok(state.applied>0);assert.equal(state.online,false);
});

test('apparently online / hung network opens local data before timeout',async()=>{
  const {ctx,state}=harness({hangLoad:true});const pending=ctx.refresh();
  await new Promise(r=>setTimeout(r,5));
  assert.equal(state.busy,false);assert.ok(state.applied>0);
  await pending;assert.equal(state.online,false);
});

test('no local snapshot and stalled network exits loading with an error',async()=>{
  const {ctx,state}=harness({cached:false,hangLoad:true});await ctx.refresh();
  assert.equal(state.busy,false);assert.match(state.error,/Sincronizzazione non completata/);
});

test('server acknowledgement followed by read failure retains durable queue',async()=>{
  const item={id:'t1',userId:'u1',payload:{id:'t1',amount:20}};
  const {ctx,state}=harness({queue:[item],failLoad:true});await ctx.refresh();
  assert.equal(state.server.size,1);assert.equal(state.queue.length,1);
  assert.ok(!state.events.includes('remove'));
});

test('retry is idempotent and removes queue only after saving server snapshot',async()=>{
  const item={id:'t1',userId:'u1',payload:{id:'t1',amount:20}};
  const {ctx,state}=harness({queue:[item]});state.server.set('t1',item.payload);
  await ctx.refresh();assert.equal(state.server.size,1);assert.equal(state.queue.length,0);
  assert.ok(state.events.indexOf('snapshot')<state.events.indexOf('remove'));
});

test('new offline expense is persisted before showing success/closing form',async()=>{
  const {ctx,state}=harness({online:false});
  await ctx.save({id:'expense1',account:'Conto',category:'Spesa',amount:-8,dateISO:'2026-12-09'});
  assert.equal(state.queue[0].payload.amount,8);assert.equal(state.queue[0].payload.kind,'expense');
  assert.ok(state.events.indexOf('enqueue')<state.events.indexOf('close'));
  assert.equal(state.transactions[0].offlinePending,true);
});

test('local write failure keeps form open, without success or network write',async()=>{
  const {ctx,state}=harness({online:false});ctx.enqueueOfflineTransaction=async()=>{throw Error('quota');};
  await ctx.save({id:'t1',account:'Conto',category:'Spesa',amount:-8});
  assert.equal(state.modalOpen,true);assert.equal(state.queue.length,0);assert.ok(!state.events.includes('visible'));
});

test('apparently online new expense survives stalled synchronization',async()=>{
  const {ctx,state}=harness({hangLoad:true});
  await ctx.save({id:'weak-signal',account:'Conto',category:'Spesa',amount:-12});
  assert.equal(state.modalOpen,false);assert.equal(state.queue.length,1);
  await new Promise(r=>setTimeout(r,45));
  assert.equal(state.queue.length,1);assert.equal(state.server.size,1);
  assert.equal(state.online,false);
});

test('saved SDK session restores local user; missing/corrupt session does not',()=>{
  const client=fs.readFileSync(new URL('../lib/supabase/client.ts',import.meta.url),'utf8');
  const fn=client.slice(client.indexOf('export function getLocallyStoredUser'),client.indexOf('let client:')).replace('export function','function');
  let value=JSON.stringify({access_token:'local-test-only',user:{id:'u1'}});
  const ctx={URL,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://project.supabase.co'}},window:{localStorage:{getItem:key=>{assert.equal(key,'sb-project-auth-token');return value;}}}};
  vm.createContext(ctx);vm.runInContext(compile(fn+'\nthis.read=getLocallyStoredUser;'),ctx);
  assert.equal(ctx.read().id,'u1');value=null;assert.equal(ctx.read(),null);
  value='{invalid';assert.equal(ctx.read(),null);
});

test('snapshot overlay deduplicates already uploaded transactions and balances',async()=>{
  const {ctx,state}=harness({queue:[{id:'t1',payload:{id:'t1'}},{id:'t2',payload:{id:'t2'}}]});
  ctx.accountsWithQueue=(accounts,payloads)=>{state.balanceOverlay=payloads.map(x=>x.id);return accounts;};
  ctx.transactionFromDatabase=row=>row;ctx.queuedRow=row=>row;
  ctx.window={localStorage:{setItem(){}}};ctx.PRIMARY_CURRENCY_KEY='currency';
  for(const name of ['setPrimaryCurrency','setCategories','setCards','setBudgets','setRecurrences','setFinancings'])ctx[name]=()=>{};
  vm.runInContext(compile(applyCode+'\nthis.apply=applySnapshot;'),ctx);
  await ctx.apply({...empty(),transactions:[{id:'t1'}]},ctx.user);
  assert.deepEqual(Array.from(state.balanceOverlay),['t2']);
  assert.deepEqual(Array.from(state.transactions,x=>x.id),['t2','t1']);
});

const workerSource=fs.readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
function worker() {
  const handlers={},entries=new Map(),deleted=[];
  const cache={match:async r=>entries.get(r.url||r),put:async(k,v)=>entries.set(k.url||k,v),addAll:async urls=>{for(const u of urls)entries.set(u,{asset:true});}};
  const ctx={URL,AbortController,setTimeout,clearTimeout,
    self:{location:{origin:'https://test.local',href:'https://test.local/Money-elite/sw.js'},addEventListener:(k,fn)=>handlers[k]=fn,skipWaiting:async()=>{},clients:{claim:async()=>{}}},
    caches:{open:async()=>cache,match:async r=>cache.match(r),keys:async()=>['unrelated-cache','money-elite-v14-4','money-elite-v14-4-1','money-elite-v14-5'],delete:async key=>deleted.push(key)},
    fetch:()=>new Promise(()=>{})};
  vm.runInNewContext(workerSource,ctx);return {ctx,handlers,entries,deleted};
}

test('saved app shell opens immediately even when network never responds',async()=>{
  const {handlers,entries}=worker();const shell={saved:true};entries.set('https://test.local/Money-elite/',shell);
  let response;handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://test.local/Money-elite/'},respondWith:p=>response=p});
  assert.equal(await withDeadline(response,25),shell);
});

test('worker installation saves scripts/styles with the correct GitHub base path',async()=>{
  const {ctx,handlers,entries}=worker();ctx.fetch=async()=>new Response('<script src="/Money-elite/_next/a.js"></script><link href="/Money-elite/_next/a.css" rel="stylesheet">');
  let installed;handlers.install({waitUntil:p=>installed=p});await installed;
  assert.ok(entries.has('https://test.local/Money-elite/_next/a.js'));
  assert.ok(entries.has('https://test.local/Money-elite/_next/a.css'));
  assert.ok(entries.has('https://test.local/Money-elite/'));
});

test('activation preserves unrelated caches and previous app assets',async()=>{
  const {handlers,deleted}=worker();let activated;handlers.activate({waitUntil:p=>activated=p});await activated;
  assert.deepEqual(deleted,['money-elite-v14-4']);
});

test('incomplete shell installation cannot activate a new worker',async()=>{
  const {ctx,handlers}=worker();let activated=false;
  ctx.self.skipWaiting=async()=>{activated=true;};
  ctx.fetch=async()=>new Response('<script src="/Money-elite/_next/a.js"></script>');
  ctx.caches.open=async()=>({addAll:async()=>{throw Error('offline');}});
  let install;handlers.install({waitUntil:p=>install=p});
  await assert.rejects(install,/offline/);assert.equal(activated,false);
});
