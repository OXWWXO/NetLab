import test from 'node:test'
import assert from 'node:assert/strict'
import {createReplay} from '../dist/replay.js'

function fixture(t,reduced=false){
  const queue=new Map(), steps=[]
  const speed={value:800}, button={setAttribute(){}}
  let now=0, next=0, progress
  t.mock.method(performance,'now',()=>now)
  globalThis.window={matchMedia:()=>({matches:reduced})}
  globalThis.requestAnimationFrame=fn=>{queue.set(++next,fn);return next}
  globalThis.cancelAnimationFrame=id=>queue.delete(id)
  t.after(()=>{
    delete globalThis.window
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  const replay=createReplay({speed,button,last:()=>2,show:i=>{
    steps.push(i)
    return p=>{progress=p}
  }})
  function advance(ms){
    now+=ms
    assert.ok(queue.size<=1)
    const callbacks=[...queue.values()]
    queue.clear()
    callbacks.forEach(fn=>fn(now))
    return progress
  }
  return {advance,replay,speed,button,steps}
}

test('暂停和调速保留当前传输位置，末帧停止后可以重播',t=>{
  const {advance,replay,speed,button,steps}=fixture(t)
  replay.jump(0)
  replay.toggle()
  assert.equal(advance(200),.25)
  replay.toggle()
  assert.equal(advance(2000),.25)
  replay.toggle()
  speed.value=400
  assert.equal(advance(100),.5)
  advance(200)
  advance(400)
  advance(800)
  assert.deepEqual(steps,[0,1,2])
  assert.equal(button.textContent,'重播')
  replay.toggle()
  assert.equal(steps.at(-1),0)
  replay.stop()
  advance(900)
  assert.equal(steps.at(-1),0)
})

test('单步只播放一次，跳转会取消旧动画',t=>{
  const {advance,replay,steps}=fixture(t)
  replay.jump(1)
  advance(100)
  replay.jump(0)
  assert.equal(advance(400),.5)
  assert.equal(advance(600),1)
  advance(800)
  assert.deepEqual(steps,[1,0])
})

test('减少动态效果时直接显示终态，保留自动播放节奏',t=>{
  const {advance,replay,steps}=fixture(t,true)
  replay.jump(0)
  assert.equal(advance(1),1)
  replay.toggle()
  advance(400)
  assert.deepEqual(steps,[0,1])
  assert.equal(advance(400),1)
  assert.deepEqual(steps,[0,1,2])
})

test('最后一轮仍可暂停和续播，传输完成后再重播',t=>{
  const {advance,replay,button,steps}=fixture(t)
  replay.jump(1)
  replay.toggle()
  advance(800)
  assert.equal(advance(200),.25)
  replay.toggle()
  assert.equal(button.textContent,'播放')
  assert.equal(advance(300),.25)
  replay.toggle()
  assert.equal(advance(600),1)
  assert.equal(button.textContent,'重播')
  replay.toggle()
  assert.deepEqual(steps,[1,2,0])
})
