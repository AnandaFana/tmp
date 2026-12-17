// Shared by the page, server, tests and CSV export. Each id has a fixed A-Z score direction.
function tournament(event) {
  const {teams, groups} = event;
  const games = [];
  function key(g,a,b){ return String(g) + [a,b].sort().join(''); }
  for (const [g, group] of groups.entries()) {
    if ([...group.order].sort().join('') !== teams || [...teams].some(t=>!group.pairs[t])) throw Error('Incomplete group');
    // Circle pairings are only a convenient listing order. No start times or courts implied.
    const list = [...group.order];
    for (let r=0;r<teams.length-1;r++) {
      for (let j=0;j<teams.length/2;j++){
        const id=key(g,list[j],list.at(-1-j));
        games.push({id,g,a:id[1],b:id[2]});
      }
      list.splice(1,0,list.pop());
    }
  }
  const index = Object.fromEntries(games.map(x=>[x.id,x]));
  if (Object.keys(index).length !== games.length) throw Error('Duplicate game');
  function totals(scores,g=null){
    const board = Object.fromEntries([...teams].map(t=>[t,{team:t,points:0,split:groups.map(()=>0),played:0,left:(teams.length-1)*(g===null?groups.length:1),won:0,lost:0,diff:0}]));
    let done=0;
    for (const m of games){
      if (g!==null && m.g!==g) continue;
      const s=scores[m.id];
      if (s?.status!=='done') continue;
      done++;
      for (const side of ['a','b']){
        const row=board[m[side]], points=s[side], against=s[side==='a'?'b':'a'];
        row.points+=points;
        row.split[m.g]+=points;
        row.diff+=points-against;
        row.played++; row.left--;
        if (points>against) row.won++;
        if (points<against) row.lost++;
      }
    }
    const rows=Object.values(board).sort((x,y)=>y.points-x.points || x.team.localeCompare(y.team));
    rows.forEach((row,i)=>row.rank=i && rows[i-1].points===row.points ? rows[i-1].rank : i+1);
    return {rows,done};
  }
  return {key,games,index,totals};
}
if (typeof module!=='undefined') module.exports=tournament;
