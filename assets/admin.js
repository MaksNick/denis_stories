/* ===== Админка: вход по логину и паролю =====
   Логин и пароль нигде не хранятся. В admin/auth.js лежит GitHub-токен,
   зашифрованный ключом из логина и пароля (PBKDF2 + AES-GCM).
   Сбросить пароль: удалить admin/auth.js в репозитории и пройти настройку заново. */
const AUTH_PATH = "admin/auth.js";
const ITER = 310000;
let session = null, dirty = false, editing = null, busy = false;
let base = {head:null, rows:[]};       // последняя версия из репозитория, от которой считаются правки

const enc = new TextEncoder(), dec = new TextDecoder();
const toB64 = buf => { const b=new Uint8Array(buf); let s=""; for(let i=0;i<b.length;i+=8192) s+=String.fromCharCode(...b.subarray(i,i+8192)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
async function deriveKey(user, pass, salt, iter){
  const base=await crypto.subtle.importKey("raw", enc.encode(user.trim().toLowerCase()+"\n"+pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:iter,hash:"SHA-256"}, base, {name:"AES-GCM",length:256}, false, ["encrypt","decrypt"]);
}
async function encryptCfg(user, pass, cfg){
  const salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await deriveKey(user,pass,salt,ITER);
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv}, key, enc.encode(JSON.stringify(cfg)));
  return {v:1, iter:ITER, salt:toB64(salt), iv:toB64(iv), data:toB64(data)};
}
async function decryptCfg(user, pass, a){
  const key=await deriveKey(user,pass,fromB64(a.salt),a.iter);
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:fromB64(a.iv)}, key, fromB64(a.data));
  return JSON.parse(dec.decode(plain));
}

/* ===== GitHub ===== */
async function gh(path, opts={}, cfg=session){
  const r=await fetch("https://api.github.com"+path,{cache:"no-store",...opts,headers:{Accept:"application/vnd.github+json","Content-Type":"application/json",Authorization:"Bearer "+cfg.token,...(opts.headers||{})}});
  const j=await r.json().catch(()=>({}));
  if(!r.ok) throw Object.assign(new Error(j.message||String(r.status)),{status:r.status});
  return j;
}
async function putFile(path, text, message, cfg=session){
  let sha; try{ sha=(await gh(`/repos/${cfg.repo}/contents/${path}?ref=${encodeURIComponent(cfg.branch)}`,{},cfg)).sha; }catch(e){ if(e.status!==404) throw e; }
  return gh(`/repos/${cfg.repo}/contents/${path}`,{method:"PUT",body:JSON.stringify({message,content:toB64(enc.encode(text)),branch:cfg.branch,...(sha?{sha}:{})})},cfg);
}
function guessRepo(){
  const h=location.hostname, parts=location.pathname.split("/").filter(Boolean);
  if(!h.endsWith(".github.io")) return "";
  const owner=h.replace(".github.io","");
  return parts.length && parts[0]!=="admin" ? `${owner}/${parts[0]}` : `${owner}/${h}`;
}

/* ===== Экраны ===== */
function show(id){ ["gateLogin","gateSetup","app"].forEach(x=>$("#"+x).hidden = x!==id); }
async function enterApp(){
  show("app"); setSync("Загружаю…");
  pendingDel.clear();
  const draft=await draftLoad();
  let remote=null;
  try{ remote=await fetchRemote(); }catch(e){ if(e.status===401) toast("Токен больше не действует — пройдите настройку заново"); }
  if(remote){
    if(draft && draftHasChanges(draft)){
      rows=rebase(draft.base.rows, draft.rows, remote.rows);
      (draft.pendingDel||[]).forEach(p=>pendingDel.add(p));
      toast(draft.base.head===remote.head ? "Восстановлены неопубликованные изменения" : "Восстановлены неопубликованные изменения и подтянута свежая версия с GitHub");
    } else rows=clone(remote.rows);
    base=remote;
  } else if(draft){
    base=draft.base; rows=draft.rows; (draft.pendingDel||[]).forEach(p=>pendingDel.add(p));
    toast("Нет связи с GitHub — открыт черновик с этого устройства");
  } else {
    try{ await loadData(); }catch(e){ rows=[]; toast("Не удалось загрузить данные"); }
    base={head:null, rows:clone(rows)};
  }
  render(); draftSave();
}

