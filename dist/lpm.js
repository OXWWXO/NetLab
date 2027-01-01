import { parseIPv4, formatIPv4, maskFor, subnetOf } from './ipv4.js';

/**
 * NetLab longest-prefix lookup — IPv4 forwarding, not control-plane route selection.
 * Installed forwarding table: one row per canonical CIDR.
 * Metrics are illustrative only; equal canonical prefixes are rejected. A router
 * must select/resolve equal prefixes (or ECMP) before/while building its FIB.
 */
const asBits=n=>(n>>>0).toString(2).padStart(32,'0');
const unsignedAnd=(a,b)=>(a&b)>>>0;
export function normalizeRoute(route) {
  const m=typeof route?.cidr==='string' && route.cidr.trim().match(/^([^/]+)\/(0|[1-9][0-9]?)$/);
  if(!m) throw new RangeError('请输入 CIDR，例如 10.1.2.0/24');
  const ip=parseIPv4(m[1]), prefix=Number(m[2]), mask=maskFor(prefix);
  const network=unsignedAnd(ip,mask);
  const iface=String(route.iface??'').trim();
  const next=String(route.nextHop??'').trim();
  if(!iface||iface.length>24) throw new RangeError('出接口必须是 1–24 个字符');
  const nextHop=next==='直连' ? '直连' : formatIPv4(parseIPv4(next));
  const rawMetric=String(route.metric??'0').trim();
  if(!/^(0|[1-9][0-9]*)$/.test(rawMetric) || Number(rawMetric)>65535)
    throw new RangeError('示意度量值必须是 0–65535 的整数');
  const networkText=subnetOf(formatIPv4(ip),prefix).network;
  return {
    original:route.cidr.trim(), canonical:`${networkText}/${prefix}`,
    network, prefix, mask, nextHop, iface, metric:Number(rawMetric), hostBits:ip!==network
  };
}
export function simulateLpm(destination, routes) {
  const ip=parseIPv4(destination);
  if(!Array.isArray(routes))throw new TypeError('路由表须为数组');
  const entries=routes.map(normalizeRoute), seen=new Set();
  for(const entry of entries) {
    if(seen.has(entry.canonical)) throw new RangeError(`存在重复前缀 ${entry.canonical}，请仅保留一条已选路由`);
    seen.add(entry.canonical);
  }
  let winner=null;
  const frames=[{step:0,kind:'ready',candidate:null,best:null,evaluated:0}];
  const candidates=entries.map((entry,index)=>{
    const masked=unsignedAnd(ip,entry.mask), matches=masked===entry.network;
    const candidate={entry,index,masked,matches};
    let decision='不匹配';
    if(matches&&(!winner||entry.prefix>winner.entry.prefix)){
      decision=winner?'更长前缀，替换当前结果':'首次匹配，记为候选';
      winner=candidate;
    } else if(matches)decision='匹配，但前缀较短';
    frames.push({step:index+1,kind:'compare',candidate,best:winner,decision,evaluated:index+1});
    return candidate;
  });
  frames.push({step:entries.length+1,kind:'result',candidate:winner,best:winner,evaluated:entries.length});
  return {destination:formatIPv4(ip),ip,entries,candidates,winner,frames};
}
export const longestPrefixMatch=(destination,routes)=>simulateLpm(destination,routes).winner?.entry??null;

