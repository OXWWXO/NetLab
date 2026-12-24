// Pure shared IPv4 helpers. All values are unsigned 32-bit Numbers,
// not signed bitwise values or floating-point IP approximations.
/** Accept a strict dotted-decimal IPv4 address (surrounding whitespace is OK). */
export function parseIPv4(text) {
  if (typeof text !== 'string') throw new TypeError('请输入 IPv4 地址');
  const s=text.trim();
  const parts=s.split('.');
  if(parts.length!==4 || parts.some(p=>!/^(?:0|[1-9][0-9]{0,2})$/.test(p) || Number(p)>255)){
    throw new RangeError('IPv4 需要四段 0–255 的十进制整数（不使用前导零）');
  }
  return parts.reduce((n,p)=>n*256+Number(p),0);
}
export function formatIPv4(value) {
  if(!Number.isSafeInteger(value) || value<0 || value>0xffffffff) throw new RangeError('IPv4 数值超出 32 位无符号整数范围');
  return [24,16,8,0].map(bits=>(value>>>bits)&255).join('.');
}
export function maskFor(prefix) {
  if(!Number.isInteger(prefix)||prefix<0||prefix>32) throw new RangeError('前缀长度必须是 0–32 的整数');
  return prefix===0?0:(0xffffffff<<(32-prefix))>>>0;
}
/** Parse CIDR prefix length, optionally slash-prefixed, or contiguous dotted subnet mask. */
export function parsePrefix(text) {
  if(typeof text!=='string') throw new TypeError('请输入前缀长度或子网掩码');
  const s=text.trim();
  if(/^\/?(?:0|[1-9][0-9]?)$/.test(s)){const prefix=Number(s.replace('/',''));maskFor(prefix);return prefix;}
  const mask=parseIPv4(s);
  for(let p=0;p<=32;p++)if(maskFor(p)===mask)return p;
  throw new RangeError('子网掩码的二进制位必须为连续的 1，随后为连续的 0');
}
export function subnetOf(addressText,prefix) {
  const ip=parseIPv4(addressText),mask=maskFor(prefix);
  const network=(ip&mask)>>>0;
  const addressCount=2**(32-prefix);
  const broadcast=network+addressCount-1;
  // RFC 3021: /31 is a point-to-point endpoint pair (no directed broadcast).
  // /32 is a single host route. Other prefixes use the usual LAN convention.
  const first=prefix>=31?network:network+1;
  const last=prefix>=31?broadcast:broadcast-1;
  return {network:formatIPv4(network),broadcast:formatIPv4(broadcast),mask:formatIPv4(mask),prefix,addressCount,firstHost:formatIPv4(first),lastHost:formatIPv4(last),usableHosts:prefix>=31?addressCount:addressCount-2};
}
/** Random-access bounded page when dividing one CIDR into equal-sized child CIDRs. */
export function splitSubnet(addressText,prefix,targetPrefix,start=0,limit=8) {
  maskFor(prefix);maskFor(targetPrefix);
  if(targetPrefix<prefix) throw new RangeError('子网前缀不可短于原网络前缀');
  if(!Number.isSafeInteger(start)||start<0 || !Number.isInteger(limit)||limit<1||limit>64)throw new RangeError('子网页码范围无效');
  const base=parseIPv4(subnetOf(addressText,prefix).network);
  const subnetCount=2**(targetPrefix-prefix), childSize=2**(32-targetPrefix);
  const from=Math.min(start,subnetCount),end=Math.min(from+limit,subnetCount);
  const rows=[];
  for(let i=from;i<end;i++){
    rows.push({index:i,...subnetOf(formatIPv4(base+i*childSize),targetPrefix)});
  }
  return {prefix,targetPrefix,subnetCount,childSize,offset:from,hasPrevious:from>0,hasNext:end<subnetCount,rows};
}
