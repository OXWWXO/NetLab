import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIPv4,formatIPv4,maskFor,parsePrefix,subnetOf,splitSubnet} from '../dist/ipv4.js';
import {mountSubnet} from '../dist/subnet.js';

test('unsigned canonical IPv4 conversion, including sign bit and all ones',()=>{
  for(const [text,expected] of [['0.0.0.0',0],['0.0.1.0',256],['127.255.255.255',0x7fffffff],['128.0.0.0',0x80000000],['255.255.255.255',0xffffffff],['192.0.2.130',0xc0000282]]){
    assert.equal(parseIPv4(text),expected);assert.equal(formatIPv4(expected),text);
  }
  assert.equal(parseIPv4(' 192.0.2.1 '),0xc0000201);
  for(const v of [null,[],1,'','1.2.3','1.2.3.4.5','0x1.2.3.4','256.1.1.1','192.0.02.1','192.0..1','1.2.-3.4','1.2. 3.4','1.2.3.4\n5'])assert.throws(()=>parseIPv4(v));
  for(const v of [-1,2**32,1.1,NaN,'1',Infinity])assert.throws(()=>formatIPv4(v));
});
test('prefix, contiguous mask, and invalid mask handling',()=>{
  for(let p=0;p<=32;p++){
    assert.equal(parsePrefix(String(p)),p);
    assert.equal(parsePrefix('/'+p),p);
    assert.equal(parsePrefix(formatIPv4(maskFor(p))),p);
    assert.equal(maskFor(p),2**32-2**(32-p));
  }
  assert.equal(parsePrefix(' 255.255.255.192 '),26);
  for(const v of ['33','-1','/99','255.0.255.0','255.255.127.0','255.255.255.1','/','24.0','blah'])assert.throws(()=>parsePrefix(v));
  for(const p of [-1,33,1.5,'24',NaN])assert.throws(()=>maskFor(p));
});
test('nonzero host bits normalized and range calculations across octet boundaries',()=>{
  assert.deepEqual(subnetOf('192.0.2.130',26),{network:'192.0.2.128',broadcast:'192.0.2.191',mask:'255.255.255.192',prefix:26,addressCount:64,firstHost:'192.0.2.129',lastHost:'192.0.2.190',usableHosts:62});
  assert.deepEqual(subnetOf('172.16.35.9',20),{network:'172.16.32.0',broadcast:'172.16.47.255',mask:'255.255.240.0',prefix:20,addressCount:4096,firstHost:'172.16.32.1',lastHost:'172.16.47.254',usableHosts:4094});
  assert.equal(subnetOf('203.0.113.255',24).network,'203.0.113.0');
});
test('/0 counts full IPv4 range without signed overflow',()=>{
  assert.deepEqual(subnetOf('255.255.255.255',0),{network:'0.0.0.0',broadcast:'255.255.255.255',mask:'0.0.0.0',prefix:0,addressCount:2**32,firstHost:'0.0.0.1',lastHost:'255.255.255.254',usableHosts:2**32-2});
});
test('/31 point-to-point and /32 host route semantics',()=>{
  assert.deepEqual(subnetOf('198.51.100.3',31),{network:'198.51.100.2',broadcast:'198.51.100.3',mask:'255.255.255.254',prefix:31,addressCount:2,firstHost:'198.51.100.2',lastHost:'198.51.100.3',usableHosts:2});
  assert.deepEqual(subnetOf('255.255.255.255',32),{network:'255.255.255.255',broadcast:'255.255.255.255',mask:'255.255.255.255',prefix:32,addressCount:1,firstHost:'255.255.255.255',lastHost:'255.255.255.255',usableHosts:1});
});
test('split into distinct non-overlapping equal subnets',()=>{
  const {rows,subnetCount,childSize,hasNext}=splitSubnet('192.0.2.130',24,26);
  assert.equal(subnetCount,4);assert.equal(childSize,64);assert(!hasNext);
  assert.deepEqual(rows.map(r=>r.network),['192.0.2.0','192.0.2.64','192.0.2.128','192.0.2.192']);
  assert.equal(rows.at(-1).broadcast,'192.0.2.255');
  assert(rows.every(r=>r.usableHosts===62));
});
test('bounded pagination over 2^32 subnets, /31 and /32 children',()=>{
  const last=splitSubnet('192.0.2.130',0,32,2**32-8,8);
  assert.equal(last.subnetCount,2**32);assert.equal(last.rows.length,8);assert(last.hasPrevious&&!last.hasNext);
  assert.equal(last.rows[0].network,'255.255.255.248');assert.equal(last.rows[7].network,'255.255.255.255');
  assert(last.rows.every(r=>r.usableHosts===1));
  assert.equal(splitSubnet('192.0.2.4',30,31).rows[1].firstHost,'192.0.2.6');
  assert.equal(splitSubnet('192.0.2.4',32,32).rows.length,1);
  for(const args of [['192.0.2.4',30,29],['192.0.2.4',30,31,-1],['192.0.2.4',0,32,0,1000]])assert.throws(()=>splitSubnet(...args));
  assert.equal(typeof mountSubnet,'function');
});
