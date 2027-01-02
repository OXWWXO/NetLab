// The shell reads only its own static modules; experiments never send network packets.
export const LABS = Object.freeze({
  rip: {
    title: 'RIP 距离向量', domain: '路由协议', layer: '网络层', metricLabel: '路径度量', metric: '跳数',
    desc: '路由器只与邻居交换距离向量。观察多轮交换后，去往每个目的地的下一跳如何确定。',
    question: '一条链路断了，离故障点很远的路由器什么时候才知道？',
    steps: ['选定一台路由器，先看它在起始路由表里认识哪些目的地。', '逐步推进交换轮次，对照高亮链路与路由表中的下一跳、距离。', '选一条链路注入故障，比较断链前后的路由，再切换 OSPF 作对照。'],
    limit: '采用同步轮次展示距离向量交换。每条可用链路计一跳；16 表示不可达。模拟轮次不是实际的协议定时器。'
  },
  ospf: {
    title: 'OSPF 链路状态', domain: '路由协议', layer: '网络层', metricLabel: '路径度量', metric: '累计开销',
    desc: '跟踪链路状态通告的传播，查看每台路由器如何通过最短路径计算选出下一跳。',
    question: '跳数更少的路径，在 OSPF 中一定更优吗？',
    steps: ['选择一组有多条路径的拓扑，记录候选路径的链路开销之和。', '逐步传播链路状态，查看同一目的地的最短路径开销与下一跳。', '提高一条链路的开销或将其断开，观察新拓扑如何传播并重新收敛。'],
    limit: '采用单区域、离散轮次的教学模型，只聚焦链路状态泛洪与 SPF 计算；不模拟完整邻接握手、定时器和所有 LSA 类型。'
  },
  tcp: {
    title: 'TCP 滑动窗口', domain: '可靠传输', layer: '传输层', metricLabel: '序号单位', metric: '字节',
    desc: '沿发送端与接收端之间的时间线，观察数据、累计确认和超时重传如何推动发送窗口。',
    question: '后续字节先到了，为什么 ACK 仍可能停在原地？',
    steps: ['先运行无丢包场景，观察每段数据占用的序号范围。', '比较段到达和 ACK 到达发送端两个时刻，确认窗口何时前移。', '让一个数据段丢失，跟踪累计 ACK 与重传，再对照无丢包结果。'],
    limit: '只模拟选定条件下的可靠字节流传输，不等同于真实操作系统的完整 TCP 栈。当前场景使用的窗口、缓存和重传规则以实验内说明为准。'
  },
  packets: {
    title: '数据包链路', domain: '逐包分析', layer: '网络层 · 链路层', metricLabel: '观察粒度', metric: '逐跳封装',
    desc: '逐帧追踪一次通信，分清端到端 IP 地址、逐跳 MAC 地址，以及路由转发时变化的 TTL。',
    question: '目的主机不在同一子网，为什么先查询网关而不是目的主机的 MAC？',
    steps: ['选同网段场景，区分 ARP 请求、ARP 应答和实际 IP 数据包。', '换成跨网段场景，观察第一跳的目的 MAC 与最终目的 IP 各属于谁。', '逐跳比较以太网头和 IPv4 头，然后观察 ICMP 应答走过的路径。'],
    limit: '这是预设的小型 IPv4 以太网，不采集真实流量。ARP 仅在本广播域解析邻居地址；路由器转发时重新封装链路层帧。'
  },
  subnet: {
    title: 'CIDR 子网划分', domain: 'IP 地址与编址', layer: '网络层', metricLabel: '地址长度', metric: '32 位',
    desc: '通过二进制位观察前缀与主机号的边界，推算子网掩码、网络地址、地址范围与可用主机数。',
    question: '同一个 IPv4 地址写成 /24、/26、/31，网络范围和可用地址分别怎么变？',
    steps: ['以 IP 192.0.2.130、前缀 /26 为例，先按位与掩码，预测网络地址。', '观察低位主机号与可变地址，比较不同前缀长度及子网容量；再尝试划成等长子网。', '将前缀调到 /31 和 /32，对照可用地址数，理解它们为何不能按普通子网公式减二。'],
    limit: '本实验处理 IPv4 CIDR 地址计算。常规子网保留网络地址与广播地址；/31 在点到点链路上可用两个端点地址（RFC 3021），/32 表示单一地址，通常用于主机路由。实际可分配地址还受网络策略限制。'
  },
  lpm: {
    title: '最长前缀匹配', domain: 'IP 转发', layer: '网络层', metricLabel: '优先依据', metric: '最长前缀',
    desc: '输入目标地址，对照转发表逐项比较网络前缀，从所有匹配项中选出最具体的目的网络。',
    question: '如果 /16、/24、/32 和默认路由都命中同一个目的 IP，应该选择哪一条？',
    steps: ['先输入一个目的 IPv4 地址，观察每条路由的有效前缀是否与目的地址相同。', '比较命中项的前缀长度，验证更具体的路由优先，而不是最先出现的路由。', '测试只命中默认路由 0.0.0.0/0 的地址，再去掉默认项，观察无匹配结果。'],
    limit: '本实验模拟已安装转发表上的 IPv4 最长前缀匹配。/0 匹配任意目的地址，但仅在没有更长匹配时胜出。实验要求规范化后的前缀唯一；真实设备可能通过路由优选或等价多路径处理相同前缀的候选路由，不能仅凭表内顺序推断真实转发接口。'
  }
});

