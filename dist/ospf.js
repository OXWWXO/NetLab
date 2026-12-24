/**
 * NetLab / OSPF 单区域、点到点链路教学模型（纯计算，无网络 I/O）。
 * 输入每条无向链路的 cost 是两个方向相同的出接口开销。路由器代表
 * 目的结点；不是 IPv4 前缀转发表。参考 RFC 2328 §§12–13, 16.1。
 * 每台路由器只基于本地 LSDB 跑 SPF；链路须在两端 Router-LSA 中互认。
 * 正常泛洪每步最多传播一跳。同批更新先收齐再安装，其次才运行 SPF。
 * 网邻已建立，忽略 Hello、DR/BDR、确认/重传、老化和 SPF 调度延迟。
 * 同价多路只显示按路由器 ID 字典序最小的下一跳，不表示 OSPF 禁用 ECMP。
 *
 * options.failureLinkId: 指定一次断链。默认在初次完全收敛后断链；
 * failureRound 为显式正整数时，在这个逻辑步开始处断链并重发端点 LSA，
 * 下一步继续泛洪。“步”是演示事件序号，不是现实计时器或秒。
 * 返回有序快照，每步独立，输入不被改动。不可达成本为字符串 “∞”。
 */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sorted = xs => [...xs].sort(compare);

function checkTopology(topology) {
  if (!topology || !Array.isArray(topology.nodes) || !Array.isArray(topology.links))
    throw new TypeError('OSPF 需要 nodes 和 links 数组');
  const ids = topology.nodes.map(n => n?.id);
  const idSet = new Set(ids);
  if (ids.some(id => typeof id !== 'string' || !id.length) || idSet.size !== ids.length)
    throw new TypeError('每台路由器必须有不同的非空字符串 ID');
  const linkIds = new Set();
  const links = topology.links.map(l => {
    if (!l || typeof l.id !== 'string' || !l.id.length || linkIds.has(l.id) ||
        !idSet.has(l.a) || !idSet.has(l.b) || l.a === l.b)
      throw new TypeError('链路需要唯一 ID 和两个不同的有效端点');
    const cost = Number(l.cost ?? 1);
    if (!Number.isSafeInteger(cost) || cost < 1 || cost > 65535)
      throw new RangeError('OSPF 链路开销须为 1 到 65535 的整数');
    linkIds.add(l.id);
    return {id:l.id, a:l.a, b:l.b, cost, up:l.up !== false};
  });
  return {ids:sorted(ids), links:links.sort((a,b)=>compare(a.id,b.id))};
}

// Every SPF run only sees the LSAs installed by this router; it never consults
// the real topology for shortcuts. Mutual edge ID additionally supports parallel links.
function spf(root, db) {
  const best = new Map([[root, {cost:0, nextHop:null}]]), settled = new Set();
  while (true) {
    let chosen = null;
    for (const [id, r] of best) {
      if (settled.has(id)) continue;
      if (chosen === null || r.cost < best.get(chosen).cost ||
          (r.cost === best.get(chosen).cost && compare(id,chosen) < 0)) chosen = id;
    }
    if (chosen === null) break;
    settled.add(chosen);
    const parent = best.get(chosen);
    for (const edge of db.get(chosen)?.edges ?? []) {
      if (settled.has(edge.to)) continue;
      const reciprocal = db.get(edge.to)?.edges.some(e => e.to === chosen && e.id === edge.id);
      if (!reciprocal) continue;
      const cost = parent.cost + edge.cost;
      const nextHop = chosen === root ? edge.to : parent.nextHop;
      const old = best.get(edge.to);
      if (!old || cost < old.cost || (cost === old.cost && compare(nextHop,old.nextHop)<0))
        best.set(edge.to, {cost,nextHop});
    }
  }
  return best;
}

