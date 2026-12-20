/* ===== Настройки ===== */
const QUARTER = { from: "2026-11-02", to: "2026-12-27" };   // 2 четверть 2026–2027
const WEIGHTS = { "ФО": .25, "СОР": .25, "СОЧ": .50 };      // п. 28 Типовых правил РК
const ADMIN = document.body.dataset.mode === "admin";
const ROOT = ADMIN ? "../" : "./";

let rows = [];
const $ = s => document.querySelector(s);

/* ===== Утилиты ===== */
function el(tag, attrs={}, ...kids){
  const e=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)){
    if(k==="class") e.className=v; else if(k==="text") e.textContent=v;
    else if(k.startsWith("on")) e.addEventListener(k.slice(2),v);
    else if(v!==false && v!=null) e.setAttribute(k, v===true?"":v);
  }
  kids.flat().forEach(c=>{ if(c!=null && c!==false) e.append(c instanceof Node?c:document.createTextNode(c)); });
  return e;
}
const num = n => (Math.round(n*10)/10).toString().replace(".",",");
const fmtDate = d => d ? d.split("-").reverse().join(".") : "—";
const pct = r => r.max>0 ? r.score/r.max*100 : 0;
const gradeOf = p => p==null ? null : (p=Math.round(p*10)/10, p>=85?5:p>=65?4:p>=40?3:2);
const scoreText = r => (r.type==="ФО" && r.max===10) ? num(r.score) : `${num(r.score)}/${num(r.max)}`;
const inQuarter = r => r.date>=QUARTER.from && r.date<=QUARTER.to;
const uid = () => "r"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const MODELS = ["ChatGPT","Gemini","Claude","DeepSeek","AI Overview"];
const COMMENT_MAX = 256, PHOTO_MAX = 6;
const PHOTO_RE = /^(photos\/[\w.-]+\.(jpe?g|png|webp)|data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+)$/;
const photoSrc = p => p.startsWith("data:") ? p : ROOT+p;
const typeName = {"ФО":"Формативное оценивание","СОР":"Суммативное за раздел","СОЧ":"Суммативное за четверть"};
let tt; function toast(m){ const t=$("#toast"); if(!t) return; t.textContent=m; t.classList.add("show"); clearTimeout(tt); tt=setTimeout(()=>t.classList.remove("show"),2400); }

function sanitize(list){
  if(!Array.isArray(list)) throw new Error("bad data");
  return list.map(r=>({ id:String(r.id||uid()), subject:String(r.subject||"").trim()||"Без предмета",
    type:["ФО","СОР","СОЧ"].includes(r.type)?r.type:"ФО", form:String(r.form??"").trim(),
    score:+r.score||0, max:+r.max||10, date:/^\d{4}-\d{2}-\d{2}$/.test(r.date||"")?r.date:QUARTER.from,
    ai:!!r.ai || (Array.isArray(r.models)&&r.models.length>0),
    models: Array.isArray(r.models) ? MODELS.filter(m=>r.models.includes(m)) : [],
    comment:String(r.comment??"").trim().slice(0,COMMENT_MAX),
    photos: Array.isArray(r.photos) ? r.photos.filter(x=>typeof x==="string"&&PHOTO_RE.test(x)).slice(0,PHOTO_MAX) : [] }));
}
/* Подключает файл-скрипт заново (работает и с диска, и на GitHub Pages) */
function loadScript(src){
  return new Promise((ok,fail)=>{
    const sc=document.createElement("script");
    sc.src=src+"?t="+Date.now(); sc.onload=()=>{ sc.remove(); ok(); }; sc.onerror=()=>{ sc.remove(); fail(new Error(src)); };
    document.head.append(sc);
  });
}
async function loadData(){
  window.VEDOMOST_DATA=undefined;
  await loadScript(ROOT+"data.js");
  rows=sanitize(window.VEDOMOST_DATA);
}

/* ===== Ведомость ===== */
function render(){
  const ai=$("#aiOnly").checked;
  document.body.classList.toggle("aionly",ai);
  $("#aiChip").classList.toggle("on",ai);
  const q=rows.filter(inQuarter);
  const subjects=[...new Set(rows.map(r=>r.subject))];
  const dl=$("#subjList"); if(dl) dl.replaceChildren(...subjects.map(s=>el("option",{value:s})));
  const body=$("#body"); body.replaceChildren();
  let i=0;
  for(const subj of subjects){
    const list=q.filter(r=>r.subject===subj).sort((a,b)=>a.date.localeCompare(b.date));
    if(!list.length && !ADMIN) continue;
    const by=t=>list.filter(r=>r.type===t);
    let w=0,acc=0;
    for(const t of ["ФО","СОР","СОЧ"]){ const rs=by(t), m=rs.reduce((a,r)=>a+r.max,0); if(m){ w+=WEIGHTS[t]; acc+=WEIGHTS[t]*rs.reduce((a,r)=>a+r.score,0)/m*100; } }
    const total=w?acc/w:null, g=gradeOf(total), full=by("СОЧ").length>0;
    const cell=(t,sep)=>el("td",{class:"cell"+(sep?" sep":"")+(t==="СОР"?" c-sor":t==="СОЧ"?" c-soch":"")},el("div",{class:"marks"},
      by(t).map(mark),
      ADMIN? el("button",{class:"add",title:`Добавить ${t}`,"aria-label":`Добавить ${t}: ${subj}`,text:"+",onclick:()=>openEditor(null,subj,t)}) : null));
    body.append(el("tr",{class:list.some(r=>r.ai)?"":"noai"},
      el("td",{class:"num",text:String(++i).padStart(2,"0")}),
      el("td",{class:"subj",text:subj}),
      cell("ФО",true), cell("СОР",true), cell("СОЧ",true),
      el("td",{class:"fin sep"+(full?"":" proj")}, total!=null? num(total) : el("span",{class:"dash",text:"—"}),
        total!=null&&!full? el("small",{text:"без СОЧ"}) : null),
      el("td",{class:"q"}, g? el("span",{class:"qm g"+g+(full?"":" proj"),text:String(g),title:full?"Оценка за четверть":"Предварительно: СОЧ ещё нет"}) : el("span",{class:"dash",text:"—"}))
    ));
  }
  if(ADMIN) updateDirty();
}
function mark(r){
  const g=gradeOf(pct(r));
  const b=el("button",{class:`m g${g}${r.ai?" ai":""}${r.photos.length?" ph":""}`,type:"button",text:scoreText(r),
    "aria-label":`${r.type} ${scoreText(r)}, ${fmtDate(r.date)}${r.ai?", с ИИ":""}${r.models.length?" ("+r.models.join(", ")+")":""}${r.comment?", "+r.comment:""}${r.photos.length?", фото: "+r.photos.length:""}`,
    onclick:e=>{ e.stopPropagation();
      if(ADMIN){ hideTip(); openEditor(r); } else if(r.photos.length){ hideTip(); openViewer(r,0); } else toggleTip(b,r); }});
  b.addEventListener("pointerenter",e=>{ if(e.pointerType==="mouse") showTip(b,r); }); b.addEventListener("pointerleave",e=>{ if(e.pointerType==="mouse") hideTip(); });
  b.addEventListener("focus",()=>showTip(b,r)); b.addEventListener("blur",hideTip);
  return b;
}