$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const btn=$("#lgGo"); btn.disabled=true; $("#lgErr").textContent="";
  try{
    window.VEDOMOST_AUTH=undefined; await loadScript("auth.js"); const a=window.VEDOMOST_AUTH;
    session=await decryptCfg($("#lgUser").value,$("#lgPass").value,a);
    try{ sessionStorage.setItem("ved-admin",JSON.stringify(session)); }catch(_){}
    $("#lgPass").value=""; enterApp();
  }catch(err){ $("#lgErr").textContent="Неверный логин или пароль"; }
  btn.disabled=false;
});

$("#setupForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const err=$("#suErr"), btn=$("#suGo");
  const user=$("#suUser").value.trim(), pass=$("#suPass").value;
  const repo=$("#suRepo").value.trim().replace(/^https?:\/\/github\.com\//,"").replace(/\/$/,"");
  const cfg={repo, branch:$("#suBranch").value.trim()||"main", token:$("#suToken").value.trim()};
  if(pass!==$("#suPass2").value) return err.textContent="Пароли не совпадают";
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo)) return err.textContent="Репозиторий — в виде логин/имя";
  btn.disabled=true; err.textContent="Проверяю доступ к GitHub…";
  try{
    const info=await gh(`/repos/${repo}`,{},cfg);
    if(!info.permissions||!info.permissions.push) throw Object.assign(new Error(),{status:403});
    err.textContent="Сохраняю…";
    await putFile(AUTH_PATH, "window.VEDOMOST_AUTH = "+JSON.stringify(await encryptCfg(user,pass,cfg),null,1)+";\n", "Настройка админки ведомости", cfg);
    session=cfg; try{ sessionStorage.setItem("ved-admin",JSON.stringify(session)); }catch(_){}
    err.textContent=""; $("#suToken").value=""; $("#suPass").value=""; $("#suPass2").value="";
    enterApp(); toast("Готово. Дальше входите по логину и паролю");
  }catch(ex){
    err.textContent= ex.status===401?"Неверный GitHub-токен": ex.status===403?"У токена нет права записи в репозиторий": ex.status===404?"Репозиторий не найден или недоступен токену":"Не удалось связаться с GitHub";
  }
  btn.disabled=false;
});

$("#logoutBtn").onclick=async()=>{
  await draftSave();   // черновик остаётся на этом устройстве и вернётся при следующем входе
  session=null; dirty=false; pendingDel.clear(); try{ sessionStorage.removeItem("ved-admin"); }catch(_){}
  show("gateLogin");
};

/* ===== Данные в репозитории ===== */
const pendingDel = new Set();          // фото, убранные из ведомости, — удалить из репозитория при публикации
const clone = x => JSON.parse(JSON.stringify(x));
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const repoPath = p => `/repos/${session.repo}`+p;
const rawUrl = p => `https://raw.githubusercontent.com/${session.repo}/${base.head||session.branch}/${p}`;

/* Свежая версия прямо из репозитория (а не с GitHub Pages, который обновляется с задержкой) */
async function fetchRemote(){
  const head=(await gh(repoPath(`/git/ref/heads/${session.branch}`))).object.sha;
  let list=[];
  try{
    const f=await gh(repoPath(`/contents/data.js?ref=${head}`));
    const b64=f.content || (await gh(repoPath(`/git/blobs/${f.sha}`))).content;
    const t=dec.decode(fromB64(b64.replace(/\s/g,"")));
    list=JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]")+1));
  }catch(e){ if(e.status!==404) throw e; }
  return {head, rows:sanitize(list)};
}

