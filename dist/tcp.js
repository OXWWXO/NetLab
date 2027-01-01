import {createReplay,animateLinks} from './replay.js'

/**
 * An in-memory deterministic TCP teaching model. No network calls.
 * Sequence space is byte-based. Fixed MSS/rwnd, immediate ACKs, no cwnd/SACK.
 * One initial fault per experiment. See the teaching notes in the view.
 */
const BASE = 1001, RTO = 6, ONE_WAY = 1
const SCENARIOS = {
  normal: ['顺序传输', '可靠链路：先看多个段一起在途，再看累计确认如何推动发送窗口。'],
  loss: ['数据段丢失 · 超时重传', '第 2 段首次传输丢失。缓存后到的段，只用最老未确认数据的定时器恢复。'],
  'ack-loss': ['中途 ACK 丢失', '丢弃第一个 ACK。窗口大于一段时，后面的累计 ACK 可能直接覆盖它。'],
  'last-ack': ['末尾 ACK 丢失', '最后的确认首次丢失。观察为何即使接收端已收齐，发送端仍可能重传。'],
  fast: ['数据段丢失 · 三次重复 ACK', '第 2 段首次丢失。若积累三个重复 ACK 就快速重传；窗口太小时会等到超时。']
}
const bounded = (v,lo,hi,d) => Number.isFinite(+v) ? Math.max(lo,Math.min(hi,Math.trunc(+v))) : d
export function simulateTcp(opts={}) {
  const segments = bounded(opts.segments,3,18,8), windowSize = bounded(opts.windowSize,1,8,4), mss=bounded(opts.mss,1,1460,100)
  const scenario = Object.hasOwn(SCENARIOS,opts.scenario) ? opts.scenario : 'loss'
  const end=BASE+segments*mss, win=windowSize*mss, cfg={segments,windowSize,mss,scenario,base:BASE,win,end}
  let now=0,una=BASE,nxt=BASE,rcv=BASE,dups=0,rto=RTO,deadline=null,serial=0,wireOrder=0,faultUsed=false
  const buf=new Set(),attempts=Array(segments).fill(0),packets=[],frames=[],q=[]
  const counts={retransmits:0,timeouts:0,fastRetransmits:0,droppedData:0,droppedAcks:0}
  const pushEvent=(time,kind,id)=>q.push({time,kind,id,serial:++serial})
  function snap(kind,title,detail,id=null) {
    frames.push({kind,title,detail,time:now,una,nxt,rcv,dups,rto,deadline,active:id,
      buffered:[...buf].sort((a,b)=>a-b),attempts:[...attempts],packets:packets.map(p=>({...p})),counts:{...counts}})
  }
  function sendData(seq,why='') {
    const i=(seq-BASE)/mss
    attempts[i]++
    if(why) counts.retransmits++
    else nxt+=mss
    const p={id:packets.length+1,dir:'data',seq,number:i+1,attempt:attempts[i],retry:!!why,status:'flight',stamp:++wireOrder}
    packets.push(p)
    const drop=!faultUsed&&(scenario==='loss'||scenario==='fast')&&i===1
    if(drop) faultUsed=true
    pushEvent(now+ONE_WAY,drop?'drop-data':'arrive-data',p.id)
    if(deadline==null) deadline=now+rto
    snap(why?'retransmit':'send',why?'重传第 '+(i+1)+' 段':'发送第 '+(i+1)+' 段',
      (why?why+'：再次发送':'发送窗口允许发送')+'字节 '+seq+' 至 '+(seq+mss-1)+'（含两端）。'+(why?' 此次不推进 SND.NXT。':' 不用逐段等待 ACK。'),p.id)
  }
  function fill() {while(nxt<end && nxt+mss<=una+win) sendData(nxt)}
  function sendAck() {
    const p={id:packets.length+1,dir:'ack',ack:rcv,status:'flight',stamp:++wireOrder}
    packets.push(p)
    const drop=!faultUsed&&((scenario==='ack-loss')||(scenario==='last-ack'&&rcv===end))
    if(drop)faultUsed=true
    pushEvent(now+ONE_WAY,drop?'drop-ack':'arrive-ack',p.id)
    snap('send-ack','发回 ACK '+rcv,'累计确认表示下一期望字节是 '+rcv+'；它之前的字节已经连续收到。不是“只确认上一段”。',p.id)
  }
  snap('start','发送窗口已就绪','假定连接已经建立，第一个数据字节是 '+BASE+'。每段承载 '+mss+' 字节，接收方通告窗口为 '+win+' 字节。')
  fill()
  function popNext() {
    q.sort((x,y)=>x.time-y.time||x.serial-y.serial)
    // Prefer a packet arrival over an expiration at the exact same logical time.
    if(deadline!==null&&(!q.length||deadline<q[0].time)) return {time:deadline,kind:'timeout'}
    return q.shift()
  }
  while(una<end && frames.length<2000) {
    const e=popNext(); if(!e) throw new Error('TCP model stalled')
    now=e.time
    if(e.kind==='timeout') {
      counts.timeouts++;dups=0;rto*=2;deadline=now+rto
      snap('timeout','重传定时器到期','发送端仍未得到覆盖字节 '+una+' 的确认。只重传最老未确认段，不是将整个窗口重发。RTO 加倍至 '+rto+' 个时间单位。')
      sendData(una,'定时器到期');continue
    }
    const p=packets[e.id-1]; p.stamp=++wireOrder
    if(e.kind.startsWith('drop-')) {
      p.status='lost'
      const data=p.dir==='data'
      if(data) counts.droppedData++; else counts.droppedAcks++
      snap(e.kind,data?'第 '+p.number+' 段途中丢失':'ACK '+p.ack+' 途中丢失',
        data?'丢失发生在链路中：接收端没有收到该段，发送端也不会立刻知道丢失。':'发送端看不到这个 ACK。若后续更大的累计 ACK 抵达，就不必为了这个 ACK 单独重传。',p.id)
    } else if(e.kind==='arrive-data') {
      p.status='delivered'
      const seq=p.seq
      if(seq<rcv||buf.has(seq)) {
        snap('duplicate-data','接收端识别出重复数据','这份数据已经收到，不会重复交付应用；再次通告当前的累计 ACK。',p.id)
      } else if(seq>rcv) {
        buf.add(seq)
        snap('buffer','乱序段进入接收缓存','已收到第 '+p.number+' 段，但前面缺少从 '+rcv+' 开始的数据，RCV.NXT 暂时不能前移。',p.id)
      } else {
        const before=rcv;rcv+=mss
        while(buf.delete(rcv))rcv+=mss
        snap('deliver','接收端按序交付','现在可以连续交付字节 '+before+' 至 '+(rcv-1)+'，下一期望字节变为 '+rcv+'。'+(rcv-before>mss?' 之前缓存的乱序段也一起交付。':''),p.id)
      }
      sendAck()
    } else {
      p.status='delivered'
      if(p.ack>una&&p.ack<=nxt) {
        const before=una;una=p.ack;dups=0;deadline=una===nxt?null:now+rto
        snap('advance','累计 ACK 推动窗口','ACK '+una+' 确认了此前尚未确认的字节 '+before+' 至 '+(una-1)+'。发送窗口左边界前移 '+(una-before)+' 字节。',p.id)
        fill()
      } else if(p.ack===una && una<nxt) {
        dups++
        snap('dup-ack','收到第 '+dups+' 个重复 ACK','ACK 仍指向 '+una+'，并没有确认新的字节。'+(scenario==='fast'?' 在本实验中，三个重复 ACK 可触发快速重传。':' 当前模式仅演示超时恢复，重复 ACK 不触发快速重传。'),p.id)
        if(scenario==='fast'&&dups===3){
          counts.fastRetransmits++
          snap('fast','三个重复 ACK 触发快速重传','尚未等到 RTO，先补发从 '+una+' 开始的缺失段。本实验不模拟快速恢复阶段的 cwnd 调整。',p.id)
          sendData(una,'三次重复 ACK')
        }
      } else snap('old-ack','忽略旧 ACK','该 ACK 没有提供新的确认信息，窗口保持不变。',p.id)
    }
  }
  if(una!==end) throw new Error('TCP event budget exhausted')
  snap('done','所有数据已得到确认','发送端与接收端都已推进到字节 '+end+'，共交付 '+segments*mss+' 字节；实际重传 '+counts.retransmits+' 次。')
  return {config:cfg,frames}
}

