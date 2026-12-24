import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateOspf} from '../dist/ospf.js';

const graph=(names, edges)=>({nodes:names.map((id,i)=>({id,x:i,y:0})),
  links:edges.map(([a,b,cost=1,id=a+b,up=true])=>({a,b,id,cost,up}))});
const route=(frame,router,destination)=>frame.table.find(r=>r.router===router&&r.destination===destination);
const pair=(f,a,b)=>{const r=route(f,a,b);return [r.cost,r.nextHop]};
const end=frames=>frames.at(-1);
const failureOf=frames=>frames.findIndex(f=>f.title.startsWith('链路中断'));

test('LSA advances by one hop per synchronous flooding step; no global topology shortcut',()=>{
  const f=simulateOspf(graph(['A','B','C','D'],[['A','B'],['B','C'],['C','D']]));
  assert.deepEqual(pair(f[0],'A','A'),[0,'—']);
  assert.deepEqual(pair(f[0],'A','B'),['∞','—']);
  assert.deepEqual(pair(f[1],'A','B'),[1,'B']);
  assert.deepEqual(pair(f[1],'A','C'),['∞','—']);
  assert.deepEqual(pair(f[2],'A','C'),[2,'B']);
  assert.deepEqual(pair(f[2],'A','D'),['∞','—']);
  assert.deepEqual(pair(f[3],'A','D'),[3,'B']);
  for(const step of f) {
    assert.equal(step.table.length,16);
    assert.deepEqual(Object.keys(step.linkStates).sort(),['AB','BC','CD']);
    assert.equal(new Set(step.activeLinks).size,step.activeLinks.length);
  }
  assert.equal(end(f).done,true);
  assert.equal(f.filter(s=>s.done).length,1);
});

test('weighted SPF chooses a cheaper two-hop route, then a more expensive direct fallback',()=>{
  const g=graph(['A','B','C'],[['A','B',3],['B','C',2],['A','C',9]]);
  const raw=structuredClone(g), f=simulateOspf(g,{failureLinkId:'BC'});
  const i=failureOf(f);
  assert.ok(i>0);
  assert.deepEqual(pair(f[i-1],'A','C'),[5,'B']);
  assert.deepEqual(pair(f[i],'A','C'),[5,'B']); // A is not an endpoint.
  assert.deepEqual(pair(f[i],'B','C'),[12,'A']); // B updates its local view first.
  assert.equal(f[i-1].linkStates.BC,true);
  assert.equal(f[i].linkStates.BC,false);
  assert.deepEqual(pair(end(f),'A','C'),[9,'C']);
  assert.deepEqual(pair(end(f),'C','B'),[12,'A']);
  assert.deepEqual(g,raw);
});

test('failure creating disjoint components does not leave phantom paths across the cut',()=>{
  const g=graph(['A','B','C','D','E'],[['A','B'],['B','C'],['C','D'],['D','E']]);
  for(const round of [1,2,3,4,5,6,7,8,25,undefined]) {
    const f=simulateOspf(g,{failureLinkId:'BC',failureRound:round});
    const i=failureOf(f);
    assert.ok(i>=1);
    if(round!=null)assert.equal(f[i].time,round);
    assert.ok(f.every((step,idx)=>idx===0||step.time>f[idx-1].time));
    assert.deepEqual(pair(end(f),'A','E'),['∞','—']);
    assert.deepEqual(pair(end(f),'D','A'),['∞','—']);
    assert.deepEqual(pair(end(f),'C','E'),[2,'D']);
    assert.deepEqual(pair(end(f),'A','B'),[1,'B']);
  }
});

test('deterministic ECMP choice independent of insertion order; disabled links excluded',()=>{
  const g=graph(['A','C','B','D','E'],[['A','C',1],['C','D',1],['A','B',1],['B','D',1],['D','E',1,'DE',false]]);
  const f=simulateOspf(g),reversed={nodes:g.nodes.slice().reverse(),links:g.links.slice().reverse()};
  assert.deepEqual(f,simulateOspf(reversed));
  assert.deepEqual(pair(end(f),'A','D'),[2,'B']);
  assert.deepEqual(pair(end(f),'A','E'),['∞','—']);
  for(const step of f)assert.ok(!step.activeLinks.includes('DE'));
});