/* Перенос своих правок (base → local) поверх свежей версии (remote): по id оценки, свои правки важнее */
function rebase(baseRows, localRows, remoteRows){
  const B=new Map(baseRows.map(r=>[r.id,r])), L=new Set(localRows.map(r=>r.id));
  let out=clone(remoteRows);
  for(const l of localRows){
    const b=B.get(l.id), i=out.findIndex(r=>r.id===l.id);
    if(b && same(b,l)) continue;                 // не трогали
    if(i>=0) out[i]=clone(l); else out.push(clone(l));
  }
  const gone=new Set(baseRows.filter(b=>!L.has(b.id)).map(b=>b.id));
  return out.filter(r=>!gone.has(r.id));
}

/* ===== Черновик на устройстве (IndexedDB): переживает обновление страницы и выход ===== */
const draftKey = () => session ? `${session.repo}@${session.branch}` : null;
function idb(){
  return new Promise((ok,fail)=>{ const q=indexedDB.open("ved-admin",1);
    q.onupgradeneeded=()=>q.result.createObjectStore("drafts"); q.onsuccess=()=>ok(q.result); q.onerror=()=>fail(q.error); });
}
async function idbDo(mode, fn){
  const db=await idb();
  return new Promise((ok,fail)=>{ const tx=db.transaction("drafts",mode), q=fn(tx.objectStore("drafts"));
    tx.oncomplete=()=>{ db.close(); ok(q&&q.result); }; tx.onerror=tx.onabort=()=>{ db.close(); fail(tx.error); }; });
}
let draftOk=true;
async function draftSave(){
  const k=draftKey(); if(!k) return;
  try{
    if(dirty) await idbDo("readwrite",st=>st.put({base, rows, pendingDel:[...pendingDel], savedAt:Date.now()},k));
    else await idbDo("readwrite",st=>st.delete(k));
    draftOk=true;
  }catch(_){ draftOk=false; }
  updateDirty();
}
async function draftLoad(){ const k=draftKey(); if(!k) return null; try{ return await idbDo("readonly",st=>st.get(k)); }catch(_){ return null; } }
const draftHasChanges = d => d && d.rows && ((d.pendingDel||[]).length || !same(d.base.rows, d.rows));

/* ===== Состояние ===== */
function updateDirty(){
  dirty = pendingDel.size>0 || !same(base.rows, rows);
  const pill=$("#dirty");
  pill.hidden=!dirty;
  pill.textContent = draftOk ? "Черновик сохранён" : "Черновик не сохранён";
  pill.title = draftOk ? "Изменения сохранены на этом устройстве и не пропадут при обновлении страницы. На сайте они появятся после публикации." : "Браузер не дал сохранить черновик — опубликуйте изменения, прежде чем закрывать страницу";
  pill.classList.toggle("bad",!draftOk);
  $("#pubBtn").disabled=!dirty || busy;
  $("#syncBtn").disabled=busy;
  if(!busy) setSync("");
}
function changed(){ updateDirty(); draftSave(); }
function setSync(t){ const e=$("#syncState"); if(e){ e.textContent=t; e.hidden=!t; } }
window.addEventListener("beforeunload",e=>{ if(dirty && !draftOk){ e.preventDefault(); e.returnValue=""; } });

/* фото, которых ещё нет на GitHub Pages (сайт пересобирается ~минуту), — берём прямо из репозитория */
document.addEventListener("error",e=>{
  const im=e.target; if(!session || im.tagName!=="IMG" || im.dataset.raw) return;
  const m=(im.getAttribute("src")||"").match(/(?:^|\/)(photos\/[\w.-]+)$/); if(!m) return;
  im.dataset.raw="1"; im.src=rawUrl(m[1]);
},true);

/* ===== Синхронизация ===== */

