// İki sayfanın ortak kodu: veri yükleme, sol panel ve küre çizimi.
// Veri sunucu tarafından sayfaya gömülür (window.__DATA__); güncellemek için sayfayı yenilemek yeter.
let DATA=window.__DATA__||{projects:[],geo:{}}, GEO=DATA.geo, LV={lo:null,hi:null};
// Harita iki ayrıntı düzeyinde tutulur: lo (~11 bin nokta, hep yüklü) ve hi (80 bin nokta, yalnızca
// çok yakınlaşılınca ve cihaz yetiyorsa). Kare süresinin neredeyse tamamı harita noktalarına gider.
const HI_AT=1000; // küre yarıçapı (px) bu değeri aşınca hi kullanılır
const HQ=[28.98,41.01];
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let filter="all", query="", pinned=null, hovered=null, selCode=null, spin=!matchMedia("(prefers-reduced-motion: reduce)").matches;
let zoom=1, rotate=[-40,-28], fly=null, dragging=false, overPanel=false, nodes=[], hoverNode=null, hideTimer;

const match=p=>(filter==="all"||p.status===filter)&&(!query||[p.code,p.name||"",p.country].join(" ").toLocaleLowerCase("tr").includes(query));
// Her karede çağrılan hesaplar: veri/filtre/arama değişmedikçe son sonuç yeniden kullanılır.
const memo={};
function memoized(key,fn){
  const m=memo[key];
  if(m&&m.d===DATA&&m.f===filter&&m.q===query)return m.v;
  return (memo[key]={d:DATA,f:filter,q:query,v:fn()}).v;
}
const visible=()=>memoized("v",()=>DATA.projects.filter(match));
function countries(){
  return memoized("c",()=>{
    const g=d3.group(visible(),p=>p.country);
    return [...g].map(([name,ps])=>({name,ps,on:ps.filter(p=>p.status==="Ongoing").length}))
      .sort((a,b)=>b.ps.length-a.ps.length||a.name.localeCompare(b.name,"tr"));
  });
}
const current=()=>hovered||pinned;

/* ---------- paneller ---------- */
function renderLeft(){
  const v=visible(), cs=countries(), on=v.filter(p=>p.status==="Ongoing").length;
  $("#stats").innerHTML=[["Ülke",cs.length],["Proje",v.length],["Devam eden",on,"--on"],["Tamamlanan",v.length-on,"--off"]]
    .map(([l,n,c])=>`<div class="stat"><div class="label">${l}</div><b style="color:var(${c||"--ink"})">${n}</b></div>`).join("");
  $("#list").innerHTML=cs.map(c=>`<button class="row ${current()===c.name?"sel":""}" data-c="${esc(c.name)}"><span>${esc(c.name)}</span>
    <span class="bar"><i style="width:${c.on/cs[0].ps.length*100}%"></i><i style="width:${(c.ps.length-c.on)/cs[0].ps.length*100}%"></i></span><span>${c.ps.length}</span></button>`).join("")
    ||`<p style="padding:10px;color:var(--mute)">${DATA.projects.length?"Sonuç yok.":"Veri yok."}</p>`;
}
/* ---------- küre ---------- */
const canvas=$("#globe"), ctx=canvas.getContext("2d"), projection=d3.geoOrthographic().clipAngle(90).precision(.4);
const path=d3.geoPath(projection,ctx), grat=d3.geoGraticule10();
let W,H,R,css={};
function readCss(){const s=getComputedStyle(document.documentElement);for(const k of ["sea1","sea2","land","coast","hl","glow","marker","ink","gold","on","off","line"])css[k]=s.getPropertyValue("--"+k).trim()}
function resize(){
  W=innerWidth;H=innerHeight;const d=devicePixelRatio||1;
  canvas.width=W*d;canvas.height=H*d;canvas.style.width=W+"px";canvas.style.height=H+"px";ctx.setTransform(d,0,0,d,0,0);
  R=radius();
}
let viewC=[0,0]; // ekranın ortasının küredeki yeri; her karede bir kez hesaplanır
const front=ll=>d3.geoDistance(ll,viewC)<1.5;
const disc=(x,y,r,fill,stroke,lw=1)=>{ctx.beginPath();ctx.arc(x,y,r,0,7);if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw;ctx.stroke()}};

