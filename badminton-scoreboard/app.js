const $=id=>document.getElementById(id);
const {event:cup,role}=boot, {teams,groups}=cup, {index,games,totals,key}=tournament(cup);
const canEdit=role!=='view', practice=role==='practice';
let state=boot.state, group=0, team='', mode='list', filter='all', active=null, toastTimer;
let stream=null, lastSignal=Date.now(), fresh=false, fetching=false, lastPoll=0;
const prefix='cup:'+location.pathname;
$('cupTitle').textContent=cup.title;
$('eventDate').textContent=cup.date.slice(5).replace('-','.');
$('day').textContent='周'+'日一二三四五六'[new Date(cup.date).getUTCDay()];
document.title=cup.title+' · 羽毛球记分';
function esc(s){return String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');}
function forgetDrafts(){
  try{for(const k of ['author',...games.map(m=>m.id)])localStorage.removeItem(prefix+k);}catch{}
}
if((read('generation')||0)!==state.generation){forgetDrafts();store('generation',state.generation);}
let author=read('author')||'';
function store(k,v){try{localStorage.setItem(prefix+k,JSON.stringify(v));}catch{}}
function read(k){try{return JSON.parse(localStorage.getItem(prefix+k));}catch{return null;}}
function notify(msg){
  const el=$('toast');el.textContent=msg; el.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3400);
}
function time(at){return new Date(at+8*3600000).toISOString().slice(11,19);}
const current=id=>state.scores[id]||{status:'empty',version:0,a:null,b:null};
const done=id=>current(id).status==='done';
// Only reorder the display. Drafts, winner buttons and writes use the game's fixed a/b keys.
function gameView(id,first=team){
  const m=index[id], sides=first===m.b?['b','a']:['a','b'];
  const [left,right]=sides.map(k=>m[k]);
  const label=s=>s.status==='empty'?'未录入':s[sides[0]]+' : '+s[sides[1]];
  const line=(s,empty='已撤销')=>left+' '+(s.status==='empty'?empty:label(s))+' '+right;
  return {left,right,sides,label,line};
}
const scoreValues=a=>({a:a.winner==='a'?21:a.loser,b:a.winner==='b'?21:a.loser});
const teamBadge=t=>'<span class="badge t'+t+'">'+t+'</span>';
const arrow='<svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 4l6 6-6 6"/></svg>';
const grid='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2 2h16v16H2ZM2 10h16M10 2v16"/></svg>';
const list='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" stroke-width="2"><path d="M2 4h2m2 0h12M2 10h2m2 0h12M2 16h2m2 0h12"/></svg>';
const trophy='<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v5c0 11-12 11-12 0zM6 5H2c0 6 3 7 5 7M18 5h4c0 6-3 7-5 7M12 16v5M7 21h10"/></svg>';
function tab(action,val,text,selected,more=''){
  return '<button data-'+action+'="'+val+'" aria-pressed="'+selected+'" '+more+'>'+text+'</button>';
}
function drawBoard(){
  const board=totals(state.scores);
  const {done:n,rows}=board;
  $('progress').innerHTML='<b>'+n+'</b> / 45 场完赛 <i></i> '+(n===45?'全部结束':'还剩 '+(45-n)+' 场');
  $('fill').style.width=n/45*100+'%';
  const tied=rows.some((r,i)=>i&&r.rank===rows[i-1].rank);
  $('board').innerHTML='<div class="sectiontitle"><h2>'+trophy+(n===45?'最终总榜':'团体总榜')+'</h2><button id="rosterOpen" data-roster-open="1">'+(role==='edit'?'查看 / 调整名单':'查看名单')+arrow+'</button></div>'+
    '<div class="rank cols"><span>排名</span><span>队伍</span><span>总分</span><span>混 A</span><span>混 B</span><span>男双</span><span>剩余</span></div>'+
    rows.map(r=>'<button class="rank '+(r.rank===1&&n&&rows[1].rank!==1?'first':'')+'" data-teamjump="'+r.team+'">'+
      '<span class="ordinal">'+(!n?'–':r.rank)+'</span>'+teamBadge(r.team)+'<strong>'+r.points+'</strong>'+
      r.split.map(x=>'<span>'+x+'</span>').join('')+'<span class="left">'+r.left+'<small> 场</small></span></button>').join('')+
      '<p class="note">三项实际得分相加，输球也计分。'+(tied&&n?'同分并列，按队名展示。':'总分相同则并列。')+'</p>';
  const log=state.recent;
  drawRecent();
  $('meta').textContent=(practice?'练习场 · 独立记分':canEdit?'正式赛 · 可记分':'正式赛 · 只读')+'　更新 '+(state.seq-state.generation)+' 次'+(log.length?' · '+time(log[0].at):'');
}
function drawRecent(){
  const log=state.recent.slice(0,6);
  const recent='<h2>最近记录</h2>'+(log.length?log.map(r=>{const m=index[r.id];
    return '<button class="change" data-game="'+m.id+'"><time>'+time(r.at)+'</time><span>'+groups[m.g].name+'</span><b>'+gameView(m.id).line(r)+'</b><span class="sign">'+esc(r.author||'匿名')+'</span>'+arrow+'</button>';
  }).join(''):'<p class="note">提交第一场比分后，这里会显示更新记录。</p>');
  $('recent').innerHTML=recent;$('mobileRecent').innerHTML=recent;
}
function drawGames(){
  const g=groups[group], board=totals(state.scores,group);
  $('mode').innerHTML=tab('mode','list',list+'列表',mode==='list')+tab('mode','grid',grid+'表格',mode==='grid');
  $('groups').innerHTML=groups.map((x,i)=>tab('group',i,x.name+'<small>'+totals(state.scores,i).done+'/15</small>',i===group)).join('');
  $('filters').innerHTML=['',...teams].map(t=>tab('team',t,t?t+'队':'全部',t===team)).join('');
  const order=[...teams].sort(), opponents=order.filter(t=>t!==team);
  const subset=team?opponents.map(t=>index[key(group,team,t)]):games.filter(m=>m.g===group);
  const left=subset.filter(m=>!done(m.id)).length;
  const subhead=team?'<div class="chosen">'+teamBadge(team)+'<strong>'+esc(g.pairs[team])+'</strong><span>还剩 '+left+' 场</span></div>':'';
  if(mode==='grid'){
    const rows=team?[team]:order;
    $('matches').innerHTML=subhead+'<p class="note">'+(team?team+' 队':'横行队伍')+'得分在前，点格子'+(canEdit?'记分':'查看')+'。</p><div class="matrix'+(team?' single':'')+'">'+
    '<span></span>'+opponents.map(t=>teamBadge(t)).join('')+
    rows.map(t=>teamBadge(t)+opponents.map(u=>{
      if(t===u)return '<span class="diagonal">—</span>';
      const id=key(group,t,u), s=current(id), [a,b]=gameView(id,t).sides.map(k=>s[k]);
      return '<button class="'+(done(id)?a>b?'win':'loss':'blank')+'" data-game="'+id+'" data-first="'+t+'" aria-label="'+t+'队 对 '+u+'队 '+(done(id)?a+'比'+b:'未录入')+'">'+
        (done(id)?a+':'+b:canEdit?'＋':'·')+'</button>';
    }).join('')).join('')+'</div>';
  }else{
    const show=subset.filter(m=>filter==='all'||(filter==='done')===done(m.id));
    $('matches').innerHTML=subhead+'<div class="statusTabs">'+
      [['all','全部 '+subset.length],['todo','待录 '+left],['done','已完 '+(subset.length-left)]].map(([v,l])=>tab('filter',v,l,v===filter)).join('')+
      '</div>'+(show.map(({id})=>{
        const s=current(id), played=done(id), view=gameView(id);
        const side=t=>'<span class="side">'+teamBadge(t)+'<span>'+esc(g.pairs[t]).split(' / ').join('<br>')+'</span></span>';
        return '<button class="match" data-game="'+id+'">'+side(view.left)+'<span class="versus '+(played?'played':'')+'">'+
          (played?'<b>'+view.label(s)+'</b><small>已完赛</small>':canEdit?'<b>记分</b>':'<b>VS</b><small>待录</small>')+
          '</span>'+side(view.right)+'</button>';
      }).join('')||'<p class="empty">'+(filter==='done'?'还没有完赛记录':'当前选择的比赛已全部录完')+'</p>');
  }
  $('pairs').innerHTML='<h3>'+g.name+' · 搭档与成绩</h3><div class="pair muted"><span>队伍与搭档</span><span>得分</span><span>胜 / 负</span><span>净胜</span></div>'+
    board.rows.map(r=>'<div class="pair"><span>'+teamBadge(r.team)+esc(g.pairs[r.team])+'</span><b>'+r.points+'</b><span>'+r.won+' / '+r.lost+'</span><span>'+(r.diff>0?'+':'')+r.diff+'</span></div>').join('');
}
function nav(){
  const onBoard=$('fixtures').getBoundingClientRect().top>window.innerHeight*.48;
  $('nav').innerHTML=tab('home','1',trophy+'总榜',onBoard)+groups.map((g,i)=>tab('jump',i,g.name,!onBoard&&i===group)).join('');
}
function draw(){drawBoard();drawGames();nav();}
function jump(){ $('fixtures').scrollIntoView({block:'start'}); nav(); }
function keygen(){
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');
}
// Share one anonymous id between the scoreboard and score entry tabs.
const viewerId=(()=>{
  const key='cup:viewer:'+cup.date;
  try{
    const id=localStorage.getItem(key);
    if(/^[a-f0-9]{32}$/.test(id))return id;
    const fresh=keygen();localStorage.setItem(key,fresh);return fresh;
  }catch{return keygen();}
})();
function setSync(kind,msg){$('sync').className=kind;$('sync').textContent=msg;}
function mark(){
  lastSignal=Date.now();
  fresh=true;setSync('ok',stream?.readyState===1?'实时同步':'已刷新');
}
function update(next){
  mark();
  if(next.event)applyRoster(next.event);
  if(next.seq<=state.seq||!next.scores)return;
  if(next.generation!==state.generation){
    forgetDrafts();store('generation',next.generation);author='';
    if(active){active.busy=false;back();}
    if($('clearBox').open)closeClear();
    filter='all';notify('全部记录已清空，比分已归零');
  }
  state=next;
  draw();
  if(active && active.version!==current(active.id).version){
    if(canEdit && !active.busy) paintEditor();
    if(!canEdit) openEditor(active.id,{push:false,first:active.view.left});
  }
}
function receive(row){
  mark();
  if(!row||row.seq<=state.seq)return;
  if(row.seq!==state.seq+1){poll();return;}
  update({seq:row.seq,generation:state.generation,scores:{...state.scores,[row.id]:row},recent:[row,...state.recent].slice(0,20)});
}
async function api(path,options={},ms=9000){
  const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),ms);
  try{
    const res=await fetch(path,{...options,cache:'no-store',signal:abort.signal});
    const json=await res.json();
    if(!res.ok && !json.error)throw Error('Connection failed');
    return json;
  }finally{clearTimeout(timer);}
}
async function poll(manual=false){
  if(!manual&&fetching)return;
  if(!manual)fetching=true;
  lastPoll=Date.now();
  try{
    const s=await api('state?since='+state.seq+'&rv='+cup.rosterVersion+(manual?'&manual=1&cid='+viewerId:''));
    if(s.error){if(manual)notify(s.error);return;}
    update(s);
    if(manual)notify('已核对最新比分和名单');
  }catch{
    if(manual)notify('同步失败，请检查网络后重试');
    if(Date.now()-lastSignal>12000){fresh=false;setSync('bad','连接异常 · 重试');}
  }finally{if(!manual)fetching=false;}
}
function connect(){
  if(document.hidden)return;
  if(!window.EventSource){poll();return;}
  stream?.close();
  stream=new EventSource('events?since='+state.seq+'&rv='+cup.rosterVersion+'&cid='+viewerId);
  stream.addEventListener('online',e=>{$('online').textContent=e.data;});
  const pulse=e=>{mark();if(Number(e.data)>state.seq)poll();};
  stream.addEventListener('ready',pulse);
  stream.addEventListener('pulse',pulse);
  stream.addEventListener('reset',e=>update(JSON.parse(e.data)));
  stream.addEventListener('roster',e=>{mark();applyRoster(JSON.parse(e.data));});
  stream.onmessage=e=>receive(JSON.parse(e.data));
  stream.onerror=()=>{fresh=false;$('online').textContent='–';setSync('bad','重连中');};
}
setInterval(()=>{
  if(document.hidden)return;
  if(Date.now()-lastSignal>30000){fresh=false;setSync('bad','重连中');connect();lastSignal=Date.now();}
  if((!fresh||stream?.readyState!==1)&&Date.now()-lastPoll>3500)poll();
},2000);
function disconnect(){stream?.close();fresh=false;$('online').textContent='–';}
window.addEventListener('offline',()=>{disconnect();setSync('bad','离线 · 重试');});
window.addEventListener('online',()=>{connect();poll();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)disconnect();else{connect();poll();}});
window.addEventListener('pageshow',e=>{if(e.persisted){connect();poll();}});
window.addEventListener('pagehide',disconnect);
$('refresh').onclick=async()=>{
  const button=$('refresh');
  if(button.disabled)return;
  button.disabled=true;button.setAttribute('aria-busy','true');
  button.querySelector('span').textContent='同步中';
  if(stream?.readyState===2)connect();
  await Promise.all([poll(true),new Promise(resolve=>setTimeout(resolve,1000))]);
  button.disabled=false;button.removeAttribute('aria-busy');
  button.querySelector('span').textContent='手动同步';
};

