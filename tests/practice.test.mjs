import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rounds,parseNetwork} from '../dist/practice.js';
test('timeout and recovery use different windows',()=>{
  assert.equal(rounds(8,true)[8].cwnd,1);
  assert.equal(rounds(8,false)[8].cwnd,6);
});
test('reject foreign nodes and duplicate links',()=>{
  const nodes=[{id:'A',x:20,y:30},{id:'B',x:40,y:30}],edge={a:'A',b:'B',cost:1,up:true};
  const decode=links=>parseNetwork(JSON.stringify({nodes,links}));
  assert.equal(decode([edge]).links[0].id,'A-B');
  assert.throws(()=>decode([edge,edge]));
  assert.throws(()=>decode([{...edge,b:'C'}]));
});
