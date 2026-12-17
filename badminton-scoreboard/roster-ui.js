// Roster and score revisions are independent. Public scoreboard, practice and scoring
// sessions consume the same roster; only the formal scoring role can submit changes.
const rosterDialog=$('rosterBox'), roster=rosterRules(), manages=role==='edit';
let draftRoster=null, rosterSent='', rosterBusy=false;
function applyRoster(next){
  if(!next||next.rosterVersion<=cup.rosterVersion)return;
  const game=active&&index[active.id];
  const previous=game&&groups[game.g].pairs;
  groups.splice(0,groups.length,...next.groups);
  cup.rosterVersion=next.rosterVersion;cup.rosterAt=next.rosterAt;
  drawGames();
  if(game){
    // Keep even unsaved scores and the currently focused signature field intact.
    for(const side of ['a','b']){
      const t=game[side], name=groups[game.g].pairs[t];
      const el=modal.querySelector('[data-winner="'+side+'"] .players');
      if(el&&name!==previous[t]){
        el.textContent=name;
        el.classList.add('changedPlayer');
        el.setAttribute('title','名单已更新');
      }
    }
  }
  if(rosterDialog.open){
    if(!draftRoster)listRoster();
    else if(!rosterBusy)rosterStale();
  }else if(!active)notify('名单已同步更新');
}
function rosterStale(){
  if(!$('rosterForm'))return;
  $('rosterForm').innerHTML='<p class="rosterError">名单已更新，当前编辑尚未提交。请返回重新选择。</p><button class="rosterAction" data-roster-back>返回最新名单</button>';
}
function rosterTop(title,backLabel){
  return '<div class="bar"><button data-roster-back>‹ '+backLabel+'</button><h2 id="rosterTitle">'+title+'</h2><span>第 '+cup.rosterVersion+' 版</span></div>';
}
function listRoster(){
  draftRoster=null;
  rosterDialog.classList.remove('editing');
  const head='<div class="rosterGrid rosterLabels"><span>队伍</span>'+groups.map(g=>'<span>'+g.name+'</span>').join('')+'</div>';
  const table=[...teams].map(t=>{
    const people=roster.members(cup,t);
    return '<div class="rosterGrid">'+teamBadge(t)+groups.map((g,k)=>'<div>'+[k*2,k*2+1].map(i=>
      manages?'<button data-member="'+t+i+'" aria-label="'+esc(t+'队 '+g.name+' '+people[i])+'">'+esc(people[i])+'</button>':'<span>'+esc(people[i])+'</span>').join('')+'</div>').join('')+'</div>';
  }).join('');
  rosterDialog.innerHTML=rosterTop('参赛名单','返回')+
    (rosterSent?'<p class="rosterGood" role="status">'+esc(rosterSent)+'</p>':'')+
    '<p class="rosterIntro">'+(manages?'<b>点队员姓名，改名或换位</b>':'六队共 36 人 · 名单实时同步')+'</p>'+
    head+table+'<p class="note">'+(manages?'换人和队内换位需要密码。修改后，三个入口的名单会一起更新，已有比分保留。':'每队两组混双、一组男双。调整名单请从正式记分入口进入。')+'</p>';
  rosterSent='';
  rosterDialog.scrollTop=0;
}
function showRoster(push=true){
  if(push)history.pushState({roster:'list'},'','#roster');
  listRoster();
  if(!rosterDialog.open)rosterDialog.showModal();
  document.body.classList.add('locked');
}
function hideRoster(){
  rosterDialog.close();rosterDialog.innerHTML='';draftRoster=null;rosterSent='';
  document.body.classList.remove('locked');
}
function returnRoster(){
  if(rosterBusy)return;
  if(history.state?.roster)history.back();
  else hideRoster();
}
// Some phone browsers overlay the keyboard without resizing the layout viewport.
function fitRosterKeyboard(){
  if(!draftRoster||!rosterDialog.open)return;
  const v=window.visualViewport;
  const inset=v&&v.scale===1?Math.max(0,innerHeight-v.height-v.offsetTop):0;
  rosterDialog.style.setProperty('--keyboard-inset',inset+'px');
  rosterDialog.style.setProperty('--visible-height',(v&&v.scale===1?v.height:innerHeight)+'px');
  const field=document.activeElement;
  if(field?.tagName!=='INPUT'||!rosterDialog.contains(field))return;
  const below=field.getBoundingClientRect().bottom-rosterDialog.getBoundingClientRect().bottom;
  if(below>-10)rosterDialog.scrollTop+=below+10;
}
window.visualViewport?.addEventListener('resize',fitRosterKeyboard);
window.visualViewport?.addEventListener('scroll',fitRosterKeyboard);
rosterDialog.addEventListener('focusin',fitRosterKeyboard);
function editRoster(code,push=true){
  if(!manages||!/^[A-F][0-5]$/.test(code))return;
  const t=code[0],i=Number(code[1]);
  draftRoster={team:t,from:i,version:cup.rosterVersion,people:roster.members(cup,t),names:[]};
  if(push)history.pushState({roster:'edit',code,version:cup.rosterVersion},'','#roster-'+code);
  rosterDialog.classList.add('editing');
  rosterDialog.innerHTML=rosterTop(t+' 队 · 调整名单','名单')+
    '<div id="rosterForm">'+
    '<div class="rosterKinds">'+tab('kind','replace','换人 / 改名',true)+tab('kind','swap','队内换位',false)+'</div>'+
    '<p class="rosterIntro" id="slotPrompt" hidden></p><div id="slotList"></div>'+
    '<div id="newFields"><label><span id="nameLabel"></span><input type="text" id="newName" maxlength="48" placeholder="输入新昵称" autocomplete="off" enterkeyhint="next"></label>'+
    '<label>性别<select id="newSex"><option>男</option><option>女</option></select></label></div>'+
    '<div id="preview" aria-live="polite"></div>'+
    '<div id="publishFields" hidden><input type="password" id="rosterPassword" maxlength="128" autocomplete="off" enterkeyhint="done" placeholder="输入名单管理密码" aria-label="名单管理密码">'+
    '<div class="rosterError" id="rosterFailure" role="alert"></div><button id="publishRoster" class="rosterAction" disabled>确认更新并同步</button></div></div>';
  rosterDialog.scrollTop=0;
  setKind('replace',push);
  fitRosterKeyboard();
}
function selectMember(i,focus=true){
  const d=draftRoster;
  if(i!==d.from){
    d.from=i;
    history.replaceState({...history.state,code:d.team+i},'','#roster-'+d.team+i);
  }
  d.target=i;
  for(const b of rosterDialog.querySelectorAll('[data-slot]'))b.setAttribute('aria-pressed',Number(b.dataset.slot)===i);
  $('nameLabel').textContent='替换「'+d.people[i]+'」';
  $('newName').value=d.names[i]||'';
  $('newSex').value=roster.sexes[i];
  previewRoster();
  // Keep focus in the original tap handler so a mobile browser can open its keyboard.
  if(focus)$('newName').focus();
}
function setKind(kind,focus=true){
  const d=draftRoster, swap=kind==='swap';
  if(d.kind===kind){
    if(!swap)$('newName').focus();
    return;
  }
  d.kind=kind;d.target=null;
  for(const b of rosterDialog.querySelectorAll('[data-kind]'))b.setAttribute('aria-pressed',b.dataset.kind===kind);
  $('newFields').hidden=swap;
  $('slotPrompt').hidden=!swap;
  $('slotPrompt').textContent=swap?'选择与「'+d.people[d.from]+'」换位的队员':'';
  $('slotList').innerHTML=groups.map((g,k)=>{
    const slots=[k*2,k*2+1].map(i=>{
      const allowed=!swap||(roster.sexes[d.from]===roster.sexes[i]&&Math.floor(d.from/2)!==k);
      return tab('slot',i,esc(d.people[i]),false,allowed?'':'disabled');
    }).join('');
    return '<div><span>'+g.name+'</span>'+slots+'</div>';
  }).join('');
  if(swap)previewRoster();
  else selectMember(d.from,focus);
}
function rosterChange(){
  const d=draftRoster;
  return {team:d.team,from:d.from,target:d.target,kind:d.kind,
    previous:d.people[d.from],occupant:d.people[d.target],
    name:d.kind==='replace'?$('newName').value:undefined,
    sex:d.kind==='replace'?$('newSex').value:roster.sexes[d.from]};
}
function previewRoster(){
  const d=draftRoster;
  if(!d||!$('preview'))return;
  if(d.version!==cup.rosterVersion){rosterStale();return;}
  $('publishFields').hidden=true;
  $('rosterPassword').value='';$('publishRoster').disabled=true;
  $('rosterFailure').textContent='';$('preview').innerHTML='';
  if(d.target===null){
    $('preview').innerHTML='<p class="note">可与同队其他项目的同性别队员换位。</p>';
    return;
  }
  if(d.kind==='replace'&&!$('newName').value.length){
    $('preview').innerHTML='<p class="note">点上方其他姓名可切换。每次只提交当前选中的队员。</p>';
    return;
  }
  try{
    const next=roster.propose(cup,rosterChange());
    const changes=groups.map((g,i)=>{
      const old=g.pairs[d.team],now=next.groups[i].pairs[d.team];
      if(old===now)return '';
      const n=games.filter(m=>m.g===i&&(m.a===d.team||m.b===d.team)&&done(m.id)).length;
      return '<div><b>'+d.team+' 队 · '+g.name+'</b>　'+esc(old)+' → <b>'+esc(now)+'</b><br>更新 5 场对阵，保留已录的 '+n+' 场比分。</div>';
    }).join('');
    $('preview').innerHTML='<div class="rosterGood">校验通过 · 请核对变更'+changes+'</div>';
    $('publishFields').hidden=false;
  }catch(e){$('preview').innerHTML='<div class="rosterError">'+esc(e.message)+'</div>';}
}
async function publishRoster(){
  const d=draftRoster;
  if(!d||rosterBusy||!manages||!$('rosterPassword')||!$('rosterPassword').value||$('publishFields').hidden)return;
  if(d.version!==cup.rosterVersion){rosterStale();return;}
  const edit=rosterChange();
  let proposed;
  try{proposed=roster.propose(cup,edit);}catch{previewRoster();return;}
  const body=JSON.stringify({version:d.version,edit,password:$('rosterPassword').value});
  $('rosterPassword').value='';
  rosterBusy=true;
  const enable=Array.from(rosterDialog.querySelectorAll('button:enabled,input:enabled,select:enabled'));
  enable.forEach(el=>el.disabled=true);$('publishRoster').textContent='同步中…';
  let error='';
  try{
    const res=await api('roster',{method:'POST',headers:{'Content-Type':'application/json','X-Cup':'1'},body},15000);
    if(res.event)applyRoster(res.event);
    error=res.error||'';
  }catch{error='未收到确认，请先返回核对名单。';poll();}
  finally{rosterBusy=false;}
  if(d!==draftRoster||!rosterDialog.open)return;
  if(cup.rosterVersion===proposed.rosterVersion&&JSON.stringify(cup.groups)===JSON.stringify(proposed.groups)){
    rosterSent=d.team+' 队名单已更新，已同步到三个入口。';
    history.back();return;
  }
  if(cup.rosterVersion!==d.version){rosterStale();return;}
  enable.forEach(el=>el.disabled=false);
  $('publishRoster').textContent='确认更新并同步';$('publishRoster').disabled=true;
  $('rosterFailure').textContent=error||'更新未确认，请重新打开名单核对。';
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button||button.disabled||rosterBusy)return;
  const d=button.dataset;
  if(d.rosterOpen)showRoster();
  else if(d.rosterBack!==undefined)returnRoster();
  else if(d.member)editRoster(d.member);
  else if(d.kind)setKind(d.kind);
  else if(d.slot!==undefined){
    if(draftRoster.kind==='replace'){
      if(draftRoster.from===Number(d.slot))$('newName').focus();
      else selectMember(Number(d.slot));
      return;
    }
    draftRoster.target=Number(d.slot);
    for(const b of rosterDialog.querySelectorAll('[data-slot]'))b.setAttribute('aria-pressed',b===button);
    previewRoster();
  }else if(button.id==='publishRoster')publishRoster();
});
rosterDialog.addEventListener('input',e=>{
  if(e.target.id==='newName')draftRoster.names[draftRoster.from]=e.target.value;
  if(e.target.id==='newName'||e.target.id==='newSex')previewRoster();
  if(e.target.id==='rosterPassword')$('publishRoster').disabled=!e.target.value;
});
rosterDialog.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.isComposing||e.keyCode===229)return;
  if(e.target.id==='newName'&&!$('publishFields').hidden)$('rosterPassword').focus();
  else if(e.target.id==='rosterPassword')e.target.blur();
});
rosterDialog.addEventListener('cancel',e=>{e.preventDefault();returnRoster();});
window.addEventListener('popstate',()=>{
  const h=history.state;
  if(!h?.roster){if(rosterDialog.open)hideRoster();return;}
  showRoster(false);
  if(h.roster==='edit'&&h.version===cup.rosterVersion)editRoster(h.code,false);
});
if(location.hash.startsWith('#roster')){
  history.replaceState(null,'',location.pathname+location.search);
  showRoster();
}
