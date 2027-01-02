import {createReplay} from './replay.js';
import { simulateRip } from './rip.js';
import { simulateOspf } from './ospf.js';
import {parseNetwork} from './practice.js';

// All experiments are deterministic, browser-local and independent of wall time.
const scenarios = {
  diamond: {
    name: '双通道 · 跳数与代价',
    question: '从 A 到 D：两跳的路，一定比三跳的路更优吗？',
    note: '上方 A–B–D 只有两跳，但总代价是 10；下方 A–C–E–D 有三跳，总代价只有 3。',
    nodes: [['A',82,156],['B',318,64],['C',230,241],['E',430,241],['D',562,146]],
    links: [['A','B',5],['B','D',5],['A','C',1],['C','E',1],['E','D',1]],
    start: 'A', target: 'D', fault: {rip:'B-D',ospf:'D-E'}
  },
  chain: {
    name: '单链 · 网络分区',
    question: '如果中间唯一的一条链路断开，消息会立刻传遍全网吗？',
    note: '四台路由器通过三段链路串在一起。断开 B–C，观察 A 和 D 何时才知道对端不可达。',
    nodes: [['A',74,198],['B',236,116],['C',414,204],['D',568,120]],
    links:[['A','B',1],['B','C',1],['C','D',1]],
    start:'A',target:'D',fault:{rip:'B-C',ospf:'B-C'}
  },
  ring: {
    name: '环形 · 备用路径',
    question: '一条常用链路断开后，另一侧的路径能否接手转发？',
    note: '在有冗余的环网上观察绕行。也可以改动链路代价，再比较 SPF 路径与最少跳数路径。',
    nodes:[['A',105,177],['B',226,68],['C',421,73],['D',540,190],['E',330,245]],
    links:[['A','B',1],['B','C',2],['C','D',1],['D','E',4],['E','A',2]],
    start:'A',target:'C',fault:{rip:'A-B',ospf:'A-B'}
  }
};
const esc = x => String(x ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const linkId = (a,b)=>[a,b].sort().join('-');
const clone = x => JSON.parse(JSON.stringify(x));
function makeTopology(key){
  return {nodes:scenarios[key].nodes.map(([id,x,y])=>({id,x,y})),
    links:scenarios[key].links.map(([a,b,cost])=>({id:linkId(a,b),a,b,cost,up:true}))};
}
const bounded = (v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const opt = (value,label,selected)=>'<option value="'+esc(value)+'"'+(value===selected?' selected':'')+'>'+esc(label)+'</option>';
const icons = {
  play:'<path d="m8 4 10 8-10 8z" fill="currentColor" stroke="none"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  back:'<path d="M6 5v14m12-14L9 12l9 7z"/>',
  next:'<path d="M18 5v14M6 5l9 7-9 7z"/>',
  restart:'<path d="M4 10a8 8 0 1 1 1 7M4 5v5h5"/>',
  cut:'<path d="m9 4 1 4m-6 0 4 2m3 3-2 2a3.5 3.5 0 0 1-5-5l2-2m6 2 3-3a3.5 3.5 0 1 1 5 5l-3 3M3 21 21 3"/>',
  point:'<path d="M3 12h5m8 0h5M12 3v5m0 8v5"/><circle cx="12" cy="12" r="6"/>'
};
const icon=k=>'<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+icons[k]+'</svg>';
let saved=null, sequence=0;
function traceRoute(top,frame,start,target,proto){
  if(start===target)return {nodes:[start],edges:[],ok:true,text:start+'（本机）'};
  const path=[start],edges=[],limit=top.nodes.length;
  let cur=start;
  const rows=frame.table||[];
  for(let i=0;i<limit;i++){
    const row=rows.find(r=>r.router===cur&&r.destination===target);
    if(!row||!row.nextHop||row.nextHop==='—'||!Number.isFinite(Number(row.cost))||(proto==='rip'&&Number(row.cost)>=16)){
      return {nodes:path,edges,ok:false,text:path.length>1?path.join(' → ')+' · 转发中断':'当前无可用路由'};
    }
    const next=row.nextHop;
    const link=top.links.find(e=>(e.a===cur&&e.b===next)||(e.a===next&&e.b===cur));
    if(!link||!(frame.linkStates?.[link.id]??link.up))return {nodes:path,edges,ok:false,text:path.join(' → ')+' · 下一跳链路已断'};
    edges.push(link.id);
    if(path.includes(next))return {nodes:[...path,next],edges,ok:false,text:[...path,next].join(' → ')+' · 暂时成环'};
    path.push(next); if(next===target)return {nodes:path,edges,ok:true,text:path.join(' → ')};
    cur=next;
  }
  return {nodes:path,edges,ok:false,text:'正在收敛'};
}

// Keep the original nodes/links at the top level so older clients can open the file.
export function readExperiment(text){
  const top=parseNetwork(text);
  const {experiment}=JSON.parse(text);
  if(experiment===undefined)return {top,source:top.nodes[0].id,target:top.nodes.at(-1).id,poison:true,planned:''};
  const {version,source,target,poison,planned}=experiment;
  if(version!==1||![source,target].every(id=>top.nodes.some(n=>n.id===id))||
     typeof poison!=='boolean'||(planned!==''&&!top.links.some(l=>l.id===planned&&l.up))){
    throw new Error('存档参数与拓扑不一致');
  }
  return {top,source,target,poison,planned};
}

export function compareFailure(top,frames,source,target,proto){
  const index=frames.findIndex(f=>f.phase==='failure');
  if(index<1||frames.at(-1).phase==='limit')return null;
  const before=traceRoute(top,frames[index-1],source,target,proto);
  const after=traceRoute(top,frames.at(-1),source,target,proto);
  const answer=!after.ok?'lost':before.text===after.text?'same':'detour';
  return {answer,before:before.ok?before.text:'不可达',after:after.ok?after.text:'不可达'};
}

/** Mount an independent view; preserve editor topology when switching protocols. */
export function mountRouting(root,{protocol='rip'}={}){
  const proto=String(protocol).toLowerCase()==='ospf'?'ospf':'rip';
  const name=proto.toUpperCase(), isRip=proto==='rip', simulate=isRip?simulateRip:simulateOspf;
  const uid='nlr'+(++sequence);
  let scene=saved?.scene||'diamond';
  let top=saved?.top?clone(saved.top):makeTopology(scene);
  let source=saved?.source||scenarios[scene].start, target=saved?.target||scenarios[scene].target;
  let linkPick='', nodePick=source, poison=saved?.poison??true, custom=saved?.custom||false;
  let planned='', candidate='', frames=[], pos=0, drag=null, ignoreClick=false, alive=true;
  let joinA=top.nodes[0]?.id,joinB=top.nodes[1]?.id;
  let connecting=false, firstNode='';
  const ac=new AbortController(), listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:ac.signal});
  root.innerHTML=`<section class="nl-route" aria-label="${name} 路由实验">
    <div class="nr-scene">
      <div><h2 data-el="question"></h2></div>
      <label class="nr-field">实验场景<select data-el="scene">${Object.entries(scenarios).map(([k,v])=>opt(k,v.name,scene)).join('')}</select></label>
    </div>
    <div class="nr-workbench">
      <section class="nr-card nr-stage">
        <div class="nr-head"><div><span class="nr-kicker">TOPOLOGY</span><h3>拓扑画布</h3></div><span class="nr-count" data-el="count"></span></div>
        <div class="nr-graph-wrap">
          <svg data-el="map" class="nr-map" viewBox="0 0 640 306" role="group" aria-label="交互拓扑图，路由器可拖动，聚焦后用方向键移动；点选路由器查看路由表。">
            <defs><linearGradient id="${uid}-sheen" x2="0" y2="1"><stop stop-color="white" stop-opacity=".22"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient></defs>
            <g data-el="drawing"></g>
          </svg>
          <div class="nr-map-foot"><div class="nr-legend"><span><i></i>链路</span><span><i class="nr-lg-route"></i>转发路径</span><span><i class="nr-lg-msg"></i>${isRip?'距离向量':'LSA 泛洪'}</span><span><i class="nr-lg-down"></i>断开</span></div>
            <div class="nr-tools"><button type="button" data-el="quickAdd">＋ 路由器</button><button type="button" data-el="wire" aria-pressed="false">点选连线</button><button type="button" data-el="openEditor">编辑与存档</button></div>
            <output data-el="wireHint" hidden></output>
          </div>
        </div>
        <div class="nr-exchange">
          <div><strong data-el="phase"></strong><span data-el="volume"></span></div>
          <p data-el="sample"></p>
        </div>
        <div class="nr-transport">
          <div class="nr-controls">
            <button type="button" class="nr-primary" data-el="play"></button>
            <button type="button" data-el="prev" title="上一步" aria-label="上一步">${icon('back')}</button>
            <button type="button" data-el="next" title="下一步" aria-label="下一步">${icon('next')}<span>单步</span></button>
            <button type="button" data-el="rewind" title="回到第一步" aria-label="回到第一步">${icon('restart')}</button>
            <label class="nr-speed"><span class="nr-sr">播放速度</span><select data-el="speed"><option value="3000">0.5×</option><option value="1500" selected>1×</option><option value="750">2×</option><option value="375">4×</option></select></label>
          </div>
          <div class="nr-slider"><label for="${uid}-timeline">事件进度</label><input id="${uid}-timeline" data-el="slider" type="range" min="0" step="1" value="0"><output data-el="position"></output></div>
          <div class="nr-event"><span data-el="tick" class="nr-tick"></span><div><h4 data-el="eventTitle"></h4><p data-el="eventDetail"></p></div></div>
        </div>
      </section>
      <section class="nr-card nr-inspect">
        <div class="nr-head"><div><span class="nr-kicker">ROUTING TABLE</span><h3>路由表</h3></div><label><span class="nr-sr">查看路由器</span><select data-el="source"></select></label></div>
        <p class="nr-aside-intro">选择目的地，检查此刻的下一跳。</p>
        <div class="nr-table-wrap"><table><thead><tr><th>目的地</th><th>下一跳</th><th>${isRip?'跳数':'代价'}</th></tr></thead><tbody data-el="rows"></tbody></table></div>
        <div class="nr-path"><span class="nr-kicker">FORWARDING PATH</span><div class="nr-path-label"><strong data-el="pathHeading"></strong></div><p data-el="path"></p></div>
        <div class="nr-trend">
          <div>全网路由表变化 <strong data-el="delta"></strong></div>
          <div class="nr-bars" data-el="bars" aria-label="按步骤查看全网路由表变化"></div>
        </div>
        <div class="nr-explain"><strong>${isRip?'RIP 如何选路':'OSPF 如何选路'}</strong><p>${isRip?'RIP 与直连邻居交换距离向量，每段链路计 1 跳。16 表示不可达，图中链路代价不参与计算。':'路由器泛洪链路状态通告，按当前链路状态数据库运行 SPF，选择总代价最小的路径，而非跳数最少的路径。'}</p></div>
      </section>
    </div>
    <section class="nr-card nr-fault">
      <div><span class="nr-kicker">FAULT INJECTION</span><h3>链路故障实验</h3><p>先收敛，再断开一条链路，从故障发生处继续单步观察。</p></div>
      <div class="nr-fault-tools"><label class="nr-field">故障链路<select data-el="faultChoice"></select></label><button type="button" class="nr-warn" data-el="inject">${icon('cut')}注入断链</button><button type="button" data-el="clear" hidden>撤销故障</button></div>
      <div data-el="faultNote" class="nr-fault-note" hidden></div>
      <div class="nr-quiz">
        <strong data-el="prompt"></strong>
        <div class="nr-tools" data-el="answers">
          <button type="button" data-guess="same">路径不变</button>
          <button type="button" data-guess="detour">改道可达</button>
          <button type="button" data-guess="lost">不可达</button>
        </div>
        <output data-el="feedback"></output>
      </div>
    </section>
    <div class="nr-bottom">
      <details class="nr-card nr-edit" data-el="editor">
        <summary><span><span class="nr-kicker">TOPOLOGY EDITOR</span><b>编辑初始拓扑与存档</b></span><span class="nr-reveal">展开 / 收起</span></summary>
        <div class="nr-edit-body">
          <p>修改连接会从初始状态重新推演，移动节点只改变布局。</p>
          <div class="nr-edit-row"><label class="nr-field">路由器<select data-el="nodePick"></select></label><button type="button" data-el="addNode">添加路由器</button><button type="button" data-el="delNode">移除路由器</button></div>
          <div class="nr-edit-row"><label class="nr-field">现有链路<select data-el="edgePick"></select></label><label class="nr-field nr-cost">OSPF 代价<input type="number" min="1" max="99" step="1" data-el="edgeCost"></label><button type="button" data-el="setCost">应用代价</button></div>
          <div class="nr-edit-row"><button type="button" data-el="toggleEdge"></button><button type="button" data-el="delEdge">移除链路</button></div>
          <div class="nr-edit-row"><label class="nr-field">端点一<select data-el="joinA"></select></label><label class="nr-field">端点二<select data-el="joinB"></select></label><button type="button" data-el="addEdge">连接端点</button></div>
          ${isRip?'<label class="nr-check"><input data-el="poison" type="checkbox">启用毒性逆转 <span>（回告给下一跳时通告距离 16）</span></label>':''}
          <div class="nr-edit-row"><button type="button" data-el="reset">${icon('restart')}还原本场景</button><button type="button" data-el="blank">新建双节点空图</button></div>
          <div class="nr-edit-row nr-storage">
            <label class="nr-field">本机存档<select data-el="slot"></select></label>
            <button type="button" data-el="save">保存</button><button type="button" data-el="load">载入</button>
          </div>
          <div class="nr-edit-row"><button type="button" data-el="exportNet">导出 JSON</button><label>导入拓扑 <input type="file" style="max-width:160px" data-el="importNet" accept=".json"></label></div>
          <p>保存节点、链路、观察点、目的地、断链及毒性逆转设置。载入后按当前协议重算。</p>
        </div>
      </details>
      <details class="nr-card nr-journal"><summary><span><span class="nr-kicker">EVENT TRACE</span><b>完整事件日志</b></span><span class="nr-reveal">展开 / 收起</span></summary><ol data-el="journal"></ol></details>
    </div>
    <p class="nr-footnote" data-el="scenarioNote"></p><div class="nr-toast" data-el="notice" role="status" aria-live="polite"></div>
  </section>`;
  const section=root.querySelector('.nl-route'), el=Object.fromEntries([...section.querySelectorAll('[data-el]')].map(n=>[n.dataset.el,n]));
  const validNode=id=>top.nodes.some(n=>n.id===id), selectedEdge=()=>top.links.find(l=>l.id===linkPick);
  const suggestFault=()=>top.links.find(l=>l.id===scenarios[scene].fault[proto]&&l.up)?.id||top.links.find(l=>l.up)?.id||'';
  const notice=msg=>{el.notice.textContent=msg||''};
  const frame=()=>frames[pos];
  const arrival=.62;
  let progress=1, updateMotion=()=>{};
  const inTransit=()=>progress<arrival && frame().messages.length>0;
  const replay=createReplay({speed:el.speed,button:el.play,last:()=>frames.length-1,show:showStep,
    onState(playing){
      el.play.insertAdjacentHTML('afterbegin',icon(playing?'pause':'play'));
      el.rewind.disabled=pos===0&&!playing;
    }
  });
  // Multiple LSAs sent over the same directed link share a single glyph.
  function messageLayer(f,all){
    const lanes=new Map();
    for(const m of f.messages){
      const key=m.link+':'+m.from;
      if(!lanes.has(key))lanes.set(key,[]);
      lanes.get(key).push(m);
    }
    return [...lanes.values()].map(batch=>{
      const m=batch[0],a=all.get(m.from),b=all.get(m.to);
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
      if(len<55)return '';
      const nx=dx/len,ny=dy/len;
      const offset=Math.min(48,len*.32);
      const cx=(a.x+b.x)/2-ny*offset,cy=(a.y+b.y)/2+nx*offset;
      const d=`M${a.x} ${a.y} Q${cx} ${cy} ${b.x} ${b.y}`;
      const value=isRip?m.vector[target]:batch.length===1?m.origin:'×'+batch.length;
      const angle=Math.atan2(dy,dx)*180/Math.PI;
      const arrow=`<path transform="rotate(${angle})" d="M15 -5 23 0 15 5Z"/>`;
      return `<g class="nr-flight" data-from="${esc(m.from)}" data-to="${esc(m.to)}">
        <path d="${d}" class="nr-lane"/>
        <g class="nr-message">${arrow}<rect x="-11" y="-9" width="22" height="18" rx="5"/>
          <text text-anchor="middle" y="4">${esc(value)}</text>
        </g>
      </g>`;
    }).join('');
  }
  function prepareMotion(){
    const flights=Array.from(el.drawing.querySelectorAll('.nr-flight'),g=>{
      const path=g.firstElementChild, token=g.lastElementChild, length=path.getTotalLength();
      return t=>{
        const p=path.getPointAtLength(length*(.09+.82*t));
        token.setAttribute('transform',`translate(${p.x} ${p.y})`);
      };
    });
    const rings=el.drawing.querySelectorAll('.nr-arrival');
    updateMotion=t=>{
      for(const fly of flights)fly(Math.min(1,t/arrival));
      const pulse=bounded((t-arrival)/(1-arrival),0,1);
      for(const ring of rings){
        ring.setAttribute('r',String(24+18*pulse));
        ring.style.opacity=String(1-pulse);
      }
    };
    updateMotion(progress);
  }
  function packetSummary(f){
    if(!f.messages.length)return f.phase==='failure'?'仅断链两端立即感知':
      f.phase==='converged'?'泛洪队列已清空':isRip?'直连邻居 1 跳，其余未知记为 16':'每台路由器生成自己的 LSA';
    const selected=f.messages.filter(m=>m.link===linkPick);
    const list=selected.length?selected:f.messages.filter(m=>m.link===f.messages[0].link);
    const directions=[...new Set(list.map(m=>m.from))].map(from=>{
      const batch=list.filter(m=>m.from===from),m=batch[0];
      const data=isRip?m.vector[target]:batch.map(item=>item.origin+' v'+item.seq).join('、');
      return `${from} → ${m.to}：${data}`;
    });
    return (selected.length?'':'活跃链路示例 · ')+(isRip?'通告到 '+target+' 的跳数 · ':'LSA 来源与版本 · ')+directions.join('　');
  }
  function renderSummary(f){
    const stable=['converged','stable-before-failure'].includes(f.phase);
    const sending=inTransit();
    el.phase.dataset.state=sending?'sending':stable?'stable':f.phase;
    el.phase.textContent=sending?(isRip?'交换距离向量':'LSA 泛洪'):
      stable?'已收敛':f.phase==='initial'?'初始化':f.phase==='failure'?'链路中断':
      f.phase==='limit'?'达到上限':isRip?'更新路由表':f.installed?'重新计算 SPF':'丢弃重复通告';
    const sent=f.messages.length;
    el.volume.textContent=(isRip?'第 '+f.round+' 轮':'第 '+f.time+' 步')+
      (sent?' · '+sent+(isRip?' 份向量':' 份 LSA'):'')+
      (!isRip&&sent&&!sending?' · 安装 '+f.installed+' 份':'');
    el.sample.textContent=packetSummary(f);
    el.delta.textContent=sending?'等待接收':pos===0?'初始表项':f.updates.length+' 条变化';
    const peak=Math.max(1,...frames.map(step=>step.updates.length));
    el.bars.innerHTML=frames.map((step,i)=>{
      const count=step.updates.length,hidden=i>pos||(i===pos&&sending);
      const title='第 '+(i+1)+' 步 · '+(hidden?'待回放':count+' 条变化');
      return `<button type="button" data-step="${i}" title="${title}" aria-label="${title}"
        class="${hidden?'nr-pending':step.phase==='failure'?'nr-broken':''}" ${i===pos?'aria-current="step"':''}>
        <i style="height:${hidden?3:3+Math.round(25*count/peak)}px"></i></button>`;
    }).join('');
  }
  function visibleFrame(){
    return inTransit()?frames[pos-1]:frame();
  }
  function renderState(){
    const f=frame(),visible=visibleFrame(),route=traceRoute(top,visible,source,target,proto);
    drawMap(f,route);
    renderRows(visible,route);
    renderSummary(f);
    el.eventTitle.textContent=inTransit()?(isRip?'邻居正在交换上一轮的距离向量':'链路状态通告正在传播'):f.title;
    el.eventDetail.textContent=inTransit()?(isRip?'蓝色数字表示到 '+target+' 的通告跳数。收到向量后，每台路由器加 1 跳，再比较候选路径。':'蓝色字母表示 LSA 的始发路由器，× 表示同方向发送的份数。收到新版本后才更新数据库并重算路径。'):f.detail;
  }
  function showStep(i){
    pos=i;
    progress=frame().messages.length?0:1;
    render();
    if(!frame().messages.length)return null;
    return t=>{
      const before=inTransit();
      progress=t;
      if(before!==inTransit())renderState();
      else updateMotion(t);
    };
  }

  function drawMap(f,route){
    const all=new Map(top.nodes.map(n=>[n.id,n]));
    const activeL=new Set(f.activeLinks||[]),activeN=new Set(f.activeNodes||[]), pathL=new Set(route.edges);
    const lines=top.links.map(l=>{
      const a=all.get(l.a), b=all.get(l.b), up=f.linkStates?.[l.id]??l.up;
      const midX=(a.x+b.x)/2,midY=(a.y+b.y)/2;
      // A forwarding path must remain legible during simultaneous routing updates.
      // Keep the primary line amber, and draw a dashed blue underlay for protocol traffic.
      const onPath=pathL.has(l.id), active=activeL.has(l.id);
      const tone=!up?'down':onPath?'path':active?'event':'normal';
      const both=up&&onPath&&active;
      // A transient loop can traverse the same link in both directions.
      const arrows = !up || !onPath || Math.hypot(b.x-a.x,b.y-a.y)<120 ? "" : route.edges.map((id,i)=>{
        if(id!==l.id) return "";
        const [from,to]=route.nodes[i]===l.a?[a,b]:[b,a];
        const angle=Math.atan2(to.y-from.y,to.x-from.x)*180/Math.PI;
        return `<path class="nr-arrow" transform="translate(${midX} ${midY}) rotate(${angle})" d="M19 -6 30 0 19 6Z"/>`;
      }).join("");
      const cls='nr-edge nr-edge-'+tone+(both?' nr-path-event':'')+(l.id===linkPick?' nr-picked':'');
      const context=(!up?'断开':'正常')+(up&&onPath?'，当前转发路径':'')+(active?'，本步协议事件':'');
      return `<g class="${cls}" data-link="${esc(l.id)}" role="button" tabindex="0" aria-label="${esc(l.a)} 到 ${esc(l.b)} 链路，OSPF 代价 ${l.cost}，${context}">
        <title>${esc(l.a)}–${esc(l.b)} · OSPF 代价 ${l.cost} · ${context}</title>
        <line class="nr-edge-hit" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>
        ${both?`<line class="nr-edge-event-underlay" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`:''}
        <line class="nr-edge-line" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>
        ${arrows}
        <rect class="nr-edge-label-box" x="${midX-12}" y="${midY-10}" width="24" height="20" rx="6"/>
        <text x="${midX}" y="${midY+0.5}" class="nr-edge-label">${up?esc(l.cost):'×'}</text></g>`;
    }).join('');
    const receivers=new Set(f.messages.map(m=>m.to));
    const nodes=top.nodes.map(n=>{
      const isFrom=n.id===source,isDest=n.id===target,act=activeN.has(n.id);
      return `<g data-node="${esc(n.id)}" class="nr-node ${isFrom?'nr-source':''} ${isDest?'nr-dest':''} ${act?'nr-active-node':''}" transform="translate(${n.x} ${n.y})" role="button" tabindex="0" aria-label="路由器 ${esc(n.id)}，选择以查看路由表，方向键可移动">
        <title>路由器 ${esc(n.id)} · 拖动布局，点击查看路由表</title>
        <rect class="nr-node-touch" x="-32" y="-29" width="64" height="59" rx="16"/>
        ${!inTransit()&&receivers.has(n.id)?'<circle class="nr-arrival"/>':''}
        <ellipse class="nr-halo" rx="35" ry="28"/>
        ${n.id===firstNode?'<ellipse rx="32" ry="26" stroke="#ffcf75" stroke-width="2" fill="none" stroke-dasharray="5 3"/>':''}
        <path class="nr-node-outline" d="M-26 -10a26 12 0 0 1 52 0V9a26 12 0 0 1-52 0Z"/>
        <ellipse class="nr-cap" cy="-10" rx="26" ry="12"/>
        <ellipse cy="-10" rx="25" ry="11" fill="url(#${uid}-sheen)"/>
        <path class="nr-router-icon" d="M-15 -10h10l-3 -2m3 2-3 2M15 -10H5l3 -2m-3 2 3 2M0 -12v-6l-3 2m3 -2 3 2M0 -8v6l-3 -2m3 2 3 -2"/>
        <text class="nr-node-id" y="16">${esc(n.id)}</text>
        ${isFrom||isDest?`<text class="nr-node-role" y="37">${isFrom&&isDest?'本机':isFrom?'观察点':'目的地'}</text>`:''}</g>`;
    }).join('');
    el.drawing.innerHTML=lines+(inTransit()?messageLayer(f,all):'')+nodes;
    prepareMotion();
  }
  function resetQuiz(){
    const active=candidate&&source!==target;
    el.prompt.textContent=active
      ?'预测 · 断开 '+candidate+'，重新收敛后 '+source+' → '+target+' 会怎样？'
      :'选择不同的观察点和目的地，并至少保留一条在线链路，即可预测断链结果。';
    el.answers.hidden=!active;
    el.feedback.textContent='';
  }
  function renderChoiceLists(){
    el.scene.value=scene;
    const nodeOpts=sel=>top.nodes.map(n=>opt(n.id,'路由器 '+n.id,sel)).join('');
    const edges=top.links;
    if(!validNode(source))source=top.nodes[0].id;
    if(!validNode(target))target=top.nodes.at(-1).id;
    if(!validNode(nodePick))nodePick=source;
    if(!validNode(joinA))joinA=source;
    if(!validNode(joinB))joinB=top.nodes.find(n=>n.id!==joinA)?.id||joinA;
    if(!selectedEdge())linkPick=edges[0]?.id||'';
    if(!edges.some(e=>e.id===candidate&&e.up))candidate=suggestFault();
    el.source.innerHTML=nodeOpts(source);el.nodePick.innerHTML=nodeOpts(nodePick);
    el.joinA.innerHTML=nodeOpts(joinA);el.joinB.innerHTML=nodeOpts(joinB);
    el.edgePick.innerHTML=edges.length?edges.map(e=>opt(e.id,e.a+' – '+e.b+(!e.up?'（离线）':''),linkPick)).join(''):opt('','尚无链路','');
    el.faultChoice.innerHTML=edges.some(e=>e.up)?edges.filter(e=>e.up).map(e=>opt(e.id,e.a+' – '+e.b,candidate)).join(''):opt('','无在线链路','');
    el.faultChoice.disabled=!edges.some(e=>e.up);el.inject.disabled=el.faultChoice.disabled;
    const picked=selectedEdge();
    el.edgeCost.value=picked?.cost??1;
    [el.edgePick,el.edgeCost,el.setCost,el.toggleEdge,el.delEdge].forEach(e=>e.disabled=!picked);
    el.toggleEdge.textContent=picked?.up?'设为初始离线':'设为初始在线';
    el.addNode.disabled=top.nodes.length>=8;el.delNode.disabled=top.nodes.length<=2;
    el.quickAdd.disabled=el.addNode.disabled;
    el.wire.disabled=edges.length>=14;
    resetQuiz();
    el.addEdge.disabled=joinA===joinB||edges.some(e=>e.id===linkId(joinA,joinB))||edges.length>=14;
    if(el.poison)el.poison.checked=poison;
    el.count.textContent=top.nodes.length+' 台路由器 · '+edges.length+' 条链路';
    el.question.textContent=custom?'自定义拓扑下，路由表如何收敛？':scenarios[scene].question;
    el.scenarioNote.textContent=(custom?'当前为自定义拓扑。':scenarios[scene].note)+' 教学模型使用离散事件，不对应真实协议定时器。';
    el.clear.hidden=!planned;el.faultNote.hidden=!planned;
    el.faultNote.textContent=planned?'实验故障：'+planned.replace('-','–')+'。此故障只影响回放，不会修改初始拓扑。':'';
  }
  function renderRows(f,route){
    const rows=(f.table||[]).filter(r=>r.router===source);
    const changes=new Map((inTransit()?[]:f.updates).filter(r=>r.router===source).map(r=>[r.destination,r]));
    el.rows.innerHTML=rows.map(r=>{
      const prev=changes.get(r.destination);
      const selected=r.destination===target;
      const cell=key=>{
        const changed=prev && prev[key]!==r[key];
        const old=changed ? '<small class="nr-old">'+esc(prev[key])+' → </small>' : '';
        const unreachable=key==='nextHop' && r.destination!==source && r.nextHop==='—';
        return old+(unreachable?'<span class="nr-unreachable">不可达</span>':esc(r[key]));
      };
      return `<tr class="${prev?"nr-updated ":""}${selected?"nr-current-row":""}">
        <td><button type="button" data-dest="${esc(r.destination)}" data-source="${r.destination===source}"
          aria-pressed="${selected}" aria-label="查看到路由器 ${esc(r.destination)} 的路径">${esc(r.destination)}</button></td>
        <td>${cell("nextHop")}</td><td title="${esc(r.status)}">${cell("cost")}</td></tr>`;
    }).join('');
    el.pathHeading.textContent='从 '+source+' 到 '+target;
    el.path.textContent=route.text;
    if(route.ok && route.nodes.length>1){
      el.path.replaceChildren();
      route.nodes.forEach((id,i)=>{
        const hop=document.createElement("span");
        hop.textContent=id;
        if(i) el.path.append(" → ");
        el.path.append(hop);
      });
    }
    el.path.classList.toggle('nr-no-route',!route.ok);
  }
  function renderJournal(){
    if(!el.journal.parentElement.open)return;
    el.journal.innerHTML=frames.map((f,i)=>`<li><button type="button" data-jump="${i}" ${i===pos?'aria-current="step"':''}><span>${String(i+1).padStart(2,'0')}</span> ${esc(f.title)}</button></li>`).join('');
  }
  function render(){
    if(!alive||!frames.length)return;
    const f=frame();
    renderState();
    el.prev.disabled=pos===0;el.next.disabled=pos>=frames.length-1;
    el.slider.max=String(frames.length-1);el.slider.value=String(pos);
    el.slider.style.setProperty("--progress",100*pos/Math.max(1,frames.length-1)+"%");
    el.position.textContent=(pos+1)+' / '+frames.length;
    el.tick.textContent='T+'+f.time;
    renderJournal();
  }
  function recompute({fault=false}={}){
    wireMode(false);
    replay.stop();frames=simulate(top,{...(planned?{failureLinkId:planned}:{}),poisonReverse:poison});
    // Both simulators emit rows in the same router/destination order on every step.
    frames.forEach((f,i)=>{
      f.updates=i===0?[]:frames[i-1].table.filter((old,j)=>{
        const row=f.table[j];
        return old.cost!==row.cost||old.nextHop!==row.nextHop;
      });
    });
    pos=0;if(fault&&planned){const idx=frames.findIndex(f=>f.linkStates?.[planned]===false);if(idx>=0)pos=idx;}
    renderChoiceLists();replay.jump(pos);
  }
  const go=replay.jump;
  function edit(msg){custom=true;planned='';notice(msg);recompute()}
  function reset(k=scene){scene=k;top=makeTopology(k);source=scenarios[k].start;target=scenarios[k].target;
    candidate=scenarios[k].fault[proto];linkPick=candidate;nodePick=source;joinA=source;joinB=target;planned='';poison=true;custom=false;notice('');recompute()}
  function setSource(id){if(!validNode(id))return;source=id;nodePick=id;el.source.value=id;el.nodePick.value=id;resetQuiz();render()}
  function setEdge(id){if(!top.links.some(l=>l.id===id))return;linkPick=id;renderChoiceLists();render();
    const edge=selectedEdge();if(edge.up){candidate=id;el.faultChoice.value=id;resetQuiz()}notice('已选链路 '+edge.a+'–'+edge.b+'，可在下方注入故障或编辑。')}
  function wireMode(enabled){
    connecting=enabled;firstNode='';
    el.wire.setAttribute('aria-pressed',String(enabled));
    el.wire.textContent=enabled?'取消连线':'点选连线';
    el.wireHint.hidden=!enabled;
    el.wireHint.textContent=enabled?'依次点选两台路由器，按 Esc 取消。':'';
  }
  function pickRouter(id){
    if(!connecting)return setSource(id);
    if(!firstNode){
      firstNode=id;
      el.wireHint.textContent='起点 '+id+' · 请选择另一台路由器。';
      render();
    }else if(id===firstNode||top.links.some(l=>l.id===linkId(firstNode,id))){
      el.wireHint.textContent='不能自连或重复连线。请为 '+firstNode+' 选择其他端点。';
    }else{
      joinA=firstNode;joinB=id;addEdge();
    }
  }
  listen(el.wire,'click',()=>{wireMode(!connecting);render()});
  listen(document,'keydown',e=>{if(e.key==='Escape'&&connecting){wireMode(false);render()}});
  listen(el.quickAdd,'click',()=>el.addNode.click());
  listen(el.openEditor,'click',()=>{
    el.editor.open=true;el.editor.querySelector('summary').focus();el.editor.scrollIntoView({block:'nearest'});
  });
  listen(el.blank,'click',()=>{
    if(!confirm('用两个未连接的路由器替换当前拓扑？未保存的修改会丢失。'))return;
    top={nodes:[{id:'A',x:140,y:150},{id:'B',x:500,y:150}],links:[]};
    source=nodePick=joinA='A';target=joinB='B';
    edit('已新建空图，可在画布下方添加路由器和点选连线。');
    el.map.scrollIntoView({block:'center'});
  });
  function snapshot(){
    return JSON.stringify({...top,experiment:{version:1,source,target,poison,planned}},null,2);
  }
  function restore(text){
    const state=readExperiment(text);
    top=state.top;source=nodePick=joinA=state.source;target=joinB=state.target;
    poison=state.poison;planned=state.planned;custom=true;
    candidate=linkPick=planned||suggestFault();
    recompute({fault:Boolean(planned)});
    notice('已载入 '+source+' → '+target+' 的实验，按 '+name+' 重新推演。');
  }
  const storageKey=i=>'packetpath.topology.v1.'+i;
  function listSlots(){
    const selected=el.slot.value||'1';
    try{
      el.slot.innerHTML=['1','2','3'].map(i=>{
        const text=localStorage.getItem(storageKey(i));
        let label='空';
        if(text){
          try{
            const item=readExperiment(text);
            label=item.source+' → '+item.target+' · '+item.top.nodes.length+' 台';
          }catch{label='无效存档'}
        }
        return opt(i,'存档 '+i+' · '+label,selected);
      }).join('');
      el.load.disabled=!localStorage.getItem(storageKey(selected));
    }catch{
      el.slot.innerHTML=opt('','本机存储不可用','');
      el.save.disabled=el.load.disabled=true;
    }
  }
  listSlots();
  listen(el.slot,'change',listSlots);
  listen(el.save,'click',()=>{
    try{
      const key=storageKey(el.slot.value);
      if(localStorage.getItem(key)&&!confirm('要覆盖存档 '+el.slot.value+' 吗？'))return;
      localStorage.setItem(key,snapshot());listSlots();notice('已保存到本机存档 '+el.slot.value+'。');
    }catch{notice('本机存储不可用，请导出 JSON。')}
  });
  listen(el.load,'click',()=>{
    try{restore(localStorage.getItem(storageKey(el.slot.value)))}
    catch{notice('无法载入该存档，当前拓扑已保留。')}
  });
  listen(el.exportNet,'click',()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([snapshot()],{type:'application/json'}));
    a.download='PacketPath-'+proto+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  });
  listen(el.importNet,'change',async()=>{
    const f=el.importNet.files[0];if(!f)return;el.importNet.value='';
    try{
      if(f.size>16000)throw Error();
      const text=await f.text();if(alive)restore(text);
    }catch{notice('无法读取拓扑，请使用 PacketPath 或 NetLab 导出的 JSON。')}
  });
  listen(el.scene,'change' ,()=>reset(el.scene.value));
  listen(el.reset,'click',()=>reset());listen(el.source,'change',()=>setSource(el.source.value));
  listen(el.rows,'click',e=>{const t=e.target.closest('[data-dest]');if(t){target=t.dataset.dest;resetQuiz();render();el.rows.querySelector('[data-dest="'+target+'"]')?.focus({preventScroll:true})}});
  listen(el.prev,'click',()=>go(pos-1));listen(el.next,'click',()=>go(pos+1));
  listen(el.play,'click',replay.toggle);listen(el.rewind,'click',()=>go(0));listen(el.slider,'input',()=>go(Number(el.slider.value)));
  listen(el.bars,'click',e=>{
    const button=e.target.closest('[data-step]');
    if(button){go(Number(button.dataset.step));el.bars.querySelector('[aria-current]')?.focus({preventScroll:true})}
  });
  listen(el.faultChoice,'change',()=>{candidate=el.faultChoice.value;resetQuiz()});
  listen(el.answers,'click',e=>{
    const guess=e.target.closest('[data-guess]')?.dataset.guess;
    if(!guess||!candidate)return;
    el.inject.click();
    const outcome=compareFailure(top,frames,source,target,proto);
    if(!outcome){el.feedback.textContent='未能确认收敛，本次不计分。';return}
    const correct=outcome.answer===guess;
    el.feedback.dataset.correct=String(correct);
    el.feedback.textContent=(correct?'预测正确':'再试一次')+' · 断链前 '+outcome.before+'，收敛后 '+outcome.after+'。回放已定位至断链瞬间。';
  });
  listen(el.inject,'click',()=>{candidate=el.faultChoice.value;if(!top.links.some(l=>l.up&&l.id===candidate))return;
    planned=candidate;linkPick=candidate;notice('已跳至断链事件，可继续播放或退回故障前。');recompute({fault:true})});
  listen(el.clear,'click',()=>{planned='';notice('已撤销回放中的故障。');recompute()});
  listen(el.nodePick,'change',()=>{nodePick=el.nodePick.value;setSource(nodePick)});
  listen(el.edgePick,'change',()=>setEdge(el.edgePick.value));
  listen(el.joinA,'change',()=>{joinA=el.joinA.value;renderChoiceLists()});listen(el.joinB,'change',()=>{joinB=el.joinB.value;renderChoiceLists()});
  if(el.poison)listen(el.poison,'change',()=>{poison=el.poison.checked;notice('已按新的毒性逆转设置重新推演。');recompute()});
  listen(el.addNode,'click',()=>{
    if(top.nodes.length>=8)return;
    const id='ABCDEFGH'.split('').find(id=>!validNode(id));
    const slots=[[70,68],[565,246],[330,151],[472,70],[126,241],[448,157],[90,154],[260,90],[290,228],[550,89]];
    const distance=([x,y])=>Math.min(...top.nodes.map(n=>Math.hypot(n.x-x,n.y-y)));
    const [x,y]=slots.sort((a,b)=>distance(b)-distance(a))[0];top.nodes.push({id,x,y});nodePick=id;joinA=source;joinB=id;
    edit('已添加路由器 '+id+'，选择两个端点即可连接。')
  });
  listen(el.delNode,'click',()=>{if(top.nodes.length<=2)return;const old=nodePick;top.nodes=top.nodes.filter(n=>n.id!==old);top.links=top.links.filter(l=>l.a!==old&&l.b!==old);edit('已移除路由器 '+old+' 及相连链路。')});
  function addEdge(){
    if(joinA===joinB||top.links.length>=14||top.links.some(l=>l.id===linkId(joinA,joinB)))return;
    const id=linkId(joinA,joinB);top.links.push({id,a:joinA,b:joinB,cost:1,up:true});linkPick=id;candidate=id;edit('已连接 '+joinA+'–'+joinB+'。')
  }
  listen(el.addEdge,'click',addEdge);
  listen(el.delEdge,'click',()=>{const l=selectedEdge();if(!l)return;top.links=top.links.filter(e=>e!==l);edit('已移除链路 '+l.a+'–'+l.b+'。')});
  listen(el.toggleEdge,'click',()=>{const l=selectedEdge();if(!l)return;l.up=!l.up;edit('已将 '+l.a+'–'+l.b+' 设为初始'+(l.up?'在线':'离线')+'。')});
  listen(el.setCost,'click',()=>{const l=selectedEdge(),cost=Number(el.edgeCost.value);if(!l)return;if(!Number.isInteger(cost)||cost<1||cost>99){el.edgeCost.setCustomValidity('请输入 1 至 99 的整数。');el.edgeCost.reportValidity();return}
    l.cost=cost;edit('已将 '+l.a+'–'+l.b+' 的 OSPF 代价设为 '+cost+'。'+(isRip?'RIP 仍按一跳计算。':''))});
  listen(el.edgeCost,'input',()=>el.edgeCost.setCustomValidity(''));
  listen(el.journal.parentElement,'toggle',renderJournal);listen(el.journal,'click',e=>{const b=e.target.closest('[data-jump]');if(b)go(Number(b.dataset.jump))});
  function where(e){const p=el.map.createSVGPoint();p.x=e.clientX;p.y=e.clientY;return p.matrixTransform(el.map.getScreenCTM().inverse())}
  listen(el.map,'pointerdown',e=>{const g=e.target.closest('[data-node]');if(!g||e.button!==0)return;
    const n=top.nodes.find(n=>n.id===g.dataset.node),p=where(e);
    drag={id:n.id,pid:e.pointerId,dx:p.x-n.x,dy:p.y-n.y,p0:p,moved:false};el.map.setPointerCapture(e.pointerId);e.preventDefault()});
  listen(el.map,'pointermove',e=>{if(!drag||drag.pid!==e.pointerId)return;const p=where(e),d=drag;
    if(!d.moved&&Math.hypot(p.x-d.p0.x,p.y-d.p0.y)<3)return;
    d.moved=true;const n=top.nodes.find(n=>n.id===d.id);n.x=bounded(Math.round(p.x-d.dx),28,612);n.y=bounded(Math.round(p.y-d.dy),30,264);
    drawMap(frame(),traceRoute(top,frame(),source,target,proto))});
  listen(el.map,'pointerup',e=>{if(!drag||drag.pid!==e.pointerId)return;const d=drag;drag=null;ignoreClick=true;
    if(el.map.hasPointerCapture(e.pointerId))el.map.releasePointerCapture(e.pointerId);if(!d.moved)pickRouter(d.id);
    queueMicrotask(()=>{ignoreClick=false})});
  listen(el.map,'pointercancel',()=>{drag=null});
  listen(el.map,'click',e=>{if(ignoreClick)return;const l=e.target.closest('[data-link]');if(l)setEdge(l.dataset.link)});
  listen(el.map,'keydown',e=>{const n=e.target.closest('[data-node]'),l=e.target.closest('[data-link]');
    if((e.key==='Enter'||e.key===' ')&&(n||l)){e.preventDefault();if(n)pickRouter(n.dataset.node);else setEdge(l.dataset.link);
      el.map.querySelector(n?'[data-node="'+n.dataset.node+'"]':'[data-link="'+l.dataset.link+'"]')?.focus();return}
    const delta={ArrowLeft:[-8,0],ArrowRight:[8,0],ArrowUp:[0,-8],ArrowDown:[0,8]}[e.key];
    if(!n||!delta)return;e.preventDefault();const obj=top.nodes.find(x=>x.id===n.dataset.node);
    obj.x=bounded(obj.x+delta[0],28,612);obj.y=bounded(obj.y+delta[1],30,264);render();el.map.querySelector('[data-node="'+obj.id+'"]')?.focus()});
  candidate=suggestFault();linkPick=candidate;recompute();
  return ()=>{alive=false;replay.stop();ac.abort();saved={scene,top:clone(top),source,target,poison,custom}};
}
