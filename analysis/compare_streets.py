"""Generate the self-contained comparison from the archived 162 units and the current GIS."""
import argparse
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely as sh

ROOT = Path(__file__).resolve().parents[1]
ORIGINAL = ROOT / "outputs/analysis-units/units_162.gpkg"
OUTPUT = ROOT / "web/public/unit-comparison.html"


def split_count(units, objects):
    """Count objects where two or more units each include at least 10%."""
    i, j = units.sindex.query(objects.geometry, predicate="intersects")
    pieces = sh.intersection(objects.geometry.array.take(i), units.geometry.array.take(j))
    hits = i[sh.area(pieces) >= .10 * objects.area.to_numpy()[i]]
    return int(np.count_nonzero(np.bincount(hits) >= 2))


def compile_data(work):
    def read(layer):
        return gpd.read_file(work, layer=layer).to_crs(32648)

    old, new = gpd.read_file(ORIGINAL,layer="units").to_crs(32648), read("units")
    boundary = read("boundary").geometry.union_all()
    parcels, buildings = read("parcels"), read("buildings")
    x0, y0, x1, y1 = boundary.bounds

    def path(geometry):
        paths = []
        for p in sh.get_parts(sh.force_2d(geometry).simplify(.35)):
            if p.geom_type == "Polygon":
                for ring in [p.exterior, *p.interiors]:
                    paths.append("M" + " ".join(f"{x-x0:.1f},{y1-y:.1f}" for x, y in ring.coords[:-1]) + "Z")
        return "".join(paths)

    def layer(frame):
        if not frame.name.is_unique or not frame.geometry.is_valid.all():
            raise ValueError("Unit names must be unique and geometries valid")
        return [dict(name=r.name, kind=r.utype, ha=round(r.geometry.area / 1e4, 3),
                     hh=int(r.hh), d=path(r.geometry), links=[]) for r in frame.itertuples()]

    layers = [layer(old), layer(new)]
    # Names and IDs move. Compute the comparison geometry on unsimplified metric polygons.
    i, j = new.sindex.query(old.geometry, predicate="intersects")
    area = sh.area(sh.intersection(old.geometry.array.take(i), new.geometry.array.take(j)))
    for a, b, m2 in zip(i, j, area):
        if m2 > 1:
            layers[0][a]["links"].append([int(b), round(m2, 1)])
            layers[1][b]["links"].append([int(a), round(m2, 1)])
    for units in layers:
        for u in units:
            u["links"].sort(key=lambda x: -x[1])
    stats = [dict(ha=round(f.area.sum()/1e4, 2), parcels=split_count(f, parcels),
                  buildings=split_count(f, buildings)) for f in (old, new)]
    return dict(layers=layers, stats=stats, border=path(boundary),
                lots="".join(path(g) for g in parcels.geometry),
                width=x1-x0, height=y1-y0, area=round(boundary.area / 1e4, 1))


