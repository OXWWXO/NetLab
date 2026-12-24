// One clock drives both the event index and the interpolation within an event.
// Manual steps run once. Pausing or changing speed preserves the fractional position.
export function createReplay({speed, button, last, show, replayLabel='重播',onState}) {
  let index=0, fraction=0, playing=false, frame=0, previous=0, draw
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  function label(){
    button.textContent=playing?'暂停':index===last() && fraction===1?replayLabel:'播放'
    button.setAttribute('aria-pressed',String(playing))
    onState?.(playing)
  }
  function enter(i){
    index=i
    fraction=0
    draw=show(index)
    if(index===last() && (!draw || reduced.matches)){
      playing=false
      fraction=1
    }
    draw?.(reduced.matches?1:0)
    label()
  }
  function tick(now){
    const delta=Math.max(0,now-previous)
    previous=now
    fraction=Math.min(1,fraction+delta/Number(speed.value))
    draw?.(reduced.matches?1:fraction)
    if(fraction===1 && index===last() && !playing) label()
    if(fraction===1 && playing){
      if(index===last()){playing=false;label()}
      else enter(index+1)
    }
    if(playing || (fraction<1 && draw && !reduced.matches)) frame=requestAnimationFrame(tick)
  }
  function stop(){
    cancelAnimationFrame(frame)
    playing=false
  }
  function run(){
    previous=performance.now()
    frame=requestAnimationFrame(tick)
  }
  function jump(i){
    stop()
    enter(Math.max(0,Math.min(i,last())))
    if(draw && !reduced.matches) run()
    else fraction=1
  }
  function toggle(){
    if(playing){stop();label();return}
    stop()
    playing=true
    if(index===last() && fraction===1) enter(0)
    else if(fraction===1) enter(index+1)
    label()
    run()
  }
  return {jump,toggle,stop}
}

// The path is in the same SVG coordinate system as the device artwork.
export function animateLinks(container){
  const flights=Array.from(container.querySelectorAll('[data-flight]'),group=>{
    const path=group.querySelector('path')
    const token=group.querySelector('.nl-token')
    const length=path.getTotalLength()
    return t=>{
      const p=path.getPointAtLength(length*t)
      token.setAttribute('transform',`translate(${p.x} ${p.y})`)
      path.style.strokeDashoffset=String(1-t)
    }
  })
  const rings=container.querySelectorAll('.nl-pulse')
  if(!flights.length && !rings.length) return null
  return progress=>{
    const t=Math.min(1,progress/.82)
    for(const fly of flights) fly(t)
    for(const ring of rings){
      const phase=flights.length?Math.max(0,(progress-.68)/.32):progress
      ring.setAttribute('r',String(24+phase*15))
      ring.style.opacity=String(phase===0?0:1-phase)
    }
  }
}
