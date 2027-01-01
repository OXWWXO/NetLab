// Interactive CIDR / subnet arithmetic. No external dependency.
import { parseIPv4, formatIPv4, maskFor, parsePrefix, subnetOf, splitSubnet } from './ipv4.js';
const esc = s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>n.toLocaleString('zh-CN');
const pow=p=>fmt(2**p);
const PAGE_SIZE=8;
const bits=v=>(v>>>0).toString(2).padStart(32,'0');
const examples = [
  ['普通 /24','192.0.2.130','24'],
  ['借 2 位 /26','192.0.2.130','26'],
  ['跨八位组 /20','172.16.35.9','20'],
  ['点对点 /31','198.51.100.3','31'],
  ['主机 /32','203.0.113.20','32'],
  ['缺省 /0','192.0.2.130','0']
];
function semantics(p){
  if(p===31)return '<b>/31 · RFC 3021 点对点链路</b><span>两个地址都是链路端点，不保留网络号或定向广播地址。表中“范围上界”是数学上界，并非可用的广播目的地址。</span>';
  if(p===32)return '<b>/32 · 单一主机路由</b><span>没有主机位，仅表示一个地址；不存在单独的网络或广播保留地址。</span>';
  if(p===0)return '<b>/0 · 覆盖完整 IPv4 地址空间</b><span>这里是位运算模型，按普通网络的两个边界地址计算主机数。现实中大量地址段有特殊用途，不代表这些地址可以分配或在互联网路由。</span>';
  return '<b>普通子网（/0–/30 理论计算）</b><span>主机位全 0 表示网络地址，全 1 表示广播地址，通常从两者之间分配主机地址。实际可用性还取决于地址保留和分配规则。</span>';
}
function binaryGrid(ip,subnet,p){
  const values=[['输入 IP',ip,''],['AND 掩码',parseIPv4(subnet.mask),'&'],['网络地址',parseIPv4(subnet.network),'='],[p>=31?'范围上界':'广播地址',parseIPv4(subnet.broadcast),'']];
  const oct=(v,row)=>{
    const b=bits(v);
    return Array.from({length:4},(_,i)=>{
      const chars=b.slice(i*8,i*8+8),cells=[...chars].map((x,j)=>{
        const index=i*8+j, classes=['sn-bit',index<p?'sn-netbit':'sn-hostbit',index===p&&p>0?'sn-divider':'',row===2&&x==='0'&&index>=p?'sn-zeroed':''].filter(Boolean).join(' ');
        return '<span class="'+classes+'">'+x+'</span>';
      }).join('');
      return '<div class="sn-octet"><div class="sn-bits">'+cells+'</div><span class="sn-octet-dec">'+parseInt(chars,2)+'</span></div>';
    }).join('');
  };
  return '<div class="sn-legend"><span><i class="sn-net-key"></i> 网络位：'+p+' 位</span><span><i class="sn-host-key"></i> 主机位：'+(32-p)+' 位</span></div>'+
    '<div class="sn-bit-scroll" tabindex="0" role="region" aria-label="IPv4 二进制算式，可水平滚动"><div class="sn-bit-grid" role="table" aria-label="逐位与运算">'+
    values.map(([label,v,symbol],i)=>'<div role="row" class="sn-bitrow '+(i===2?'sn-resultrow':'')+'"><div class="sn-rowlabel" role="rowheader"><span>'+esc(label)+'</span><code class="sn-symbol">'+symbol+'</code><small>'+formatIPv4(v)+'</small></div><div role="cell" class="sn-octets" aria-label="'+esc(bits(v).match(/.{8}/g).join(' '))+'">'+oct(v,i)+'</div></div>').join('')+'</div></div>';
}
function rangeInfo(ip,s,p){
  const n=parseIPv4(s.network),end=parseIPv4(s.broadcast),bounded=end-n,position=bounded===0?50:(ip-n)/bounded*100;
  const state=p>=31?(p===31?'点对点有效端点':'单一主机地址'):ip===n?'输入 IP 是网络地址':ip===end?'输入 IP 是广播地址':'输入 IP 属于子网主机范围';
  return '<div class="sn-range-label"><span><b>起点</b><code>'+s.network+'</code></span><span><b>'+(p>=31?'范围上界':'广播端点')+'</b><code>'+s.broadcast+'</code></span></div>'+
    '<div class="sn-number-line" role="img" aria-label="'+esc(state+'；在地址范围中的位置 '+fmt(ip-n+1)+' / '+fmt(s.addressCount))+'"><span class="sn-track"></span><span class="sn-marker" style="--sn-pos:'+position.toFixed(6)+'%"></span></div>'+
    '<div class="sn-range-location"><span>输入 <code>'+formatIPv4(ip)+'</code></span><strong>'+esc(state)+'</strong></div>';
}
export function mountSubnet(root){
  const host=root.ownerDocument.createElement('section');host.className='sn-lab';host.setAttribute('aria-label','IPv4 子网划分实验工作台');root.replaceChildren(host);
  host.innerHTML='<section class="sn-panel sn-input-panel"><header class="sn-panel-head"><div><h3>网络计算器</h3><p>修改 IPv4 与子网前缀，实时观察位运算结果。</p></div><span class="sn-chip">32 BIT / IPv4</span></header>'+
    '<div class="sn-config"><label>IPv4 地址<input type="text" data-c="ip" value="192.0.2.130" autocomplete="off" spellcheck="false" aria-label="IPv4 地址" placeholder="192.0.2.130"></label><label>前缀 / 子网掩码<input type="text" data-c="prefix" value="/26" autocomplete="off" spellcheck="false" aria-label="前缀或子网掩码" placeholder="/26 或 255.255.255.192"></label></div><div class="sn-slider"><label>前缀长度 <output data-f="prefixOut">/26</output></label><input aria-label="CIDR 前缀长度" data-c="slider" type="range" min="0" max="32" value="26"><div class="sn-ticks"><span>/0</span><span>/8</span><span>/16</span><span>/24</span><span>/32</span></div></div>'+
    '<div class="sn-examples" aria-label="示例地址">'+examples.map(([label],i)=>'<button type="button" data-example="'+i+'">'+esc(label)+'</button>').join('')+'</div><p class="sn-error" data-f="error" role="alert" hidden></p></section>'+
    '<div data-f="result"><div class="sn-stats" data-f="stats"></div><section class="sn-panel"><header class="sn-panel-head"><div><h3>拆解二进制</h3><p>IP ∧ 子网掩码 = 网络地址；将主机位全部置 1 可得地址范围上界（/32 无主机位）。</p></div><span class="sn-chip">BITWISE AND</span></header><div class="sn-binary" data-f="binary"></div><div class="sn-explain" data-f="explain"></div></section>'+
    '<section class="sn-panel sn-range"><header class="sn-panel-head"><div><h3>地址范围</h3><p>在这个子网内定位你输入的 IP。</p></div></header><div class="sn-line-section" data-f="range"></div><div class="sn-hosts" data-f="hosts"></div><div class="sn-note" data-f="note"></div></section>'+
    '<section class="sn-panel"><header class="sn-panel-head"><div><h3>等长子网划分</h3><p>从主机位借位，创建多个地址块，子网之间互不重叠。</p></div><span class="sn-chip">FLSM</span></header><div class="sn-split-config"><label>原网络 <strong data-f="original"></strong></label><label class="sn-split-label">目标前缀<select data-c="target" aria-label="目标子网前缀"></select></label></div><div class="sn-split-metrics" data-f="splitMetrics"></div>'+
    '<div class="sn-table-scroll" tabindex="0" role="region" aria-label="子网划分表"><table class="sn-table"><thead><tr><th>子网</th><th>网络 / 前缀</th><th>首个地址</th><th>最后地址</th><th>范围上界</th><th>主机数</th></tr></thead><tbody data-f="rows"></tbody></table></div>'+
    '<div class="sn-pagination"><div class="sn-pagebuttons"><button type="button" data-a="first" aria-label="首页">首页</button><button type="button" data-a="prev" aria-label="上一页">上一页</button><output data-f="pageText"></output><button type="button" data-a="next">下一页</button><button type="button" data-a="last">末页</button></div><label>跳至第 <input type="number" aria-label="子网页码" data-c="page" min="1" step="1" value="1"> 页</label></div><p class="sn-page-note" data-f="splitNote"></p></section></div>'+
    '<details class="sn-panel sn-reading"><summary>模型边界与阅读资料</summary><p>本工具使用严格点分十进制 IPv4、连续的 CIDR 掩码和等长子网划分。所有地址范围皆为位运算意义，普通 /0–/30 按网络地址和广播地址保留的教学惯例计算；/31 使用 RFC 3021 点到点语义，/32 表示单个地址。注意保留地址范围、实际链路类型和路由策略可能使地址不可分配。</p><p><a href="https://www.rfc-editor.org/rfc/rfc4632" target="_blank" rel="noreferrer">RFC 4632 · CIDR</a>　<a href="https://www.rfc-editor.org/rfc/rfc3021" target="_blank" rel="noreferrer">RFC 3021 · /31 点对点链路</a></p></details>';
  const find=(k,t='f')=>host.querySelector('[data-'+t+'="'+k+'"]');
  const fs=Object.fromEntries(['prefixOut','result','error','stats','binary','explain','range','hosts','note','original','splitMetrics','rows','pageText','splitNote'].map(k=>[k,find(k)]));
  const cs=Object.fromEntries(['ip','prefix','slider','target','page'].map(k=>[k,find(k,'c')]));
  const bs=Object.fromEntries(['first','prev','next','last'].map(k=>[k,find(k,'a')]));
  let current=null, page=1, target=28;
  function stat(label,value,description){return '<div class="sn-stat"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong><span>'+esc(description)+'</span></div>';}
  function renderSplit(){
    if(!current)return;
    const {subnet:s,p}=current;
    const count=2**(target-p),pages=Math.ceil(count/PAGE_SIZE);page=Math.min(pages,Math.max(1,page));
    const data=splitSubnet(s.network,p,target,(page-1)*PAGE_SIZE,PAGE_SIZE);
    fs.original.textContent=s.network+'/'+p;
    fs.splitMetrics.innerHTML=stat('借位数',target-p+' 位','新前缀 − 原前缀')+stat('生成的子网数',fmt(count),'2^'+(target-p))+stat('每个子网地址数',fmt(data.childSize),'2^'+(32-target));
    fs.rows.innerHTML=data.rows.map(row=>'<tr><td>'+fmt(row.index+1)+'</td><th scope="row">'+row.network+'/'+target+'</th><td>'+row.firstHost+'</td><td>'+row.lastHost+'</td><td>'+row.broadcast+'</td><td>'+fmt(row.usableHosts)+'</td></tr>').join('');
    const headings = fs.rows.closest('table').tHead.rows[0].cells;
    for (const tr of fs.rows.rows) {
      for (const cell of tr.cells) cell.dataset.label = headings[cell.cellIndex].textContent;
    }
    fs.pageText.textContent=fmt(page)+' / '+fmt(pages);
    cs.page.value=String(page);cs.page.max=String(pages);
    bs.prev.disabled=bs.first.disabled=page===1;bs.next.disabled=bs.last.disabled=page===pages;
    fs.splitNote.textContent='共 '+fmt(count)+' 个等长子网，每页至多 '+PAGE_SIZE+' 个。'+(target>=31?(target===31?'每个 /31 仅按点对点链路语义计算。':'每个 /32 表示一个地址。'):'首个、最后地址列为通常可分配主机地址范围，范围上界是广播地址。');
  }
  function invalidate(message,bad){
    current=null;fs.error.textContent=message;fs.error.hidden=false;fs.result.hidden=true;
    cs.ip.setAttribute('aria-invalid',String(bad==='ip'));cs.prefix.setAttribute('aria-invalid',String(bad==='prefix'));
  }
  function render(){
    let ip,p;
    try{ip=parseIPv4(cs.ip.value);}catch(err){invalidate(err.message,'ip');return;}
    try{p=parsePrefix(cs.prefix.value);}catch(err){invalidate(err.message,'prefix');return;}
    fs.error.hidden=true;fs.result.hidden=false;cs.ip.setAttribute('aria-invalid','false');cs.prefix.setAttribute('aria-invalid','false');
    const before=current?.p;current={ip,p,subnet:subnetOf(cs.ip.value,p)};const s=current.subnet;
    cs.slider.value=String(p);fs.prefixOut.textContent='/'+p;
    cs.slider.setAttribute('aria-valuetext','/'+p);
    fs.stats.innerHTML=stat('网络地址 / 前缀',s.network+'/'+p,'主机位清零')+stat('子网掩码',s.mask,p+' 个连续的 1')+stat('地址总数',fmt(s.addressCount),'2^'+(32-p))+stat('理论主机数',fmt(s.usableHosts),p>=31?(p===31?'RFC 3021 点对点':'单一主机路由'):'理论地址数 − 2');
    fs.binary.innerHTML=binaryGrid(ip,s,p);
    fs.explain.innerHTML='<span><strong>1.</strong> 保留前 '+p+' 位（网络位）</span><span><strong>2.</strong> 清零剩下 '+(32-p)+' 位（主机位）</span><span><strong>3.</strong> 得到 <code>'+s.network+'/'+p+'</code></span>';
    fs.range.innerHTML=rangeInfo(ip,s,p);
    fs.hosts.innerHTML=stat('首个可用主机地址',s.firstHost,p>=31?'端点 / 主机':'网络地址 + 1')+stat('最后可用主机地址',s.lastHost,p>=31?'端点 / 主机':'广播地址 − 1')+stat(p>=31?'数学范围上界':'广播地址',s.broadcast,p===32?'没有主机位':'主机位全部为 1');
    fs.note.innerHTML=semantics(p);
    if(before!==p){
      target=Math.min(32,p+2);
      cs.target.innerHTML=Array.from({length:33-p},(_,i)=>'<option value="'+(i+p)+'">/'+(i+p)+' · 借 '+i+' 位</option>').join('');
      cs.target.value=String(target);
    }
    page=1;renderSplit();
    host.querySelectorAll('[data-example]').forEach(el=>{const ex=examples[Number(el.dataset.example)];el.setAttribute('aria-pressed',String(ex[1]===formatIPv4(ip)&&Number(ex[2])===p));});
  }
  function click(ev){
    const btn=ev.target.closest('button');if(!btn || !host.contains(btn))return;
    if(btn.hasAttribute('data-example')){
      const ex=examples[Number(btn.dataset.example)];cs.ip.value=ex[1];cs.prefix.value='/'+ex[2];render();return;
    }
    if(!current)return;
    const pages=Math.ceil((2**(target-current.p))/PAGE_SIZE);
    switch(btn.dataset.a){case 'first':page=1;break;case 'prev':page--;break;case 'next':page++;break;case 'last':page=pages;break;default:return;}
    renderSplit();
  }
  function input(ev){
    if(ev.target===cs.slider){cs.prefix.value='/'+cs.slider.value;render();}
    else if(ev.target===cs.ip || ev.target===cs.prefix)render();
  }
  function change(ev){
    if(!current)return;
    if(ev.target===cs.target){target=Number(cs.target.value);page=1;renderSplit();}
    else if(ev.target===cs.page){const raw=Number(cs.page.value);page=Number.isFinite(raw)&&raw>=1?Math.floor(raw):1;renderSplit();}
  }
  host.addEventListener('click',click);host.addEventListener('input',input);host.addEventListener('change',change);
  render();
  return ()=>{host.removeEventListener('click',click);host.removeEventListener('input',input);host.removeEventListener('change',change);host.remove();};
}
