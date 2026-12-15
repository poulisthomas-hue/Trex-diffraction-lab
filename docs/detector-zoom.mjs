export function detectorZoom(area, rotated) {
  const stage = area.querySelector('.zoom-stage');
  const get = id => document.getElementById(id);
  const ticks = [...area.parentNode.querySelectorAll('.axis-tick')];
  const modules = [...area.parentNode.querySelectorAll('.module-axis span')].map(el =>
    [el, parseFloat(el.style.getPropertyValue('--pos')) / 100]);
  let zoom = 1, x = 0, y = 0, drag;
  const clamp = n => Math.max(0, Math.min(1 - 1/zoom, n));
  function paint() {
    stage.style.width = stage.style.height = zoom*100 + '%';
    stage.style.left = -x*zoom*100 + '%';
    stage.style.top = -y*zoom*100 + '%';
    area.classList.toggle('magnified', zoom > 1);
    get('zoom-level').textContent = zoom + '×';
    get('zoom-less').disabled = get('zoom-fit').disabled = zoom === 1;
    get('zoom-more').disabled = zoom === 32;
    for (const tick of ticks) {
      const row = tick.parentNode.classList.contains('row-axis');
      const p = parseFloat(tick.style.getPropertyValue('--pos')) / 100;
      const start = row ? y : x;
      const coord = (rotated() ? 1-start-1/zoom : start) + p/zoom;
      tick.textContent = Math.round(coord * (row ? 1613 : 1029));
    }
    for (const [el, p] of modules) {
      const pos = (p - (rotated() ? 1-y-1/zoom : y))*zoom;
      el.hidden = pos < 0 || pos > 1;
      el.style.setProperty('--pos', pos*100+'%');
    }
  }
  function scale(next, u=.5, v=.5) {
    const old = zoom;
    zoom = Math.max(1,Math.min(32,next));
    x = clamp(x+u*(1/old-1/zoom));
    y = clamp(y+v*(1/old-1/zoom));
    paint();
  }
  function atPointer(event,next) {
    const r=area.getBoundingClientRect();
    scale(next,(event.clientX-r.left)/r.width,(event.clientY-r.top)/r.height);
  }
  get('zoom-less').onclick=()=>scale(zoom/2);
  get('zoom-more').onclick=()=>scale(zoom*2);
  get('zoom-fit').onclick=()=>scale(1);
  area.addEventListener('wheel',e=>{
    if (e.ctrlKey || !e.deltaY || (!e.shiftKey && zoom===1 && e.deltaY>0)) return;
    e.preventDefault();
    atPointer(e,zoom*(e.deltaY<0?2:.5));
  },{passive:false});
  area.ondblclick=e=>atPointer(e,zoom===32?1:zoom*2);
  area.onpointerdown=e=>{
    if (zoom===1 || e.button!==0 || !e.isPrimary) return;
    area.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x,y,u:e.clientX,v:e.clientY};
  };
  area.onlostpointercapture=()=>{drag=null};
  area.addEventListener('pointermove',e=>{
    if (drag?.id!==e.pointerId) return;
    const rect=area.getBoundingClientRect();
    x=clamp(drag.x+(drag.u-e.clientX)/rect.width/zoom);
    y=clamp(drag.y+(drag.v-e.clientY)/rect.height/zoom);
    paint();
  });
  area.addEventListener('keydown',e=>{
    if (e.ctrlKey || e.metaKey) return;
    if (['+','='].includes(e.key)) scale(zoom*2);
    else if (e.key==='-') scale(zoom/2);
    else if (['0','Escape'].includes(e.key)) scale(1);
    else return;
    e.preventDefault();
  });
  paint();
  return {
    reset:()=>scale(1),
    centre:()=>({col:Math.floor((x+.5/zoom)*1030),row:Math.floor((y+.5/zoom)*1614)}),
    reveal(point){
      const u=(point.col+.5)/1030, v=(point.row+.5)/1614;
      if(u<x || u>x+1/zoom || v<y || v>y+1/zoom){
        x=clamp(u-.5/zoom); y=clamp(v-.5/zoom); paint();
      }
    }
  };
}
