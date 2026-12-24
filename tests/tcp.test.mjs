import {test} from 'node:test'
import assert from 'node:assert/strict'
import {simulateTcp,mountTcp} from '../dist/tcp.js'
const run=(scenario,extra={})=>simulateTcp({scenario,...extra})
const last=r=>r.frames.at(-1)
test('TCP: deterministic independent snapshots, cleanup entry exported',()=>{
  assert.equal(typeof mountTcp,'function')
  const a=run('loss'),b=run('loss');assert.deepEqual(a,b)
  const sent=a.frames.find(f=>f.kind==='send')
  assert.equal(sent.packets[0].status,'flight')
  assert.equal(last(a).packets[0].status,'delivered')
  assert.equal(a.frames[0].packets.length,0)
})
test('序号按字节；正常场景连续发满窗口后首个 ACK 才到达',()=>{
  const x=run('normal',{mss:500,windowSize:3,segments:8})
  const f=x.frames.filter(f=>f.kind==='send').slice(0,3)
  assert.deepEqual(f.map(z=>z.packets.at(-1).seq),[1001,1501,2001])
  assert.deepEqual(f.map(z=>z.time),[0,0,0])
  assert.equal(f[2].nxt-f[2].una,1500)
  assert.equal(x.frames.find(z=>z.kind==='advance').una,1501)
  assert.equal(last(x).rcv,5001);assert.equal(last(x).counts.retransmits,0)
})
test('RTO 恢复只重传最老未确认段，累计 ACK 释放缓存',()=>{
  const r=run('loss'),ex=r.frames.find(x=>x.kind==='timeout')
  assert.ok(r.frames.some(x=>x.buffered.length>=2))
  assert.equal(ex.rto,12)
  const resend=r.frames.find(f=>f.kind==='retransmit')
  assert.equal(resend.packets.at(-1).seq,resend.una);assert.equal(resend.packets.at(-1).number,2)
  assert.equal(last(r).counts.retransmits,1);assert.equal(last(r).counts.timeouts,1)
  assert.ok(r.frames.some((f,i)=>i>0&&f.kind==='advance'&&f.una-r.frames[i-1].una>r.config.mss))
})
test('中途 ACK 丢失可以被后续覆盖；单段窗口不能依赖下一个 ACK',()=>{
  const normalWin=last(run('ack-loss')),stopWait=last(run('ack-loss',{windowSize:1}))
  assert.equal(normalWin.counts.droppedAcks,1);assert.equal(normalWin.counts.retransmits,0)
  assert.equal(stopWait.counts.timeouts,1);assert.equal(stopWait.counts.retransmits,1)
})
test('末尾 ACK 丢失时接收方已收齐，重传重复数据不会造成二次交付',()=>{
  const r=run('last-ack'),d=r.frames.find(x=>x.kind==='drop-ack'),dup=r.frames.find(x=>x.kind==='duplicate-data')
  assert.equal(d.rcv,r.config.end);assert.ok(d.una<d.rcv);assert.equal(dup.rcv,r.config.end)
  assert.equal(last(r).counts.timeouts,1);assert.equal(last(r).counts.droppedAcks,1)
})
test('只有三个重复 ACK 才触发快速重传，窗口过小走超时',()=>{
  const r=run('fast'),i=r.frames.findIndex(f=>f.kind==='fast')
  assert.equal(r.frames[i-1].dups,3);assert.equal(last(r).counts.fastRetransmits,1);assert.equal(last(r).counts.timeouts,0)
  const q=run('fast',{windowSize:2});assert.equal(last(q).counts.fastRetransmits,0);assert.equal(last(q).counts.timeouts,1)
})
test('全部组合的滑窗边界、累计确认、乱序缓存和终止不变式',()=>{
  for(const scenario of ['normal','loss','ack-loss','last-ack','fast'])
  for(const windowSize of [1,2,3,4,8])for(const segments of [3,8,18])for(const mss of [100,1460]){
    const {frames,config:g}=run(scenario,{segments,windowSize,mss})
    let prevTime=0,prevUna=g.base,prevRcv=g.base,prevNxt=g.base
    for(const f of frames){
      assert.ok(f.time>=prevTime&&f.una>=prevUna&&f.rcv>=prevRcv&&f.nxt>=prevNxt)
      assert.ok(f.una<=f.rcv&&f.rcv<=f.nxt&&f.nxt<=g.end)
      assert.ok(f.nxt-f.una<=g.win)
      assert.equal((f.una-g.base)%g.mss,0)
      assert.ok(f.buffered.every(seq=>seq>f.rcv&&seq<f.rcv+g.win))
      prevTime=f.time;prevUna=f.una;prevRcv=f.rcv;prevNxt=f.nxt
    }
    const end=frames.at(-1)
    assert.equal(end.kind,'done');assert.equal(end.una,g.end);assert.equal(end.rcv,g.end)
    assert.equal(end.deadline,null);assert.deepEqual(end.buffered,[])
  }
})
