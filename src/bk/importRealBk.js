const HARI=["Minggu","Senin","Selasa","Rabu","Kamis","Jumat","Sabtu"];
const PRODS=["OM","OS","YO","YT"];
const CAT_LIST=["Rumah","Pasar","Sekolah","Kantor","Ruko","Toko"];
const GRPC_SET=new Set(["Pasar","Sekolah","Kantor","Ruko"]);

const z=()=>({YO:0,OM:0,OS:0,YT:0});
const sum=o=>PRODS.reduce((a,p)=>a+(+o[p]||0),0);
const pad2=n=>String(n).padStart(2,"0");
const norm=s=>String(s||"").trim().toLowerCase().replace(/\s+/g," ");

const normHari=s=>{
 const t=norm(s).replace(/['`]/g,"");
 if(t.startsWith("sen"))return"Senin";
 if(t.startsWith("sel"))return"Selasa";
 if(t.startsWith("rab"))return"Rabu";
 if(t.startsWith("kam"))return"Kamis";
 if(t.startsWith("jum"))return"Jumat";
 if(t.startsWith("sab"))return"Sabtu";
 if(t.startsWith("min")||t.startsWith("ahad"))return"Minggu";
 return"";
};

const normSesi=s=>{
 const t=norm(s);
 if(t==="p"||t==="pagi")return"Pagi";
 if(t==="s"||t==="sore")return"Sore";
 return"";
};

const normBlock=(raw,date)=>{
 const s=String(raw||"").replace(/[-–—/]+/g," ").trim();
 let h="",se="";
 s.split(/\s+/).forEach(w=>{
  if(!h)h=normHari(w);
  if(!se)se=normSesi(w);
 });
 if(!h&&date&&/^\d{4}-\d{2}-\d{2}$/.test(date)){
  const d=new Date(date+"T00:00:00");
  if(!isNaN(d))h=HARI[d.getDay()];
 }
 if(!se)se="Pagi";
 return h?h+" "+se:"";
};

const normCat=s=>{
 const t=norm(s);
 if(t==="ib"||t.includes("instant")||t.includes("keramaian")||t.includes("jalan"))return"IB";
 for(const c of CAT_LIST){if(t===c.toLowerCase()||t.startsWith(c.toLowerCase()))return c}
 if(t.includes("sd")||t.includes("smp")||t.includes("sma")||t.includes("tk")||t.includes("paud")||t.includes("univ")||t.includes("sekolah"))return"Sekolah";
 if(t.includes("kios")||t.includes("lapak")||t.includes("pasar"))return"Pasar";
 if(t.includes("pemerintah")||t.includes("bumn")||t.includes("kantor"))return"Kantor";
 if(t.includes("ruko"))return"Ruko";
 if(t.includes("toko")||t.includes("warung"))return"Toko";
 if(t.includes("rumah"))return"Rumah";
 return"Rumah";
};

const mapKlas=(cat,sub)=>{
 const t=norm(sub).toUpperCase();
 if(!t)return"";
 if(cat==="Pasar"){
  if(t.includes("KIOS"))return"Kios";
  if(t.includes("LAPAK"))return"Lapak";
 }else if(cat==="Sekolah"){
  if(t.includes("PAUD"))return"PAUD";
  if(/\bTK\b/.test(t))return"TK";
  if(/\b(SD|MI)\b/.test(t))return"SD/MI";
  if(/\b(SMP|MTS)\b/.test(t))return"SMP/MTs";
  if(/\b(SMA|SMK|MA)\b/.test(t))return"SMA/SMK/MA";
  if(t.includes("UNIV"))return"Univ";
 }else if(cat==="Kantor"||cat==="Ruko"){
  if(t.includes("PEMERINTAH")||t.includes("BUMN"))return"Pemerintah/BUMN";
  if(t.includes("SWASTA"))return"Swasta";
 }
 return"";
};

const parseDateStr=v=>{
 if(v==null||v==="")return"";
 if(v instanceof Date&&!isNaN(v)){
  return `${v.getFullYear()}-${pad2(v.getMonth()+1)}-${pad2(v.getDate())}`;
 }
 if(typeof v==="number"&&v>25000&&v<70000){
  const dt=new Date(Math.round((v-25569)*86400*1000));
  if(!isNaN(dt))return dt.toISOString().slice(0,10);
 }
 const s=String(v).trim();
 let m=s.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
 if(m)return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
 m=s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
 if(m)return `${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
 m=s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2})\b/);
 if(m)return `20${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
 return"";
};


/* urutkan tanggal kronologis; hasilnya dipakai menggantikan label header bila urutan label tidak naik */
const chronoDates=arr=>{const ok=arr.filter(Boolean);if(ok.length!==arr.length)return arr;return[...arr].sort()};

const titleCase=s=>String(s||"").toLowerCase().replace(/(^|[\s\/.-])([a-z])/g,(_,a,b)=>a+b.toUpperCase()).trim();

const parseCustIdentity=(rawName,cat,sub,explicitGrp)=>{
 let nm=String(rawName||"").replace(/\s+/g," ").trim();
 let grp=String(explicitGrp||"").replace(/\s+/g," ").trim().toUpperCase();
 let jabatan="";
 let pb=false,pbType="";
 if(cat==="IB"){
  const low=norm(nm);
  const ibSrc=/jalan|\bjln\b|\bjl\b/.test(low)?"Jalan":"Keramaian";
  return{name:nm.toUpperCase()||("IB "+ibSrc.toUpperCase()),grp:"",klas:"",jabatan:"",ibSrc,pb:false,pbType:"",rawUpper:nm.toUpperCase()};
 }
 if(GRPC_SET.has(cat)&&!grp){
  const sep=nm.indexOf(" - ");
  if(sep>0){
   grp=nm.slice(0,sep).trim().toUpperCase();
   nm=nm.slice(sep+3).trim();
  }else if(nm.includes(" · ")){
   const pts=nm.split(" · ").map(x=>x.trim()).filter(Boolean);
   if(pts.length>=2){
    nm=pts[0];
    grp=pts[1].toUpperCase();
   }
  }
 }
 if(GRPC_SET.has(cat)&&!grp){
  /* baris tanpa nama orang, mis. "PASAR LEROK -" / "SMPN 2 JENGGAWAH -": ini baris instansinya sendiri */
  const tm=nm.match(/^(.*?)\s+[-–]\s*$/);
  if(tm&&tm[1].trim()){grp=tm[1].trim().toUpperCase();nm=tm[1].trim()}
 }
 for(let loop=0;loop<2;loop++){
  const pm=nm.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if(!pm)break;
  const inner=pm[2].trim();
  if(/^ib$/i.test(inner)){
   nm=pm[1].trim();
  }else if(/^pb(?:\s*[-–\/]?\s*r(?:efresh)?|\s+(?:baru|refresh))?$/i.test(inner)){
   nm=pm[1].trim();
   pb=true;
   pbType=/r(?:efresh)?$/i.test(inner)?"refresh":"baru";
  }else if(GRPC_SET.has(cat)&&/^(pedagang|guru|kepala\s*sekolah|kepsek|staf|staff|satpam|pustakawan|penjaga\s*kios|penjaga\s*kantin|kantin|pemilik|karyawan)$/i.test(inner)){
   nm=pm[1].trim();
   jabatan=titleCase(inner);
  }else break;
 }
 const klas=mapKlas(cat,sub);
 return{name:nm.toUpperCase(),grp,klas,jabatan,ibSrc:"",pb,pbType,rawUpper:String(rawName||"").trim().toUpperCase()};
};

const parseAddrParts=raw=>{
 let s=String(raw||"").replace(/\s+/g," ").trim(),kec="",rt="",rw="";
 let m=s.match(/\bkec(?:amatan)?\.?\s+([A-Za-z' ]+)$/i);
 if(m){kec=titleCase(m[1]).toUpperCase();s=s.slice(0,m.index).trim()}
 m=s.match(/\brt\.?\s*0*(\d+)\s*[\/\s,]*\s*(?:rw\.?)?\s*0*(\d+)\b/i);
 if(m){rt=pad2(m[1]);rw=pad2(m[2]);s=(s.slice(0,m.index)+" "+s.slice(m.index+m[0].length)).replace(/\s+/g," ").trim()}
 else{
  m=s.match(/\s+0*(\d{1,2})\s*\/\s*0*(\d{1,2})(?=\s|$)/);
  if(m){rt=pad2(m[1]);rw=pad2(m[2]);s=(s.slice(0,m.index)+" "+s.slice(m.index+m[0].length)).replace(/\s+/g," ").trim()}
 }
 return{street:s.toUpperCase(),rt,rw,kecamatan:kec};
};

const parseCellVal=v=>{
 if(v==null||v==="")return{num:0,st:""};
 if(typeof v==="number")return{num:Math.max(0,Math.round(v)),st:""};
 const s=String(v).trim();
 if(!s)return{num:0,st:""};
 if(/^x$/i.test(s))return{num:0,st:"X"};
 if(/^[-–—]$/.test(s))return{num:0,st:"-"};
 if(/^n$/i.test(s))return{num:0,st:"N"};
 const firstLine=s.split(/\r?\n/)[0].trim();
 const pbNum=firstLine.match(/^(\d+)\s*(?:\(\s*PB(?:\s*[-–\/]?\s*R(?:EFRESH)?)?\s*\)|PB(?:\s*[-–\/]?\s*R(?:EFRESH)?)?)\s*$/i);
 if(pbNum)return{num:Math.max(0,+pbNum[1]),st:""};
 if(/^\d+([.,]\d+)?$/.test(firstLine))return{num:Math.max(0,Math.round(parseFloat(firstLine.replace(",",".")))),st:""};
 if(/^x\b/i.test(firstLine))return{num:0,st:"X"};
 if(/^[-–—]\b/.test(firstLine))return{num:0,st:"-"};
 if(/^n\b/i.test(firstLine))return{num:0,st:"N"};
 return{num:0,st:""};
};

const detectPb=text=>{
 const s=String(text||"").trim();
 if(!s)return{pb:false,pbType:""};
 if(/\bPB\s*[-–\/]?\s*R(?:EFRESH)?\b|\bPB\s+REFRESH\b|\bPLG\.?\s*REFRESH\b|\bPELANGGAN\s+REFRESH\b|^REFRESH$/i.test(s))return{pb:true,pbType:"refresh"};
 if(/\bPB(?:\s*\d*|\s*BARU)?\b|\bPLG\.?\s*BARU\b|\bPELANGGAN\s+BARU\b|\bPROPAGANDA\s+BARU\b|^BARU$/i.test(s))return{pb:true,pbType:"baru"};
 return{pb:false,pbType:""};
};

const stripPbFromNote=text=>{
 let s=String(text||"").trim();
 if(!s)return"";
 s=s.replace(/\b(?:PB\s*[-–\/]?\s*R(?:EFRESH)?|PB\s+REFRESH|PB\s+BARU|PB\d*|PLG\.?\s*(?:BARU|REFRESH)|PELANGGAN\s+(?:BARU|REFRESH)|PROPAGANDA\s+BARU)\b/gi,"")
    .replace(/^(?:BARU|REFRESH)$/i,"");
 return s.replace(/^[\s·•\-\–,.;:\/]+|[\s·•\-\–,.;:\/]+$/g,"")
         .replace(/\s*[·•]\s*[·•]\s*/g," · ")
         .replace(/\s+/g," ")
         .trim();
};

const cleanProd=s=>{
 const u=String(s||"").trim().toUpperCase();
 if(/^(OM|OM05)$/.test(u))return"OM";
 if(/^(OS|OS05)$/.test(u))return"OS";
 if(/^(YO|YO05)$/.test(u))return"YO";
 if(/^(YT|YT05)$/.test(u))return"YT";
 return"";
};

const cleanMetaVal=v=>String(v==null?"":v).replace(/^\s*:\s*/,"").replace(/\s+/g," ").trim();
const META_LBL_RE=/^(?:tku|area|yakult\s*lady|nama\s*yl|periode|cabang|branch|staff|staf|kode(?:\s*yl)?|hari\s*kunjung|tanggal|potensi)\b/i;
const assignYlMeta=(meta,raw)=>{
 const val=cleanMetaVal(raw);
 if(!val)return;
 const km=val.match(/^([A-Z]\d{4,}|YL\w+)\s*[-–]\s*(.+)$/i);
 if(km){
  if(!meta.kode)meta.kode=km[1].trim().toUpperCase();
  if(!meta.nama)meta.nama=km[2].trim().toUpperCase();
 }else if(!meta.nama){
  meta.nama=val.toUpperCase();
 }
};
const extractMetaFromExcelRows=(rows,meta,maxRow)=>{
 const lim=maxRow==null?rows.length:Math.min(rows.length,maxRow);
 const pickVal=(row,ci)=>{
  const cell=String(row[ci]==null?"":row[ci]).trim();
  const cm=cell.match(/^[^:]+:\s*(.+)$/);
  if(cm&&cm[1].trim())return cleanMetaVal(cm[1]);
  for(let j=ci+1;j<row.length&&j<=ci+6;j++){
   const s=String(row[j]==null?"":row[j]).trim();
   if(!s||s===":")continue;
   if(META_LBL_RE.test(s))return"";
   return cleanMetaVal(s);
  }
  return"";
 };
 for(let r=0;r<lim;r++){
  const row=rows[r];
  if(!row)continue;
  for(let ci=0;ci<row.length;ci++){
   const cell=String(row[ci]==null?"":row[ci]).replace(/\s+/g," ").trim();
   if(!cell)continue;
   if(/^tku(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v&&!meta.tku)meta.tku=v;continue}
   if(/^area(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v&&!meta.area)meta.area=v;continue}
   if(/^(?:cabang|branch)(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v&&!meta.cabang)meta.cabang=v;continue}
   if(/^(?:staff|staf)(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v&&!meta.staff)meta.staff=v;continue}
   if(/^(?:kode(?:\s*yl)?|id\s*yl)(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v&&!meta.kode)meta.kode=v.toUpperCase();continue}
   if(/^(?:yakult\s*lady|nama\s*yl)(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v)assignYlMeta(meta,v);continue}
   if(/^periode(?:\s*:|$)/i.test(cell)){const v=pickVal(row,ci);if(v&&!meta.periode)meta.periode=v;continue}
   const pm=cell.match(/(\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4})/);
   if(pm&&!meta.periode)meta.periode=pm[1];
  }
 }
};

export const finalizeEntries=(entries,meta)=>({
 meta:meta||{},
 rows:entries.filter(r=>r&&r.rawName&&(r.cat==="IB"||r.rawName.trim().length>=1)).map((r,idx)=>{
  const idInfo=parseCustIdentity(r.rawName,r.cat,r.sub,r.grp);
  const addrInfo=parseAddrParts(r.addr);
  const tx={OM:+r.tx.OM||0,OS:+r.tx.OS||0,YO:+r.tx.YO||0,YT:+r.tx.YT||0};
  const tot=sum(tx);
  const st=tot>0?"":(r.st==="X"||r.st==="-"||r.st==="N"?r.st:"");
  const date=r.date||"";
  const block=normBlock(r.block,date);
  const sesi=block?block.split(" ")[1]:(r.sesi||"Pagi");
  const rawM=String(r.m||"").trim();
  const notePb=detectPb(rawM);
  const rawPb=r.cat!=="IB"&&Boolean(r.pb||idInfo.pb||notePb.pb);
  const pb=tot>0&&rawPb;
  const pbType=pb?(r.pbType==="refresh"||idInfo.pbType==="refresh"||notePb.pbType==="refresh"?"refresh":"baru"):"";
  const m=(pb&&notePb.pb)?stripPbFromNote(rawM):rawM;
  return{
   idx,
   date,
   block,
   sesi,
   cat:r.cat,
   sub:r.sub||"",
   rawName:String(r.rawName||"").trim(),
   name:idInfo.name,
   grp:idInfo.grp,
   klas:idInfo.klas,
   jabatan:r.jabatan||idInfo.jabatan||"",
   ibSrc:idInfo.ibSrc,
   addr:String(r.addr||"").trim(),
   ...addrInfo,
   tx,
   psn:r.psn||{OM:0,OS:0,YO:0,YT:0},
   st,
   m,
   pb,
   pbType,
   tot
  };
 })
});

export async function parseRealPdfBuffer(buffer,onProgress){
 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 if(typeof window!=="undefined"&&!pdfjs.GlobalWorkerOptions.workerSrc){
  try{
   const w=await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
   pdfjs.GlobalWorkerOptions.workerSrc=w.default;
  }catch(_e){}
 }
 try{
  return await extractFromPdfJs(pdfjs,buffer,onProgress);
 }catch(err){
  if(typeof window!=="undefined"&&!globalThis.pdfjsWorker){
   try{
    const wm=await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
    globalThis.pdfjsWorker=wm;
    return await extractFromPdfJs(pdfjs,buffer,onProgress);
   }catch(_e2){}
  }
  throw err;
 }
}

export async function extractFromPdfJs(pdfjs,buffer,onProgress){
 const u8=buffer instanceof ArrayBuffer?new Uint8Array(buffer):new Uint8Array(buffer.buffer,buffer.byteOffset,buffer.byteLength);
 const doc=await pdfjs.getDocument({data:u8.slice(),verbosity:0}).promise;
 const meta={tku:"",area:"",nama:"",kode:"",cabang:"",staff:"",periode:""};
 const cur={cat:"Rumah",block:"",date:""};
 const entries=[];
 let curEntry=null;

 for(let pn=1;pn<=doc.numPages;pn++){
  if(onProgress)onProgress(pn,doc.numPages);
  const page=await doc.getPage(pn);
  const tc=await page.getTextContent();
  const items=tc.items.filter(it=>it.str&&it.str.trim()).map(it=>({
   s:it.str.trim(),
   x:it.transform[4],
   cx:it.transform[4]+(it.width||0)/2,
   y:it.transform[5],
   w:it.width||0
  }));
  if(!items.length)continue;

  const itemHdr=items.find(i=>/^Item$/i.test(i.s));
  const hdrY=itemHdr?itemHdr.y:null;
  if(hdrY==null)continue;

  const topItems=items.filter(i=>i.y>hdrY+15);
  const catItem=topItems.find(i=>/^(RUMAH|PASAR|SEKOLAH|KANTOR|RUKO|TOKO|IB)$/i.test(i.s));
  const hkItem=topItems.find(i=>/Hari Kunjung\s*:/i.test(i.s));
  const findPdfMeta=re=>{
   const inline=topItems.find(i=>re.test(i.s)&&i.s.includes(":"));
   if(inline){const idx=inline.s.indexOf(":");const v=cleanMetaVal(inline.s.slice(idx+1));if(v)return v}
   const lbl=topItems.find(i=>re.test(i.s));
   if(!lbl)return"";
   const sibs=topItems.filter(i=>i!==lbl&&Math.abs(i.y-lbl.y)<5&&i.x>lbl.x).sort((a,b)=>a.x-b.x);
   const stopAt=sibs.findIndex(i=>META_LBL_RE.test(i.s));
   const picked=stopAt>=0?sibs.slice(0,stopAt):sibs;
   return cleanMetaVal(picked.map(i=>i.s).join(" "));
  };
  const tkuItem=topItems.find(i=>/^:\s*YL\d+/i.test(i.s)&&i.y>=(topItems.find(t=>/^TKU$/i.test(t.s))?.y??-999)-4);
  const ylItem=topItems.find(i=>/Yakult Lady\s*:/i.test(i.s));
  const perItem=topItems.find(i=>/\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4}/.test(i.s));
  const areaItem=topItems.find(i=>/^:\s*[A-Z0-9]+\s*-\s*[A-Z0-9]+/.test(i.s)&&i.y<(topItems.find(t=>/^Area$/i.test(t.s))?.y??999)+4);

  if(catItem||hkItem){curEntry=null}
  if(catItem)cur.cat=normCat(catItem.s);
  if(hkItem){
   const m=hkItem.s.match(/Hari Kunjung\s*:\s*(.+)$/i);
   if(m)cur.block=normBlock(m[1],"");
  }
  if(!meta.tku)meta.tku=(tkuItem?tkuItem.s.replace(/^:\s*/,"").trim():"")||findPdfMeta(/^TKU$/i);
  if(!meta.nama){
   const ym=ylItem?ylItem.s.match(/Yakult Lady\s*:\s*(.+)$/i):null;
   const yv=(ym&&ym[1].trim())||findPdfMeta(/^Yakult\s*Lady\b/i);
   if(yv)assignYlMeta(meta,yv);
  }
  if(!meta.kode){const kv=findPdfMeta(/^Kode(?:\s*YL)?$/i);if(kv)meta.kode=kv.toUpperCase()}
  if(!meta.cabang){const cv=findPdfMeta(/^(?:Cabang|Branch)$/i);if(cv)meta.cabang=cv}
  if(!meta.staff){const sv=findPdfMeta(/^Staff?$/i);if(sv)meta.staff=sv}
  if(perItem&&!meta.periode)meta.periode=perItem.s.replace(/^:\s*/,"").trim();
  if(!meta.area)meta.area=(areaItem?areaItem.s.replace(/^:\s*/,"").trim():"")||findPdfMeta(/^Area$/i);

  const nr=(a,b)=>Math.abs(a.y-b.y)<22;
  const noHdr=items.find(i=>/^No\.?$/i.test(i.s)&&nr(i,itemHdr));
  const namaHdr=items.find(i=>/^Nama$/i.test(i.s)&&nr(i,itemHdr));
  const subHdr=items.find(i=>/^Sub Potensi$/i.test(i.s)&&nr(i,itemHdr));
  const addrHdr=items.find(i=>/^Alamat$/i.test(i.s)&&nr(i,itemHdr));
  const psnHdr=items.find(i=>/^PSN$/i.test(i.s)&&nr(i,itemHdr));
  const ketHdr=items.find(i=>/^Keterangan$/i.test(i.s)&&nr(i,itemHdr));
  const pHdrs=items.filter(i=>i.s==="P"&&nr(i,itemHdr)).sort((a,b)=>a.x-b.x);
  const sHdrs=items.filter(i=>i.s==="S"&&nr(i,itemHdr)).sort((a,b)=>a.x-b.x);
  const pkHdrs=items.filter(i=>i.s==="P.K"&&nr(i,itemHdr)).sort((a,b)=>a.x-b.x);
  const dateHdrs=items.filter(i=>/^\d{2}\/\d{2}\/\d{4}$/.test(i.s)&&nr(i,itemHdr)).sort((a,b)=>a.x-b.x);

  /* Label tanggal di header laporan tercetak urut teks (mis. 06/11, 13/11, 20/11, 30/10), padahal
     kolom datanya urut kronologis (30/10 di kolom pertama). Pasangkan tanggal terurut ke kolom urut-x. */
  const hdrDates=chronoDates(dateHdrs.map(d=>parseDateStr(d.s)));
  const dateCols=dateHdrs.length
   ?(pHdrs.length===dateHdrs.length&&sHdrs.length===dateHdrs.length&&pkHdrs.length===dateHdrs.length
     ?dateHdrs.map((dh,idx)=>({date:hdrDates[idx],pH:pHdrs[idx],sH:sHdrs[idx],pkH:pkHdrs[idx]}))
     :dateHdrs.map((dh,idx)=>{
       const prevMid=idx>0?(dateHdrs[idx-1].cx+dh.cx)/2:-1;
       const nextMid=idx+1<dateHdrs.length?(dh.cx+dateHdrs[idx+1].cx)/2:9999;
       const pH=pHdrs.find(h=>h.cx>prevMid&&h.cx<nextMid);
       const sH=sHdrs.find(h=>h.cx>prevMid&&h.cx<nextMid);
       const pkH=pkHdrs.find(h=>h.cx>prevMid&&h.cx<nextMid);
       return{date:hdrDates[idx],pH,sH,pkH};
      }))
   :[{date:cur.date,pH:pHdrs[0],sH:sHdrs[0],pkH:pkHdrs[0]}];
  if(dateCols[0]?.date)cur.date=dateCols[0].date;

  const colTop=Math.min(hdrY,...pHdrs.map(h=>h.y),...sHdrs.map(h=>h.y),...pkHdrs.map(h=>h.y))-4;
  const body=items.filter(i=>i.y<colTop&&!/^REPORT DAFTAR KUNJUNGAN$/i.test(i.s));

  const lines=[];
  body.sort((a,b)=>b.y-a.y||a.x-b.x).forEach(it=>{
   let ln=lines.find(l=>Math.abs(l.y-it.y)<4);
   if(!ln){ln={y:it.y,items:[]};lines.push(ln)}
   ln.items.push(it);
  });
  lines.forEach(l=>l.items.sort((a,b)=>a.x-b.x));

  const itemItems=body.filter(i=>/^(OM|OS|YO|YT)\d{0,2}$/i.test(i.s));
  const itemX=itemItems.length?Math.min(...itemItems.map(i=>i.x)):(itemHdr.x-15);
  const noMaxX=namaHdr?namaHdr.x:80;
  const noLines=lines.filter(l=>l.items[0]&&/^\d+$/.test(l.items[0].s)&&l.items[0].x<noMaxX);

  const xNamaMin=noLines.length?Math.min(...noLines.map(l=>l.items[1]?.x||999).filter(x=>x<999)):(noHdr?noHdr.x+noHdr.w+4:50);
  const pre3=noLines.map(l=>l.items.filter(i=>i.x<itemX-5&&i!==l.items[0])).filter(a=>a.length>=3);
  const xSubStart=pre3.length?Math.min(...pre3.map(a=>a[1].x))-4:(subHdr?subHdr.x-25:xNamaMin+80);
  const xAddrStart=pre3.length?Math.min(...pre3.map(a=>a[2].x))-4:(addrHdr?addrHdr.x-35:xSubStart+60);
  const psnL=psnHdr?(itemHdr.cx+psnHdr.cx)/2:itemX+35;
  const firstValX=pHdrs[0]?pHdrs[0].cx:(psnHdr?psnHdr.cx+30:psnL+40);
  const psnR=psnHdr?(psnHdr.cx+firstValX)/2:psnL+35;
  const lastPk=pkHdrs[pkHdrs.length-1];
  const ketL=ketHdr?(lastPk?Math.min((lastPk.cx+ketHdr.x)/2,lastPk.x+lastPk.w+7):ketHdr.x-20):9999;

  for(const ln of lines){
   const first=ln.items[0];
   const isNoRow=first&&/^\d+$/.test(first.s)&&first.x<noMaxX;
   if(isNoRow){
    const rawNama=ln.items.filter(i=>i!==first&&i.x>=xNamaMin-4&&i.x<xSubStart).map(i=>i.s).join(" ");
    const sub=ln.items.filter(i=>i.x>=xSubStart&&i.x<xAddrStart).map(i=>i.s).join(" ");
    const addr=ln.items.filter(i=>i.x>=xAddrStart&&i.x<itemX-6).map(i=>i.s).join(" ");
    const ket=ln.items.filter(i=>i.x>=ketL).map(i=>i.s).join(" ");
    curEntry={
     cat:cur.cat,
     block:cur.block,
     date:dateCols[0]?.date||cur.date,
     sub,
     rawName:rawNama,
     addr,
     tx:z(),
     psn:z(),
     st:"",
     m:ket,
     pb:false,
     pbType:"",
     perDate:dateCols.length>1?{}:null
    };
    if(dateCols.length<=1){
     entries.push(curEntry);
    }else{
     dateCols.forEach(dc=>{
      const subE={...curEntry,date:dc.date,tx:z(),st:""};
      curEntry.perDate[dc.date]=subE;
      entries.push(subE);
     });
    }
   }else if(curEntry){
    const extraNama=ln.items.filter(i=>i.x>=xNamaMin-4&&i.x<xSubStart&&!/^(OM|OS|YO|YT)\d{0,2}$/i.test(i.s)).map(i=>i.s).join(" ");
    const extraAddr=ln.items.filter(i=>i.x>=xAddrStart&&i.x<itemX-6&&!/^(OM|OS|YO|YT)\d{0,2}$/i.test(i.s)).map(i=>i.s).join(" ");
    const extraKet=ln.items.filter(i=>i.x>=ketL).map(i=>i.s).join(" ");
    if(extraNama){
     curEntry.rawName=(curEntry.rawName+" "+extraNama).trim();
     if(curEntry.perDate)Object.values(curEntry.perDate).forEach(se=>{se.rawName=curEntry.rawName});
    }
    if(extraAddr){
     curEntry.addr=(curEntry.addr+" "+extraAddr).trim();
     if(curEntry.perDate)Object.values(curEntry.perDate).forEach(se=>{se.addr=curEntry.addr});
    }
    if(extraKet){
     curEntry.m=(curEntry.m?curEntry.m+" ":"")+extraKet;
     if(curEntry.perDate)Object.values(curEntry.perDate).forEach(se=>{se.m=curEntry.m});
    }
   }

   const itCell=ln.items.find(i=>/^(OM|OS|YO|YT)\d{0,2}$/i.test(i.s));
   if(itCell&&curEntry){
    const pr=cleanProd(itCell.s);
    if(!pr)continue;
    const psnItem=ln.items.find(i=>i.cx>=psnL&&i.cx<psnR);
    if(psnItem&&/^\d+$/.test(psnItem.s))curEntry.psn[pr]+=+psnItem.s;

    const sesi=cur.block.split(" ")[1]||"Pagi";
    dateCols.forEach((dc,dci)=>{
     const target=curEntry.perDate?curEntry.perDate[dc.date]:curEntry;
     const bounds=[dc.pH,dc.sH,dc.pkH].filter(Boolean);
     if(!bounds.length)return;
     const prevLastX=dci>0?(dateCols[dci-1].pkH?.cx||dateCols[dci-1].sH?.cx||dateCols[dci-1].pH?.cx||psnR):psnR;
     const curFirstX=dc.pH?.cx||dc.sH?.cx||dc.pkH?.cx||ketL;
     const curLastX=dc.pkH?.cx||dc.sH?.cx||dc.pH?.cx||psnR;
     const nextFirstX=dci+1<dateCols.length?(dateCols[dci+1].pH?.cx||dateCols[dci+1].sH?.cx||dateCols[dci+1].pkH?.cx||ketL):ketL;
     const leftBound=dci===0?psnR:(prevLastX+curFirstX)/2;
     const rightBound=dci+1<dateCols.length?(curLastX+nextFirstX)/2:ketL;
     const tol=Math.max(22,(rightBound-leftBound)*0.32);
     const pickNear=h=>{
      if(!h)return"";
      const cands=ln.items.filter(i=>i.x>itCell.x&&i.x<ketL&&i.cx>leftBound&&i.cx<rightBound&&Math.abs(i.cx-h.cx)<tol);
      if(!cands.length)return"";
      cands.sort((a,b)=>Math.abs(a.cx-h.cx)-Math.abs(b.cx-h.cx));
      return cands[0].s;
     };
     const vP=pickNear(dc.pH),vS=pickNear(dc.sH),vPk=pickNear(dc.pkH);
     const cellPb=detectPb([vPk,vP,vS].filter(Boolean).join(" "));
     if(cellPb.pb){
      target.pb=true;
      if(cellPb.pbType==="refresh"||!target.pbType)target.pbType=cellPb.pbType;
     }
     const raw=sesi==="Sore"?(vS||vP||vPk):(vP||vS||vPk);
     const parsed=parseCellVal(raw);
     if(parsed.num>0)target.tx[pr]+=parsed.num;
     else if(parsed.st&&!target.st)target.st=parsed.st;
    });
   }
  }
 }

 return finalizeEntries(entries,meta);
}

 export async function parseRealExcelBuffer(buffer){
 const XLSX=await import("xlsx");
 const wb=XLSX.read(buffer,{type:"array"});
 const entries=[];
 const meta={tku:"",area:"",nama:"",kode:"",cabang:"",staff:"",periode:""};

 for(const sheetName of wb.SheetNames){
  const ws=wb.Sheets[sheetName];
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:"",raw:true});
  if(!rows||!rows.length)continue;

  // Format 1: Real BK export dari aplikasi ini ("Pelanggan" + "Kategori" header per blok)
  const appHdrIdx=rows.findIndex(r=>norm(r[0])==="pelanggan"&&norm(r[1])==="kategori");
  const isAppRealBk=appHdrIdx>=0;
  if(isAppRealBk){
   extractMetaFromExcelRows(rows,meta,appHdrIdx);
   let curBlk="";
   for(let r=0;r<rows.length;r++){
    const row=rows[r];
    const c0=String(row[0]||"").trim();
    const blkCand=normBlock(c0,"");
    if(blkCand&&!row[1]&&/^(senin|selasa|rabu|kamis|jumat|sabtu|minggu)\s+(pagi|sore)$/i.test(c0)){
     curBlk=blkCand;continue;
    }
    if(norm(row[0])==="pelanggan"&&norm(row[1])==="kategori"){
     const subRow=rows[r+1]||[];
     const dateCols=[];
     for(let c=2;c<row.length;c++){
      const d=parseDateStr(row[c]);
      if(d&&cleanProd(subRow[c])){dateCols.push({c,date:d})}
     }
     r++;
     while(r+1<rows.length){
      r++;
      const dr=rows[r];
      const nm=String(dr[0]||"").trim();
      if(!nm||norm(nm)==="total")break;
      const nextBlk=normBlock(nm,"");
      if(nextBlk&&!dr[1]&&/^(senin|selasa|rabu|kamis|jumat|sabtu|minggu)\s+(pagi|sore)$/i.test(nm)){r--;break}
      if(norm(dr[0])==="pelanggan"&&norm(dr[1])==="kategori"){r--;break}
      const cat=normCat(dr[1]||"Rumah");
      dateCols.forEach(dc=>{
       const tx=z();let st="",m="",pb=false,pbType="";
       for(let k=0;k<4;k++){
        const p=cleanProd(subRow[dc.c+k]);
        const v=dr[dc.c+k];
        if(p&&v!=null&&v!==""){
         const parsed=parseCellVal(v);
         if(parsed.num>0)tx[p]+=parsed.num;
         else if(parsed.st)st=parsed.st;
         if(typeof v==="string"){
          let rawTag="";
          if(v.includes("\n"))rawTag=v.split("\n").slice(1).join(" ").trim();
          else if(!parsed.num&&!parsed.st)rawTag=v.replace(/^[-X]\s*·?\s*/i,"").trim();
          else if(parsed.num)rawTag=v.replace(/^\s*\d+\s*[·\-]?\s*/,"").trim();
          if(rawTag){
           const dp=detectPb(rawTag);
           if(dp.pb){pb=true;if(dp.pbType==="refresh"||!pbType)pbType=dp.pbType}
           const tag=dp.pb?stripPbFromNote(rawTag):rawTag;
           if(tag)m=tag;
          }
         }
        }
       }
       entries.push({date:dc.date,block:curBlk||normBlock("",dc.date),cat,rawName:nm,sub:"",addr:"",tx,st,m,pb,pbType});
      });
     }
    }
   }
   continue;
  }

  // Format 2: Yakult Report Daftar Kunjungan format (kolom Item OM05/OS05/YO05/YT05)
  // Mendukung laporan 1 tanggal DAN laporan banyak tanggal (tiap tanggal = 3 kolom P / S / P.K)
  const itemHdrIdx=rows.findIndex(r=>r.some(c=>norm(c)==="nama")&&r.some(c=>norm(c)==="item"));
  if(itemHdrIdx>=0){
   extractMetaFromExcelRows(rows,meta,itemHdrIdx);
   let curCat="Rumah",curBlk="",curDate="",curEntries=[];
   let colMap={};
   for(let r=0;r<rows.length;r++){
    const rawRow=rows[r];
    const row=rawRow.map(x=>String(x==null?"":x).trim());
    const joined=row.filter(Boolean).join(" ");
    if(!joined)continue;
    const isDataLine=(colMap.item>=0&&!!cleanProd(row[colMap.item]))||(colMap.no>=0&&/^\d+$/.test(row[colMap.no]||""));
    /* potensi dibaca dari baris "POTENSI" atau header kategori di SETIAP blok (bukan hanya blok pertama) */
    if(/^potensi(?:\s*:|$)/i.test(row[0])){
     const cm0=row[0].match(/^potensi\s*:\s*(.+)$/i),pv=(cm0&&cm0[1].trim())||row.slice(1).find(Boolean);
     if(pv){curCat=normCat(pv);curEntries=[]}
    }else if(!isDataLine){
     const cmIdx=row.findIndex(x=>/^(RUMAH|PASAR|SEKOLAH|KANTOR|RUKO|TOKO|IB)$/i.test(x));
     if(cmIdx>=0){
      const cm=row[cmIdx];
      if(r<itemHdrIdx+5||!colMap.nama||joined===cm||cmIdx!==colMap.sub||/\b(?:tanggal|hari\s*kunjung|tku|area|yakult\s*lady|periode)\b/i.test(joined)){
       curCat=normCat(cm);curEntries=[];
      }
     }
    }
    const hk=joined.match(/Hari Kunjung\s*:?\s*([A-Za-z'']+\s*[-–]?\s*(?:Pagi|Sore))/i)||(/^(?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu)\s*[-–]?\s*(?:pagi|sore)$/i.test(joined)?[joined,joined]:null);
    if(hk){curBlk=normBlock(hk[1],"");curEntries=[]}
    if(row.some(c=>norm(c)==="nama")&&row.some(c=>norm(c)==="item")){
     const subRow=(rows[r+1]||[]).map(x=>String(x==null?"":x).trim());
     colMap={
      no:row.findIndex(c=>/^no\.?$/i.test(c)),
      nama:row.findIndex(c=>/^nama$/i.test(c)),
      sub:row.findIndex(c=>/sub\s*potensi/i.test(c)),
      addr:row.findIndex(c=>/^alamat$/i.test(c)),
      item:row.findIndex(c=>/^item$/i.test(c)),
      psn:row.findIndex(c=>/^psn$/i.test(c)),
      ket:row.findIndex(c=>/^keterangan$/i.test(c)),
      dates:[]
     };
     /* semua kolom tanggal di baris header (bukan hanya yang pertama); baca raw cell agar tanggal Excel serial/Date tidak rusak */
     const dateIdxs=[];
     rawRow.forEach((c,ci)=>{
      if(ci<=colMap.item)return;
      const d=parseDateStr(c);
      if(d)dateIdxs.push({ci,d});
     });
     dateIdxs.forEach(({ci,d},di)=>{
      const nextLim=di+1<dateIdxs.length?dateIdxs[di+1].ci:(colMap.ket>ci?colMap.ket:Math.min(subRow.length,ci+6));
      const fnd=re=>{for(let i=ci;i<nextLim;i++){if(re.test(subRow[i]||""))return i}return -1};
      const dc={date:d,p:fnd(/^p$/i),s:fnd(/^s$/i),pk:fnd(/^p\.?k$/i)};
      if(dc.p<0&&dc.s<0&&dc.pk<0)dc.p=ci;
      colMap.dates.push(dc);
     });
     if(colMap.dates.length){
      const cd=chronoDates(colMap.dates.map(x=>x.date));
      colMap.dates.forEach((x,i)=>{x.date=cd[i]});
      curDate=colMap.dates[0].date;
     }else{
      colMap.dates.push({
       date:curDate,
       p:row.findIndex(c=>/^p$/i.test(c)),
       s:row.findIndex(c=>/^s$/i.test(c)),
       pk:row.findIndex(c=>/^p\.?k$/i.test(c))
      });
     }
     curEntries=[];
     continue;
    }
    const isMetaOrTitle=!isDataLine&&(
     /^(?:report\s+daftar\s+kunjungan|informasi\s+pelanggan|(?:sub\s*)?total|grand\s*total)$/i.test(joined)||
     /^(?:tku|area|yakult\s*lady|nama\s*yl|periode|cabang|branch|staff|staf|kode(?:\s*yl)?|hari\s*kunjung|tanggal|potensi)\b(?:\s*:|$)/i.test(row[0]||"")||
     /\b(?:tku|area|yakult\s*lady|hari\s*kunjung|tanggal)\s*:/i.test(joined)||
     /^(RUMAH|PASAR|SEKOLAH|KANTOR|RUKO|TOKO|IB)$/i.test(joined)
    );
    if(isMetaOrTitle){curEntries=[];continue}
    const nmVal=colMap.nama>=0?row[colMap.nama]:"";
    const itVal=colMap.item>=0?cleanProd(row[colMap.item]):"";
    if(nmVal&&!/^(?:informasi|(?:sub\s*)?total|grand\s*total)\b/i.test(nmVal)){
     const ket=colMap.ket>=0?row[colMap.ket]:"";
     curEntries=(colMap.dates||[]).map(dc=>{
      const e={
       date:dc.date,
       block:curBlk||normBlock("",dc.date),
       cat:curCat,
       rawName:nmVal,
       sub:colMap.sub>=0?row[colMap.sub]:"",
       addr:colMap.addr>=0?row[colMap.addr]:"",
       tx:z(),psn:z(),st:"",
       m:ket,
       pb:false,pbType:""
      };
      entries.push(e);
      return e;
     });
    }else if(curEntries.length&&colMap.ket>=0&&row[colMap.ket]){
     curEntries.forEach(e=>{e.m=(e.m?e.m+" ":"")+row[colMap.ket]});
    }
    if(itVal&&curEntries.length){
     curEntries.forEach((e,k)=>{
      const dc=colMap.dates[k];
      if(!dc)return;
      const sesi=(e.block||"").split(" ")[1]||"Pagi";
      const vP=dc.p>=0?rows[r][dc.p]:"";
      const vS=dc.s>=0?rows[r][dc.s]:"";
      const vPk=dc.pk>=0?rows[r][dc.pk]:"";
      const cellPb=detectPb([vPk,vP,vS].filter(v=>v!=null&&v!=="").join(" "));
      if(cellPb.pb){
       e.pb=true;
       if(cellPb.pbType==="refresh"||!e.pbType)e.pbType=cellPb.pbType;
      }
      const raw=sesi==="Sore"?(vS||vP||vPk):(vP||vS||vPk);
      const parsed=parseCellVal(raw);
      if(parsed.num>0)e.tx[itVal]+=parsed.num;
      else if(parsed.st&&!e.st)e.st=parsed.st;
     });
    }
   }
   continue;
  }

  // Format 3: Flat tabular Excel/CSV (Nama, Potensi, Tanggal, Blok/Hari, OM, OS, YO, YT, Status, Alamat)
  const hdrIdx=rows.findIndex(r=>r.some(c=>/^(nama|pelanggan|nama\s*pelanggan)$/i.test(String(c||"").trim())));
  if(hdrIdx>=0){
   extractMetaFromExcelRows(rows,meta,hdrIdx);
   const hdr=rows[hdrIdx].map(c=>norm(c));
   const findCol=re=>hdr.findIndex(h=>re.test(h));
   const cTgl=findCol(/^(tanggal|tgl|date)$/);
   const cBlk=findCol(/^(blok|block|hari\s*kunjung)$/);
   const cHari=findCol(/^hari$/);
   const cSesi=findCol(/^sesi$/);
   const cNama=findCol(/^(nama|pelanggan|nama\s*pelanggan)$/);
   const cCat=findCol(/^(potensi|kategori|kat)$/);
   const cGrp=findCol(/^(instansi|grup|group|pasar\/sekolah)$/);
   const cSub=findCol(/^(sub\s*potensi|klasifikasi|sub)$/);
   const cAddr=findCol(/^(alamat|jalan|address)$/);
   const cOm=findCol(/^(om|om05)$/);
   const cOs=findCol(/^(os|os05)$/);
   const cYo=findCol(/^(yo|yo05)$/);
   const cYt=findCol(/^(yt|yt05)$/);
   const cSt=findCol(/^(status|tanda|st)$/);
   const cPb=findCol(/^(pb|plg\s*baru|jenis\s*pb|status\s*pb)$/);
   const cKet=findCol(/^(keterangan|catatan|ket)$/);

   for(let r=hdrIdx+1;r<rows.length;r++){
    const row=rows[r];
    const nm=String(row[cNama]||"").trim();
    if(!nm||norm(nm)==="total")continue;
    const date=cTgl>=0?parseDateStr(row[cTgl]):"";
    const rawBlk=cBlk>=0?row[cBlk]:((cHari>=0?row[cHari]:"")+" "+(cSesi>=0?row[cSesi]:""));
    const block=normBlock(rawBlk,date);
    const cat=cCat>=0?normCat(row[cCat]):"Rumah";
    const tx=z();let st="";
    const applyV=(p,ci)=>{
     if(ci<0)return;
     const parsed=parseCellVal(row[ci]);
     if(parsed.num>0)tx[p]+=parsed.num;
     else if(parsed.st&&!st)st=parsed.st;
    };
    applyV("OM",cOm);applyV("OS",cOs);applyV("YO",cYo);applyV("YT",cYt);
    if(cSt>=0){const ps=parseCellVal(row[cSt]);if(ps.st)st=ps.st}
    let pb=false,pbType="";
    if(cPb>=0){
     const pv=String(row[cPb]||"").trim();
     const dp=detectPb(pv);
     if(dp.pb){pb=true;pbType=dp.pbType}
     else if(/^(ya|yes|true|1|v|✓|✔)$/i.test(pv)){pb=true;pbType="baru"}
    }
    entries.push({
     date,block,cat,rawName:nm,
     grp:cGrp>=0?String(row[cGrp]||"").trim():"",
     sub:cSub>=0?String(row[cSub]||"").trim():"",
     addr:cAddr>=0?String(row[cAddr]||"").trim():"",
     tx,st,pb,pbType,
     m:cKet>=0?String(row[cKet]||"").trim():""
    });
   }
  }
 }

 return finalizeEntries(entries,meta);
}

/* ---- Impor LHP dari Report KP (.xlsx): baris "TOTAL PENJUALAN DI LHP" + 4 baris item, per tanggal ---- */
const BLN_ID=["januari","februari","maret","april","mei","juni","juli","agustus","september","oktober","november","desember"];
const BLS_ID=["jan","feb","mar","apr","mei","jun","jul","agu","sep","okt","nov","des"];
const parseKpColDate=(c,y,mo)=>{
 if(typeof c==="number"&&c>25000&&c<70000){
  const dt=new Date(Math.round((c-25569)*86400*1000));
  if(!isNaN(dt)&&dt.getUTCFullYear()===y&&dt.getUTCMonth()+1===mo)return dt.toISOString().slice(0,10);
 }
 const s=String(c==null?"":c).trim();
 const m=s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})(?:[-\s/]\d{2,4})?$/);
 if(m&&BLS_ID.indexOf(m[2].toLowerCase())+1===mo)return y+"-"+pad2(mo)+"-"+pad2(m[1]);
 const d=parseDateStr(c);
 if(d&&d.startsWith(y+"-"+pad2(mo)+"-"))return d;
 return"";
};
export function parseKpLhpRows(rows){
 let y=0,mo=0;
 for(const r of rows){for(const c of r){const m=String(c==null?"":c).toLowerCase().match(/(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\s+(\d{4})/);if(m){mo=BLN_ID.indexOf(m[1])+1;y=+m[2];break}}if(y)break}
 if(!y)return{ok:false,err:"Periode (bulan tahun) tidak ditemukan di file.",byDate:{}};
 const hi=rows.findIndex(r=>r.some(c=>!!parseKpColDate(c,y,mo)));
 const li=rows.findIndex(r=>r.some(c=>/total\s+penjualan\s+di\s+lhp/i.test(String(c==null?"":c))));
 if(hi<0||li<0)return{ok:false,err:"Baris tanggal atau 'TOTAL PENJUALAN DI LHP' tidak ditemukan. Pakai file Report KP.",byDate:{}};
 const cols=[];
 rows[hi].forEach((c,ci)=>{const d=parseKpColDate(c,y,mo);if(d)cols.push({ci,d})});
 const ORD=["OM","OS","YO","YT"],byDate={};
 const num=v=>{const n=+v;return isFinite(n)?n:0};
 cols.forEach(({ci,d})=>{
  const o={OM:0,OS:0,YO:0,YT:0};
  ORD.forEach((p,i)=>{const r=rows[li+1+i]||[];o[p]=Math.round(num(r[ci])+num(r[ci+1]))});
  if(sum(o)>0)byDate[d]=o;
 });
 return{ok:true,byDate,count:Object.keys(byDate).length,total:Object.values(byDate).reduce((a,o)=>a+sum(o),0)};
}
export async function parseKpLhpBuffer(buffer){
 const XLSX=await import("xlsx");
 const wb=XLSX.read(buffer,{type:"array"});
 const ws=wb.Sheets[wb.SheetNames[0]];
 return parseKpLhpRows(XLSX.utils.sheet_to_json(ws,{header:1,defval:"",raw:true}));
}
