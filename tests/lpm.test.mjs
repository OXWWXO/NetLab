import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeRoute,longestPrefixMatch,simulateLpm} from '../dist/lpm.js';
import {parseIPv4,formatIPv4} from '../dist/ipv4.js';

const r=(cidr,metric=0,iface='GE0/0',nextHop='192.0.2.1')=>({cidr,metric,iface,nextHop});
const key=(dst,routes)=>longestPrefixMatch(dst,routes)?.canonical??null;

test('default route /0 normalizes any host bits and matches all IPv4 addresses',()=>{
  const routes=[r('255.255.255.255/0')];
  for(const ip of ['0.0.0.0','255.255.255.255','128.0.0.0','203.0.113.19']){
    const result=simulateLpm(ip,routes);
    assert.equal(result.winner.entry.canonical,'0.0.0.0/0');
    assert.equal(result.winner.masked,0);
    assert.equal(result.winner.entry.mask,0);
    assert.equal(result.winner.entry.hostBits,true);
  }
});

test('host routes /32 exact equality including high unsigned values',()=>{
  const table=[r('255.255.255.255/32'),r('0.0.0.0/0')];
  assert.equal(key('255.255.255.255',table),'255.255.255.255/32');
  assert.equal(key('255.255.255.254',table),'0.0.0.0/0');
  assert.equal(normalizeRoute(table[0]).mask,0xffffffff);
  assert.equal(normalizeRoute(table[0]).network,4294967295);
});

test('longest prefix wins regardless of order or metric, and replay updates incrementally',()=>{
  const t=[r('0.0.0.0/0',1),r('10.0.0.0/8',2),r('10.42.0.0/16',4),r('10.42.7.9/24',12),
      r('10.42.7.13/32',65535,'GE0/5','直连'),r('10.42.99.0/24',0)];
  const copy=structuredClone(t), result=simulateLpm('10.42.7.13',t);
  assert.equal(result.winner.entry.canonical,'10.42.7.13/32');
  assert.equal(result.winner.entry.metric,65535);
  assert.equal(result.winner.entry.iface,'GE0/5');
  assert.equal(result.winner.entry.nextHop,'直连');
  assert.equal(result.frames.length,t.length+2);
  assert.deepEqual(result.frames.map(f=>f.best?.entry.prefix??null),[null,0,8,16,24,32,32,32]);
  assert.deepEqual(result.candidates.map(f=>f.matches),[true,true,true,true,true,false]);
  assert.equal(key('10.42.7.13',t.slice().reverse()),'10.42.7.13/32');
  assert.equal(key('10.42.7.14',t),'10.42.7.0/24');
  assert.equal(key('10.42.9.1',t),'10.42.0.0/16');
  assert.equal(key('10.43.9.1',t),'10.0.0.0/8');
  assert.deepEqual(t,copy);
});

test('non-octet masks and canonical host bit normalization',()=>{
  const t=[r('192.168.19.99/21'),r('192.168.19.65/27')];
  assert.equal(normalizeRoute(t[0]).canonical,'192.168.16.0/21');
  assert.equal(normalizeRoute(t[0]).hostBits,true);
  assert.equal(normalizeRoute(t[1]).canonical,'192.168.19.64/27');
  assert.equal(key('192.168.19.95',t),'192.168.19.64/27');
  assert.equal(key('192.168.19.96',t),'192.168.16.0/21');
  assert.equal(key('192.168.23.255',t),'192.168.16.0/21');
  assert.equal(key('192.168.24.0',t),null);
});

test('empty and no matching tables produce a final null decision',()=>{
  for(const table of [[],[r('10.0.0.0/8')],[r('203.0.113.0/25'),r('198.51.100.0/24')]]) {
    const f=simulateLpm('203.0.113.255',table);
    assert.equal(f.winner,null);
    assert.equal(f.frames.at(-1).kind,'result');
    assert.equal(f.frames.at(-1).best,null);
    assert.equal(f.frames.at(-1).evaluated,table.length);
  }
});

test('invalid routes and duplicate canonical prefixes explicitly rejected',()=>{
  for(const bad of ['1.2.3.4/33','1.2.3.4/-1','256.0.0.0/8','1.2.3.4/1.5','1.2.3.4','1.2.3.4/01','1.2.3.4/24/32']){
    assert.throws(()=>normalizeRoute(r(bad)));
  }
  for(const ip of ['4294967296','10.0.0','10.0.0.256','10.0.0.01']) assert.throws(()=>simulateLpm(ip,[]));
  assert.throws(()=>normalizeRoute(r('1.2.3.4/24',-1)),/度量/);
  assert.throws(()=>normalizeRoute(r('1.2.3.4/24',1.5)),/度量/);
  assert.throws(()=>normalizeRoute(r('1.2.3.4/24',0,'')),/接口/);
  assert.throws(()=>normalizeRoute(r('1.2.3.4/24',0,'GE0/0','example.com')),/IPv4/);
  assert.throws(()=>simulateLpm('10.42.7.13',[r('10.42.7.2/24'),r('10.42.7.252/24')]),/重复前缀/);
  assert.throws(()=>simulateLpm('10.42.7.13',[r('0.0.0.0/0'),r('255.255.255.255/0')]),/重复前缀/);
  assert.doesNotThrow(()=>simulateLpm('10.42.7.13',[r('10.42.7.0/24'),r('10.42.8.0/24')]));
});

test('all /0–/32 with high addresses, comparison versus arithmetic interval oracle',()=>{
  let state=0xbadc0ffe;
  const rnd=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state;};
  for(let iteration=0;iteration<150;iteration++){
    const target=rnd(),dst=formatIPv4(target), table=[], unique=new Set();
    let expected=null;
    for(let i=0;i<=32;i++){
      // Mix matching and nonmatching ranges with unnormalized input.
      const ip=iteration%3===0||rnd()%3===0?target:rnd();
      const span=2**(32-i),start=Math.floor(ip/span)*span;
      const canonical=formatIPv4(start)+'/'+i;
      assert.ok(!unique.has(canonical));unique.add(canonical);
      table.push(r(formatIPv4(ip)+'/'+i,rnd()%65536));
      if(target>=start&&target<start+span)expected=canonical;
    }
    assert.equal(key(dst,table),expected);
    assert.equal(key(dst,table.reverse()),expected);
    assert.equal(parseIPv4(dst),target);
  }
});
