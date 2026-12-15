// Rectangular uniform beam. y is height above the centre of the top face.
// A ray at y crosses the two end planes at depths (±L sin α/2 - y)/cos α.
export function beamStrips(settings, surface, layers) {
  const {filmLength:L, filmWidth:W, beamHeight, beamWidth, beamOffset} = settings;
  const h = beamHeight / 1000, low = beamOffset / 1000 - h/2, high = low + h;
  const s = surface.incidence, c = Math.max(0,-surface.normalY);
  const half = L*s/2, across = Math.min(1, W*1000/beamWidth);
  const cuts = new Set([low, high]);
  let depth = 0;
  const bounds = layers.map(({sample}) => {
    const start = depth;
    depth += sample.thicknessMm;
    for (const z of [start,depth]) for (const y of [-half-c*z,half-c*z]) {
      if (y > low && y < high) cuts.add(y);
    }
    return {start,end:depth};
  });
  const edges = [...cuts].sort((a,b)=>a-b);
  const strips = [];
  let hit=0, film=0, length=0;
  for (let i=1;i<edges.length;i++) {
    const a=edges[i-1], b=edges[i], y=(a+b)/2;
    const weight = across*(b-a)/h;
    const paths = bounds.map(({start,end})=>{
      const t=end-start;
      if (!t || y <= -half-c*end || y >= half-c*start) return null;
      const chord = v => {
        if (!s) return {len:L, z:Math.max(0,Math.min(t,-v-start))};
        if (c<1e-12) return {len:t,z:0};
        const z=Math.max(0,Math.min(t,(-half-v)/c-start));
        const rear=Math.max(0,Math.min(t,(half-v)/c-start));
        return {len:Math.min(L/c,Math.max(0,rear-z)/s), z};
      };
      return [chord(a),chord(b)];
    });
    if (!paths.some(Boolean)) continue;
    hit+=weight;
    if (paths[0]) {
      film+=weight;
      length+=weight*(paths[0][0].len+paths[0][1].len)/2;
    }
    strips.push({weight,paths,tau:[0,0]});
  }
  return {strips,miss:Math.max(0,1-hit),film:Math.min(1,film),meanPath:film?length/film:0};
}

// Average exp(-tau) exactly across a strip with linear optical depth.
function average(a,b) {
  const d=Math.abs(a-b);
  return Math.exp(-Math.min(a,b))*(d ? -Math.expm1(-d)/d : 1);
}
export function illuminate(beam,index,slab,physicalThickness,onlyCosine) {
  const {entryRate:k,incidence:s,mu,braggRate} = slab;
  let incoming=0, outgoing=0, path=0;
  const rays=[];
  for (const {paths,weight,tau} of beam.strips) {
    if (!paths[index]) continue;
    const [a,b]=paths[index];
    const before=weight*average(...tau);
    incoming+=before;
    // Gaussian integration across the beam for the exit attenuation only.
    for (const [x,w] of nodes) for (const f of [(1-x)/2,(1+x)/2]) {
      const len=a.len+(b.len-a.len)*f, z=a.z+(b.z-a.z)*f;
      const intensity=weight*w/2*Math.exp(-tau[0]*(1-f)-tau[1]*f);
      if (intensity) rays.push({len,z,intensity});
    }
    tau[0]+=k*a.len;
    tau[1]+=k*b.len;
    const after=weight*average(...tau);
    outgoing+=after;
    path+=k && k*Math.max(a.len,b.len)>1e-8 ? (before-after)/k : before*(a.len+b.len)/2;
  }
  path=incoming?Math.max(0,path/incoming):0;
  const directLoss=Math.min(1,k*path);
  const result={...slab,path,generated:braggRate*path,directLoss,directTransmission:incoming?outgoing/incoming:0};
  if (path && mu) {
    const integral=(l,r)=>r ? -Math.expm1(-l*r)/r : l;
    const norm=rays.reduce((v,r)=>v+r.intensity*integral(r.len,k),0);
    // Tabulate both exit hemispheres on a logarithmic grid near the horizon.
    const tables=[new Float64Array(1025),new Float64Array(1025)];
    const start=onlyCosine===undefined?0:Math.min(1023,Math.max(0,Math.floor(-48*Math.log(Math.abs(onlyCosine)))));
    for (let i=start;i<=(onlyCosine===undefined?1024:start+1);i++) {
      const rate=mu*Math.exp(i/48), q=rate*s;
      let front=0,rear=0;
      for (const {len,z,intensity} of rays) {
        front+=intensity*Math.exp(-rate*z)*integral(len,k+q);
        rear+=intensity*Math.exp(-rate*Math.max(0,physicalThickness-z-s*len)-Math.min(k,q)*len)*integral(len,Math.abs(k-q));
      }
      tables[0][i]=norm?path*front/norm:0;
      tables[1][i]=norm?path*rear/norm:0;
    }
    result.tables=tables;
  }
  return {incoming,slab:result};
}
export function surviving(beam) {
  return Math.min(1,beam.miss+beam.strips.reduce((v,r)=>v+r.weight*average(...r.tau),0));
}
const nodes=[[.0950125098,.1894506105],[.2816035508,.1826034150],[.4580167777,.1691565194],[.6178762444,.1495959888],[.7554044084,.1246289713],[.8656312024,.0951585117],[.9445750231,.0622535239],[.989400935,.0271524594]];