function draw(t){
  const r=R*zoom, cx=W/2+SHIFT, cy=H/2+25;
  projection.scale(r).translate([cx,cy]).rotate(rotate);
  viewC=projection.invert([cx,cy]);
  const L=level(t,r);
  ctx.clearRect(0,0,W,H);
  let g=ctx.createRadialGradient(cx,cy,r*.95,cx,cy,r*1.25);g.addColorStop(0,css.glow);g.addColorStop(1,"transparent");
  disc(cx,cy,r*1.25,g);
  g=ctx.createRadialGradient(cx-r*.25,cy-r*.35,r*.05,cx,cy,r);g.addColorStop(0,css.sea1);g.addColorStop(1,css.sea2);
  disc(cx,cy,r,g,css.line);
  ctx.beginPath();path(grat);ctx.strokeStyle=css.line;ctx.lineWidth=.6;ctx.stroke();
  // kara tek yol olarak bir kez dönüştürülür; dolgu ve kıyı çizgisi aynı yolu kullanır
  ctx.beginPath();path(L.land);ctx.fillStyle=css.land;ctx.fill();ctx.strokeStyle=css.coast;ctx.lineWidth=.6;ctx.stroke();
  ctx.beginPath();path(L.inner);ctx.stroke(); // yalnızca ülkeler arası sınırlar

  const cs=countries().filter(c=>GEO[c.name]), cur=current();
  for(const c of cs){
    const f=L.byName.get(GEO[c.name][0]);if(!f)continue;
    ctx.beginPath();path(f);ctx.fillStyle=css.hl;ctx.globalAlpha=cur&&cur!==c.name?.55:1;ctx.fill();
    ctx.strokeStyle=css.gold;ctx.lineWidth=cur===c.name?2:.8;ctx.stroke();ctx.globalAlpha=1;
  }
  // ağ bağlantıları: İstanbul -> ülkeler, küre yüzeyinden yükselen yaylar
  const lift=(ll,k)=>{const p=projection(ll);return[cx+(p[0]-cx)*k,cy+(p[1]-cy)*k]};
  cs.forEach((c,i)=>{
    const to=[GEO[c.name][1],GEO[c.name][2]], ip=d3.geoInterpolate(HQ,to), h=Math.min(.18,d3.geoDistance(HQ,to)*.22), hot=cur===c.name;
    const at=u=>{const ll=ip(u),k=1+h*Math.sin(Math.PI*u);return front(ll)?lift(ll,k):null};
    ctx.beginPath();let pen=false;
    for(let u=0;u<=1.0001;u+=1/50){const p=at(Math.min(u,1));if(!p){pen=false;continue}pen?ctx.lineTo(...p):ctx.moveTo(...p);pen=true}
    ctx.strokeStyle=css.gold;ctx.globalAlpha=hot?1:.45;ctx.lineWidth=hot?2.2:1.1;ctx.setLineDash(hot?[]:[5,3]);ctx.lineDashOffset=-t/90;ctx.stroke();ctx.setLineDash([]);
    for(const off of [0,.5]){ // akan veri paketleri
      const p=at((t/3200+i*.137+off)%1);if(!p)continue;
      ctx.globalAlpha=.25;disc(p[0],p[1],hot?9:7,css.gold);ctx.globalAlpha=1;disc(p[0],p[1],hot?3:2.2,css.gold);
    }
    ctx.globalAlpha=1;
  });
  if(cs.length&&front(HQ)){
    const [x,y]=projection(HQ);ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);ctx.fillStyle=css.gold;ctx.fillRect(-6,-6,12,12);ctx.strokeStyle=css.marker;ctx.lineWidth=2;ctx.strokeRect(-6,-6,12,12);ctx.restore();
  }
  // ülke işaretleri (çakışanlar itilir)
  const ms=cs.map(c=>{const ll=[GEO[c.name][1],GEO[c.name][2]];if(!front(ll))return null;const [x,y]=projection(ll);
    return{type:"country",c,x,y,ax:x,ay:y,r:11+Math.sqrt(c.ps.length)*2.2}}).filter(Boolean);
  for(let n=0;n<12;n++)for(let i=0;i<ms.length;i++)for(let j=i+1;j<ms.length;j++){
    const a=ms[i],b=ms[j],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||.1,o=a.r+b.r+3-d;
    if(o>0){const ux=dx/d*o/2,uy=dy/d*o/2;a.x-=ux;a.y-=uy;b.x+=ux;b.y+=uy}
  }
  ms.sort((a,b)=>(a.c.name===cur)-(b.c.name===cur));
  nodes=[];
  for(const m of ms){
    const {x,y,r:mr,c}=m, hot=c.name===cur;
    if(Math.hypot(x-m.ax,y-m.ay)>4){ctx.beginPath();ctx.moveTo(m.ax,m.ay);ctx.lineTo(x,y);ctx.strokeStyle=css.gold;ctx.lineWidth=1;ctx.stroke();disc(m.ax,m.ay,2,css.gold)}
    if(c.on){const k=(t/1800+x/300)%1;ctx.globalAlpha=(1-k)*.5;disc(x,y,mr+k*18,null,css.on,1.5);ctx.globalAlpha=1}
    disc(x,y,mr,css.marker);
    const a0=-Math.PI/2, a1=a0+c.on/c.ps.length*Math.PI*2;
    for(const [s,e,col] of [[a0,a1,css.on],[a1,a0+Math.PI*2,css.off]]) if(e-s>.001){ctx.beginPath();ctx.arc(x,y,mr-2,s,e);ctx.strokeStyle=col;ctx.lineWidth=4;ctx.stroke()}
    if(hot)disc(x,y,mr+4,null,css.gold,2);
    ctx.fillStyle=css.ink;ctx.font=`700 ${mr>18?15:11}px sans-serif`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(c.ps.length,x,y+.5);
    nodes.push(m);
  }
  overlay(ms,cur);
}