const q1=(r,s)=>r.querySelector(s)
const h=e=>String(e).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const tags={start:'准备',send:'发送',retransmit:'重传','send-ack':'确认','drop-ack':'丢失','drop-data':'丢失',buffer:'缓存',deliver:'接收','duplicate-data':'重复',advance:'滑动','dup-ack':'重复 ACK','old-ack':'旧 ACK',timeout:'超时',fast:'快速重传',done:'完成'}
// Each packet is launched and later resolved by separate simulator events.
function liveTcp(f){
  const p=f.packets.find(packet=>packet.id===f.active)
  const ack=p?.dir==='ack', lost=p?.status==='lost', inFlight=p?.status==='flight'
  const moving=p && f.kind!=='fast'
  const tone=lost||f.kind==='timeout'?'#ff978a':p?.retry||f.kind==='fast'?'#ffca79':ack?'#c5afff':'#69f4c6'
  const label=p ? ack?'ACK '+p.ack:'DATA #'+p.number : tags[f.kind]
  const count=f.packets.filter(packet=>packet.status==='flight').length
  const y=ack?89:45
  const start=inFlight?(ack?397:123):260
  const end=inFlight?260:lost?(ack?205:315):(ack?123:397)
  const token=moving?`<g data-flight>
    <path d="M${start} ${y} H${end}" pathLength="1" class="nl-trail"/>
    <g class="nl-token">
      <rect x="-44" y="-13" width="88" height="26" rx="7"/>
      <text y="5" text-anchor="middle">${label}</text>
    </g>
  </g>`:''
  const station=(x,side,name)=>`<g transform="translate(${x} 67)">
    ${moving&&!inFlight&&!lost&&ack===(side==='S')?'<circle class="nl-pulse"/>':''}
    <rect x="-30" y="-33" width="60" height="66" rx="12" fill="#17273b" stroke="#48617e"/>
    <path d="M-12 -19h24v15h-24zM0 -4v5m-7 0H7" fill="none" stroke="#a6caef" stroke-width="2"/>
    <text y="22" text-anchor="middle" fill="#eaf3fa" font-size="14">${name}</text></g>`
  return `<div class="tcp-live" style="--tone:${tone}">
    <div class="tcp-live-head"><strong>${h(f.title)}</strong><span>在途 ${count}</span></div>
    <svg viewBox="0 0 520 130" role="img" aria-label="${h(f.title)}，在途 ${count} 份报文">
      <g fill="none" stroke-width="2">
        <path stroke="#32685f" d="M73 45H447m-9 -6 9 6-9 6"/>
        <path stroke="#5c4d86" d="M447 89H73m9 -6-9 6 9 6"/>
      </g>
      <g font-size="13" text-anchor="middle" font-family="var(--nl-mono)">
        <text x="260" y="21" fill="#69f4c6">DATA → ${p&&!ack?'SEQ '+p.seq:'数据段'}</text>
        <text x="260" y="119" fill="#c5afff">← ACK · 累计确认</text>
      </g>
      ${station(42,'S','发送端')}${station(478,'R','接收端')}
      ${token}
      ${lost?`<path class="tcp-cross" d="M${end+(ack?-63:53)} ${y-5}l10 10m0-10-10 10" stroke="currentColor" stroke-width="3"/>`:''}
    </svg>
  </div>`
}

