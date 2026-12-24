import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateRip} from '../dist/rip.js';

const build = (nodes, edges) => ({
  nodes: nodes.map((id,i) => ({id,x:i*50,y:0})),
  links: edges.map(([a,b,cost=1,up=true],i) => ({id:'e'+i,a,b,cost,up}))
});
const get = (frame,r,d) => frame.table.find(x => x.router === r && x.destination === d);

test('distance vectors reveal at most one additional hop per exchange, never weighted cost', () => {
  const topo=build(['A','B','C','D'],[['A','B',17],['B','C',22],['C','D',33]]);
  const f=simulateRip(topo);
  assert.equal(get(f[0],'A','A').cost,0);
  assert.equal(get(f[0],'A','B').cost,1);
  assert.equal(get(f[0],'A','C').cost,16);
  assert.equal(get(f[1],'A','C').cost,2);
  assert.equal(get(f[1],'A','D').cost,16);
  assert.equal(get(f[2],'A','D').cost,3);
  assert.equal(get(f.at(-1),'A','D').nextHop,'B');
  assert.equal(f.at(-1).phase,'converged');
  assert.deepEqual(f.filter(i=>i.done),[f.at(-1)]);
});

test('15 hops remain reachable, 16 is infinity, and link weights do not change RIP', () => {
  const f=simulateRip(build(['A','B','C'],[['A','C',100],['A','B',1],['B','C',1]])).at(-1);
  assert.deepEqual([get(f,'A','C').cost,get(f,'A','C').nextHop],[1,'C']);
  const ids=Array.from({length:18},(_,i)=>'R'+i);
  const last=simulateRip(build(ids,ids.slice(1).map((id,i)=>[ids[i],id]))).at(-1);
  assert.equal(get(last,'R0','R15').cost,15);
  assert.equal(get(last,'R0','R16').cost,16);
  assert.equal(get(last,'R0','R17').cost,16);
  assert.equal(get(last,'R0','R16').nextHop,'—');
});

test('failure is local first; poison reverse avoids the two-router count to infinity', () => {
  const topo=build(['A','B','C'],[['A','B'],['B','C']]);
  const defended=simulateRip(topo,{failureLinkId:'e1',poisonReverse:true});
  const broken=defended.find(f=>f.phase==='failure');
  assert.equal(get(broken,'B','C').cost,16);
  assert.equal(get(broken,'A','C').cost,2);
  assert.deepEqual(broken.linkStates,{e0:true,e1:false});
  assert.equal(defended[0].linkStates.e1,true);
  assert.equal(topo.links[1].up,true);
  const exposed=simulateRip(topo,{failureLinkId:'e1',poisonReverse:false});
  const after=exposed.slice(exposed.findIndex(f=>f.phase==='failure')+1);
  assert.ok(after.some(f=>get(f,'B','C').cost===3));
  assert.ok(after.some(f=>get(f,'A','C').cost===4));
  assert.equal(after.at(-1).phase,'converged');
  assert.equal(get(after.at(-1),'A','C').cost,16);
  assert.ok(exposed.length>defended.length);
  assert.ok(!defended.slice(defended.indexOf(broken)+1).some(f=>get(f,'B','C').cost<16));
});

test('failure changes next hop to a valid longer detour', () => {
  const topo=build(['A','B','C','D'],[['A','D'],['A','B'],['B','C'],['C','D']]);
  const f=simulateRip(topo,{failureLinkId:'e0'});
  assert.equal(get(f[0],'A','D').cost,1);
  assert.equal(get(f.at(-1),'A','D').cost,3);
  assert.equal(get(f.at(-1),'A','D').nextHop,'B');
  assert.equal(f.at(-1).linkStates.e0,false);
});

test('explicit failure round can be early or delayed, without replaying idle rounds', () => {
  const topo=build(['A','B','C'],[['A','B'],['B','C']]);
  const early=simulateRip(topo,{failureLinkId:'e0',failureRound:1});
  assert.equal(early[1].phase,'failure');
  for (const t of [2,3,50,100000]) {
    const f=simulateRip(topo,{failureLinkId:'e0',failureRound:t});
    assert.equal(f.find(x=>x.phase==='failure').round,t);
    assert.ok(f.length<15);
    assert.equal(f.at(-1).phase,'converged');
  }
});

