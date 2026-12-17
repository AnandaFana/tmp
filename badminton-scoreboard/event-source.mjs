import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import rosterRules from './roster.js';
import tournament from './model.js';

// Keep the tracked demo unchanged. Each deployment can seed its own data directory.
export function seedEvent(dir){
  const path=join(dir,'event.json');
  const raw=JSON.parse(readFileSync(existsSync(path)?path:new URL('event.json',import.meta.url),'utf8'));
  const {title,date,teams}=raw;
  if(typeof title!=='string'||!title.trim()||title.length>80)throw Error('请填写比赛标题。');
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
     !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw Error('比赛日期格式应为 YYYY-MM-DD。');
  if(teams!=='ABCDEF'||raw.groups?.length!==3)throw Error('需要 A 至 F 六队及三个项目。');
  const groups=['混双 A','混双 B','男双'].map((name,i)=>{
    const g=raw.groups[i];
    if(g.name!==name||typeof g.order!=='string')throw Error('请按示例保留项目名和项目顺序。');
    const pairs=Object.fromEntries([...teams].map(t=>[t,g.pairs[t]]));
    return {name,order:g.order,pairs};
  });
  const event={title,date,teams,groups,rosterVersion:1};
  rosterRules().validate(event);
  tournament(event);
  return event;
}