let mounts=0
import {practice} from './practice.js';
export function mountTcp(root) {
  const uid='tcp'+(++mounts), id=s=>uid+'-'+s
  const ac=new AbortController(), listen=(el,ev,fn)=>el.addEventListener(ev,fn,{signal:ac.signal})
  root.innerHTML=`<section class="tcp-lab" aria-label="TCP 滑动窗口实验">
  <div class="tcp-setup"><label>故障场景<select class="tcp-scenario">${Object.entries(SCENARIOS).map(([v,s])=>'<option value="'+v+'"'+(v==='loss'?' selected':'')+'>'+s[0]+'</option>').join('')}</select></label>
  <label>窗口跨度<select class="tcp-win">${[1,2,3,4,5,6,7,8].map(n=>'<option value="'+n+'"'+(n===4?' selected':'')+'>'+n+' MSS</option>').join('')}</select></label>
  <label>数据总段数<select class="tcp-n">${[3,4,6,8,10,12,16,18].map(n=>'<option value="'+n+'"'+(n===8?' selected':'')+'>'+n+' 段</option>').join('')}</select></label>
  <label>每段字节 MSS<select class="tcp-mss">${[100,500,1000,1460].map(n=>'<option value="'+n+'">'+n+' B</option>').join('')}</select></label>
  </div><div class="tcp-hint"></div>
  <div class="tcp-panel tcp-player"><div class="tcp-playrow"><div class="tcp-playgroup"><button type="button" class="tcp-prev">上一步</button><button type="button" class="tcp-play tcp-primary">播放</button><button type="button" class="tcp-next">下一步</button><button type="button" class="tcp-reset">重置</button></div>
  <label class="tcp-speed">速度<select><option value="1300">0.5×</option><option value="650" selected>1×</option><option value="325">2×</option><option value="160">4×</option></select></label></div>
  <div class="tcp-scrub"><label for="${id('seek')}">事件进度</label><input type="range" id="${id('seek')}" min="0" step="1" value="0"><output></output></div></div>
  <div class="tcp-workbench"><div class="tcp-main">
    <div class="tcp-panel tcp-chart"><div class="tcp-heading"><h3>双向传输</h3><span class="tcp-tick"></span></div><div class="tcp-stage"></div></div>
    <div class="tcp-panel tcp-window"><div class="tcp-heading"><h3>滑动窗口</h3><span>每格 = 1 MSS</span></div><div class="tcp-byte"></div></div>
    <div class="tcp-panel"><h3>报文时序</h3><div class="tcp-diagram"></div><div class="tcp-legend"><span><i class="tcp-k-data"></i>DATA</span><span><i class="tcp-k-ack"></i>ACK</span><span><i class="tcp-k-loss"></i>丢失</span></div></div>
  </div><aside class="tcp-side">
    <div class="tcp-panel tcp-explain"><div class="tcp-eyebrow">THIS STEP</div><span class="tcp-tag"></span><h3 class="tcp-title"></h3><p class="tcp-detail"></p><label class="tcp-index">跳到事件<select class="tcp-jump"></select></label></div>
    <div class="tcp-panel tcp-stats"><div class="tcp-heading"><h3>连接状态</h3></div><dl></dl></div>
  </aside></div>
  <details class="tcp-panel tcp-notes"><summary>这和真实 TCP 有哪些区别？</summary><p>只模拟已建立连接的单向字节流。首个数据字节 Seq=1001；ACK n 表示下一期望字节为 n。接收端缓存窗口内乱序段，连续数据立即交付应用，通告固定跨度。无延迟 ACK、SACK、拥塞窗口和拥塞控制。每方向固定延时为 1 个仿真时间单位；初始 RTO=6，超时后指数退避，不估算 RTT。三次重复 ACK 仅在对应场景启用。上方动画分开发送和抵达两个事件，中点表示在途，不代表真实距离。时序图展示最近活动的至多 7 个报文，纵向排布并非真实时间比例。</p>
  <p class="tcp-refs">协议参考：<a href="https://www.rfc-editor.org/rfc/rfc9293.html" target="_blank" rel="noreferrer">RFC 9293</a> · <a href="https://www.rfc-editor.org/rfc/rfc6298.html" target="_blank" rel="noreferrer">RFC 6298</a> · <a href="https://www.rfc-editor.org/rfc/rfc5681.html" target="_blank" rel="noreferrer">RFC 5681</a></p></details></section>`
  const el=sel=>q1(root,sel), c={sc:el('.tcp-scenario'),win:el('.tcp-win'),n:el('.tcp-n'),mss:el('.tcp-mss'),speed:el('.tcp-speed select'),seek:el('.tcp-scrub input'),out:el('.tcp-scrub output'),prev:el('.tcp-prev'),play:el('.tcp-play'),next:el('.tcp-next'),reset:el('.tcp-reset')}
  practice(el('.tcp-lab'));
  let sim,idx=0
  const replay=createReplay({speed:c.speed,button:c.play,last:()=>sim.frames.length-1,
    show(i){idx=i;return render()}})
  function diagram(f,cfg){
    const active=f.active
    // Keep recent activity, not just recent transmissions: late ACKs/losses remain visible.
    const ps=[...f.packets].sort((a,b)=>a.stamp-b.stamp).slice(-7)
    const rows=ps.length?ps:[{dir:'data',seq:BASE,number:1,status:'preview'}]
    const ht=Math.max(150,65+rows.length*35), xL=65,xR=455
    const markers=['data','ack','loss','dim'].map(t=>`<marker id="${id('tip-'+t)}" viewBox="0 0 8 8" refX="6.4" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path class="tcp-tip-${t}" d="M0 0L8 4L0 8z"/></marker>`).join('')
    const svgRows=rows.map((p,i)=>{
      const data=p.dir==='data',lost=p.status==='lost',preview=p.status==='preview',flight=p.status==='flight',focus=active===p.id&&!preview
      const x1=data?xL:xR,x2=(lost||flight)?(data?313:207):(data?xR:xL), y1=68+i*35, y2=y1+12
      const clr=lost?'loss':preview?'dim':data?'data':'ack'
      const field=data?`#${p.number} · SEQ ${p.seq} · ${cfg.mss} B`:`ACK ${p.ack}`
      const cap=preview?'待发送':lost?'丢失':flight?'在途':p.retry?'重传抵达':'已抵达'
      const cy=(y1+y2)/2
      return `<g class="tcp-wire ${focus?'tcp-current':''}"><title>${field} · ${cap}</title>${focus?`<rect x="10" y="${y1-16}" width="500" height="34" rx="8" fill="currentColor" opacity=".045"/>`:''}<line class="tcp-path tcp-path-${clr} ${flight||preview?'tcp-flight':''}" x1="${x1}" x2="${x2}" y1="${y1}" y2="${y2}" ${lost?'':`marker-end="url(#${id('tip-'+clr)})"`}/>${lost?`<path class="tcp-path-loss" d="M${x2-4} ${y2-4}l8 8m0-8l-8 8"/>`:''}<text class="tcp-wire-label" x="260" y="${cy-6}" text-anchor="middle">${field} · ${cap}</text></g>`
    }).join('')
    return `<svg viewBox="0 0 520 ${ht}" role="img" aria-label="发送端与接收端报文时序图"><defs>${markers}</defs><g class="tcp-station"><rect x="13" y="8" width="105" height="29" rx="9"/><text text-anchor="middle" x="65" y="28">发送端 S</text><rect x="402" y="8" width="105" height="29" rx="9"/><text text-anchor="middle" x="455" y="28">接收端 R</text></g><path class="tcp-life" d="M${xL} 40V${ht-5}M${xR} 40V${ht-5}"/>${svgRows}</svg>`
  }
  function render(){
    const f=sim.frames[idx],g=sim.config,tot=sim.frames.length
    el('.tcp-tick').textContent='仿真时刻 t = '+f.time
    el('.tcp-stage').innerHTML=liveTcp(f)
    el('.tcp-diagram').innerHTML=diagram(f,g)
    el('.tcp-tag').textContent=tags[f.kind]??f.kind
    el('.tcp-tag').dataset.kind=f.kind
    el('.tcp-title').textContent=f.title
    el('.tcp-detail').textContent=f.detail
    el('.tcp-stats dl').innerHTML=[
      ['最早未确认 · UNA',f.una],['下个可发序号 · NXT',f.nxt],['接收方期望 · RCV.NXT',f.rcv],['已发未确认',f.nxt-f.una+' B'],['定时器',f.deadline===null?'已停止':'t='+f.deadline+' 到期'],['重传 / 超时',f.counts.retransmits+' / '+f.counts.timeouts]
    ].map(([k,v])=>'<div><dt>'+h(k)+'</dt><dd>'+h(v)+'</dd></div>').join('')
    const current=f.packets.find(p=>p.id===f.active)
    const sCells=[],rCells=[]
    for(let k=0;k<g.segments;k++){
      const sq=BASE+k*g.mss, s=sq<f.una?'acked':sq<f.nxt?'out':sq<f.una+g.win?'ready':'closed'
      const r=sq<f.rcv?'acked':f.buffered.includes(sq)?'buffer':'closed'
      const labels={acked:'已确认或已交付',out:'已发未确认',ready:'窗口内可发',closed:'未发送或未收到',buffer:'乱序缓存'}
      const item=(state,highlight)=>`<span class="tcp-cell tcp-cell-${state}${highlight?' tcp-highlight':''}" title="段 ${k+1}：字节 ${sq}–${sq+g.mss-1}，${labels[state]}">${k+1}</span>`
      const data=current?.dir==='data' && current.seq===sq
      const newlyAcked=f.kind==='advance' && sq>=sim.frames[idx-1].una && sq<f.una
      sCells.push(item(s,data||newlyAcked))
      rCells.push(item(r,data && current.status==='delivered'))
    }
    el('.tcp-byte').innerHTML=`<div class="tcp-striplabel">发送方 <b>[${f.una}, ${f.una+g.win})</b></div><div class="tcp-cells">${sCells.join('')}</div><div class="tcp-striplabel">接收方 <b>下一期望字节 ${f.rcv}</b></div><div class="tcp-cells">${rCells.join('')}</div><div class="tcp-cell-key"><span data-c="acked">已确认 / 已交付</span><span data-c="out">已发未确认</span><span data-c="ready">可发送</span><span data-c="buf">乱序缓存</span></div>`
    el('.tcp-jump').value=idx;c.prev.disabled=idx===0;c.next.disabled=idx===tot-1;c.seek.max=tot-1;c.seek.value=idx;c.out.value=(idx+1)+' / '+tot;c.seek.setAttribute('aria-valuetext','第 '+(idx+1)+' 步，共 '+tot+' 步，'+f.title)
    return animateLinks(el('.tcp-stage'))
  }
  function rebuild(){sim=simulateTcp({scenario:c.sc.value,windowSize:c.win.value,segments:c.n.value,mss:c.mss.value});idx=0;el('.tcp-jump').innerHTML=sim.frames.map((f,i)=>'<option value="'+i+'">'+(i+1)+'. '+h(f.title)+'</option>').join('');el('.tcp-hint').textContent=SCENARIOS[sim.config.scenario][1];replay.jump(0)}
  for(const s of [c.sc,c.win,c.n,c.mss])listen(s,'change',rebuild)
  const move=replay.jump
  listen(el('.tcp-jump'),'change',e=>move(+e.target.value));listen(c.prev,'click',()=>move(idx-1));listen(c.next,'click',()=>move(idx+1));listen(c.reset,'click',()=>move(0));listen(c.seek,'input',()=>move(+c.seek.value));listen(c.play,'click',replay.toggle)
  rebuild()
  return ()=>{replay.stop();ac.abort()}
}
