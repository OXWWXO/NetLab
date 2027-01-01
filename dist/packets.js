import {createReplay,animateLinks} from './replay.js'

// NetLab · IPv4 hop replay. Pure in-memory teaching model. No network calls.
export const PACKET_SCENARIOS = Object.freeze({
  cross: { label: '跨子网往返', ttl: 64, blurb: '两个路由器，三段以太网：目的 IP 一路不变，下一跳 MAC 随链路改变。' },
  local: { label: '同子网直达', ttl: 64, blurb: '同一广播域上的主机可以直接交付；网关能听见 ARP 广播，但不转发它。' },
  ttl: { label: 'TTL 耗尽', ttl: 2, blurb: '出发时把 TTL 设为 2，观察第二台路由器丢弃报文，并向源主机报告超时。' }
});
const BCAST = 'ff:ff:ff:ff:ff:ff';
const fmt = n => String(n).padStart(2,'0');
function topology(local) {
  const node = (id, name, role, interfaces, routes) => ({id,name,role,interfaces,routes});
  const port = (name, ip, mac, lan) => ({name,ip,mac,lan});
  const rt = (network, prefix, port, gateway = null) => ({network,prefix,port,gateway});
  const h1 = node('H1','主机 A','host',[port('eth0','192.0.2.10','02:00:00:00:01:10','A')],[rt('192.0.2.0',24,'eth0'),rt('0.0.0.0',0,'eth0','192.0.2.1')]);
  const r1 = node('R1','路由器 R1','router',[port('lan0','192.0.2.1','02:00:00:00:01:01','A'),port('lan1','198.51.100.1','02:00:00:00:02:01','B')],[rt('192.0.2.0',24,'lan0'),rt('198.51.100.0',24,'lan1'),rt('203.0.113.0',24,'lan1','198.51.100.2')]);
  const r2 = node('R2','路由器 R2','router',[port('lan0','198.51.100.2','02:00:00:00:02:02','B'),port('lan1','203.0.113.1','02:00:00:00:03:01','C')],[rt('198.51.100.0',24,'lan0'),rt('203.0.113.0',24,'lan1'),rt('192.0.2.0',24,'lan0','198.51.100.1')]);
  const h2 = local ? node('H2','主机 B','host',[port('eth0','192.0.2.20','02:00:00:00:01:20','A')],[rt('192.0.2.0',24,'eth0'),rt('0.0.0.0',0,'eth0','192.0.2.1')]) : node('H2','主机 B','host',[port('eth0','203.0.113.20','02:00:00:00:03:20','C')],[rt('203.0.113.0',24,'eth0'),rt('0.0.0.0',0,'eth0','203.0.113.1')]);
  if (local) { r1.interfaces.pop(); r1.routes = [rt('192.0.2.0',24,'lan0')]; }
  return local ? [h1,r1,h2] : [h1,r1,r2,h2];
}
const intIp = ip => ip.split('.').reduce((a,b)=>(a*256 + Number(b))>>>0,0);
const lookup = (node,ip) => node.routes.filter(r=>(r.prefix===0 || (intIp(ip) >>> (32-r.prefix))===(intIp(r.network) >>> (32-r.prefix)))).sort((a,b)=>b.prefix-a.prefix)[0];
function icmp(type, code=0) {
  return {type,code,name: type===8?'Echo Request':type===0?'Echo Reply':'Time Exceeded',...(type===11?{}:{identifier:1032,sequence:1})};
}
/** Returns {nodes,events,outcome,scenario,initialTtl,warmCache}. Events include complete independent ARP snapshots and, for wire events, the actual Ethernet payload. */
export function simulatePackets(scenario='cross',options={}) {
  if (!Object.hasOwn(PACKET_SCENARIOS,scenario)) throw new RangeError('未知实验场景');
  const rawTtl=options.ttl ?? PACKET_SCENARIOS[scenario].ttl;
  if (!Number.isInteger(rawTtl)||rawTtl<1||rawTtl>255) throw new RangeError('TTL 应为 1 至 255 的整数');
  const nodes=topology(scenario==='local'), warmCache=Boolean(options.warmCache);
  const peers=nodes.flatMap(node=>node.interfaces.map(port=>({node,port})));
  const cache = new Map(), events=[];
  const key=(n,p,ip)=>n.id+'|'+p.name+'|'+ip;
  const learn=(n,p,addr,mac)=>cache.set(key(n,p,addr),{node:n.id,port:p.name,ip:addr,mac});
  if(warmCache) for(const a of peers) for(const b of peers) if(a.port.lan===b.port.lan && a.node!==b.node) learn(a.node,a.port,b.port.ip,b.port.mac);
  const add=(kind,title,detail,props={})=>{
    events.push({index:events.length,kind,title,detail,active:[],to:[],from:null,lan:null,cache:Array.from(cache.values(),x=>({...x})),...props});
  };
  const source=nodes[0], target=nodes[nodes.length-1];
  const sourceIp=source.interfaces[0].ip,targetIp=target.interfaces[0].ip;
  let outcome='delivered';
  const resolve=(node,port,hop,receiver)=>{
    const hit=cache.get(key(node,port,hop));
    if(hit) {
      add('cache','ARP 缓存命中',node.name+' 已知道 '+hop+' 的 MAC，不必再广播。',{active:[node.id],from:node.id,nextHop:hop,interface:port.name}); return;
    }
    const neighbors=peers.filter(p=>p.port.lan===port.lan && p.node.id!==node.id).map(x=>x.node.id);
    add('arp','ARP 请求 · 广播',node.name+' 询问“谁拥有 '+hop+'？” 广播限于以太网 '+port.lan+'，只有目标接口应答。',{active:[node.id,...neighbors],from:node.id,to:neighbors,lan:port.lan,ethernet:{src:port.mac,dst:BCAST,type:'0x0806'},arp:{operation:1,sha:port.mac,spa:port.ip,tha:'00:00:00:00:00:00',tpa:hop}});
    learn(receiver.node,receiver.port,port.ip,port.mac);
    learn(node,port,hop,receiver.port.mac);
    add('arp','ARP 应答 · 单播',receiver.node.name+' 用本接口的 MAC 回复 '+node.name+'，此后双方可直接封装链路帧。',{active:[receiver.node.id,node.id],from:receiver.node.id,to:[node.id],lan:port.lan,ethernet:{src:receiver.port.mac,dst:port.mac,type:'0x0806'},arp:{operation:2,sha:receiver.port.mac,spa:hop,tha:port.mac,tpa:port.ip}});
  };
  // Caller passes a locally generated datagram. Only routers forwarding it decrement TTL.
  function journey(origin,packet){
    let here=origin, ip={...packet};
    for(let leg=0;leg<=nodes.length;leg++){
      const route=lookup(here,ip.dst), port=here.interfaces.find(x=>x.name===route?.port);
      if(!port)throw Error('实验拓扑缺少路由');
      const hop=route.gateway || ip.dst, next=peers.find(x=>x.port.lan===port.lan && x.port.ip===hop);
      if(!next)throw Error('实验拓扑缺少邻居');
      const prefix=route.network+'/'+route.prefix;
      add('route','查表 · '+here.name, '目的 '+ip.dst+' 匹配 '+prefix+'。'+(route.gateway?'交给下一跳 '+hop+'，不是直接解析远端主机。':'目标直连，解析目的主机 '+hop+' 的链路地址。'),{active:[here.id],from:here.id,nextHop:hop,interface:port.name,prefix,ip:{...ip}});
      resolve(here,port,hop,next);
      add('frame','以太网 '+port.lan+' · '+ip.icmp.name,here.name+' 从 '+port.name+' 发给 '+next.node.name+'；本跳帧的目的 MAC 是下一跳接口，不一定属于最终目的 IP。',{active:[here.id,next.node.id],from:here.id,to:[next.node.id],lan:port.lan,ethernet:{src:port.mac,dst:next.port.mac,type:'0x0800'},ip:{...ip}});
      if(next.node.interfaces.some(p=>p.ip===ip.dst)){
        add('receive',next.node.name+' · 本机接收', '目的 IP 属于本机，解封装 IPv4，按协议号 1 交给 ICMP。本机接收不执行路由转发的 TTL 减一。',{active:[next.node.id],from:next.node.id,ip:{...ip}});
        return {delivered:true,node:next.node};
      }
      if(next.node.role!=='router')throw Error('意外的非路由节点');
      if(ip.ttl<=1){
        add('drop','TTL 耗尽 · 不再转发',next.node.name+' 收到的 TTL 是 '+ip.ttl+'；若再转发将减至 0。它丢弃原数据报，并向源主机发出新的 ICMP 超时报文。',{active:[next.node.id],from:next.node.id,ip:{...ip}});
        return {delivered:false,node:next.node,received:{...ip}};
      }
      const prev=ip.ttl; ip={...ip,ttl:prev-1};
      add('forward','转发 · TTL '+prev+' → '+ip.ttl,next.node.name+' 解开入帧，保持端到端 IP 地址，TTL 减一并更新 IPv4 首部校验和；下一跳使用新的以太网帧。',{active:[next.node.id],from:next.node.id,ip:{...ip}});
      here=next.node;
    }
    throw Error('实验路径未终止');
  }
  add('start','准备发出 Echo Request',source.name+' 要探测 '+targetIp+'。路由表已配置，ARP 缓存'+(warmCache?'已预热。':'起初为空。'),{from:source.id,active:[source.id]});
  const request={src:sourceIp,dst:targetIp,ttl:rawTtl,protocol:1,icmp:icmp(8)};
  const first=journey(source,request);
  if(first.delivered){
    add('reply','生成独立的 Echo Reply','主机 B 交换源/目的 IP，使用自己的初始 TTL 64，并沿用 Echo 的标识符与序列号。',{from:target.id,active:[target.id]});
    journey(target,{src:targetIp,dst:sourceIp,ttl:64,protocol:1,icmp:icmp(0)});
    add('done','探测成功','主机 A 收到标识符 1032、序列号 1 的 Echo Reply，与发出的请求匹配。',{active:[source.id],from:source.id});
  }else{
    outcome='ttl-exceeded'; const reporter=first.node, route=lookup(reporter,sourceIp);
    const reportIp=reporter.interfaces.find(p=>p.name===route.port).ip;
    const payload={...icmp(11),quoted:{src:first.received.src,dst:first.received.dst,protocol:1,echoIdentifier:1032,echoSequence:1}};
    add('reply','生成 ICMP Time Exceeded',reporter.name+' 从返回源主机的接口地址 '+reportIp+' 发出差错报告。它引用原 IPv4 首部及至少 8 字节原数据，便于定位原始请求。',{active:[reporter.id],from:reporter.id});
    journey(reporter,{src:reportIp,dst:sourceIp,ttl:64,protocol:1,icmp:payload});
    add('done','收到超时报告','主机 A 得知请求在 '+reporter.name+' 因 TTL 耗尽而终止；这不是主机 B 的 Echo Reply。',{active:[source.id],from:source.id});
  }
  return {nodes,events,outcome,scenario,initialTtl:rawTtl,warmCache};
}
const kindLabel = {start:'起点',route:'路由查表',cache:'缓存',arp:'ARP',frame:'IPv4 帧',receive:'本机交付',forward:'IP 转发',drop:'丢弃',reply:'构造报文',done:'终点'};
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function stageSvg(model,e){
  const local=model.scenario==='local', pos=local?[68,300,532]:[57,219,381,543]
  const active=new Set(e.active), wire=Boolean(e.ethernet)
  const accent=e.kind==='drop'||e.ip?.icmp.type===11?'#ff978a':
    e.arp||e.kind==='cache'?'#c5afff':e.ip?.icmp.type===0?'#7dbbff':'#69f4c6'
  const node=id=>model.nodes.find(n=>n.id===id)
  const xFor=id=>pos[model.nodes.findIndex(n=>n.id===id)]
  const label=(x,y,value,cls='pkt-sv-meta')=>`<text class="${cls}" x="${x}" y="${y}" text-anchor="middle">${esc(value)}</text>`
  const line=d=>`<path d="${d}" fill="none" stroke="#637fa2" stroke-width="2.5" stroke-linejoin="round"/>`
  let cables='',tokens=''
  if(local){
    cables=line('M68 132H532')+pos.map(x=>line(`M${x} 92V132`)).join('')+
      label(300,162,'共享以太网 A · 192.0.2.0/24')
  }else{
    for(let i=0;i<3;i++){
      cables+=line(`M${pos[i]} 85H${pos[i+1]}`)+label(pos[i]+81,63,'LAN '+ 'ABC'[i],'pkt-sv-meta pkt-sv-lan')
    }
  }
  if(wire) for(const target of e.to){
    const a=xFor(e.from),b=xFor(target),sign=Math.sign(b-a)
    const path=local?`M${a} 107V132H${b}V108`:`M${a+sign*24} 85H${b-sign*31}`
    const mid=(a+b)/2
    cables+=`<path d="${path}" stroke="currentColor" fill="none" stroke-width="3" opacity=".4"/>
      <path transform="translate(${mid} ${local?132:85}) scale(${sign} 1)" d="M-5 -6L3 0 -5 6" stroke="currentColor" fill="none" stroke-width="2.5"/>`
    tokens+=`<g data-flight><path d="${path}" pathLength="1" class="nl-trail"/>
      <g class="nl-token"><rect x="-12" y="-8" width="24" height="16" rx="4"/>
        <path d="M-9 -5L0 1 9 -5" fill="none" stroke="#102034" stroke-width="2"/></g></g>`
  }
  const devices=model.nodes.map((n,i)=>{
    const host=n.role==='host',on=active.has(n.id)
    const icon=host?'<path d="M-12 -10h24V6h-24zM0 6v5m-7 0H7"/>':
      '<path d="M-12 -5H10m-5 -5 5 5-5 5M12 5H-10m5 -5-5 5 5 5"/>'
    const pulse=wire?e.to.includes(n.id):on
    return `<g transform="translate(${pos[i]} 85)">
      ${pulse?'<circle class="nl-pulse"/>':''}
      <g style="color:${on?accent:'#8da6c9'}">
        <rect x="-23" y="-22" width="46" height="44" rx="${host?9:20}" fill="#142235" stroke="currentColor" stroke-width="1.6"/>
        <rect x="-20" y="-19" width="40" height="38" rx="${host?7:18}" fill="currentColor" opacity="${on ? .19 : .04}"/>
        <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">${icon}</g>
      </g>
      ${label(0,-39,n.name,'pkt-sv-name')}
      ${local?'':label(host?(i===0?18:-18):0,53,host?n.interfaces[0].ip:n.interfaces.length+' 个接口',host?'pkt-sv-meta pkt-sv-ip':'pkt-sv-meta pkt-sv-ports')}
      ${on&&e.kind==='drop'?'<circle cx="18" cy="-16" r="11" fill="#ff978a"/><path d="M14 -20l8 8m0-8-8 8" stroke="#311417" stroke-width="2.5"/>':''}
    </g>`
  }).join('')
  const route=[node(e.from).name,...(wire?[e.to.map(id=>node(id).name).join('、')]:[])].join(' → ')
  const detail=e.arp?(e.arp.operation===1?'ARP 广播':'ARP 应答'):
    e.kind==='forward'||e.kind==='drop'?'TTL '+(e.kind==='drop'?'1 → 0':(e.ip.ttl+1)+' → '+e.ip.ttl):
    e.ip?e.ip.icmp.name+' · TTL '+e.ip.ttl:kindLabel[e.kind]
  return `<div class="pkt-stage" style="--tone:${accent}">
    <svg class="pkt-map" viewBox="0 0 600 ${local?185:166}" role="img" aria-label="${esc(route+'，'+e.title)}">
      ${cables}${devices}${tokens}
    </svg>
    <div class="pkt-transfer"><strong>${esc(route)}</strong><span>${esc(detail)}</span></div>
  </div>`
}