const route=(cidr,nextHop,iface,metric)=>({cidr,nextHop,iface,metric:String(metric)});
const PRESETS={
  overlap:{
    name:'重叠前缀 · /0–/32', destination:'10.42.7.13',
    note:'/0、/8、/16、/24 都匹配，最后的 /32 才是赢家。先来的路线、度量最小的路线并不优先。',
    routes:[route('0.0.0.0/0','192.0.2.1','GE0/0',1),
      route('10.0.0.0/8','192.0.2.2','GE0/1',2),
      route('10.42.0.0/16','192.0.2.3','GE0/2',5),
      route('10.42.7.9/24','192.0.2.4','GE0/3',12),
      route('10.42.7.13/32','直连','GE0/4',99),
      route('10.42.8.0/24','192.0.2.9','GE0/5',1)]
  },
  missing:{
    name:'无默认路由 · 找不到目的地',destination:'203.0.113.44',
    note:'目标不属于任何表项时，查表无结果，转发失败。更换目的 IP 或新增默认路由再比较。',
    routes:[route('10.0.0.0/8','192.0.2.1','GE0/0',1),
      route('192.168.0.0/16','192.0.2.2','GE0/1',5),
      route('172.16.0.0/12','192.0.2.3','GE0/2',10)]
  },
  high:{
    name:'跨八位组 · /21 与 /27',destination:'192.168.19.65',
    note:'前缀不必是 8 的倍数。关注第 3/4 个八位组的部分比特；包含高位 1 的 IPv4 地址仍按无符号 32 位处理。',
    routes:[route('0.0.0.0/0','192.0.2.1','GE0/0',1),
      route('192.168.0.0/16','192.0.2.2','GE0/1',4),
      route('192.168.19.99/21','192.0.2.3','GE0/2',7),
      route('192.168.19.65/27','直连','GE0/3',12),
      route('192.168.19.96/27','直连','GE0/4',2)]
  }
};
const html = document => document.createElement.bind(document);