const modal=$('modal');
function saveDraft(){
  const a=active;
  if(a&&canEdit)store(a.id,{winner:a.winner,loser:a.loser,version:a.version,request:a.request});
}
function openEditor(id,{push=true,ignoreDraft=false,first=team}={}){
  const s=current(id), d=canEdit&&!ignoreDraft?read(id):null;
  const valid=d&&d.version===s.version && (d.winner===null||['a','b'].includes(d.winner)) &&
    (d.loser===null||Number.isInteger(d.loser)&&d.loser>=0&&d.loser<21);
  const view=gameView(id,first);
  active={id,view,version:s.version,winner:valid?d.winner:done(id)?s.a===21?'a':'b':null,
    loser:valid?d.loser:done(id)?Math.min(s.a,s.b):null,request:valid?d.request:keygen(),
    busy:false,confirm:'',error:'',draft:Boolean(valid),history:null};
  if(push) history.pushState({cupGame:id,cupLeft:view.left},'','#'+id);
  paintEditor();
  if(!modal.open)modal.showModal();
  document.body.classList.add('locked');
  modal.scrollTop=0;
  if(s.version>0)api('history?id='+id).then(log=>{
    if(active?.id===id){active.history=log; paintHistory();}
  }).catch(()=>{if(active?.id===id&&$('log'))$('log').textContent='记录暂时无法加载';});
}
function paintHistory(){
  if(!$('log')||!active.history)return;
  const view=active.view;
  $('log').innerHTML='<details><summary>本场记录 · '+active.history.length+' 次</summary>'+active.history.map((x,i)=>
    '<div class="revision"><time>'+new Date(x.at+28800000).toISOString().slice(5,10)+' '+time(x.at)+'</time> <b>'+view.line(x,'撤销')+'</b><span>'+esc(x.author||'匿名')+'</span>'+
    (canEdit&&i&&x.status==='done'?'<button data-restore="'+i+'">用此比分</button>':'')+'</div>').join('')+'</details>';
}
function paintEditor(){
  const a=active,m=index[a.id],g=groups[m.g],s=current(a.id),existing=done(a.id),view=a.view;
  const conflict=a.version!==s.version, complete=a.winner!==null&&a.loser!==null;
  const pair=side=>{
    const t=m[side], selected=a.winner===side, value=selected?21:a.winner?a.loser:null;
    return tab('winner',side,teamBadge(t)+'<strong>'+t+' 队</strong><div class="players">'+esc(g.pairs[t])+'</div><div class="score">'+(value??'–')+'</div>',selected,canEdit?'':'disabled');
  };
  const proposed=scoreValues(a);
  const change=existing && (s.a!==proposed.a||s.b!==proposed.b);
  const confirm=a.confirm;
  const editor='<p class="prompt">1　选择胜方，自动记 21 分</p>';
  const keys=Array.from({length:21},(_,i)=>tab('loser',i,i,a.loser===i)).join('');
  modal.innerHTML='<div class="bar"><button data-back="1" aria-label="返回">‹ 返回</button><h2 id="dialogTitle">'+(practice?'练习 · ':'')+g.name+'</h2><span>'+(existing?'已完赛':'待录入')+'</span></div>'+
    (canEdit?editor:'')+'<div class="duel">'+view.sides.map(pair).join('')+'</div>'+
    (canEdit?'<p class="prompt">2　'+(a.winner?m[a.winner==='a'?'b':'a']+' 队':'另一队')+'得分'+(a.draft?'<span>已恢复本机草稿</span>':'')+'</p><div class="keys">'+keys+'</div>':'')+
    (canEdit?'<label class="signature">签名<input id="author" type="text" maxlength="24" autocomplete="off" enterkeyhint="done" placeholder="选填名字或备注，默认匿名" value="'+esc(author)+'"></label>':'')+
    (a.error?'<div class="warn" role="alert">'+esc(a.error)+'</div>':'')+
    (canEdit?conflict?
      '<div class="warn" role="alert">本场已更新为 '+view.line(s)+'，你的输入未覆盖它。<button data-refreshgame="1">载入最新比分</button></div>':
      confirm?'<div class="verify"><b>'+(confirm==='empty'?'撤销 '+view.line(s)+' ？':'从 '+view.label(s)+' 改为 '+view.label(proposed)+' ？')+'</b><div><button data-cancel="1">取消</button><button data-submit="'+confirm+'">'+(confirm==='empty'?'确认撤销':'确认修改')+'</button></div></div>':
      '<button id="submit" data-save="1" '+(!complete||(existing&&!change)?'disabled':'')+'>'+
      (existing&&!change?'已记录 '+view.label(s):complete?(existing?'修改':'提交')+'　'+view.line(proposed):'请选择胜方和另一队得分')+'</button>'+
      '<div class="subactions">'+(existing?'<button data-remove="1">撤销本场比分</button>':'')+
      '<button data-reset="1">'+(existing?'还原输入':'重选')+'</button></div>':'')+
    (s.at?'<div class="last">最近'+(existing?'记分':'撤销')+'　'+esc(s.author||'匿名')+' · '+time(s.at)+'</div>':'')+'<div id="log"></div>';
  paintHistory();
  if(a.busy){
    if($('author'))$('author').disabled=true;
    modal.querySelectorAll('button').forEach(b=>b.disabled=true);
    const button=$('submit')||modal.querySelector('[data-submit]');
    if(button)button.textContent='正在提交…';
  }
}
function hide(){
  active=null;modal.close();document.body.classList.remove('locked');
}
function back(){
  if(active?.busy)return;
  hide();
  if(history.state?.cupGame)history.back();
}
modal.addEventListener('cancel',e=>{e.preventDefault();back();});
modal.addEventListener('click',e=>{
  if(e.target!==modal)return;
  const r=modal.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)back();
});
window.addEventListener('popstate',()=>{
  if($('rosterBox').open||history.state?.roster)return;
  if(history.state?.cupGame && Object.hasOwn(index,history.state.cupGame))openEditor(history.state.cupGame,{push:false,first:history.state.cupLeft});
  else hide();
});
async function commit(status){
  const a=active;
  if(!a||a.busy||!canEdit||current(a.id).version!==a.version)return;
  if(status==='done' && (a.winner===null||a.loser===null))return;
  const payload={id:a.id,status,version:a.version,generation:state.generation,request:a.request,author,
    ...(status==='empty'?{a:null,b:null}:scoreValues(a))};
  a.busy=true;a.error='';paintEditor();
  try{
    const reply=await api('score',{method:'POST',headers:{'Content-Type':'application/json','X-Cup':'1'},body:JSON.stringify(payload)},13000);
    if(reply.state)update(reply.state);
    if(reply.change)receive(reply.change);
    if(reply.error){a.error=reply.error;a.confirm='';a.request=keygen();return;}
    store(a.id,null);
    const m=index[a.id];
    notify(current(a.id).version!==reply.version?'已保存，之后有人更新了这场':groups[m.g].name+' · '+a.view.line(payload)+'　已同步');
    a.busy=false;
    if(a===active)back();
  }catch{
    a.error='未收到保存确认，请检查网络后重试。';poll();
  }finally{
    a.busy=false;
    if(active===a)paintEditor();
  }
}
modal.addEventListener('input',e=>{
  if(e.target.id==='author'){author=e.target.value;store('author',author);if(active)active.request=keygen();}
});
document.addEventListener('click',e=>{
  const el=e.target.closest('button');
  if(!el||el.disabled)return;
  const d=el.dataset;
  if(active){
    const a=active;
    if(a.busy)return;
    if(d.back)return back();
    if(!canEdit)return;
    if(d.winner||d.loser!==undefined){
      if(d.winner)a.winner=d.winner;else a.loser=Number(d.loser);
      a.confirm='';a.error='';a.draft=false;a.request=keygen();saveDraft();
    }else if(d.restore){
      const old=a.history[Number(d.restore)];
      a.winner=old.a===21?'a':'b';a.loser=Math.min(old.a,old.b);
      a.confirm='';a.error='';a.request=keygen();a.draft=false;saveDraft();modal.scrollTop=0;
    }else if(d.refreshgame||d.reset){
      store(a.id,null);return openEditor(a.id,{push:false,ignoreDraft:true,first:a.view.left});
    }else if(d.cancel){a.confirm='';a.request=keygen();a.error='';}
    else if(d.remove){a.confirm='empty';a.request=keygen();}
    else if(d.save&&!done(a.id))return commit('done');
    else if(d.save)a.confirm='done';
    else if(d.submit)return commit(d.submit);
    else return;
    paintEditor();return;
  }
  if(d.game)return openEditor(d.game,{first:d.first});
  if(d.home){window.scrollTo(0,0);return;}
  if(d.teamjump){team=d.teamjump;mode='list';filter='all';}
  else if(d.jump!==undefined||d.group!==undefined){group=Number(d.jump??d.group);filter='all';}
  else if(d.mode)mode=d.mode;
  else if(d.team!==undefined){team=d.team;filter='all';}
  else if(d.filter)filter=d.filter;
  else return;
  if(d.teamjump||d.team!==undefined)drawRecent();
  drawGames();
  if(d.jump!==undefined||d.teamjump)jump();
  nav();
});
if(practice||!canEdit){
  $('notice').hidden=false;
  $('notice').textContent=practice?'练习场 · 这里的比分不会计入正式比赛':'只读看榜 · 比分自动更新';
  document.title=(practice?'练习场':'只读')+' · '+cup.title;
}
$('entry').textContent=canEdit?'对阵记分':'比赛对阵';
$('tools').innerHTML='<a href="scores.csv" download>导出成绩 CSV</a><a href="scores.json" download>备份记录</a>'+
  (boot.view?'<button id="copy">复制只读链接</button>':'')+
  (canEdit?'<button id="clear">清空全部记录</button>':'');
