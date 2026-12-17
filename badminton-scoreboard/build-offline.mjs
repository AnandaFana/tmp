import {readFileSync,writeFileSync} from 'node:fs';
import {seedEvent} from './event-source.mjs';
const load=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const seed=seedEvent(process.env.DATA||'data');
const out=load('offline.template.html').replace('/*STYLE*/',()=>load('style.css'))
  .replace('/*MODEL*/',()=>load('model.js')+'\n'+load('roster.js'))
  .replace('/*EVENT*/',()=>JSON.stringify(seed).replaceAll('<','\\u003c'));
writeFileSync(new URL('offline.html',import.meta.url),out);
