import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readExperiment,compareFailure} from '../dist/routing.js';
import {simulateRip} from '../dist/rip.js';
import {simulateOspf} from '../dist/ospf.js';

const nodes=['A','B','C','D'].map((id,i)=>({id,x:50+i*80,y:120}));
const links=['AB','BC','AC','CD'].map(([a,b])=>({a,b,cost:1,up:true}));
const experiment={version:1,source:'C',target:'B',poison:false,planned:'B-C'};
const decode=changes=>readExperiment(JSON.stringify({nodes,links,experiment:{...experiment,...changes}}));

test('import legacy topology and versioned experiment',()=>{
  const legacy=readExperiment(JSON.stringify({nodes,links}));
  assert.deepEqual([legacy.source,legacy.target,legacy.poison,legacy.planned],['A','D',true,'']);
  const loaded=decode();
  assert.deepEqual([loaded.source,loaded.target,loaded.poison,loaded.planned],['C','B',false,'B-C']);
  assert.deepEqual(loaded.top,legacy.top);
});

test('invalid snapshot metadata cannot select missing endpoints or broken links',()=>{
  for(const bad of [{source:'H'},{target:null},{version:2},{planned:'A-D'},{poison:1}])assert.throws(()=>decode(bad));
  assert.throws(()=>readExperiment(JSON.stringify({nodes,links:links.map(l=>({...l,up:false})),experiment})));
});
for(const [proto,simulate] of [['rip',simulateRip],['ospf',simulateOspf]]){
  test(proto+' predictions distinguish detour, partition and unaffected path',()=>{
    const {top}=decode();
    const compare=failureLinkId=>compareFailure(top,simulate(top,{failureLinkId}),'A','D',proto);
    assert.deepEqual(compare('A-C'),{answer:'detour',before:'A → C → D',after:'A → B → C → D'});
    assert.equal(compare('C-D').answer,'lost');
    assert.equal(compare('A-B').answer,'same');
    assert.equal(compare('missing'),null);
  });
}
