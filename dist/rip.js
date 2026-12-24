/**
 * Simplified RIPv2 distance-vector experiment. See RFC 2453 §3.4.
 * Vertices stand for router destinations. Direct edges cost one hop; router
 * self-distance zero is an internal convention, not an advertised RIP prefix.
 * Each teaching round delivers every neighbor's previous vector at once. This
 * models information propagation, not RIP timers, ICMP packets or wall time.
 * No global path search is used to update a router's forwarding table.
 */
const INF = 16;
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const unreachable = () => ({ hop: null, cost: INF });
const describeCost = c => c === INF ? '16（不可达）' : String(c);
const safeRound = n => Number.isSafeInteger(n) && n > 0 ? n : null;

function readTopology(topology) {
  if (!Array.isArray(topology?.nodes) || !Array.isArray(topology?.links)) {
    throw new TypeError('拓扑需要 nodes 与 links 数组。');
  }
  const ids = topology.nodes.map(n => n?.id);
  if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    throw new TypeError('路由器 ID 需为非空、互不重复的字符串。');
  }
  ids.sort(order);
  const known = new Set(ids), seen = new Set();
  const links = topology.links.map(l => {
    if (typeof l?.id !== 'string' || !l.id || seen.has(l.id) ||
        !known.has(l.a) || !known.has(l.b) || l.a === l.b) {
      throw new TypeError('链路需有唯一 ID，并连接两个已存在且不同的路由器。');
    }
    seen.add(l.id);
    // Copy inputs; changing a simulated link must not mutate the editor.
    return { id: l.id, a: l.a, b: l.b, up: l.up !== false };
  }).sort((a, b) => order(a.id,b.id));
  return { ids, links };
}

function liveNeighbors(ids, links) {
  const by = new Map(ids.map(id => [id,new Set()]));
  for (const {a,b,up} of links) if (up) { by.get(a).add(b); by.get(b).add(a); }
  return by;
}
function ownOrDirect(router, dest, neighbors) {
  if (router === dest) return { hop: null, cost: 0 };
  if (neighbors.get(router).has(dest)) return { hop: dest, cost: 1 };
  return unreachable();
}
function initial(ids, links) {
  const n = liveNeighbors(ids, links);
  return new Map(ids.map(r => [r, new Map(ids.map(d => [d, ownOrDirect(r, d, n)]))]));
}
function rowsOf(ids, table) {
  return ids.flatMap(router => ids.map(destination => {
    const {hop,cost} = table.get(router).get(destination);
    return {router,destination,nextHop:hop ?? '—',cost,
      status: cost === INF ? '不可达' : cost === 0 ? '本地' : cost === 1 ? '直连' : '经邻居'};
  }));
}
function changed(before, after, ids) {
  const changes = [];
  for (const r of ids) for (const d of ids) {
    const prev = before.get(r).get(d), next = after.get(r).get(d);
    if (prev.cost !== next.cost || prev.hop !== next.hop)
      changes.push({router:r,destination:d,fromCost:prev.cost,toCost:next.cost,fromHop:prev.hop,toHop:next.hop});
  }
  return changes;
}
function advertised(from, to, dest, before, poison) {
  const entry = before.get(from).get(dest);
  return poison && entry.hop === to ? INF : entry.cost;
}
function exchange(ids, links, before, poison) {
  const neighbors = liveNeighbors(ids,links), after = new Map();
  for (const router of ids) {
    const next = new Map();
    for (const dest of ids) {
      let best = ownOrDirect(router, dest, neighbors);
      if (best.cost === INF) {
        const oldHop = before.get(router).get(dest).hop;
        for (const other of neighbors.get(router)) {
          const cost = Math.min(INF, 1 + advertised(other, router, dest, before, poison));
          // Keep a still-optimal incumbent; otherwise use stable router-ID order.
          if (cost < best.cost || (cost < INF && cost === best.cost &&
              (other === oldHop || (best.hop !== oldHop && order(other,best.hop) < 0)))) {
            best = { hop:other, cost };
          }
        }
      }
      next.set(dest,best);
    }
    after.set(router,next);
  }
  return after;
}
function sever(link, links, before) {
  link.up = false;
  const after = new Map(before);
  // With parallel active links the neighbor is still reachable directly.
  if (links.some(l => l.up && ((l.a === link.a && l.b === link.b) || (l.a === link.b && l.b === link.a)))) return after;
  for (const [r,other] of [[link.a,link.b],[link.b,link.a]]) {
    const t = new Map(after.get(r));
    for (const [dest,entry] of t) if (entry.hop === other) t.set(dest,unreachable());
    after.set(r,t);
  }
  return after;
}
function changeText(changes) {
  if (!changes.length) return '路由表无变化。';
  return changes.length+' 条表项改变。'+changes.slice(0,2).map(c =>
    c.router+' 到 '+c.destination+'：'+describeCost(c.fromCost)+' → '+describeCost(c.toCost)+
    (c.toHop ? '，下一跳 '+c.toHop : '')+'。').join('');
}