test('parallel links have independent LSAs and only the selected ID fails',()=>{
  const g=graph(['A','B'],[['A','B',8,'slow'],['A','B',2,'fast']]);
  const f=simulateOspf(g,{failureLinkId:'fast'});
  assert.deepEqual(pair(f[failureOf(f)-1],'A','B'),[2,'B']);
  assert.deepEqual(pair(end(f),'A','B'),[8,'B']);
  assert.deepEqual(end(f).linkStates,{fast:false,slow:true});
});

test('empty, isolated, invalid inputs are handled without mutating or sharing table snapshots',()=>{
  assert.deepEqual(end(simulateOspf(graph([],[]))).table,[]);
  const solo=simulateOspf(graph(['X'],[]));
  assert.deepEqual(pair(end(solo),'X','X'),[0,'—']);
  const f=simulateOspf(graph(['A','B'],[['A','B']]));
  f[0].table[0].cost=99;f[0].linkStates.AB=false;
  assert.equal(end(f).table[0].cost,0);assert.equal(end(f).linkStates.AB,true);
  assert.throws(()=>simulateOspf(graph(['A','B'],[['A','B',-1]])),/开销/);
  assert.throws(()=>simulateOspf(graph(['A','A'],[])),/路由器/);
  assert.throws(()=>simulateOspf(graph(['A'],[['A','B']])),/链路/);
});

test('all 64 undirected graphs on four routers against an independent Floyd–Warshall oracle, including failures',()=>{
  const names=['R1','R2','R3','R4'], pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
  for(let mask=0;mask<64;mask++){
    const g=graph(names,pairs.flatMap(([a,b],j)=>(mask&(1<<j))?[[names[a],names[b],1+((j*3+mask)%9)]]:[]));
    for(const id of [null,...g.links.map(l=>l.id)]) {
      const d=names.map((_,i)=>names.map((_,j)=>i===j?0:Infinity));
      for(const l of g.links)if(l.id!==id) {
        const a=names.indexOf(l.a),b=names.indexOf(l.b); d[a][b]=d[b][a]=l.cost;
      }
      for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)d[i][j]=Math.min(d[i][j],d[i][k]+d[k][j]);
      const f=end(simulateOspf(g,{failureLinkId:id,failureRound:id?2:undefined}));
      for(let a=0;a<4;a++)for(let b=0;b<4;b++){
        const r=route(f,names[a],names[b]);
        assert.equal(r.cost,isFinite(d[a][b])?d[a][b]:'∞');
        if(a!==b && isFinite(d[a][b])){
          const choices=g.links.filter(l=>l.id!==id&&(l.a===names[a]||l.b===names[a]))
            .map(l=>({hop:l.a===names[a]?l.b:l.a,cost:l.cost}))
            .filter(l=>l.cost+d[names.indexOf(l.hop)][b]===d[a][b]).map(l=>l.hop).sort();
          assert.equal(r.nextHop,choices[0]);
        }
      }
    }
  }
});

test('OSPF preserves LSA origin, skips the incoming interface and floods only surviving links',()=>{
  const topo=graph(['A','B','C','D'],[['A','B'],['B','C'],['C','D']]);
  const frames=simulateOspf(topo,{failureLinkId:'BC'});
  assert.equal(frames[1].installed,6);
  assert.deepEqual(frames[2].messages.filter(m=>m.origin==='A'),
    [{link:'BC',from:'B',to:'C',origin:'A',seq:1}]);
  const fault=frames.findIndex(f=>f.phase==='failure');
  assert.deepEqual(frames[fault].messages,[]);
  assert.deepEqual(frames[fault+1].messages,[
    {link:'AB',from:'B',to:'A',origin:'B',seq:2},
    {link:'CD',from:'C',to:'D',origin:'C',seq:2}
  ]);
  assert.equal(frames.at(-1).phase,'converged');
  assert.deepEqual(frames.at(-1).messages,[]);
});
