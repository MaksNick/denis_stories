/* ===== Выгрузка ведомости в Excel (.xlsx) и CSV ===== */
const EXPORT_COLS = ["Предмет","Формат контроля","Оценка","Дата","Использование ИИ","Краткое описание"];
const EXPORT_WIDTHS = [30,18,10,12,28,60];

function exportRows(){
  const order=[...new Set(rows.map(r=>r.subject))];
  return [...rows]
    .sort((a,b)=>order.indexOf(a.subject)-order.indexOf(b.subject) || a.date.localeCompare(b.date))
    .map(r=>({
      subject:r.subject,
      type:r.type,
      score:(r.type==="ФО" && r.max===10) ? r.score : scoreText(r),
      date:r.date,
      ai:r.ai ? "Да"+(r.models.length?" ("+r.models.join(", ")+")":"") : "Нет",
      desc:[r.form, r.comment].filter(Boolean).join(". ")
    }));
}
function exportName(ext){ return `vedomost-${new Date().toISOString().slice(0,10)}.${ext}`; }
function saveBlob(blob, name){
  const url=URL.createObjectURL(blob), a=el("a",{href:url,download:name});
  document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/* --- CSV: «;» и UTF-8 с BOM — так его сразу правильно открывает русский Excel --- */
function toCSV(){
  const q=v=>{ v=String(v??""); return /[";\r\n]/.test(v) ? `"${v.replace(/"/g,'""')}"` : v; };
  const lines=[EXPORT_COLS, ...exportRows().map(x=>[x.subject,x.type,typeof x.score==="number"?num(x.score):x.score,fmtDate(x.date),x.ai,x.desc])];
  return "\uFEFF"+lines.map(l=>l.map(q).join(";")).join("\r\n")+"\r\n";
}

/* --- XLSX: минимальная книга, упакованная в zip без сжатия --- */
const xmlEsc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"");
const colName=i=>String.fromCharCode(65+i);
const excelDate=d=>{ const [y,m,dd]=d.split("-").map(Number); return (Date.UTC(y,m-1,dd)-Date.UTC(1899,11,30))/86400000; };

function sheetXML(){
  const str=(ref,v,s)=>`<c r="${ref}" t="inlineStr"${s?` s="${s}"`:""}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  const n=(ref,v,s)=>`<c r="${ref}"${s?` s="${s}"`:""}><v>${v}</v></c>`;
  const data=exportRows();
  const head=`<row r="1">${EXPORT_COLS.map((h,i)=>str(colName(i)+1,h,1)).join("")}</row>`;
  const body=data.map((x,k)=>{ const r=k+2;
    return `<row r="${r}">`+[
      str("A"+r,x.subject,3), str("B"+r,x.type,3),
      typeof x.score==="number" ? n("C"+r,x.score,4) : str("C"+r,x.score,4),
      n("D"+r,excelDate(x.date),2), str("E"+r,x.ai,3), str("F"+r,x.desc,3)
    ].join("")+"</row>"; }).join("");
  const last=data.length+1;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${EXPORT_WIDTHS.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("")}</cols>
<sheetData>${head}${body}</sheetData>
<autoFilter ref="A1:F${last}"/>
</worksheet>`;
}
const STYLES_XML=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFECEBE7"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center"/></xf>
<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function toXLSX(){
  return zipStore([
    ["[Content_Types].xml",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ведомость" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'Ведомость'!$A$1:$F$${rows.length+1}</definedName></definedNames></workbook>`],
    ["xl/_rels/workbook.xml.rels",`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml",STYLES_XML],
    ["xl/worksheets/sheet1.xml",sheetXML()]
  ]);
}

/* zip-архив без сжатия (метод «stored») */
const CRC_TABLE=(()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; t[n]=c>>>0; } return t; })();
function crc32(b){ let c=0xFFFFFFFF; for(let i=0;i<b.length;i++) c=CRC_TABLE[(c^b[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
function zipStore(files){
  const enc=new TextEncoder(), parts=[], central=[]; let off=0;
  const now=new Date(), dt=((now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1)), dd=(((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate());
  for(const [name,text] of files){
    const nm=enc.encode(name), data=enc.encode(text), crc=crc32(data);
    const loc=new DataView(new ArrayBuffer(30));
    loc.setUint32(0,0x04034b50,true); loc.setUint16(4,20,true); loc.setUint16(6,0x0800,true); loc.setUint16(8,0,true);
    loc.setUint16(10,dt,true); loc.setUint16(12,dd,true); loc.setUint32(14,crc,true);
    loc.setUint32(18,data.length,true); loc.setUint32(22,data.length,true); loc.setUint16(26,nm.length,true); loc.setUint16(28,0,true);
    parts.push(loc,nm,data);
    const cen=new DataView(new ArrayBuffer(46));
    cen.setUint32(0,0x02014b50,true); cen.setUint16(4,20,true); cen.setUint16(6,20,true); cen.setUint16(8,0x0800,true); cen.setUint16(10,0,true);
    cen.setUint16(12,dt,true); cen.setUint16(14,dd,true); cen.setUint32(16,crc,true);
    cen.setUint32(20,data.length,true); cen.setUint32(24,data.length,true); cen.setUint16(28,nm.length,true);
    cen.setUint32(42,off,true);
    central.push(cen,nm);
    off+=30+nm.length+data.length;
  }
  const cenSize=central.reduce((a,p)=>a+p.byteLength,0);
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true); end.setUint16(8,files.length,true); end.setUint16(10,files.length,true);
  end.setUint32(12,cenSize,true); end.setUint32(16,off,true);
  return new Blob([...parts,...central,end],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}

function exportXLSX(){ saveBlob(toXLSX(), exportName("xlsx")); }
function exportCSV(){ saveBlob(new Blob([toCSV()],{type:"text/csv;charset=utf-8"}), exportName("csv")); }
