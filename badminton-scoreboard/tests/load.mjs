// Start an isolated copy on loopback with a temporary database. No production write URL needed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url)), dir=mkdtempSync(join(tmpdir(),'cup-test-'));
const {games,totals}=createRequire(import.meta.url)(join(root,'model.js'))(JSON.parse(readFileSync(join(root,'event.json'))));
const port=Number(process.env.CUP_TEST_PORT||18719);
let proc;
async function start(){
  proc=spawn(process.execPath,[join(root,'server.mjs')],{env:{...process.env,DATA:dir,RESET_FILE:join(dir,'reset.json'),PORT:String(port),SITE:'http://127.0.0.1:'+port},stdio:['ignore','pipe','inherit']});
  await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(()=>{throw Error('Test server exited');})]);
  assert.equal(proc.exitCode,null);
}
async function stop(){
  if(proc?.exitCode===null && !proc.killed){proc.kill();await once(proc,'exit');}
}
const stats={};
const quant=(a)=>{a.sort((x,y)=>x-y);return ['p50','p95','max'].reduce((o,k,i)=>({...o,[k]:Math.round(a[Math.ceil(a.length*[.5,.95,1][i])-1]*10)/10}),{});};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const until=async f=>{const t=performance.now();while(!f()){await wait(5);assert(performance.now()-t<15000);}};
try {
 await start();
 const {view,edit,practice}=JSON.parse(readFileSync(join(dir,'links.json')));
 const get=async path=>(await fetch(path)).json();
 const payload=(id,a=21,b=16,version=0)=>({id,status:'done',a,b,version,author:'测试',request:randomUUID()});
 const post=async (body,url=edit)=>{
    const t=performance.now();
    const r=await fetch(url+'score',{method:'POST',headers:{'X-Cup':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
    const json=await r.json();
    return {code:r.status,ms:performance.now()-t,json};
 };
 assert.equal(games.length,45);
 assert.equal((await post(payload('0AC'),view)).code,403);
 for(const args of [[22,20],[20,20],[21,21],[21,20.5],[21,-1],[21,'0'],[0,0],[19,17]]){
   assert.equal((await post(payload('0AC',...args))).code,400);
 }
 assert.equal((await post(payload('0CA'))).code,400);
 const clients=36, counts=Array(clients).fill(0);
 const controller=new AbortController();
 const startTimes={}, deliveries=[];
 const connections=await Promise.all(counts.map(async(_,i)=>{
   const r=await fetch(view+'events?since=0',{signal:controller.signal});
   assert.equal(r.status,200);
   const listening=(async()=>{
     let pending='';
     try{
       for await(const chunk of r.body.pipeThrough(new TextDecoderStream())){
         pending+=chunk;
         const parts=pending.split('\n\n');pending=parts.pop();
         for(const frame of parts){
           if(!frame.startsWith('data: '))continue;
           const row=JSON.parse(frame.slice(6));
           counts[i]++;
           assert.equal(row.seq,counts[i]);
           if(startTimes[row.id])deliveries.push(performance.now()-startTimes[row.id]);
         }
       }
     }catch(err){if(err.name!=='AbortError')throw err;}
   })();
   return {listening};
 }));
 stats.clients=(await get(view+'health')).connections;
 assert.equal(stats.clients,36);
 const reads=await Promise.all(counts.map(async()=>{const t=performance.now();const r=await fetch(view);assert.equal(r.status,200);await r.arrayBuffer();return performance.now()-t;}));
 stats.html_ms=quant(reads);
 const entries=games.map((m,i)=>payload(m.id,21,i%21));
 const res=await Promise.all(entries.slice(0,36).map(row=>{startTimes[row.id]=performance.now();return post(row);}));
 assert(res.every(x=>x.code===200));
 await until(()=>counts.every(x=>x===36));
 stats.writes_ms=quant(res.map(x=>x.ms));stats.push_ms=quant(deliveries);
 stats.separate_matches=res.length;stats.messages=deliveries.length;
 assert.equal(deliveries.length,36*36);
 const id=games[36].id;
 const race=await Promise.all(counts.map((_,i)=>post(payload(id,i%21,21))));
 stats.same_match_accepted=race.filter(r=>r.code===200).length;
 stats.same_match_conflicts=race.filter(r=>r.code===409).length;
 assert.equal(stats.same_match_accepted,1);assert.equal(stats.same_match_conflicts,35);
 const retry=await post(entries[0]);assert.equal(retry.code,200);assert.equal(retry.json.seq,37);
 for(const row of entries.slice(37))assert.equal((await post(row)).code,200);
 await until(()=>counts.every(x=>x===45));
 controller.abort();await Promise.all(connections.map(c=>c.listening));
 const state=await get(view+'state'), final=totals(state.scores);
 assert.equal(final.done,45);assert(final.rows.every(r=>r.left===0 && r.played===15 && r.split.reduce((s,v)=>s+v,0)===r.points));
 for(const r of final.rows) {
    let expected=0;
    for(const [k,x] of Object.entries(state.scores))expected+=k[1]===r.team?x.a:k[2]===r.team?x.b:0;
    assert.equal(r.points,expected);
 }
 assert.equal((await get(practice+'state')).seq,0);
 const snap=JSON.parse(readFileSync(join(dir,'match','scores-000045.json')));
 assert.deepEqual(snap.scores,state.scores);
 stats.snapshots=readdirSync(join(dir,'match')).filter(x=>x.endsWith('.json')).length;
 await stop(); await start();
 assert.deepEqual(await get(view+'state'),state);
 stats.recovered_after_restart=true;stats.complete=final.done;
 const tie=totals({'1AC':{status:'done',a:21,b:12},'0BE':{status:'done',a:21,b:18}});
 assert.deepEqual(tie.rows.map(x=>x.rank),[1,1,3,4,5,5]);
 assert.deepEqual(tie.rows.find(x=>x.team==='C').split,[0,12,0]);
 stats.validation='PASS';stats.time=new Date().toISOString();console.log(JSON.stringify(stats,null,2));
}finally{
 await stop();
 if(dirname(resolve(dir))===resolve(tmpdir()) && /^cup-test-\w+$/.test(basename(dir)))
   rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