// Keep IP, MAC and TTL colours consistent between the header and frame details.
function fieldTone(label) {
  if (label.endsWith(' IP')) return 'pkt-ip';
  if (label.endsWith(' MAC')) return 'pkt-mac';
  return label==='生存时间' ? 'pkt-ttl' : '';
}
function fieldGroup(title,pairs,tone=''){
  return '<section class="pkt-fieldgroup '+tone+'"><h4>'+esc(title)+'</h4><dl>'+pairs.map(([a,b])=>'<div class="'+fieldTone(a)+'"><dt>'+esc(a)+'</dt><dd>'+esc(b)+'</dd></div>').join('')+'</dl></section>';
}
function inspect(e,model){
  let out='';
  if(e.ethernet)out+=fieldGroup('L2 · Ethernet II', [['源 MAC',e.ethernet.src],['目的 MAC',e.ethernet.dst],['类型',e.ethernet.type+(e.arp?' · ARP':' · IPv4')]],'pkt-layer2');
  if(e.arp)out+=fieldGroup('ARP · 链路地址解析',[['操作',e.arp.operation+(e.arp.operation===1?' · 请求':' · 应答')],['发送方 IP',e.arp.spa],['发送方 MAC',e.arp.sha],['目标 IP',e.arp.tpa],['目标 MAC',e.arp.tha]],'pkt-layerarp');
  if(e.ip){
    out+=fieldGroup('L3 · IPv4',[['源 IP',e.ip.src],['目的 IP',e.ip.dst],['生存时间', 'TTL '+e.ip.ttl],['上层协议','1 · ICMP']],'pkt-layer3');
    const ic=e.ip.icmp, pairs=[['消息',ic.name],['类型 / 代码',ic.type+' / '+ic.code]];
    if(ic.quoted)pairs.push(['引用的原请求',ic.quoted.src+' → '+ic.quoted.dst],['原 Echo 标识 / 序号',ic.quoted.echoIdentifier+' / '+ic.quoted.echoSequence]);
    else pairs.push(['标识 / 序号',ic.identifier+' / '+ic.sequence]);
    out+=fieldGroup('ICMP · 控制消息',pairs,'pkt-layericmp');
  }
  if(e.nextHop)out+=fieldGroup('转发表决策',[...(e.prefix?[['匹配前缀',e.prefix]]:[]),['出接口',e.from+' / '+e.interface],['下一跳 IP',e.nextHop]],'pkt-layerarp');
  if(!out){
    const a=model.nodes[0],b=model.nodes.at(-1);
    out=fieldGroup('实验上下文',[['发送端',a.name+' · '+a.interfaces[0].ip],['目标端',b.name+' · '+b.interfaces[0].ip],['请求初始 TTL',model.initialTtl],['缓存初态',model.warmCache?'预热邻居映射':'空缓存']]);
  }
  return out;
}
export function mountPackets(root){
  if(!root || !root.ownerDocument)throw new TypeError('请提供 DOM 容器');
  const host=root.ownerDocument.createElement('section'); host.className='pkt-lab'; host.setAttribute('aria-label','逐包追踪实验工作台'); root.replaceChildren(host);
  host.innerHTML='<div class="pkt-config"><label>实验场景<select data-c="scenario" aria-label="数据包实验场景">'+Object.entries(PACKET_SCENARIOS).map(([k,v])=>'<option value="'+k+'">'+esc(v.label)+'</option>').join('')+'</select></label><label>请求初始 TTL<select data-c="ttl" aria-label="请求初始 TTL">'+[1,2,3,8,32,64,128,255].map(s=>'<option>'+s+'</option>').join('')+'</select></label><label>ARP 初态<select data-c="warm" aria-label="ARP 缓存初态"><option value="no">空缓存</option><option value="yes">预热缓存</option></select></label></div>'+
  '<div class="pkt-columns"><div class="pkt-main"><section class="pkt-panel"><header class="pkt-panelhead"><h3>链路现场</h3><span class="pkt-tag" data-f="kind"></span></header><div data-f="map"></div><p class="pkt-caption" data-f="blurb"></p><div class="pkt-player"><div class="pkt-stephead"><span>逐步回放</span><output data-f="step"></output></div><input data-c="seek" aria-label="数据包事件进度" type="range" min="0" value="0"><div class="pkt-buttons"><button type="button" data-a="prev" aria-label="上一步">上一步</button><button class="pkt-play" type="button" data-a="play">播放</button><button type="button" data-a="next" aria-label="下一步">下一步</button><button type="button" data-a="reset">重置</button><label class="pkt-speed">速度 <select data-c="speed" aria-label="数据包回放速度"><option value="1600">0.5×</option><option value="800" selected>1×</option><option value="400">2×</option></select></label></div></div></section>'+
  '<section class="pkt-panel"><header class="pkt-panelhead"><h3>当前事件</h3><span class="pkt-hint" data-f="scope"></span></header><div class="pkt-eventtext" aria-live="polite"><h4 data-f="title"></h4><p data-f="detail"></p></div><div class="pkt-fields" data-f="fields"></div></section></div>'+
  '<aside class="pkt-aside"><section class="pkt-panel"><header class="pkt-panelhead"><h3>事件轨迹</h3><span class="pkt-hint" data-f="count"></span></header><ol class="pkt-timeline" aria-label="可跳转事件" data-f="timeline"></ol></section><details class="pkt-panel pkt-disclose"><summary>查看当前 ARP 缓存 <span data-f="cacheN"></span></summary><div data-f="cache" class="pkt-cache"></div></details></aside></div>'+
  '<details class="pkt-panel pkt-disclose pkt-notes"><summary>模型边界与阅读资料</summary><p>这是浏览器内的离散事件教学模型，不访问真实网络。使用文档专用 IPv4 地址，假设静态路由、无 NAT、无丢包、缓存不老化；交换机的内部转发不单列。每次路由转发按典型情形扣 1 TTL。事件序号不是毫秒，只有“链路帧”才表示线上真的传了一帧。</p><p><a href="https://www.rfc-editor.org/rfc/rfc826" target="_blank" rel="noreferrer">RFC 826 · ARP</a>　<a href="https://www.rfc-editor.org/rfc/rfc792" target="_blank" rel="noreferrer">RFC 792 · ICMP</a>　<a href="https://www.rfc-editor.org/rfc/rfc1812" target="_blank" rel="noreferrer">RFC 1812 · IPv4 路由器</a></p></details>';
  const find=(key,kind='f')=>host.querySelector('[data-'+kind+'="'+key+'"]');
  const fields=Object.fromEntries(['kind','map','blurb','step','scope','title','detail','fields','count','timeline','cacheN','cache'].map(id=>[id,find(id)]));
  const controls=Object.fromEntries(['scenario','ttl','warm','seek','speed'].map(id=>[id,find(id,'c')]));
  const buttons=Object.fromEntries(['prev','next','play','reset'].map(id=>[id,find(id,'a')]));
  controls.ttl.value='64'; let model=simulatePackets(), step=0, updateList=true;
  const replay=createReplay({speed:controls.speed,button:buttons.play,last:()=>model.events.length-1,
    replayLabel:'重新播放',show:paint});
  function paint(i){
    step=i;
    const es=model.events,e=es[step]; controls.seek.max=String(es.length-1);controls.seek.value=String(step);
    controls.seek.setAttribute('aria-valuetext','第 '+(step+1)+' 步：'+e.title);
    fields.kind.textContent=kindLabel[e.kind];
    fields.kind.dataset.kind=e.kind; fields.map.innerHTML=stageSvg(model,e);
    fields.step.textContent=fmt(step+1)+' / '+fmt(es.length);
    const label=PACKET_SCENARIOS[model.scenario];
    fields.blurb.textContent=model.scenario==='ttl'&&model.initialTtl!==label.ttl?'TTL 可以覆盖。初值为 '+model.initialTtl+' 时，观察报文实际抵达哪里。':label.blurb;
    fields.scope.textContent=e.ethernet?'链路帧 · Ethernet '+e.lan:'节点内部事件';
    fields.title.textContent=e.title; fields.detail.textContent=e.detail; fields.fields.innerHTML=inspect(e,model);
    buttons.prev.disabled=step===0;buttons.next.disabled=step===es.length-1;
    fields.cacheN.textContent=String(e.cache.length)+' 条';
    fields.cache.innerHTML=e.cache.length?e.cache.map(a=>'<div><b>'+esc(a.node)+' · '+esc(a.port)+'</b><code>'+esc(a.ip)+'</code><code>'+esc(a.mac)+'</code></div>').join(''):'<p>尚未学习邻居的 MAC 地址。</p>';
    if(updateList){ fields.count.textContent=es.length+' 步'; fields.timeline.innerHTML=es.map((ev,i)=>'<li><button type="button" data-i="'+i+'" data-kind="'+ev.kind+'"><small>'+fmt(i+1)+'</small><span>'+esc(ev.title)+'</span><i>'+esc(kindLabel[ev.kind])+'</i></button></li>').join(''); }
    const old=fields.timeline.querySelector('[aria-current="step"]'); if(old)old.removeAttribute('aria-current');
    const cur=fields.timeline.querySelector('[data-i="'+step+'"]');cur?.setAttribute('aria-current','step');
    const sc=fields.timeline;
    if(cur&&sc.scrollHeight>sc.clientHeight){
      const top=cur.getBoundingClientRect().top-sc.getBoundingClientRect().top+sc.scrollTop;
      if(top<sc.scrollTop+2||top+cur.offsetHeight>sc.scrollTop+sc.clientHeight-2)sc.scrollTop=Math.max(0,top-sc.clientHeight*.35);
    }
    updateList=false;
    return animateLinks(fields.map);
  }
  function reset(scChange=false){
    if(scChange)controls.ttl.value=String(PACKET_SCENARIOS[controls.scenario.value].ttl);
    model=simulatePackets(controls.scenario.value,{ttl:Number(controls.ttl.value),warmCache:controls.warm.value==='yes'});
    updateList=true;
    replay.jump(0);
  }
  const jump=replay.jump;
  const onClick=ev=>{
    const el=ev.target.closest('button');if(!el || !host.contains(el))return;
    if(el.hasAttribute('data-i'))return jump(Number(el.dataset.i));
    switch(el.dataset.a){case 'prev':jump(step-1);break;case 'next':jump(step+1);break;case 'reset':jump(0);break;case 'play':replay.toggle();break;}
  };
  const onChange=ev=>{if(ev.target===controls.scenario)reset(true);else if(ev.target===controls.ttl || ev.target===controls.warm)reset();};
  const onInput=ev=>{if(ev.target===controls.seek)jump(Number(ev.target.value));};
  host.addEventListener('click',onClick);host.addEventListener('change',onChange);host.addEventListener('input',onInput);jump(0);
  return ()=>{replay.stop();host.removeEventListener('click',onClick);host.removeEventListener('change',onChange);host.removeEventListener('input',onInput);host.remove();};
}