async function sync(quiet){
  const remote=await fetchRemote();
  const moved=remote.head!==base.head;
  if(moved){ rows=rebase(base.rows, rows, remote.rows); base=remote; }
  render(); await draftSave();
  if(!quiet) toast(moved ? "Подтянута свежая версия с GitHub, ваши правки сохранены" : "Уже актуально");
  return moved;
}
$("#syncBtn").onclick=async()=>{
  busy=true; updateDirty(); setSync("Синхронизирую…");
  try{ await sync(false); }catch(e){ toast(e.status===401?"Токен больше не действует — пройдите настройку заново":"Не удалось связаться с GitHub: "+e.message); }
  busy=false; updateDirty();
};

/* ===== Публикация: всё (фото, data.js, удаления) — одним коммитом ===== */
const blobCache=new Map();             // data:URL → sha загруженного blob, чтобы при повторе не грузить заново
async function publishOnce(){
  setSync("Проверяю свежую версию…");
  await sync(true);
  const headCommit=await gh(repoPath(`/git/commits/${base.head}`));
  const final=clone(rows), tree=[], todo=[];
  final.forEach(r=>r.photos.forEach((p,i)=>{ if(p.startsWith("data:")) todo.push([r,i]); }));
  let n=0;
  for(const [r,i] of todo){
    setSync(`Фото ${++n} из ${todo.length}…`);
    const data=r.photos[i], ext=data.startsWith("data:image/png")?"png":data.startsWith("data:image/webp")?"webp":"jpg";
    let sha=blobCache.get(data);
    if(!sha){ sha=(await gh(repoPath("/git/blobs"),{method:"POST",body:JSON.stringify({content:data.split(",")[1],encoding:"base64"})})).sha; blobCache.set(data,sha); }
    const path=`photos/${r.id}-${sha.slice(0,8)}.${ext}`;
    tree.push({path,mode:"100644",type:"blob",sha});
    r.photos[i]=path;
  }
  setSync("Публикую…");
  tree.push({path:"data.js",mode:"100644",type:"blob",content:"window.VEDOMOST_DATA = "+JSON.stringify(final,null,1)+";\n"});
  // удаляем только те убранные фото, которые есть в репозитории и больше нигде не используются
  const used=new Set(final.flatMap(r=>r.photos));
  let existing=new Set();
  if(pendingDel.size){ try{ existing=new Set((await gh(repoPath(`/contents/photos?ref=${base.head}`))).map(f=>f.path)); }catch(e){ if(e.status!==404) throw e; } }
  for(const p of pendingDel) if(existing.has(p) && !used.has(p)) tree.push({path:p,mode:"100644",type:"blob",sha:null});
  const t=await gh(repoPath("/git/trees"),{method:"POST",body:JSON.stringify({base_tree:headCommit.tree.sha,tree})});
  const c=await gh(repoPath("/git/commits"),{method:"POST",body:JSON.stringify({message:"Обновление ведомости "+new Date().toLocaleString("ru-RU"),tree:t.sha,parents:[base.head]})});
  await gh(repoPath(`/git/refs/heads/${session.branch}`),{method:"PATCH",body:JSON.stringify({sha:c.sha,force:false})});
  rows=final; base={head:c.sha, rows:clone(final)}; pendingDel.clear();
}
$("#pubBtn").onclick=async()=>{
  busy=true; updateDirty();
  let err=null;
  for(let attempt=0; attempt<3; attempt++){
    try{ await publishOnce(); err=null; break; }
    catch(e){ err=e; if(e.status!==409 && e.status!==422) break; }   // ветку успели обновить — синхронизируемся и пробуем ещё раз
  }
  busy=false; render(); await draftSave();
  if(!err) toast("Опубликовано. Сайт обновится примерно через минуту");
  else toast(err.status===401?"Токен больше не действует — пройдите настройку заново":"Не удалось опубликовать: "+err.message+". Изменения сохранены в черновике");
};
const dataText=()=>"window.VEDOMOST_DATA = "+JSON.stringify(rows,null,1)+";\n";
$("#dlBtn").onclick=()=>saveBlob(new Blob([dataText()],{type:"text/javascript"}),"data.js");
$("#xlsxBtn").onclick=exportXLSX;
$("#csvBtn").onclick=exportCSV;
/* меню «Скачать»: закрывается после выбора, по клику мимо и по Esc */
$("#dlMenu").addEventListener("click",e=>{ if(e.target.closest(".menu-list button")) $("#dlMenu").open=false; });
document.addEventListener("click",e=>{ if(!e.target.closest("#dlMenu")) $("#dlMenu").open=false; });
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && $("#dlMenu").open){ $("#dlMenu").open=false; $("#dlMenu summary").focus(); } });

