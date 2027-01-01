// RTT-scale approximation, independent of the packet replay clock.
export function rounds(loss,timeout) {
  let cwnd=1, threshold=8;
  return Array.from({length:18},(_,i)=>{
    let phase=cwnd<threshold?'慢启动':'拥塞避免';
    if(i===loss){
      threshold=Math.max(2,Math.floor(cwnd/2));
      cwnd=timeout?1:threshold;
      phase=timeout?'超时':'快速恢复结束';
    }else cwnd=cwnd<threshold?Math.min(threshold,2*cwnd):cwnd+1;
    return {cwnd,threshold,phase};
  });
}
export function practice(root){
  const area=document.createElement('section');
  area.className='tcp-panel';
  area.innerHTML='<h3>拥塞窗口 · 18 个 RTT</h3><p>独立教学模型，初始 1 MSS，假设窗口发满。每轮显示结束值，快速恢复合并为一轮。</p><label>丢包轮次 <input type="range" min="5" max="16" value="9"></label> <select aria-label="丢包信号"><option>三次重复 ACK</option><option>超时</option></select><p></p><div style="display:flex;height:160px;gap:4px;align-items:end"></div><p>丢包后的慢启动阈值是多少？</p><input type="number" min="1" aria-label="预测阈值"> <button>提交预测</button> <output></output>';
  root.append(area);
  const [slider,guess]=area.querySelectorAll('input'), result=area.querySelector('output'), select=area.querySelector('select');
  let expected;
  function draw(){
    result.textContent='';guess.value='';
    const loss=+slider.value-1, data=rounds(loss,select.selectedIndex===1);
    expected=data[loss].threshold;
    area.querySelectorAll('p')[1].textContent='第 '+slider.value+' 轮 · '+data[loss].phase+' · cwnd / MSS';
    area.querySelector('div').replaceChildren(...data.map(({cwnd,phase},i)=>{
      const b=document.createElement('span'); b.title='RTT '+(i+1)+' · '+phase;
      b.style.cssText='flex:1;text-align:center;font-size:11px;color:white;border-radius:4px 4px 0 0;height:'+(16+6*cwnd)+'px;background:'+(i===loss?'#b84e2a':'#12696e');
      b.textContent=cwnd;return b;
    }));
  }
  slider.oninput=select.onchange=draw;draw();
  area.querySelector('button').onclick=()=>result.textContent=(+guess.value===expected?'1 / 1 正确':'0 / 1 再试一次')+' · 上一轮在途量减半向下取整，至少 2 MSS。';
}

export function parseNetwork(text){
  if(text.length>16000)throw Error();
  const {nodes,links}=JSON.parse(text);
  if(!Array.isArray(nodes)||nodes.length<2||nodes.length>8||!Array.isArray(links)||links.length>14)throw Error();
  const ids=new Set(),edges=new Set();
  return {nodes:nodes.map(({id,x,y})=>{
    if(typeof id!=='string'||!/^[A-H]$/.test(id)||ids.has(id)||![x,y].every(Number.isFinite)||x<0||x>640||y<0||y>300) throw Error();
    ids.add(id);return {id,x,y};
  }), links:links.map(({a,b,cost,up})=>{
    const id=[a,b].sort().join('-');
    if(!ids.has(a)||!ids.has(b)||a===b||edges.has(id)||!Number.isInteger(cost)||cost<1||cost>99||typeof up!=='boolean')throw Error();
    edges.add(id);return {id,a,b,cost,up};
  })};
}