/* ---------- veri ---------- */
const getJson=async url=>(await fetch(url)).json();
function buildLevel(w){
  const world=topojson.feature(w,w.objects.countries).features;
  return{land:topojson.feature(w,w.objects.land),
    inner:topojson.mesh(w,w.objects.countries,(a,b)=>a!==b),
    byName:new Map(world.map(f=>[f.properties.name,f]))};
}
async function loadWorld(){LV.lo=buildLevel(await getJson("/vendor/world-lo.json"))}

// Hangi ayrıntı düzeyi çizilecek? hi yalnızca yakınlaşınca gerekir; o zaman arka planda yüklenir.
// Kareler yavaşlarsa (~30 fps altı) hi bırakılır, yakınlaşma azalana kadar lo ile devam edilir.
let hiLoading=false, hiBlocked=false, frameMs=16, lastT=0;
function level(t,r){
  frameMs+=(Math.min(100,t-lastT)-frameMs)*.08;lastT=t;
  if(r<HI_AT*.8)hiBlocked=false;
  if(r<HI_AT)return LV.lo;
  if(!LV.hi){
    if(!hiLoading&&!hiBlocked){hiLoading=true;getJson("/vendor/world.json").then(w=>LV.hi=buildLevel(w)).catch(()=>{hiBlocked=true}).finally(()=>hiLoading=false)}
    return LV.lo;
  }
  if(frameMs>34&&!hiBlocked){hiBlocked=true;LV.hi=null}  // yavaş cihaz: hi belleği bırakılır
  return hiBlocked?LV.lo:LV.hi;
}
// Veri normalde sayfayla birlikte gelir. Gömülü veri yoksa yalnızca bir kez sunucudan istenir
// (sunucu hazır değilse kısa aralıklarla birkaç kez denenir); sürekli sorgulama yapılmaz.
let dataLoading;
const loadData=()=>dataLoading||(dataLoading=fetchData());
async function fetchData(){
  if(window.__DATA__)return;
  for(let wait=500;;wait=Math.min(wait*2,4000)){
    try{
      const r=await fetch("/api/data");
      if(r.ok){DATA=await r.json();GEO=DATA.geo;return}
    }catch(e){}
    await new Promise(ok=>setTimeout(ok,wait));
  }
}