export function mountLpm(root) {
  const doc=root.ownerDocument, el=html(doc);
  root.innerHTML=`
  <section class="lpm-lab" aria-label="最长前缀匹配实验">
    <section class="lpm-panel lpm-setup" aria-label="实验配置">
      <label>目的 IPv4 地址<input id="lpm-ip" inputmode="decimal" autocomplete="off" maxlength="40" spellcheck="false" placeholder="10.42.7.13"></label>
      <label>预设场景<select id="lpm-preset">
        <option value="overlap">重叠前缀 · /0–/32</option><option value="missing">无默认路由</option><option value="high">跨八位组 · /21 与 /27</option><option value="custom">自定义</option>
      </select></label>
      <button type="button" id="lpm-reset-routes">重置场景</button>
      <p class="lpm-hint" id="lpm-hint"></p>
      <p class="lpm-error" id="lpm-error" role="alert" hidden></p>
    </section>

    <section class="lpm-panel lpm-player" aria-label="播放控制">
      <div class="lpm-player-row">
        <div class="lpm-play-buttons">
          <button type="button" id="lpm-first">回到起点</button>
          <button type="button" id="lpm-prev">上一步</button>
          <button type="button" class="lpm-primary" id="lpm-play">自动播放</button>
          <button type="button" id="lpm-next">下一步</button>
          <button type="button" id="lpm-last">查看结果</button>
        </div>
        <label>步速<select id="lpm-speed"><option value="1500">慢速</option><option value="850" selected>标准</option><option value="350">快速</option></select></label>
      </div>
      <div class="lpm-scrub"><span>查表进度</span><input aria-label="查表进度" type="range" min="0" max="1" value="0" id="lpm-seek"><output id="lpm-progress">0 / 0</output></div>
    </section>

    <div class="lpm-stack">
      <section class="lpm-panel lpm-binary" aria-label="逐位比较">
        <div class="lpm-heading"><div><small>IPv4 · BITWISE AND</small><h3>逐位匹配检查</h3></div><span class="lpm-pill" id="lpm-prefix-badge">32 bit</span></div>
        <div class="lpm-legend"><i class="lpm-key lpm-key-prefix"></i>参与匹配的前缀位 <i class="lpm-key lpm-key-host"></i>忽略的主机位 <i class="lpm-key lpm-key-diff"></i>不一致</div>
        <div id="lpm-bitboard" class="lpm-bitboard"></div>
        <div class="lpm-equation" id="lpm-equation"></div>
        <p class="lpm-step-explain" id="lpm-step-explain"></p>
      </section>
      <section class="lpm-panel lpm-result" aria-label="查表结果" aria-live="polite">
        <small>LOOKUP RESULT</small>
        <h3 id="lpm-result-caption">查表待开始</h3>
        <strong id="lpm-winner" class="lpm-winner">—</strong>
        <div id="lpm-result-body"></div>
        <p id="lpm-result-note" class="lpm-hint"></p>
      </section>
    </div>

    <section class="lpm-panel lpm-routes" aria-label="可编辑的路由表">
      <div class="lpm-heading"><div><small>FORWARDING TABLE</small><h3>候选转发表</h3></div><button class="lpm-primary" type="button" id="lpm-add">＋ 新增表项</button></div>
      <p class="lpm-hint">按表项顺序演示比较，必须扫描所有项目。度量仅用于示意，查找不以它排序；重复的规范化前缀不允许同时安装。点击状态可跳至这一项。</p>
      <div class="lpm-table-scroll" tabindex="0" aria-label="路由表"><table>
        <thead><tr><th scope="col">目的网络 / 前缀</th><th scope="col">下一跳</th><th scope="col">出接口</th><th scope="col">度量</th><th scope="col">匹配状态</th><th scope="col"><span class="lpm-sr-only">删除表项</span></th></tr></thead>
        <tbody id="lpm-rows"></tbody>
      </table></div>
      <p class="lpm-empty" id="lpm-empty" hidden>转发表没有表项；可以新增，或查看无匹配结果。</p>
    </section>
    <details class="lpm-panel lpm-notes">
      <summary>原理与教学模型边界</summary>
      <p>目的地址 D 和每个表项掩码 M 做按位与；若 (D &amp; M) == 网络地址 N，则匹配。匹配项中前缀位数最多者获胜，而不是路由表第一行，也不是度量最小者。/0 匹配任何目的地址，/32 只匹配该地址本身。</p>
      <p>这里是已安装转发表的单次查找，不模拟路由协议生成或选择候选路由。实际系统可能依据行政距离、度量等选出相同前缀的路由，或执行 ECMP；本实验要求每个规范化前缀仅有一个条目，教学演示使用线性扫描，不代表真实设备内部查找算法。无匹配时无法按本表转发，实际设备可能产生 ICMP 不可达消息，受具体情况约束。</p>
      <p>参考：<a href="https://www.rfc-editor.org/rfc/rfc1812#section-5.2.4.3" rel="noopener noreferrer" target="_blank">RFC 1812 §5.2.4.3</a>。输入与计算全在浏览器本地，未发送真实数据包。</p>
    </details>
  </section>`;
  const $=id=>root.querySelector('#lpm-'+id);
  let scenario='overlap', rows=[], simulation=null, index=0, timer=null, disposed=false;
  let rowElements=[];
  const MAX_ROUTES=20;
  const ip=$('ip'), preset=$('preset'), seek=$('seek'), playerId=['first','prev','play','next','last'];
  function stop() {if(timer!==null){clearInterval(timer);timer=null;}$('play').textContent='自动播放';$('play').setAttribute('aria-pressed','false');}
  function selectScenario(key){
    if(!Object.hasOwn(PRESETS,key))return;
    stop();scenario=key;preset.value=key;
    const p=PRESETS[key];ip.value=p.destination;rows=p.routes.map(r=>({...r}));$('hint').textContent=p.note;
    buildRows();refresh();
  }
  function markCustom(){
    preset.value='custom';
    $('hint').textContent='已修改输入。重跑比较，观察掩码只保留前缀位；删除 /0 可观察查表失败。';
  }
  function buildRows(){
    rowElements=[];
    $('rows').replaceChildren();
    rows.forEach((r,i)=>{
      const tr=el('tr');tr.dataset.index=i;
      const status=el('button');status.type='button';status.className='lpm-row-status';
      status.setAttribute('aria-label',`比较第 ${i+1} 个路由表项`);
      status.addEventListener('click',()=>go(i+1));
      const methods=[
        ['cidr','目的网络 / 前缀','10.0.0.0/8'],['nextHop','下一跳','192.0.2.1 或 直连'],
        ['iface','出接口','GE0/1'],['metric','度量','0']
      ];
      const inputs={};
      let normalized;
      for(const [key,label,placeholder] of methods){
        const td=el('td'), input=el('input');input.type='text';input.autocomplete='off';input.spellcheck=false;
        input.maxLength=key==='cidr'?42:key==='metric'?8:key==='iface'?40:40;
        if(key==='metric')input.inputMode='numeric';
        if(key==='nextHop')input.inputMode='text';
        input.placeholder=placeholder;input.setAttribute('aria-label',`第 ${i+1} 项 ${label}`);input.value=r[key];
        input.addEventListener('input',()=>{r[key]=input.value;markCustom();refresh();});
        td.dataset.label=label;
        inputs[key]=input;td.append(input);
        if(key==='cidr'){
          normalized=el('span');normalized.className='lpm-normalized';normalized.id=`lpm-normalized-${i}`;
          input.setAttribute('aria-describedby',normalized.id);td.append(normalized);
        }
        tr.append(td);
      }
      const s=el('td');s.append(status);tr.append(s);
      const d=el('td'), del=el('button');del.type='button';del.textContent='删除';del.className='lpm-delete';
      del.setAttribute('aria-label',`删除第 ${i+1} 个路由表项`);
      del.addEventListener('click',()=>{rows.splice(i,1);markCustom();buildRows();refresh();rowElements[Math.min(i,rowElements.length-1)]?.inputs.cidr.focus();});
      d.append(del);tr.append(d);$('rows').append(tr);
      rowElements.push({tr,status,normalized,inputs});
    });
    $('add').disabled=rows.length>=MAX_ROUTES;
    $('add').textContent=rows.length>=MAX_ROUTES?'已达 20 项上限':'＋ 新增表项';
    $('empty').hidden=rows.length!==0;
  }
  function validate(){
    const issues=[], seen=new Map();
    try{parseIPv4(ip.value);ip.setAttribute('aria-invalid','false');}
    catch(e){issues.push(`目的地址：${e.message}`);ip.setAttribute('aria-invalid','true');}
    rows.forEach((r,i)=>{
      const ref=rowElements[i];ref.normalized.classList.remove('lpm-invalid-text');
      for(const inp of Object.values(ref.inputs))inp.setAttribute('aria-invalid','false');
      try{
        const entry=normalizeRoute(r);
        ref.normalized.textContent=entry.hostBits?`已规范化：${entry.canonical}`:`网络：${entry.canonical}`;
        if(seen.has(entry.canonical)){
          const previous=seen.get(entry.canonical);
          issues.push(`第 ${previous+1} / ${i+1} 项的规范化前缀重复：${entry.canonical}`);
          for(const j of [previous,i]){
            const rr=rowElements[j];rr.inputs.cidr.setAttribute('aria-invalid','true');
            rr.normalized.classList.add('lpm-invalid-text');rr.normalized.textContent=`前缀重复：${entry.canonical}`;
          }
        }else seen.set(entry.canonical,i);
      }catch(e){
        issues.push(`第 ${i+1} 项：${e.message}`);
        // Validate each editable field separately so a wrong next hop never marks CIDR as invalid.
        const valid=(test)=>{try{test();return true;}catch{return false;}};
        const fieldIsValid={
          cidr:valid(()=>normalizeRoute({...r,nextHop:'直连',iface:'test',metric:'0'})),
          nextHop:valid(()=>r.nextHop.trim()==='直连'||parseIPv4(r.nextHop)),
          iface:Boolean(r.iface.trim().length&&r.iface.trim().length<=24),
          metric:/^(0|[1-9][0-9]*)$/.test(r.metric.trim())&&Number(r.metric)<=65535
        };
        for(const [key,ok] of Object.entries(fieldIsValid))ref.inputs[key].setAttribute('aria-invalid',String(!ok));
        ref.normalized.classList.add('lpm-invalid-text');ref.normalized.textContent=e.message;
      }
    });
    return issues;
  }
  function refresh(){
    stop();index=0;simulation=null;
    const issues=validate();
    if(!issues.length)try{simulation=simulateLpm(ip.value,rows);}catch(e){issues.push(e.message);}
    $('error').hidden=!issues.length;$('error').textContent=issues.length?issues.join('；'):'';
    seek.max=String(simulation?.frames.length-1||0);seek.value='0';render();
  }
  function go(next){
    stop();
    if(!simulation)return;
    index=Math.max(0,Math.min(next,simulation.frames.length-1));render();
  }
  function autoplay(){
    if(!simulation||disposed)return;
    if(timer!==null){stop();return;}
    if(index===simulation.frames.length-1)index=0;
    $('play').textContent='暂停';$('play').setAttribute('aria-pressed','true');
    timer=setInterval(()=>{
      if(disposed||!simulation){stop();return;}
      index=Math.min(index+1,simulation.frames.length-1);
      if(index===simulation.frames.length-1)stop();
      render();
    },Number($('speed').value));
    render();
  }
  function bitRow(label,number,prefix,other){
    const row=el('div');row.className='lpm-bit-row';
    const heading=el('span');heading.className='lpm-bit-label';heading.textContent=label;
    const decimal=el('span');decimal.textContent=formatIPv4(number);decimal.className='lpm-decimal';heading.append(decimal);
    const bits=el('div');bits.className='lpm-bits';bits.setAttribute('aria-label',asBits(number).match(/.{8}/g).join(' '));
    const value=asBits(number), comparison=other==null?null:asBits(other);
    for(let octet=0;octet<4;octet++){
      const oct=el('div');oct.className='lpm-octet';
      for(let j=0;j<8;j++){
        const k=octet*8+j,bit=el('span');bit.className='lpm-bit '+(k<prefix?'lpm-prefix':'lpm-host');
        if(comparison&&k<prefix&&comparison[k]!==value[k])bit.classList.add('lpm-diff');
        bit.textContent=value[k];bit.setAttribute('aria-hidden','true');oct.append(bit);
      }
      bits.append(oct);
    }
    row.append(heading,bits);return row;
  }
  function renderBitboard(frame){
    const board=$('bitboard');board.replaceChildren();delete $('equation').dataset.matches;
    if(!simulation){
      const msg=el('p');msg.className='lpm-placeholder';msg.textContent='修正上方输入后即可进行 32 位二进制比较。';board.append(msg);
      $('prefix-badge').textContent='输入无效';$('equation').textContent='—';$('step-explain').textContent='';return;
    }
    const candidate=frame.candidate;
    if(!candidate){
      $('prefix-badge').textContent='32 bit';
      board.append(bitRow('目的地址 D',simulation.ip,0));
      const msg=el('p');msg.className='lpm-placeholder';
      msg.textContent=frame.kind==='result'?'无匹配项；可返回前面的单步比较，或编辑转发表重新开始。':'点击“下一步”，显示当前表项掩码与逐位比较结果。';board.append(msg);
      $('equation').textContent=frame.kind==='result'?'无匹配项 → 无可用路由':'D & M = ?';
      $('step-explain').textContent=frame.kind==='result'?'没有一条路由满足匹配条件，当前转发表无法转发。':'逐项寻找匹配的表项，并保存已见到的最长前缀。';
      return;
    }
    const {entry,masked,matches}=candidate;
    $('prefix-badge').textContent=`/${entry.prefix} · ${entry.prefix} 位前缀`;
    board.append(bitRow('目的地址 D',simulation.ip,entry.prefix,entry.network),
      bitRow('子网掩码 M',entry.mask,entry.prefix),
      bitRow('按位与 D & M',masked,entry.prefix,entry.network),
      bitRow('表项网络 N',entry.network,entry.prefix,masked));
    $('equation').textContent=`${formatIPv4(masked)} ${matches?'=':'≠'} ${formatIPv4(entry.network)} · ${matches?'匹配':'不匹配'}`;
    $('equation').dataset.matches=String(matches);
    $('step-explain').textContent=frame.kind==='result'
      ?`所有表项均已检查，${entry.canonical} 是最长的匹配前缀。`
      :`第 ${candidate.index+1} 项 · ${entry.canonical} · ${frame.decision}。`;
  }
  function renderResult(frame){
    const note=$('result-note'), result=$('result-body'), resultPanel=result.closest('.lpm-result');
    resultPanel.dataset.kind=frame?.kind??'invalid';
    result.replaceChildren();
    if(!simulation){
      resultPanel.dataset.hasMatch='false';
      $('result-caption').textContent='输入待修正';$('winner').textContent='—';note.textContent='修正输入后自动重置到查表起点。';return;
    }
    const best=frame.best, finished=frame.kind==='result';
    $('result-caption').textContent=finished?(best?'最终转发决策':'找不到匹配路由'):(best?'当前最长匹配':'尚无匹配候选');
    $('winner').textContent=best?.entry.canonical??'—';
    resultPanel.dataset.hasMatch=String(Boolean(best));
    if(best){
      const dl=el('dl');
      for(const [key,value] of [['下一跳',best.entry.nextHop],['出接口',best.entry.iface],['前缀长度',`${best.entry.prefix} bit`],['示意度量',`${best.entry.metric}（不参与查找）`]]){
        const div=el('div'),dt=el('dt'),dd=el('dd');dt.textContent=key;dd.textContent=value;div.append(dt,dd);dl.append(div);
      }
      result.append(dl);
    } else {
      const p=el('p');p.className='lpm-no-route';p.textContent=finished?'当前转发表无可用路由。':'还没有比较到匹配的路由。';result.append(p);
    }
    note.textContent=finished?(best?'已检查全部表项，最长前缀获胜。':'如果安装 /0，它会匹配所有目的地址。'):`已比较 ${frame.evaluated} / ${rows.length} 项；最终结果尚未确定。`;
  }
  function render(){
    if(disposed)return;
    const frame=simulation?.frames[index];
    const max=(simulation?.frames.length??1)-1;
    seek.max=String(max);seek.value=String(index);seek.disabled=!simulation;
    $('progress').textContent=`${index} / ${max}`;
    playerId.forEach(k=>$(k).disabled=!simulation||(k==='first'||k==='prev'?index===0:k==='next'||k==='last'?index===max:false));
    rowElements.forEach((ref,i)=>{
      const candidate=simulation?.candidates[i], evaluated=frame?.evaluated>i;
      const best=frame?.best?.index===i, current=frame?.kind==='compare'&&frame?.candidate?.index===i;
      ref.tr.classList.toggle('lpm-current-row',Boolean(current));
      ref.tr.classList.toggle('lpm-best-row',Boolean(best));
      const status=!simulation?'待修正':!evaluated?'待比较':best?(frame.kind==='result'?'最终匹配':'当前最长'):candidate.matches?'匹配':'不匹配';
      ref.status.textContent=status;
      ref.status.dataset.state=best?'best':evaluated?(candidate.matches?'match':'miss'):'pending';
      ref.status.disabled=!simulation;
      if(current)ref.status.setAttribute('aria-current','step');else ref.status.removeAttribute('aria-current');
    });
    renderBitboard(frame);renderResult(frame);
  }
  ip.addEventListener('input',()=>{markCustom();refresh()});
  preset.addEventListener('change',()=>{if(preset.value==='custom'){markCustom();return;}selectScenario(preset.value);});
  $('reset-routes').addEventListener('click',()=>selectScenario(scenario));
  $('add').addEventListener('click',()=>{
    if(rows.length>=MAX_ROUTES)return;
    const used=new Set(rows.flatMap(r=>{try{return [normalizeRoute(r).canonical];}catch{return [];}}));
    let last=1;while(used.has(`198.51.100.${last}/32`))last++;
    rows.push(route(`198.51.100.${last}/32`,'直连','GE0/6',10));
    markCustom();buildRows();refresh();rowElements.at(-1).inputs.cidr.focus();
  });
  $('first').addEventListener('click',()=>go(0));$('prev').addEventListener('click',()=>go(index-1));
  $('next').addEventListener('click',()=>go(index+1));$('last').addEventListener('click',()=>go(simulation?.frames.length-1));
  $('play').addEventListener('click',autoplay);
  $('speed').addEventListener('change',()=>{if(timer!==null){stop();autoplay();}});
  seek.addEventListener('input',()=>go(Number(seek.value)));
  selectScenario(scenario);
  return ()=>{stop();disposed=true;root.replaceChildren();};
}
