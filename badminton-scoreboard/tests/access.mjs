import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve,basename,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';

const cwd=fileURLToPath(new URL('../',import.meta.url));
const dir=mkdtempSync(join(tmpdir(),'cup-access-'));
const port=Number(process.env.CUP_TEST_PORT||18719);
const env={...process.env,PORT:String(port),SITE:'http://127.0.0.1:'+port,
  DATA:dir,RESET_FILE:join(dir,'reset.json')};
const password=randomUUID();
let proc;
async function start(){
  proc=spawn(process.execPath,['server.mjs'],{cwd,env,stdio:['ignore','pipe','inherit']});
  await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(()=>{throw Error('Test server exited');})]);
  return JSON.parse(readFileSync(join(dir,'links.json'),'utf8'));
}
async function stop(){
  if(proc && proc.exitCode===null && !proc.killed){proc.kill();await once(proc,'exit');}
}
async function post(base,path,data,code){
  const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','X-Cup':'1'},body:JSON.stringify(data)});
  assert.equal(r.status,code);
  return r.json();
}
const get=async url=>(await fetch(url)).json();
try{
  const seed=JSON.parse(readFileSync(join(cwd,'event.json'),'utf8'));
  seed.title='演示杯';seed.groups[0].pairs.A='演示甲 / A5';
  writeFileSync(join(dir,'event.json'),JSON.stringify(seed));
  execFileSync(process.execPath,['init-admin.mjs'],{cwd,env:{...env,CUP_ADMIN_PASSWORD:password}});
  const verifier=readFileSync(env.RESET_FILE,'utf8');
  assert(!verifier.includes(password));
  const {view,edit,practice}=await start();
  assert.equal(new Set([edit,view,practice]).size,3);
  const cid=randomUUID().replaceAll('-','');
  const controller=new AbortController();
  try{
    for(const link of [view,edit,practice]){
      const stream=await fetch(link+'events?cid='+cid,{signal:controller.signal});
      assert.equal(stream.status,200);
    }
    const info=await get(edit+'health');
    assert.equal(info.connections,2);
    assert.equal(info.online,1);
    assert.equal((await get(practice+'health')).online,1);
    const check='state?manual=1&cid='+cid;
    assert.equal((await fetch(view+check)).status,200);
    assert.equal((await fetch(edit+check)).status,429);
    assert.equal((await fetch(edit+'state')).status,200);
    assert.equal((await fetch(practice+check)).status,200);
  }finally{controller.abort();}
  const html=await (await fetch(view)).text();
  assert(html.includes('演示甲 / A5'));
  for(const secret of [password,edit,practice,JSON.parse(verifier).hash])assert(!html.includes(secret));
  const change={team:'A',from:0,target:0,kind:'replace',sex:'男',previous:'演示甲',occupant:'演示甲',name:'替补甲'};
  const request={version:1,password,edit:change};
  for(const role of [view,practice])await post(role,'roster',request,403);
  await post(edit,'roster',{...request,password:randomUUID()},403);
  for(const name of [' ','B2','a5','<tag>','a/b']){
    await post(edit,'roster',{...request,edit:{...change,name}},400);
  }
  await post(edit,'roster',{...request,edit:{...change,sex:'女'}},400);
  const first={id:'0AC',a:21,b:20,version:0,status:'done',request:randomUUID()};
  await post(edit,'score',first,200);
  const snapshot=await get(view+'state');
  await post(edit,'roster',request,200);
  await post(edit,'roster',request,409);
  const swap={...change,previous:'替补甲',occupant:'A2',kind:'swap',target:2};
  await post(edit,'roster',{version:2,password,edit:swap},200);
  for(const role of [view,edit,practice]){
    const updated=await get(role+'roster');
    assert.equal(updated.groups[0].pairs.A,'A2 / A5');
    assert.equal(updated.groups[1].pairs.A,'替补甲 / A6');
  }
  assert.deepEqual(await get(view+'state'),snapshot);
  const saved=await get(view+'scores.json');
  await stop();await start();
  assert.deepEqual(await get(view+'scores.json'),saved);
  const {checkpoint}=await get(edit+'reset-info');
  await post(edit,'reset',{password:randomUUID(),checkpoint},403);
  await post(view,'reset',{password,checkpoint},403);
  await post(edit,'reset',{password,checkpoint},200);
  assert.deepEqual((await get(view+'state')).scores,{});
  assert.deepEqual(await get(view+'roster'),saved.event);
  await post(edit,'score',first,409);
  console.log('PASS: access, passwords, roster validation, stale writes, persistence, reset');
}finally{
  await stop();
  if(dirname(resolve(dir))===resolve(tmpdir()) && /^cup-access-\w+$/.test(basename(dir)))
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