/** @returns {Array} immutable-by-construction UI snapshots (no shared table rows). */
export function simulateRip(topology, options = {}) {
  const {ids, links} = readTopology(topology);
  const poison = options.poisonReverse !== false;
  const fault = links.find(l => l.id === options.failureLinkId && l.up);
  const planned = safeRound(options.failureRound);
  let pending = Boolean(fault), round = 1, cycles = 0, table = initial(ids,links);
  const frames = [];
  function snap(phase,title,detail,activeLinks=[],activeNodes=[],done=false,changes=[],messages=[]) {
    frames.push({time:frames.length, round:phase === 'initial' ? 0 : round,
      phase,title,detail,table:rowsOf(ids,table),activeLinks:[...activeLinks],activeNodes:[...activeNodes],
      linkStates:Object.fromEntries(links.map(l => [l.id,l.up])),changes,done,messages});
  }
  snap('initial','初始化 · 只认识直连邻居',
    '每台路由器到自身为 0，直连邻居为 1 跳，未知目的地记为 16（不可达）。RIP 以跳数计，不采用图上的 OSPF 链路权值。'+
    (poison ? '毒性逆转已开启：向某邻居通告经它学习的目的地时，距离报为 16。' :
              '毒性逆转与普通水平分割均关闭：邻居可能把原路学到的可达信息再通告回来。'),
    [],ids);
  // A normal lab converges far sooner. Limit actual exchange cycles, not the
  // user-selected (possibly very late) scheduled failure round.
  const guard = Math.max(64, 4 * ids.length + 32);
  while (cycles++ < guard) {
    if (pending && ((planned !== null && round >= planned) ||
                    (planned === null && frames.at(-1).phase === 'stable-before-failure'))) {
      const before = table;
      table = sever(fault,links,before);
      const changes = changed(before,table,ids);
      snap('failure','链路中断 · '+fault.a+' ↔ '+fault.b,
        '在第 '+round+' 轮交换前断开链路。只有两个端点立即感知，其他路由器尚未得知。'+changeText(changes),
        [fault.id],[fault.a,fault.b],false,changes);
      pending = false;
    }
    const before = table;
    table = exchange(ids,links,before,poison);
    const changes = changed(before,table,ids);
    const active = links.filter(l => l.up);
    // Keep the vector as sent, before the receiver adds its own hop.
    const messages = active.flatMap(({id,a,b})=>[[a,b],[b,a]].map(([from,to])=>({
      link:id, from, to,
      vector:Object.fromEntries(ids.map(d=>[d,advertised(from,to,d,before,poison)]))
    })));
    const participants = [...new Set(active.flatMap(l => [l.a,l.b]))].sort(order);
    if (!changes.length) {
      const waitForFault = pending;
      snap(waitForFault ? 'stable-before-failure' : 'converged',
        '第 '+round+' 轮 · '+(waitForFault ? '故障前已收敛' : '路由收敛'),
        '相邻路由器交换上一轮的距离向量后，各表项和下一跳都没有改变。'+
        (waitForFault ? '下一步将在第 '+(planned ?? (round+1))+' 轮交换前注入断链。' :
         '距离 16 表示不可达。回看前一轮可比较变化；此处的轮次不是实际 RIP 定时器。'),
        active.map(l=>l.id),participants,!waitForFault,[],messages);
      if (!waitForFault) return frames;
      round = planned ?? round+1;
      continue;
    }
    snap('exchange','第 '+round+' 轮 · 交换距离向量',
      '每台路由器只看邻居上一轮的通告：候选距离 = 邻居距离 + 1，达到 16 即不可达。'+changeText(changes),
      active.map(l=>l.id),participants,false,changes,messages);
    round++;
  }
  snap('limit','达到演示轮数上限','本次轨迹超过 '+guard+' 轮，已停止演示；不能据此判定拓扑已经收敛。',[],[],true);
  return frames;
}