/* ===== Сжатие фото в браузере ===== */
async function compressPhoto(file){
  let src;
  try{ src=await createImageBitmap(file,{imageOrientation:"from-image"}); }
  catch(_){ src=await new Promise((ok,fail)=>{ const im=new Image(); im.onload=()=>ok(im); im.onerror=fail; im.src=URL.createObjectURL(file); }); }
  const MAX=1600, k=Math.min(1,MAX/Math.max(src.width,src.height));
  const c=document.createElement("canvas"); c.width=Math.round(src.width*k); c.height=Math.round(src.height*k);
  const ctx=c.getContext("2d"); ctx.fillStyle="#fff"; ctx.fillRect(0,0,c.width,c.height); ctx.drawImage(src,0,0,c.width,c.height);
  return c.toDataURL("image/jpeg",.82);
}

/* ===== Редактор оценки ===== */
let edPhotos=[], edModels=new Set();
function drawModels(){
  $("#edModels").replaceChildren(...MODELS.map(m=>el("button",{type:"button",class:"mchip"+(edModels.has(m)?" on":""),"aria-pressed":String(edModels.has(m)),text:m,
    onclick:()=>{ edModels.has(m)?edModels.delete(m):edModels.add(m); if(edModels.size) $("#edAi").checked=true; drawModels(); }})));
}
function drawPhotos(){
  const box=$("#edPhotos");
  box.replaceChildren(...edPhotos.map((p,i)=>el("div",{class:"ph-item"},
      el("img",{src:photoSrc(p),alt:`Фото ${i+1}`,onclick:()=>openViewer({...currentDraft(),photos:edPhotos},i)}),
      el("button",{type:"button",class:"ph-del","aria-label":"Убрать фото",text:"✕",onclick:()=>{ edPhotos.splice(i,1); drawPhotos(); }}))),
    edPhotos.length<PHOTO_MAX ? el("button",{type:"button",class:"ph-add","aria-label":"Добавить фото",onclick:()=>$("#edFile").click()},
      el("span",{text:"+"})) : null);
}
function currentDraft(){
  return {subject:$("#edSubject").value.trim(),type:$("#edType").value,form:$("#edForm2").value.trim(),
    ...(parseScore($("#edScore").value,$("#edType").value)||{score:0,max:10}),date:$("#edDate").value,
    ai:$("#edAi").checked,models:MODELS.filter(m=>edModels.has(m)),comment:$("#edComment").value.trim()};
}
function countChars(){ const n=$("#edComment").value.length; $("#edCount").textContent=`${n} / ${COMMENT_MAX}`; $("#edCount").classList.toggle("near",n>COMMENT_MAX-20); }
$("#edComment").addEventListener("input",countChars);
$("#edAi").addEventListener("change",()=>{ if(!$("#edAi").checked){ edModels.clear(); drawModels(); } });
$("#edFile").addEventListener("change",async e=>{
  const files=[...e.target.files].slice(0,PHOTO_MAX-edPhotos.length); e.target.value="";
  for(const f of files){
    try{ edPhotos.push(await compressPhoto(f)); drawPhotos(); }
    catch(_){ $("#edErr").textContent=`Не удалось открыть «${f.name}». Подойдут JPG, PNG или WEBP.`; }
  }
});