export function simulateOspf(topology, options={}) {
  const {ids,links} = checkTopology(topology);
  const adjacency = new Map(ids.map(id=>[id,[]]));
  for (const edge of links) {
    adjacency.get(edge.a).push({edge,to:edge.b});
    adjacency.get(edge.b).push({edge,to:edge.a});
  }
  const databases = new Map(ids.map(id=>[id,new Map()]));
  const routes = new Map(ids.map(id=>[id,new Map()]));
  // pending[router][origin] = incoming link IDs to skip when forwarding.
  let pending = new Map(ids.map(id=>[id,new Map()]));
  function originate(origin) {
    const db=databases.get(origin);
    const seq=(db.get(origin)?.seq??0)+1;
    const edges=adjacency.get(origin).filter(({edge})=>edge.up)
      .map(({edge,to})=>({id:edge.id,to,cost:edge.cost}));
    db.set(origin, {origin,seq,edges});
    pending.get(origin).set(origin,new Set());
    routes.set(origin,spf(origin,db));
  }

  for(const id of ids) originate(id);
  const frames=[];
  function emit(time,title,detail,activeLinks=[],activeNodes=[],done=false,phase='initial',messages=[],installed=0) {
    const table=[];
    for(const router of ids) for(const destination of ids) {
      const path=routes.get(router).get(destination);
      table.push({router,destination,nextHop:path?.nextHop??'—',cost:path?.cost??'∞',
        status:router===destination?'本机':path?'可达':'无可用路由'});
    }
    frames.push({time,title,detail,phase,messages,installed,activeLinks:sorted(new Set(activeLinks)),activeNodes:sorted(new Set(activeNodes)),
      table,linkStates:Object.fromEntries(links.map(l=>[l.id,l.up])),done});
  }

  const failure=links.find(l=>l.id===options?.failureLinkId && l.up);
  const specifiedRound=Number.isSafeInteger(options?.failureRound)&&options.failureRound>=1
    ? options.failureRound : null;
  let failed=false, step=0;
  emit(0,'生成 Router-LSA',
    '单区域、点到点教学模型：假定邻接已建立，不发送真实报文。每台路由器把自己的链路和开销写入第一版通告（LSA）；此时本地数据库（LSDB）只含自己的通告，最短路径计算（SPF）须等链路两端的描述齐全。每个泛洪步推进一跳，不代表真实时延。',[],ids);
  for (;;) {
    step++;
    if(failure && !failed && specifiedRound === step) {
      failAt(step);
      continue;
    }
    const outgoing=new Map(ids.map(id=>[id,new Map()]));
    const trafficNodes=new Set(), trafficLinks=new Set();
    const messages=[];
    for(const sender of ids) for(const [origin,skip] of pending.get(sender)) {
      const lsa=databases.get(sender).get(origin);
      for(const {edge,to} of adjacency.get(sender)) {
        if(!edge.up || skip.has(edge.id)) continue;
        messages.push({link:edge.id,from:sender,to,origin,seq:lsa.seq});
        trafficNodes.add(sender); trafficNodes.add(to); trafficLinks.add(edge.id);
        const inbox=outgoing.get(to), candidate=inbox.get(origin);
        if(!candidate || lsa.seq>candidate.lsa.seq)
          inbox.set(origin,{lsa,via:new Set([edge.id])});
        else if(lsa.seq===candidate.lsa.seq) candidate.via.add(edge.id);
      }
    }
    let installed=0;
    const recalculated=[], examples=[], changes=[];
    const next=new Map(ids.map(id=>[id,new Map()]));
    for(const receiver of ids) {
      const db=databases.get(receiver);
      for(const [origin,{lsa,via}] of outgoing.get(receiver)) {
        if((db.get(origin)?.seq??0)>=lsa.seq) continue;
        db.set(origin,lsa); installed++; next.get(receiver).set(origin,via);
        if(examples.length<2) examples.push(`${receiver} 安装 ${origin} 的 LSA（版本 ${lsa.seq}）`);
      }
      if(next.get(receiver).size) {
        recalculated.push(receiver);
        const old=routes.get(receiver), current=spf(receiver,db);
        for(const dst of ids) {
          const prev=old.get(dst), now=current.get(dst);
          if(dst!==receiver && changes.length<1 && (prev?.cost!==now?.cost || prev?.nextHop!==now?.nextHop))
            changes.push(now?`${receiver} 到 ${dst}：经 ${now.nextHop}，总开销 ${now.cost}`:`${receiver} 到 ${dst}：不再可达`);
        }
        routes.set(receiver,current);
      }
    }
    pending=next;
    if(messages.length) {
      const info=installed
        ? `${examples.join('；')}。共安装 ${installed} 份新通告，${recalculated.length} 台路由器按各自 LSDB 重新运行 Dijkstra。${changes.length?'例如，'+changes[0]+'。':''}`
        : '本步收到的通告均不比本地版本更新，作为重复或过期通告丢弃，不再转发。';
      emit(step,'LSA 泛洪 · 一跳',info,trafficLinks,trafficNodes,false,'flood',messages,installed);
    }
    if(installed) continue;

    if(messages.length && failure && !failed && specifiedRound===step+1) {
      // The requested fault is the next event; do not insert a separate quiet frame.
      continue;
    }
    if(messages.length) step++;
    const awaiting=Boolean(failure && !failed);
    emit(step,failed?'故障后收敛':'初始收敛',
      '待转发队列已清空，各连通分量内的最短路径已稳定。路径比较总开销而非跳数；存在等价路径时，仅显示按 ID 排序的一个下一跳。'
      +(awaiting?' 下一事件将断开所选链路。':''),[],[],!awaiting,'converged');
    if(!awaiting) break;
    step=specifiedRound!==null?Math.max(step+1,specifiedRound):step+1;
    failAt(step);
  }

  function failAt(time) {
    failed=true; failure.up=false;
    originate(failure.a); originate(failure.b);
    emit(time,'链路中断 · 端点更新 LSA',
      `${failure.a} 与 ${failure.b} 间的链路已断开。仅两端立即感知，各自删除该邻接、递增 LSA 版本并重算 SPF；其他路由器尚未收到新版本。下一步，新 LSA 从仍然连通的接口向外传播。`,
      [failure.id],[failure.a,failure.b],false,'failure');
  }
  return frames;
}
