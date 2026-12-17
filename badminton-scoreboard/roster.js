// Slot order is fixed: mixed A (M,F), mixed B (M,F), men's doubles (M,M).
// A single source of names drives the team list and all five games in a category.
function rosterRules(){
  const sexes=['男','女','男','女','男','男'];
  const members=(cup,t)=>cup.groups.flatMap(g=>g.pairs[t].split(' / '));
  function nameOf(raw){
    if(typeof raw!=='string')throw Error('请填写新队员昵称');
    const name=raw.normalize('NFC').trim().replace(/ +/g,' ');
    if(!name.replace(/[\s\p{Cf}\uFE0E\uFE0F]/gu,''))throw Error('请填写新队员昵称');
    if([...name].length>24)throw Error('昵称最多 24 个字符');
    if(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069\u200b\u2028\u2029<>/／\\]/u.test(name))throw Error('昵称不能包含斜杠、尖括号或控制字符');
    return name;
  }
  function validate(cup){
    if(cup.teams!=='ABCDEF'||cup.groups.length!==3)throw Error('需要六队、三个项目');
    const seen=new Map();
    for(const t of cup.teams){
      if(cup.groups.some(g=>typeof g.pairs[t]!=='string'||g.pairs[t].split(' / ').length!==2))
        throw Error(t+' 队每个项目都要有两人');
      for(const raw of members(cup,t)){
        const name=nameOf(raw);
        const k=name.normalize('NFKC').replace(/[\s\p{Cf}\uFE0E\uFE0F]/gu,'').toLowerCase();
        if(seen.has(k))throw Error('「'+name+'」已在 '+seen.get(k)+' 队。重名请加区分备注。');
        seen.set(k,t);
      }
    }
    return true;
  }
  function propose(cup,edit){
    if(!edit||typeof edit.team!=='string'||!/^[A-F]$/.test(edit.team))throw Error('请先选择队伍');
    const {team,from,target,kind,sex}=edit;
    if(![from,target].every(i=>Number.isInteger(i)&&i>=0&&i<6))throw Error('请选择本队的两个位置');
    if(kind!=='replace'&&kind!=='swap')throw Error('请选择调整方式');
    if(sexes[from]!==sexes[target]||sex!==sexes[from])throw Error('男、女位置须对应，混双一男一女，男双两男');
    const slots=members(cup,team);
    if(slots[from]!==edit.previous||slots[target]!==edit.occupant)throw Error('原队员或出场位置有变化，请重新选择');
    if(kind==='replace'){
      if(from!==target)throw Error('换人时请选择对应的原队员。调整搭档请用队内换位。');
      const name=nameOf(edit.name);
      if(name===slots[from])throw Error('新旧昵称相同，无需更改');
      slots[from]=name;
    }else{
      if(target===from||Math.floor(from/2)===Math.floor(target/2))throw Error('请选另一个项目中的同类位置');
      [slots[from],slots[target]]=[slots[target],slots[from]];
    }
    const groups=cup.groups.map((g,i)=>({...g,pairs:{...g.pairs,[team]:slots.slice(i*2,i*2+2).join(' / ')}}));
    const next={...cup,groups,rosterVersion:cup.rosterVersion+1};
    validate(next);
    return next;
  }
  return {members,sexes,validate,propose};
}
if(typeof module!=='undefined')module.exports=rosterRules;
