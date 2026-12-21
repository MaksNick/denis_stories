/* ===== Админка: вход по логину и паролю =====
   Логин и пароль нигде не хранятся. В admin/auth.js лежит GitHub-токен,
   зашифрованный ключом из логина и пароля (PBKDF2 + AES-GCM).
   Сбросить пароль: удалить admin/auth.js в репозитории и пройти настройку заново. */
const AUTH_PATH = "admin/auth.js";
const ITER = 310000;
let session = null, dirty = false, editing = null;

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
  const r=await fetch("https://api.github.com"+path,{...opts,headers:{Accept:"application/vnd.github+json","Content-Type":"application/json",Authorization:"Bearer "+cfg.token,...(opts.headers||{})}});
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
  show("app");
  try{ await loadData(); }catch(e){ rows=[]; toast("Не удалось загрузить data.js"); }
  render();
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

$("#logoutBtn").onclick=()=>{
  if(dirty && !confirm("Есть неопубликованные изменения. Выйти и отменить их?")) return;
  session=null; dirty=false; pendingDel.clear(); try{ sessionStorage.removeItem("ved-admin"); }catch(_){}
  show("gateLogin");
};

/* ===== Публикация ===== */
const pendingDel = new Set();          // фото, убранные из ведомости, — удалить из репозитория при публикации
function updateDirty(){ $("#dirty").hidden=!dirty; $("#pubBtn").disabled=!dirty; }
window.addEventListener("beforeunload",e=>{ if(dirty){ e.preventDefault(); e.returnValue=""; } });
async function deleteFile(path){
  try{
    const sha=(await gh(`/repos/${session.repo}/contents/${path}?ref=${encodeURIComponent(session.branch)}`)).sha;
    await gh(`/repos/${session.repo}/contents/${path}`,{method:"DELETE",body:JSON.stringify({message:"Удалено фото "+path,sha,branch:session.branch})});
  }catch(e){ if(e.status!==404) throw e; }
}
$("#pubBtn").onclick=async()=>{
  const btn=$("#pubBtn"); btn.disabled=true;
  try{
    // 1) новые фото → файлы в папке photos/
    const todo=[]; rows.forEach(r=>r.photos.forEach((p,i)=>{ if(p.startsWith("data:")) todo.push([r,i]); }));
    let n=0;
    for(const [r,i] of todo){
      btn.textContent=`Фото ${++n} из ${todo.length}…`;
      const data=r.photos[i], ext=data.startsWith("data:image/png")?"png":data.startsWith("data:image/webp")?"webp":"jpg";
      const path=`photos/${r.id}-${Math.random().toString(36).slice(2,8)}.${ext}`;
      await gh(`/repos/${session.repo}/contents/${path}`,{method:"PUT",body:JSON.stringify({message:"Фото к оценке",content:data.split(",")[1],branch:session.branch})});
      r.photos[i]=path;
    }
    // 2) сама ведомость
    btn.textContent="Публикую…";
    await putFile("data.js", dataText(), "Обновление ведомости "+new Date().toLocaleString("ru-RU"));
    // 3) убранные фото
    for(const p of [...pendingDel]){ await deleteFile(p); pendingDel.delete(p); }
    dirty=false; updateDirty(); render(); toast("Опубликовано. Сайт обновится примерно через минуту");
  }catch(e){ btn.disabled=false; render(); toast(e.status===401?"Токен больше не действует — пройдите настройку заново":"Не удалось опубликовать: "+e.message); }
  btn.textContent="Опубликовать";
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
    rows=rows.filter(x=>x!==editing); dirty=true; $("#edDlg").close(); render(); toast("Удалено — не забудьте опубликовать");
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
  dirty=true; $("#edDlg").close(); render();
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