export function resolveLab(hash) {
  const name = String(hash ?? '').replace(/^#\/?/, '').toLowerCase();
  return Object.hasOwn(LABS,name) ? name : 'rip';
}

export async function loadLab(key) {
  if (key === 'rip' || key === 'ospf') return (await import('./routing.js')).mountRouting;
  if (key === 'tcp') return (await import('./tcp.js')).mountTcp;
  if (key === 'packets') return (await import('./packets.js')).mountPackets;
  if (key === 'subnet') return (await import('./subnet.js')).mountSubnet;
  if (key === 'lpm') return (await import('./lpm.js')).mountLpm;
  throw Error('未知实验模块');
}

// Only the newest requested lab may write into the display, even if an older import resolves later.
export function createNavigator(ports) {
  let serial = 0, dispose = null, activeKey = null;
  function cleanup() {
    if (typeof dispose === 'function') {
      const old = dispose; dispose = null;
      try { old(); } catch (err) { ports.log?.(err); }
    }
  }
  async function open(key, force = false) {
    key = resolveLab(key);
    if (!force && activeKey === key) return;
    activeKey = key;
    const ticket = ++serial;
    cleanup();
    ports.start(key, LABS[key]);
    try {
      const mount = await ports.load(key);
      if (ticket !== serial) return;
      if (typeof mount !== 'function') throw Error('实验模块缺少入口');
      const stop = mount(ports.host, {protocol:key});
      if (ticket !== serial) { if (typeof stop === 'function') stop(); return; }
      dispose = stop;
      ports.ready?.(key);
    } catch (err) {
      if (ticket === serial) { ports.log?.(err); ports.error(key, () => open(key,true)); }
    }
  }
  return {open,close(){serial++;cleanup();activeKey=null;}};
}

// Emphasise the terms that the learner will find in the experiment.
const concepts = {
  rip: ['距离向量', '下一跳'],
  ospf: ['链路状态通告', '最短路径'],
  tcp: ['累计确认', '超时重传'],
  packets: ['IP 地址', 'MAC 地址', 'TTL'],
  subnet: ['前缀', '主机号'],
  lpm: ['网络前缀', '最具体的目的网络']
};

function describe(el, text, terms) {
  const parts = text.split(new RegExp('(' + terms.join('|') + ')'));
  el.replaceChildren(...parts.map(part => {
    const i = terms.indexOf(part);
    if (i === -1) return part;
    const term = document.createElement('strong');
    term.className = 'nl-term-' + i;
    term.textContent = part;
    return term;
  }));
}

function init() {
  const $ = id => document.getElementById(id);
  const host = $('nl-lab'), guide = $('nl-guide'), links = [...document.querySelectorAll('[data-lab]')];
  let current = 'rip';
  const nav = createNavigator({
    host, load:loadLab, log:err=>console.error('[NetLab]',err),
    start(key,lab) {
      current = key;
      document.documentElement.dataset.lab = key;
      const index = Object.keys(LABS).indexOf(key);
      $('nl-number').textContent = 'LAB ' + String(index + 1).padStart(2, '0');
      describe($('nl-desc'), lab.desc, concepts[key]);
      document.title = lab.title+' · PacketPath';
      for (const [id,val] of Object.entries({'nl-domain':lab.domain,'nl-layer':lab.layer,'nl-title':lab.title,'nl-metric-label':lab.metricLabel,'nl-metric':lab.metric})) $(id).textContent = val;
      links.forEach(a=>{ if(a.dataset.lab===key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current'); });
      if(guide.open) guide.close();
      host.setAttribute('aria-busy','true');
      const loading = document.createElement('p'); loading.className='nl-loading';loading.textContent='正在准备实验…';host.replaceChildren(loading);
    },
    ready(){host.setAttribute('aria-busy','false');},
    error(key,retry) {
      host.setAttribute('aria-busy','false');
      const box=document.createElement('section');box.className='nl-error';box.setAttribute('role','alert');
      const title=document.createElement('strong');title.textContent='实验模块未能载入';
      const p=document.createElement('p');p.textContent='请检查本地服务或刷新页面；其他实验仍可从目录打开。';
      const btn=document.createElement('button');btn.type='button';btn.textContent='重新载入';btn.onclick=retry;
      box.append(title,p,btn);host.replaceChildren(box);
    }
  });
  const modules = Object.keys(LABS);
  const nextModule = () => modules[(modules.indexOf(current) + 1) % modules.length];
  $('next-module').addEventListener('click', () => {
    guide.close();
    location.hash = nextModule();
    $('nl-main').focus();
  });
  $('nl-guide-open').addEventListener('click',()=>{
    $('next-module').textContent = '下一实验 · ' + LABS[nextModule()].title + ' →';
    const lab=LABS[current];$('nl-guide-title').textContent=lab.title;$('nl-guide-question').textContent=lab.question;
    $('nl-guide-steps').replaceChildren(...lab.steps.map(step=>{const li=document.createElement('li');li.textContent=step;return li;}));
    $('nl-guide-limit').textContent=lab.limit;
    if(!guide.open) guide.showModal();
  });
  $('nl-guide-close').addEventListener('click',()=>guide.close());
  guide.addEventListener('click',e=>{if(e.target!==guide)return;const r=guide.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)guide.close();});
  guide.addEventListener('close',()=>{if(document.activeElement===document.body)$('nl-guide-open').focus();});
  // A skip link should focus the current lab, not route to a different experiment.
  document.querySelector('.nl-skip').addEventListener('click',e=>{e.preventDefault();$('nl-main').focus();$('nl-main').scrollIntoView({block:'start'});});
  const route=()=>void nav.open(location.hash);
  window.addEventListener('hashchange',route);
  window.addEventListener('pagehide',()=>nav.close());
  window.addEventListener('pageshow',e=>{if(e.persisted)route();});
  route();
}

if (typeof document !== 'undefined' && document.getElementById('nl-lab')) init();