PAGE = """<!doctype html>
<html lang="mn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Хэсгийн хил харьцуулах · Баянзүрх</title>
<style>
:root{color-scheme:dark;--muted:#adc0da;--mint:#83e4d3;--edge:#30415e}
*{box-sizing:border-box}
body{margin:0;background:#080f1e;color:#eff5ff;font:14px/1.45 "Segoe UI",Arial,sans-serif;font-variant-numeric:tabular-nums}
main{margin:auto;max-width:1740px;padding:clamp(14px,2.2vw,40px)}
h1,h2,p,figure{margin:0}h1{font-size:clamp(20px,2vw,27px);letter-spacing:-.035em}h2{font-size:16px}
p,small,.hint,figcaption span{color:var(--muted)}p{margin-top:6px}
header,.toolbar,figcaption,.legend,.controls,label,.selection{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,.toolbar,figcaption{justify-content:space-between}
button,select{font:inherit;cursor:pointer;color:inherit;background:#172942;border:1px solid #354967;border-radius:8px;padding:7px 11px}
button:hover,select:hover{background:#24405d}button:focus-visible,select:focus-visible{outline:2px solid var(--mint)}
button:disabled{opacity:.45;cursor:default}label,input{cursor:pointer;accent-color:var(--mint)}
.stats,.maps{display:grid;gap:12px;margin:16px 0;grid-template-columns:repeat(2,minmax(0,1fr))}
.stats{grid-template-columns:repeat(4,minmax(0,1fr))}
article,figure,footer{background:#111d31;border:1px solid var(--edge);border-radius:14px;overflow:hidden}
article,footer,figcaption{padding:12px 16px}
article{color:var(--muted);font-size:13px}
article div{display:flex;align-items:center;gap:10px;font-size:19px;margin-top:4px}strong{color:var(--mint)}
article b{color:#98aac3;font-size:14px}figcaption{border-bottom:1px solid var(--edge)}
svg{display:block;width:100%;background:#0c1627;touch-action:none;cursor:grab;user-select:none}
svg:active{cursor:grabbing}path,circle{fill-rule:evenodd;vector-effect:non-scaling-stroke;stroke-linejoin:round}
.border{fill:#1e3049;stroke:#91accd;stroke-width:1.25}.unit{stroke:#101d31;stroke-width:.85;fill-opacity:.86;cursor:pointer}
.lots{fill:none;stroke:#f5eeda;stroke-width:.65;opacity:.67;pointer-events:none}
.outline{fill:#ffffff12;stroke:#ffecac;stroke-width:2;pointer-events:none}
.over{fill:#ffffff28;stroke:#fff;stroke-width:1.5;pointer-events:none}
.dot{fill:#07142c;stroke:#fff;stroke-width:2;pointer-events:none}
.inspect{min-height:46px;padding:12px 16px;border-top:1px solid var(--edge)}
.legend{gap:9px 20px;color:var(--muted);font-size:13px}.legend i{display:inline-block;margin-right:6px;width:10px;height:10px;border-radius:3px}
footer{margin-top:18px}.selection{justify-content:space-between}#pair{font-weight:600}#scale{min-width:42px;text-align:center}
@media(max-width:850px){.maps{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:460px){article{padding:9px;font-size:12px}article div{gap:5px;font-size:15px}.controls{gap:6px}button,select{padding:7px 9px}}
</style></head><body><main>
<header><div><h1>Шинжилгээний хэсгийн хил</h1><p>Баянзүрх дүүрэг · 2, 30, 31-р хороо · <span id="area"></span> га</p></div><strong>Ижил масштаб · Холбосон зураг</strong></header>
<div id="stats" class="stats"></div>
<div class="toolbar">
<div class="controls"><label>Шинэ хэсэг<select id="pick"><option value="">Бүгд</option></select></label>
<label><input type="checkbox" id="lots">Кадастрын хил</label></div>
<div class="controls"><button id="out" aria-label="Холдуулах">−</button><span id="scale"></span><button id="in" aria-label="Ойртуулах">+</button><button id="home">Бүтнээр харах</button></div>
</div>
<div class="maps">
<figure><figcaption><h2>Өмнөх · Дөрвөлжин хуваалттай</h2><span></span></figcaption><svg aria-label="Анхны хэсгийн хил"></svg><div class="inspect"></div></figure>
<figure><figcaption><h2>Шинэ · Зам ба кадастрын хилээр</h2><span></span></figcaption><svg aria-label="Шинэ хэсгийн хил"></svg><div class="inspect"></div></figure>
</div>
<div class="legend" id="legend"></div>
<footer><div class="selection"><span id="pair" role="status"></span><span class="hint">Чирж зөөнө · Дугуйгаар ойртуулна</span></div>
<p>Хоёр зураг дээр ижил цэгийг заана. Хэсэг сонгоход нөгөө зурагт хамгийн их талбайгаар давхцсан хэсгийг тодруулна. Хилийг шинэчилсэн тул ижил нэртэй хэсгүүд өөр газарт байж болно.</p>
<p>Шинэ хилийг гудамж, зам, кадастрын нэгж талбарыг дагуулан тогтоов. Нэгж талбар эсвэл барилгын суурийн 10 ба түүнээс дээш хувь нь дор хаяж хоёр өөр хэсэгт орсон бол түүнийг хуваагдсанд нэг удаа тооцов. Замын зурвасын улмаас хэсгүүдийн нийлбэр нийт хилээс бага байна.</p>
</footer>
</main><script>
const d=__DATA__, $=id=>document.getElementById(id), maps=[...document.querySelectorAll('svg')], details=[...document.querySelectorAll('.inspect')];
const types={ger:['Гэр хороолол','#c97d55'],apt:['Орон сууц','#5f93d6'],mixed:['Үйлчилгээ, холимог','#958ad6'],industrial:['Үйлдвэр, агуулах','#b49a55'],public:['Нийгэм, олон нийт','#3aa588'],vacant:['Сул талбай','#7d8886']};
const fmt=(v,n=0)=>v.toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n});
$('area').textContent=fmt(d.area,1);
for(const [title,key] of [['Хэсгийн тоо','count'],['Хэсгүүдийн талбай, га','ha'],['Хуваагдсан нэгж талбар','parcels'],['Хуваагдсан барилга','buildings']]){
 const vals=d.stats.map((s,k)=>fmt(key==='count'?d.layers[k].length:s[key],key==='ha'?2:0));
 $('stats').insertAdjacentHTML('beforeend','<article>'+title+'<div>'+vals[0]+'<b>→</b><strong>'+vals[1]+'</strong></div></article>');
}
for(const [name,c] of Object.values(types))$('legend').insertAdjacentHTML('beforeend','<span><i style="background:'+c+'"></i>'+name+'</span>');
const W=d.width+80,H=d.height+80, ns='http://www.w3.org/2000/svg';
const limits=(x,a,b)=>Math.max(a,Math.min(b,x));
let cx=d.width/2,cy=d.height/2,z=1,locked=[null,null],drag=null;
function frame(){
 cx=limits(cx,W/(2*z)-40,d.width+40-W/(2*z));cy=limits(cy,H/(2*z)-40,d.height+40-H/(2*z));
 maps.forEach(svg=>svg.setAttribute('viewBox',[cx-W/(2*z),cy-H/(2*z),W/z,H/z].join(' ')));
 $('scale').textContent=fmt(z,1)+'×';$('in').disabled=z>=22;$('out').disabled=z<=1;
}
function zoom(f,x=cx,y=cy){const old=z;z=limits(f*z,1,22);cx=x+(cx-x)*old/z;cy=y+(cy-y)*old/z;frame()}
function draw(svg,cls,shape,color){
 const path=document.createElementNS(ns,'path');path.setAttribute('class',cls);path.setAttribute('d',shape);
 if(color)path.setAttribute('fill',color);svg.appendChild(path);return path;
}
const views=maps.map((svg,k)=>{
 svg.style.aspectRatio=W+'/'+H;
 svg.closest('figure').querySelector('figcaption span').textContent=d.layers[k].length+' хэсэг';
 draw(svg,'border',d.border);
 const units=d.layers[k].map((u,i)=>{
   if(k===1)$('pick').add(new Option(u.name,u.name));
   const node=draw(svg,'unit',u.d,types[u.kind][1]);node.dataset.i=i;return node;
 });
 const lots=draw(svg,'lots',d.lots);lots.style.display='none';
 const fixed=draw(svg,'outline',''),over=draw(svg,'over',''),dot=document.createElementNS(ns,'circle');
 dot.setAttribute('class','dot');dot.style.display='none';svg.appendChild(dot);
 return {units,lots,fixed,over,dot};
});
function show(p){
 views.forEach((v,k)=>{
  const units=d.layers[k];const index=p?v.units.findIndex(n=>n.isPointInFill(p)):locked[k],u=units[index];
  v.fixed.setAttribute('d',units[locked[k]]?.d||'');v.over.setAttribute('d',p&&u?u.d:'');
  v.dot.style.display=p?'':'none';
  if(p){v.dot.setAttribute('cx',p.x);v.dot.setAttribute('cy',p.y);v.dot.setAttribute('r',W/z/maps[k].clientWidth*4)}
  details[k].textContent=u?[u.name,types[u.kind][0],fmt(u.ha,2)+' га',fmt(u.hh)+' өрх'].join(' · '):p?'Хэсгийн гадна':'Хэсэг дээр зааж мэдээлэл харна уу.';
 });
}
function select(k,index){
 const u=d.layers[k][index],best=u.links[0];
 locked[k]=index;locked[1-k]=best?best[0]:null;
 const a=d.layers[0][locked[0]],b=d.layers[1][locked[1]];
 $('pick').value=b?.name||'';
 history.replaceState(null,'',location.pathname+location.search+(b?'#'+encodeURIComponent(b.name):''));
 $('pair').textContent=best?'Өмнөх '+a.name+'  ↔  Шинэ '+b.name+' · Давхцал '+fmt(best[1]/1e4,2)+' га':'Давхцсан хэсэг алга';
 const boxes=views.flatMap((v,i)=>locked[i]==null?[]:[v.units[locked[i]].getBBox()]);
 const x=Math.min(...boxes.map(r=>r.x)),y=Math.min(...boxes.map(r=>r.y));
 const w=Math.max(...boxes.map(r=>r.x+r.width))-x,h=Math.max(...boxes.map(r=>r.y+r.height))-y;
 cx=x+w/2;cy=y+h/2;z=limits(.74*Math.min(W/w,H/h),1,15);frame();show(null);
}
function home(){
 locked=[null,null];$('pick').value='';$('pair').textContent='Газрын зураг дээр хэсэг сонгож хилүүдийг харьцуулна уу.';
 z=1;frame();show(null);
 if(location.hash)history.replaceState(null,'',location.pathname+location.search);
}
for(const [k,svg] of maps.entries()){
 const point=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
 svg.onpointerdown=e=>{if(e.button!==0)return;drag={id:e.pointerId,x:e.clientX,y:e.clientY,cx,cy,k,i:e.target.dataset.i,moved:false};svg.setPointerCapture(e.pointerId)};
 svg.onpointermove=e=>{
   if(!drag){show(point(e));return}
   if(drag.id!==e.pointerId)return;
   const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
   if(Math.hypot(dx,dy)>4)drag.moved=true;
   if(drag.moved){cx=drag.cx-dx*W/z/svg.clientWidth;cy=drag.cy-dy*H/z/svg.clientHeight;frame();show(null)}
 };
 svg.onpointerup=e=>{if(drag?.id!==e.pointerId)return;const a=drag;drag=null;if(!a.moved&&a.i!=null)select(a.k,+a.i)};
 svg.onpointercancel=()=>{drag=null};svg.onpointerleave=()=>show(null);
 svg.addEventListener('wheel',e=>{e.preventDefault();const p=point(e);zoom(e.deltaY<0?1.25:.8,p.x,p.y);show(point(e))},{passive:false});
}
$('in').onclick=()=>zoom(1.5);$('out').onclick=()=>zoom(1/1.5);$('home').onclick=home;
$('lots').onchange=e=>views.forEach(v=>v.lots.style.display=e.target.checked?'':'none');
function find(name){const i=d.layers[1].findIndex(u=>u.name===name);if(i>=0)select(1,i);else home()}
$('pick').onchange=e=>find(e.target.value);
function load(){let key='';try{key=decodeURIComponent(location.hash.slice(1))}catch{}find(key)}
window.addEventListener('hashchange',load);frame();load();
</script></body></html>"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--work", type=Path, default=ROOT / "data/work.gpkg")
    data = compile_data(parser.parse_args().work)
    print([len(x) for x in data["layers"]], data["stats"])
    content = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace("<", "\\u003c")
    OUTPUT.write_text(PAGE.replace("__DATA__", content), encoding="utf-8")