test('parallel links, initially down links, disconnected vertices and empty topology', () => {
  const topo=build(['A','B','C','D'],[['A','B'],['A','B'],['B','C',1,false]]);
  const f=simulateRip(topo,{failureLinkId:'e0'}).at(-1);
  assert.equal(get(f,'A','B').cost,1);
  assert.equal(get(f,'A','C').cost,16);
  assert.equal(get(f,'D','D').cost,0);
  assert.equal(f.linkStates.e1,true);
  assert.equal(f.linkStates.e2,false);
  const empty=simulateRip(build([],[]));
  assert.deepEqual(empty.at(-1).table,[]);
  assert.equal(empty.at(-1).done,true);
});

test('immutable snapshots, deterministic tie breaks, unique ordered ticks and validated inputs', () => {
  const topo=build(['D','B','C','A'],[['A','C'],['C','D'],['A','B'],['B','D']]);
  const untouched=structuredClone(topo);
  const frames=simulateRip(topo);
  assert.deepEqual(frames,simulateRip({nodes:[...topo.nodes].reverse(),links:[...topo.links].reverse()}));
  assert.deepEqual(topo,untouched);
  assert.equal(get(frames.at(-1),'A','D').nextHop,'B');
  for (const [i,f] of frames.entries()) {
    assert.equal(f.table.length,16);
    assert.equal(f.time,i);
    assert.ok(f.table.every(r=>r.cost>=0&&r.cost<=16));
  }
  assert.notEqual(frames[0].table[0],frames[1].table[0]);
  assert.throws(()=>simulateRip(build(['A','A'],[])),TypeError);
  assert.throws(()=>simulateRip(build(['A'],[['A','Z']])),TypeError);
});

test('final table equals independent BFS oracle after link failure on all four-vertex graphs', () => {
  const ids=['A','B','C','D'];
  const pairs=ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]));
  for(let mask=0;mask<64;mask++) {
    const topo=build(ids,pairs.filter((_,i)=>(mask>>i)&1));
    for(const fault of [null,...topo.links.map(l=>l.id)]) for(const poisonReverse of [false,true]) {
      const last=simulateRip(topo,{failureLinkId:fault,poisonReverse}).at(-1);
      assert.equal(last.phase,'converged');
      const active=topo.links.filter(l=>l.id!==fault);
      const ns=r=>active.filter(l=>l.a===r||l.b===r).map(l=>l.a===r?l.b:l.a);
      for(const source of ids) {
        const distances={[source]:0}, queue=[source];
        for(let i=0;i<queue.length;i++) for(const next of ns(queue[i])) if(!(next in distances)) {
          distances[next]=distances[queue[i]]+1; queue.push(next);
        }
        for(const dest of ids) {
          const row=get(last,source,dest);
          assert.equal(row.cost,distances[dest]??16);
          if(row.cost>0&&row.cost<16) {
            assert.ok(ns(source).includes(row.nextHop));
            assert.equal(row.cost,1+get(last,row.nextHop,dest).cost);
          }
        }
      }
    }
  }
});

test('RIP 双向通告来自上一轮，毒性逆转仅对原下一跳生效',()=>{
  const topo=build(['A','B','C'],[['A','B'],['B','C']]);
  const frames=simulateRip(topo);
  assert.deepEqual(frames[0].messages,[]);
  assert.equal(frames[1].messages.length,4);
  const sent=(step,from,to)=>step.messages.find(m=>m.from===from&&m.to===to).vector;
  assert.equal(sent(frames[1],'B','A').C,1);
  assert.equal(sent(frames[1],'A','B').C,16);
  assert.equal(sent(frames[2],'A','B').C,16);
  assert.equal(sent(simulateRip(topo,{poisonReverse:false})[2],'A','B').C,2);
  const broken=simulateRip(topo,{failureLinkId:'e1'});
  const fault=broken.findIndex(f=>f.phase==='failure');
  assert.ok(fault>0);
  assert.ok(broken.slice(fault).every(f=>f.messages.every(m=>m.link!=='e1')));
});
