import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LABS,resolveLab,createNavigator,loadLab } from '../dist/app.js';

test('six Chinese labs, safe hash defaults and direct entry',()=>{
  assert.deepEqual(Object.keys(LABS),['rip','ospf','tcp','packets','subnet','lpm']);
  for(const value of ['','#unknown','#../a','#constructor','#toString','#nl-main']) assert.equal(resolveLab(value),'rip');
  assert.equal(resolveLab('#OSPF'),'ospf');assert.equal(resolveLab('#/tcp'),'tcp');
  assert.equal(resolveLab('#SUBNET'),'subnet');assert.equal(resolveLab('#/lpm'),'lpm');
  for(const info of Object.values(LABS))assert.equal(info.steps.length,3);
});
test('switching, cleanup and stale import isolation',async()=>{
  let release;const pending=new Promise(ok=>{release=ok;});const events=[],host={};
  const nav=createNavigator({host,start:k=>events.push('start:'+k),ready:k=>events.push('ready:'+k),error:()=>assert.fail(),load: async k=>{
    if(k==='rip')await pending;return h=>{assert.equal(h,host);events.push('mount:'+k);return()=>events.push('stop:'+k);};
  }});
  const first=nav.open('#rip');await nav.open('tcp');release();await first;
  await nav.open('tcp');await nav.open('ospf');nav.close();
  assert.deepEqual(events,['start:rip','start:tcp','mount:tcp','ready:tcp','stop:tcp','start:ospf','mount:ospf','ready:ospf','stop:ospf']);
});
test('retry after module load failure',async()=>{
  let attempts=0,retry,ready=0;const nav=createNavigator({host:{},start(){},async load(){if(++attempts===1)throw Error();return()=>{};},error(_k,r){retry=r;},ready(){ready++;}});
  await nav.open('rip');assert.equal(typeof retry,'function');await retry();assert.equal(ready,1);
});
test('entry point references all six routes and styles, no external scripts',async()=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  for(const key of Object.keys(LABS))assert.match(html,new RegExp('data-lab="'+key+'" href="#'+key+'"'));
  for(const css of ['base','routing','tcp','packets','subnet','lpm'])assert.ok(html.includes('href="./'+css+'.css"'));
  assert.match(html,/type="module" src="\.\/app\.js"/);
  assert.doesNotMatch(html,/<(?:script|link)[^>]+(?:src|href)="https?:/i);
});
test('switching from new address labs to existing labs calls each cleanup once',async()=>{
  const visited=[],cleaned=[];
  const nav=createNavigator({
    host:{}, async load(key){return (_host,options)=>{assert.equal(options.protocol,key);visited.push(key);return()=>cleaned.push(key);}},
    start(){},error(_key){assert.fail(_key+' should load');}
  });
  await nav.open('#subnet');await nav.open('#lpm');await nav.open('#packets');await nav.open('#rip');nav.close();
  assert.deepEqual(visited,['subnet','lpm','packets','rip']);
  assert.deepEqual(visited,cleaned);
});
test('all actual route loaders resolve a callable module entry and existing stylesheet',async()=>{
  const expectedMount={rip:'mountRouting',ospf:'mountRouting',tcp:'mountTcp',packets:'mountPackets',subnet:'mountSubnet',lpm:'mountLpm'};
  for(const key of Object.keys(LABS)){
    const mount=await loadLab(key);
    assert.equal(typeof mount,'function',key+' lab must be mountable');
    assert.equal(mount.name,expectedMount[key],key+' lab must load its own experiment');
    const css=['rip','ospf'].includes(key)?'routing':key;
    assert.ok((await readFile(new URL('../dist/'+css+'.css',import.meta.url),'utf8')).length>0);
  }
  await assert.rejects(loadLab('unknown'));
});
