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
  area.className='tcp-panel tcp-practice';
  area.innerHTML=[
    '<div class="tcp-heading"><h3>拥塞窗口</h3><span>18 RTT · 单位 MSS</span></div>',
    '<p>初始窗口为 1 MSS，假设每轮都发满。柱高表示该轮结束时的窗口，快速恢复合并为一轮。</p>',
    '<div class="cw-controls">',
    '<label>丢包轮次 <input type="range" min="5" max="16" value="9"></label>',
    '<select aria-label="丢包信号"><option>三次重复 ACK</option><option>超时</option></select>',
    '<strong class="cw-summary"></strong></div>',
    '<div class="cw-chart" role="list" aria-label="每轮拥塞窗口"></div>',
    '<div class="cw-key"><span>慢启动</span><span>拥塞避免</span><span>丢包轮次</span></div>',
    '<div class="cw-question"><label>丢包后的慢启动阈值是多少？ <input type="number" min="1" aria-label="预测阈值"></label>',
    '<button>提交预测</button> <output></output></div>'
  ].join('');
  root.append(area);
  const [slider,guess]=area.querySelectorAll('input'), result=area.querySelector('output'), select=area.querySelector('select');
  let expected;
  function draw(){
    result.textContent='';guess.value='';
    const loss=+slider.value-1, data=rounds(loss,select.selectedIndex===1);
    expected=data[loss].threshold;
    area.querySelector('.cw-summary').textContent='第 '+slider.value+' 轮 · '+data[loss].phase;
    area.querySelector('.cw-chart').replaceChildren(...data.map(({cwnd,phase},i)=>{
      const b=document.createElement('span');
      b.title='RTT '+(i+1)+' · '+phase+' · '+cwnd+' MSS';
      b.setAttribute('role','listitem');
      b.setAttribute('aria-label',b.title);
      b.dataset.phase=i===loss?'loss':phase==='慢启动'?'start':'avoid';
      b.dataset.round=i+1;
      b.style.height=(cwnd*7)+'px';
      const value=document.createElement('b');
      value.textContent=cwnd;
      b.append(value);
      return b;
    }));
  }
  slider.oninput=select.onchange=draw;draw();
  area.querySelector('button').onclick=()=>{
    result.dataset.correct=String(+guess.value===expected);
    result.textContent=(+guess.value===expected?'1 / 1 正确':'0 / 1 再试一次')+' · 上一轮在途量减半向下取整，至少 2 MSS。';
  };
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