let checkpoint=null;
function closeClear(){
  $('clearBox').close();$('secret').value='';checkpoint=null;
  document.body.classList.remove('locked');
  if(history.state?.clearCup)history.back();
}
window.addEventListener('popstate',()=>{if($('clearBox').open)closeClear();});
$('clearBox').addEventListener('cancel',e=>{e.preventDefault();closeClear();});
$('closeClear').onclick=closeClear;
if(canEdit)$('clear').onclick=async()=>{
  $('resetMsg').textContent='正在核对当前记录…';$('confirmClear').disabled=true;
  history.pushState({clearCup:true},'','#clear');
  $('clearBox').showModal();document.body.classList.add('locked');
  try{
    const info=await api('reset-info');
    if(!$('clearBox').open)return;
    checkpoint=info.checkpoint;$('resetMsg').textContent='';$('confirmClear').disabled=false;
  }catch{$('resetMsg').textContent='网络异常，请返回后重试';}
};
$('confirmClear').onclick=async()=>{
  if(!checkpoint||!$('secret').value){$('resetMsg').textContent='请填写清空密码';return;}
  $('confirmClear').disabled=true;$('resetMsg').textContent='正在处理…';
  try{
    const reply=await api('reset',{method:'POST',headers:{'Content-Type':'application/json','X-Cup':'1'},
      body:JSON.stringify({password:$('secret').value,checkpoint})},15000);
    if(reply.error){$('resetMsg').textContent=reply.error;$('secret').value='';return;}
    update(reply.state);if($('clearBox').open)closeClear();
  }catch{$('resetMsg').textContent='尚未收到确认，请返回刷新核对';poll();}
  finally{$('confirmClear').disabled=false;}
};
if(boot.view)$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(boot.view);notify('只读链接已复制');}
  catch{window.prompt('长按复制只读链接',boot.view);}
};
let queued=false;
window.addEventListener('scroll',()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;nav();});}},{passive:true});
draw();connect();
if(history.state?.cupGame&&Object.hasOwn(index,history.state.cupGame))openEditor(history.state.cupGame,{push:false,first:history.state.cupLeft});
