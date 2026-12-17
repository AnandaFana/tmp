import http from 'node:http';
import {readFileSync, writeFileSync, existsSync, mkdirSync, renameSync,readdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {gzipSync,brotliCompressSync,constants} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import tournament from './model.js';
import rosterRules from './roster.js';
import {seedEvent} from './event-source.mjs';

process.umask(0o077);
const port=Number(process.env.PORT||18717), site=process.env.SITE||'http://127.0.0.1:'+port;
if(!/^https?:$/.test(new URL(site).protocol)||new URL(site).origin!==site)
  throw Error('SITE 应为完整来源，不能包含路径或末尾斜杠。');
const data=process.env.DATA||'data';
mkdirSync(data,{recursive:true});
const resetPath=process.env.RESET_FILE||join(data,'reset.json');
const resetKey=existsSync(resetPath)?JSON.parse(readFileSync(resetPath,'utf8')):null;
let checking=false;
async function passwordOK(password){
  if(!resetKey||typeof password!=='string'||password.length>128||checking)return false;
  checking=true;
  try{
    return timingSafeEqual(await promisify(scrypt)(password,resetKey.salt,32),Buffer.from(resetKey.hash,'hex'));
  }finally{checking=false;}
}
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const rules=rosterRules();
const rosterDb=new DatabaseSync(join(data,'roster.sqlite'));
rosterDb.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS rosters(version INTEGER PRIMARY KEY, body TEXT NOT NULL)');
const currentRoster=rosterDb.prepare('SELECT body FROM rosters ORDER BY version DESC LIMIT 1');
const addRoster=rosterDb.prepare('INSERT INTO rosters(version,body) VALUES(?,?)');
const loaded=currentRoster.get();
let event=loaded?JSON.parse(loaded.body):seedEvent(data);
rules.validate(event);
const model=tournament(event);
if(!loaded)addRoster.run(event.rosterVersion,JSON.stringify(event));
const template=read('index.html').replace('/*CSS*/',()=>read('style.css'))
  .replace('/*MODEL*/',()=>read('model.js')+'\n'+read('roster.js'))
  .replace('/*APP*/',()=>read('app.js')+'\n'+read('roster-ui.js'));
const config=join(data,'links.json');
if (!existsSync(config)) {
  const make=()=>site+'/'+randomBytes(18).toString('base64url')+'/';
  writeFileSync(config,JSON.stringify({edit:make(),view:make(),practice:make()},null,2),{flag:'wx'});
}
const links=JSON.parse(readFileSync(config,'utf8'));
if(Object.values(links).some(link=>new URL(link).origin!==site))
  throw Error('SITE 与已保存的入口不一致。请更新 links.json 中的来源，或使用新的 DATA 目录。');
const roles=new Map(Object.entries(links).map(([k,v])=>[new URL(v).pathname.split('/')[1],k]));
const empty={status:'empty',a:null,b:null,version:0};
function clean(row){
  if(!row) return empty;
  const {a,b,status,version,at,author}=row;
  return {a,b,status,version,at,author};
}
function createBoard(name) {
  const dir=join(data,name);
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(join(dir,'score.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, version INTEGER NOT NULL,
      a INTEGER, b INTEGER, status TEXT NOT NULL, at INTEGER NOT NULL, request TEXT UNIQUE NOT NULL, author TEXT NOT NULL DEFAULT '匿名',
      UNIQUE(id,version)
    );
    CREATE INDEX IF NOT EXISTS byMatch ON log(id,seq DESC);`);
  if(!db.prepare('PRAGMA table_info(log)').all().some(col=>col.name==='author'))
    db.exec("ALTER TABLE log ADD COLUMN author TEXT NOT NULL DEFAULT '匿名'");
  let generation=db.prepare("SELECT max(seq) AS n FROM log WHERE id='_reset'").get().n||0;
  const latest=db.prepare('SELECT * FROM log WHERE id=? AND seq>? ORDER BY seq DESC LIMIT 1');
  const byRequest=db.prepare('SELECT * FROM log WHERE request=?');
  const insert=db.prepare('INSERT INTO log(id,version,a,b,status,at,request,author) VALUES(?,?,?,?,?,?,?,?)');
  const recent=db.prepare('SELECT seq,id,a,b,status,at,version,author FROM log WHERE seq>? ORDER BY seq DESC LIMIT 20');
  const history=db.prepare('SELECT seq,id,a,b,status,at,version,author FROM log WHERE id=? AND seq>? ORDER BY seq DESC LIMIT 100');
  const all=db.prepare('SELECT seq,id,a,b,status,at,version,author FROM log WHERE seq>? ORDER BY seq');
  // One anonymous browser can have several open tabs. Count it once per board.
  const clients=new Map(), cooldown=new Set();
  const online=()=>new Set(clients.values()).size;
  let presenceTimer;
  function presenceChanged(){
    if(presenceTimer)return;
    presenceTimer=setTimeout(()=>{
      presenceTimer=null;
      const frame='event: online\ndata: '+online()+'\n\n';
      for(const c of clients.keys())c.write(frame);
    },250);
  }
  function allowManual(id){
    if(cooldown.has(id)||cooldown.size>=400)return false;
    cooldown.add(id);
    setTimeout(()=>cooldown.delete(id),1000).unref();
    return true;
  }
  let scores={};
  for (const m of model.games) {
    const row=latest.get(m.id,generation);
    if(row) scores[m.id]=clean(row);
  }
  let seq=recent.get(generation)?.seq||generation;
  let snap, lastBackup=true;
  function refresh(){
    snap={seq,generation,scores,recent:recent.all(generation)};
  }
  function backup(){
    // Keep every production change as a complete restore point, independently of SQLite WAL.
    const dest=join(dir,name==='match'?'scores-'+String(seq).padStart(6,'0')+'.json':'latest.json');
    try {
      writeFileSync(dest+'.tmp',JSON.stringify({event,seq,generation,scores}),{flush:true});
      renameSync(dest+'.tmp',dest);
      lastBackup=true;
    } catch(e) {lastBackup=false;console.error('Snapshot error',e.code);}
  }
  refresh();
  if(!seq) backup();
  function reset(){
    // A monotonic barrier invalidates edits even for fixtures that had never been filled.
    db.exec('BEGIN IMMEDIATE');
    let row;
    try{
      db.exec('DELETE FROM log');
      row=insert.run('_reset',seq+1,null,null,'reset',Date.now(),randomBytes(18).toString('hex'),'管理员');
      db.exec('COMMIT');
    }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    seq=generation=Number(row.lastInsertRowid);
    for(const file of readdirSync(dir)){
      if(/^(scores-\d+|before-reset-\d+|latest)\.json(\.tmp)?$/.test(file))unlinkSync(join(dir,file));
    }
    scores={};refresh();backup();
    for(const c of clients.keys())c.write('event: reset\ndata: '+JSON.stringify(snap)+'\n\n');
  }
  function apply(body) {
    if (!body || typeof body!=='object') return [400,'参数有误'];
    const {id,a,b,status,version,request}=body;
    if (body.author!=null && (typeof body.author!=='string' || body.author.length>24))return [400,'签名请控制在 24 字以内'];
    const author=body.author?.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'').trim()||'匿名';
    if (typeof id!=='string' || !Object.hasOwn(model.index,id) ||
        !['done','empty'].includes(status) || typeof request!=='string' ||
        !/^[a-zA-Z0-9_-]{16,64}$/.test(request) || !Number.isSafeInteger(version) || version<0)
      return [400,'场次或版本有误，请刷新'];
    if(status==='empty' ? a!==null || b!==null :
      ![a,b].every(x=>Number.isInteger(x)&&x>=0&&x<=21) || Math.max(a,b)!==21 || a===b)
      return [400,'21 分封顶，胜方 21 分，另一方 0 至 20 分'];
    db.exec('BEGIN IMMEDIATE');
    try {
      const old=clean(latest.get(id,generation)), known=byRequest.get(request);
      if((body.generation||0)!==generation){
        db.exec('ROLLBACK');return [409,'本场已清空，请重新选择比赛'];
      }
      if (known) {
        db.exec('ROLLBACK');
        if (known.seq>generation && known.id===id && known.a===a && known.b===b && known.status===status && known.version===(version||generation)+1 && known.author===author)
          return [200,null,known.version];
        return [409,'这次提交的内容有变化，请核对后重试'];
      }
      if(old.version!==version) {db.exec('ROLLBACK');return [409,'比分已被其他人更新，请先核对'];}
      if (old.status===status && old.a===a && old.b===b) {
        db.exec('ROLLBACK'); return [200,null,version];
      }
      const at=Date.now();
      const nextVersion=(version||generation)+1;
      const result=insert.run(id,nextVersion,a,b,status,at,request,author);
      db.exec('COMMIT');
      seq=Number(result.lastInsertRowid);
      scores[id]={a,b,status,version:nextVersion,at,author};
    } catch(e) {if(db.isTransaction) db.exec('ROLLBACK');throw e;}
    refresh(); backup();
    const frame='data: '+JSON.stringify(snap.recent[0])+'\n\n';
    for(const c of clients.keys()) {
      if(c.writableLength>128*1024) c.destroy(); else c.write(frame);
    }
    return [200,null,scores[id].version];
  }
  function stream(res,rv,id){
    if(clients.size>=200) return false;
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no','Cache-Control':'no-store, no-transform'});
    res.write('retry: 2500\nevent: ready\ndata: '+seq+'\n\n');
    if(rv!==String(event.rosterVersion))res.write(rosterFrame());
    clients.set(res,id||res);
    presenceChanged();
    res.on('close',()=>{clients.delete(res);presenceChanged();});
    return true;
  }
  const tick=setInterval(()=>{for(const c of clients.keys())c.write('event: pulse\ndata: '+seq+'\n\n');},12000);
  tick.unref();
  function rosterChanged(){
    const frame=rosterFrame();
    for(const c of clients.keys())c.write(frame);
  }
  return {apply,reset,stream,allowManual,rosterChanged,state:()=>snap,history:id=>history.all(id,generation),export:()=>({event,seq,generation,scores,log:all.all(generation)}),
    health:()=>({seq,backup:lastBackup,connections:clients.size,online:online()})};
}
const boards={match:createBoard('match'),practice:createBoard('practice')};
function rosterFrame(){return 'event: roster\ndata: '+JSON.stringify(event)+'\n\n';}
async function saveRoster(input,send){
  const stale=()=>send(409,{error:'名单已被其他人更新，请按最新名单重新选择。',event});
  if(input?.version!==event.rosterVersion)return stale();
  let next;
  try{next=rules.propose(event,input.edit);}
  catch(e){return send(400,{error:e.message});}
  if(!await passwordOK(input.password))return send(403,{error:'密码不正确或正在处理，请重试'});
  // Another admin may have committed during the asynchronous password check.
  if(input.version!==event.rosterVersion)return stale();
  next.rosterAt=Date.now();
  addRoster.run(next.rosterVersion,JSON.stringify(next));
  event=next;
  for(const board of Object.values(boards))board.rosterChanged();
  return send(200,{event});
}
const pending=join(data,'clearing');
const checkpoint=()=>[boards.match.state().seq,boards.practice.state().seq].join('-');
function clearAll(){
  // Both boards are owned by this single process. If interrupted, finish before accepting new requests.
  writeFileSync(pending,'reset',{flush:true});
  boards.match.reset();boards.practice.reset();
  unlinkSync(pending);
}
if(existsSync(pending))clearAll();
function csv(s){
  const lines=[['队伍','名次','总得分','混双 A','混双 B','男双','已完赛','还剩','胜','负','净胜分']];
  for(const r of model.totals(s.scores).rows) lines.push([r.team,r.rank,r.points,...r.split,r.played,r.left,r.won,r.lost,r.diff]);
  lines.push([],['项目','队伍一','组合一','得分一','得分二','队伍二','组合二','状态','更新时间（北京时间）','签名']);
  for(const m of model.games){
    const group=event.groups[m.g], x=s.scores[m.id]||empty;
    lines.push([group.name,m.a,group.pairs[m.a],x.a,x.b,m.b,group.pairs[m.b],
      {done:'已完赛',empty:'未开始'}[x.status],x.at?new Date(x.at+28800000).toISOString().slice(0,19).replace('T',' '):'',x.author]);
  }
  return '\uFEFF'+lines.map(row=>row.map(x=>'"'+(typeof x==='string'&&/^[=+@-]/.test(x)?"'":"")+String(x??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  function send(code,body,type='application/json; charset=utf-8') {
    let buf=Buffer.from(typeof body==='string'?body:JSON.stringify(body));
    res.setHeader('Content-Type',type);
    if(buf.length>900 && /\bbr\b/.test(req.headers['accept-encoding']||'')){
      buf=brotliCompressSync(buf,{params:{[constants.BROTLI_PARAM_QUALITY]:5}});res.setHeader('Content-Encoding','br');
    }else if(buf.length>900 && /\bgzip\b/.test(req.headers['accept-encoding']||'')){
      buf=gzipSync(buf,{level:5}); res.setHeader('Content-Encoding','gzip');
    }
    res.writeHead(code,{'Content-Length':buf.length});
    res.end(buf);
  }
  try{
    const url=new URL(req.url,'http://localhost');
    const [,token,path,extra]=url.pathname.split('/');
    const role=roles.get(token);
    if(!role || extra!==undefined) return send(404,'Not found','text/plain');
    const board=boards[role==='practice'?'practice':'match'];
    if(req.method==='GET'||req.method==='HEAD'){
      if(path===undefined){res.writeHead(302,{Location:'/'+token+'/'});return res.end();}
      if(!path){
        const nonce=randomBytes(16).toString('base64');
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
        const boot={event,role,state:board.state(),view:role==='edit'?links.view:null};
        return send(200,template.replaceAll('__NONCE__',nonce).replace('/*BOOT*/',()=>JSON.stringify(boot).replaceAll('<','\\u003c')),'text/html; charset=utf-8');
      }
      const cid=url.searchParams.get('cid');
      const viewer=cid&&/^[0-9a-f]{32}$/.test(cid)?cid:null;
      if(path==='state') {
        if(url.searchParams.has('manual')&&(!viewer||!board.allowManual(viewer))){
          res.setHeader('Retry-After','1');
          return send(429,{error:'刚刚同步过，请稍后再试'});
        }
        const s=board.state();
        const reply=url.searchParams.get('since')===String(s.seq)?{seq:s.seq}:s;
        return send(200,url.searchParams.has('rv')&&url.searchParams.get('rv')!==String(event.rosterVersion)?{...reply,event}:reply);
      }
      if(path==='roster')return send(200,event);
      if(path==='health') return send(200,board.health());
      if(path==='reset-info'&&role!=='view')return send(200,{checkpoint:checkpoint()});
      if(path==='history') return send(200,board.history(url.searchParams.get('id')||''));
      if(path==='events') {
        if(!board.stream(res,url.searchParams.get('rv'),viewer)) send(503,{error:'请稍后重试'});
        return;
      }
      if(path==='scores.csv'||path==='scores.json'){
        res.setHeader('Content-Disposition','attachment; filename="badminton-'+event.date+'-'+(role==='practice'?'practice-':'')+path+'"');
        return path.endsWith('csv')?send(200,csv(board.state()),'text/csv; charset=utf-8'):send(200,board.export());
      }
    }
    if(req.method==='POST' && (path==='score'||path==='reset'||path==='roster')){
      if(role==='view'||req.headers['x-cup']!=='1'||(req.headers.origin && req.headers.origin!==site)) return send(403,{error:'无记分权限'});
      if(path==='roster'&&role!=='edit')return send(403,{error:'请从正式记分入口调整名单'});
      if(!req.headers['content-type']?.startsWith('application/json')) return send(415,{error:'请使用 JSON'});
      let raw='';req.setEncoding('utf8');
      for await(const chunk of req){raw+=chunk;if(raw.length>2048)return send(413,{error:'请求过长'});}
      let input;
      try{input=JSON.parse(raw);}catch{return send(400,{error:'数据格式有误'});}
      if(path==='roster')return await saveRoster(input,send);
      if(path==='reset'){
        if(!await passwordOK(input?.password))return send(403,{error:'密码不正确或正在处理，请重试'});
        if(input.checkpoint!==checkpoint())return send(409,{error:'刚刚出现新记录。请返回核对，再重新打开清空窗口。'});
        try{clearAll();}catch(e){
          if(existsSync(pending))setImmediate(()=>process.exit(1));
          throw e;
        }
        return send(200,{state:board.state()});
      }
      const [code,error,version]=board.apply(input);
      const s=board.state();
      return send(code,code===200?{version,seq:s.seq,change:s.recent[0]}:{error,state:s});
    }
    send(404,'Not found','text/plain');
  }catch(e){console.error('request failed',e.code||e.name);if(!res.headersSent)send(500,{error:'服务暂时异常，请保留比分并重试'});else res.destroy();}
});
server.requestTimeout=15000;
server.headersTimeout=12000;
server.keepAliveTimeout=65000;
server.listen(port,'127.0.0.1',()=>console.log('Cup ready on loopback',port));