function openEditor(r, subj, type){
  editing=r||null;
  const today=new Date().toISOString().slice(0,10);
  const d=r||{subject:subj||"",type:type||"ФО",form:"",date:inQuarter({date:today})?today:QUARTER.to,ai:false,models:[],comment:"",photos:[]};
  $("#edTitle").textContent=r?"Изменить оценку":"Новая оценка";
  $("#edSub").textContent=r?r.subject:(subj||"Новый предмет");
  $("#edSubject").value=d.subject; $("#edType").value=d.type;
  $("#edScore").value=r?scoreText(r):""; $("#edForm2").value=d.form; $("#edDate").value=d.date;
  $("#edAi").checked=d.ai; $("#edComment").value=d.comment; $("#edErr").textContent="";
  edModels=new Set(d.models); edPhotos=[...d.photos];
  drawModels(); drawPhotos(); countChars();
  $("#edDel").hidden=!r;
  scoreHint(); $("#edDlg").showModal(); (subj||r?$("#edScore"):$("#edSubject")).focus();
}
function scoreHint(){ const t=$("#edType").value; $("#edScoreLbl").textContent=t==="ФО"?"Балл (0–10)":"Балл / максимум"; $("#edScore").placeholder=t==="ФО"?"напр. 9":"напр. 17/20"; }
function parseScore(str,type){
  const m=String(str).trim().replace(/,/g,".").match(/^(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/);
  if(!m) return null;
  const s=+m[1], mx=m[2]!=null?+m[2]:(type==="ФО"?10:null);
  return (mx&&mx>0&&s>=0&&s<=mx)?{score:s,max:mx}:null;
}
const committed = list => list.filter(p=>!p.startsWith("data:"));
$("#edType").onchange=scoreHint;
$("#edCancel").onclick=()=>$("#edDlg").close();
$("#edDel").onclick=()=>{
  if(editing&&confirm("Удалить эту оценку вместе с фото?")){
    committed(editing.photos).forEach(p=>pendingDel.add(p));
    rows=rows.filter(x=>x!==editing); $("#edDlg").close(); render(); changed(); toast("Удалено — не забудьте опубликовать");
  }
};
$("#edForm").addEventListener("submit",e=>{
  e.preventDefault();
  const type=$("#edType").value, sc=parseScore($("#edScore").value,type), subject=$("#edSubject").value.trim(), date=$("#edDate").value;
  const err=$("#edErr");
  if(!subject) return err.textContent="Укажите предмет";
  if(!sc) return err.textContent=type==="ФО"?"Балл ФО — число от 0 до 10":"Балл в виде «балл/максимум», напр. 17/20";
  if(!date) return err.textContent="Укажите дату";
  const data={...currentDraft(),...sc,photos:[...edPhotos],comment:$("#edComment").value.trim().slice(0,COMMENT_MAX)};
  if(editing){ committed(editing.photos).filter(p=>!data.photos.includes(p)).forEach(p=>pendingDel.add(p)); Object.assign(editing,data); }
  else rows.push({id:uid(),...data});
  $("#edDlg").close(); render(); changed();
  toast(inQuarter(data)?"Сохранено — не забудьте опубликовать":"Сохранено, но дата вне 2 четверти — в ведомости её не будет");
});
$("#addSubj").onclick=()=>openEditor(null,"","ФО");

/* ===== Старт ===== */
document.body.classList.add("admin");
initSheet();
(async()=>{
  try{ const s=JSON.parse(sessionStorage.getItem("ved-admin")); if(s&&s.token){ session=s; return enterApp(); } }catch(_){}
  $("#suRepo").value=guessRepo();
  try{ await loadScript("auth.js"); show(window.VEDOMOST_AUTH?"gateLogin":"gateSetup"); }
  catch(_){ show("gateSetup"); }
})();
