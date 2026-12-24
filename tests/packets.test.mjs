import test from 'node:test';
import assert from 'node:assert/strict';
import { simulatePackets } from '../dist/packets.js';

test('IPv4 addresses are end-to-end; Ethernet addresses change each hop; TTL decrements only in transit',()=>{
  const run=simulatePackets(); const frames=run.events.filter(e=>e.kind==='frame' && e.ip.icmp.type===8);
  assert.deepEqual(frames.map(e=>[e.from,e.to[0],e.lan,e.ip.ttl]),[['H1','R1','A',64],['R1','R2','B',63],['R2','H2','C',62]]);
  assert(frames.every(e=>e.ip.src==='192.0.2.10' && e.ip.dst==='203.0.113.20' && e.ethernet.type==='0x0800'));
  assert.equal(new Set(frames.map(f=>f.ethernet.dst)).size,3);
  assert.deepEqual(run.events.filter(e=>e.kind==='frame'&&e.ip.icmp.type===0).map(e=>e.ip.ttl),[64,63,62]);
  assert.equal(run.outcome,'delivered');
});

test('cold ARP broadcasts resolve only directly reachable next-hop IP, do not carry IPv4, and replies are unicast',()=>{
  const run=simulatePackets(), requests=run.events.filter(e=>e.arp?.operation===1), replies=run.events.filter(e=>e.arp?.operation===2);
  assert.deepEqual(requests.map(e=>e.arp.tpa),['192.0.2.1','198.51.100.2','203.0.113.20']);
  assert(requests.every(e=>e.ethernet.dst==='ff:ff:ff:ff:ff:ff' && e.ethernet.type==='0x0806' && !e.ip));
  assert.equal(replies.length,3); assert(replies.every(e=>e.to.length===1 && e.ethernet.dst!=='ff:ff:ff:ff:ff:ff'));
  assert.equal(run.events[0].cache.length,0); assert.equal(run.events.at(-1).cache.length,6);
});

test('same subnet: all local peers hear ARP, only B responds and A never sends via R1',()=>{
  const {events}=simulatePackets('local',{ttl:1});
  const broadcast=events.find(e=>e.arp?.operation===1), reply=events.find(e=>e.arp?.operation===2);
  assert.deepEqual(broadcast.to,['R1','H2']); assert.equal(broadcast.arp.tpa,'192.0.2.20'); assert.equal(reply.from,'H2');
  assert.deepEqual(events.filter(e=>e.kind==='frame').map(e=>[e.from,e.to[0],e.ip.ttl]),[['H1','H2',1],['H2','H1',64]]);
  assert(!events.some(e=>e.kind==='drop'||e.kind==='forward'));
});

test('second router emits its own ICMP time exceeded packet with a fresh TTL and a quote',()=>{
  const {events,outcome}=simulatePackets('ttl');
  assert.equal(outcome,'ttl-exceeded'); const drop=events.find(e=>e.kind==='drop');
  assert.equal(drop.from,'R2'); assert.equal(drop.ip.ttl,1);
  assert.deepEqual(events.filter(e=>e.kind==='frame'&&e.ip.icmp.type===8).map(e=>e.ip.ttl),[2,1]);
  const errors=events.filter(e=>e.kind==='frame'&&e.ip.icmp.type===11);
  assert.deepEqual(errors.map(e=>[e.from,e.to[0],e.ip.ttl]),[['R2','R1',64],['R1','H1',63]]);
  assert(errors.every(e=>e.ip.src==='198.51.100.2'&&e.ip.dst==='192.0.2.10'&&e.ip.icmp.code===0&&e.ip.icmp.quoted.dst==='203.0.113.20'));
  assert(!events.some(e=>e.ip?.icmp.type===0));
});

test('warm ARP skips only ARP exchanges, not the IP forwarding hops',()=>{
  const cold=simulatePackets(), warm=simulatePackets('cross',{warmCache:true});
  assert(!warm.events.some(e=>e.kind==='arp')); assert(warm.events[0].cache.length>0);
  assert.deepEqual(warm.events.filter(e=>e.kind==='frame').map(e=>e.ip),cold.events.filter(e=>e.kind==='frame').map(e=>e.ip));
});

test('TTL boundary, determinism, and option validation',()=>{
  assert.equal(simulatePackets('cross',{ttl:1}).events.find(e=>e.kind==='drop').from,'R1');
  assert.equal(simulatePackets('cross',{ttl:3}).outcome,'delivered');
  assert.deepEqual(simulatePackets('ttl'),simulatePackets('ttl'));
  for(const ttl of [0,256,NaN,1.5])assert.throws(()=>simulatePackets('cross',{ttl}),RangeError);
  assert.throws(()=>simulatePackets('missing'),RangeError);
});