/* ===== Подсказка ===== */
let tipFor=null, tipAt=0;
function showTip(node,r){
  if(tipFor===node && $("#tip").classList.contains("show")) return;
  tipFor=node; tipAt=Date.now();
  const tip=$("#tip"), p=pct(r);
  const parts=[
    el("div",{class:"t",text:`${r.form||typeName[r.type]} · ${scoreText(r)}${r.type!=="ФО"||r.max!==10?` (${num(p)}%)`:""}`}),
    el("div",{class:"d",text:`Получена ${fmtDate(r.date)}`})];
  if(r.ai) parts.push(el("div",{class:"tags"}, el("span",{class:"a",text:"Выполнено с ИИ"}), r.models.map(m=>el("span",{class:"mdl",text:m}))));
  if(r.comment) parts.push(el("div",{class:"c",text:r.comment}));
  if(r.photos.length) parts.push(el("div",{class:"thumbs"}, r.photos.slice(0,4).map(p=>el("img",{src:photoSrc(p),alt:""})),
    r.photos.length>4? el("span",{class:"more",text:"+"+(r.photos.length-4)}) : null));
  tip.replaceChildren(...parts);
  tip.classList.add("show");
  const b=node.getBoundingClientRect(), w=tip.offsetWidth, h=tip.offsetHeight;
  tip.style.left=Math.min(innerWidth-w-8,Math.max(8,b.left+b.width/2-w/2))+"px";
  tip.style.top=(b.bottom+h+10>innerHeight? b.top-h-8 : b.bottom+8)+"px";
}
/* ===== Просмотр фото ===== */
let vw={r:null,i:0};
function openViewer(r,i){
  vw={r,i}; showPhoto();
  const d=$("#lb"); if(!d.open) d.showModal();
}
function showPhoto(){
  const {r,i}=vw, n=r.photos.length;
  $("#lbImg").src=photoSrc(r.photos[i]);
  $("#lbImg").alt=`Фото ${i+1} из ${n}`;
  $("#lbCount").textContent= n>1 ? `${i+1} / ${n}` : "";
  $("#lbTitle").textContent=`${r.subject} · ${r.form||typeName[r.type]} · ${scoreText(r)} · ${fmtDate(r.date)}`;
  $("#lbCap").textContent=r.comment;
  $("#lbCap").hidden=!r.comment;
  $("#lbTags").replaceChildren(...(r.ai?[el("span",{class:"a",text:"Выполнено с ИИ"}),...r.models.map(m=>el("span",{class:"mdl",text:m}))]:[]));
  $("#lbPrev").hidden=$("#lbNext").hidden=n<2;
}
function stepPhoto(d){ const n=vw.r.photos.length; vw.i=(vw.i+d+n)%n; showPhoto(); }
function initViewer(){
  const d=$("#lb"); if(!d) return;
  $("#lbPrev").onclick=()=>stepPhoto(-1); $("#lbNext").onclick=()=>stepPhoto(1);
  $("#lbClose").onclick=()=>d.close();
  d.addEventListener("click",e=>{ if(e.target===d) d.close(); });
  d.addEventListener("keydown",e=>{ if(e.key==="ArrowLeft") stepPhoto(-1); if(e.key==="ArrowRight") stepPhoto(1); });
}

function hideTip(){ $("#tip").classList.remove("show"); tipFor=null; }
/* касание: фокус/наведение уже показали подсказку — тот же тап её не закрывает */
function toggleTip(n,r){ if(tipFor===n && $("#tip").classList.contains("show")){ if(Date.now()-tipAt>500) hideTip(); } else showTip(n,r); }
document.addEventListener("click",hideTip);

function initSheet(){
  $("#aiOnly").addEventListener("change",render);
  $(".sheet").addEventListener("scroll",hideTip,{passive:true});
  initViewer();
}

/* ===== Публичная страница ===== */
if(!ADMIN){
  initSheet();
  loadData().then(render).catch(()=>{ $("#body").replaceChildren(el("tr",{},el("td",{colspan:"7",class:"cell",text:"Не удалось загрузить data.js"}))); });
}
