// ylmPaste.js — Baca teks hasil salin halaman Realisasi YL (ylm2.yakult.co.id) lalu ubah jadi baris impor BK.
// Keluarannya sama bentuknya dengan hasil parseRealPdfBuffer/parseRealExcelBuffer, jadi lanjut lewat
// planImport + applyRealRows yang sudah ada (tidak ada logika simpan baru).
import {finalizeEntries} from "./importRealBk";

const BLN=["januari","februari","maret","april","mei","juni","juli","agustus","september","oktober","november","desember"];
const HARI_OK=["senin","selasa","rabu","kamis","jumat","sabtu","minggu"];
const pad2=n=>String(n).padStart(2,"0");
const ORD=["OM","OS","YO","YT"]; // urutan di Yakult: OM05, OS05, YO05, YT05

const parseTx=s=>{
 const m=String(s||"").trim().match(/^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)$/);
 if(!m)return null;
 const o={};ORD.forEach((p,i)=>{o[p]=+m[i+1]});return o;
};
const sumTx=o=>ORD.reduce((a,p)=>a+(+o[p]||0),0);

/* "Senin Pagi 23 November 2026" atau "Senin Sore 30 Nov" (tanpa tahun) -> {block:"Senin Pagi", date:"2026-11-23"} */
const BLN_ABBR=["jan","feb","mar","apr","mei","jun","jul","agu","sep","okt","nov","des"];
const monthIdx=w=>{
 const t=String(w||"").toLowerCase();
 let i=BLN.indexOf(t);if(i>=0)return i;
 if(t==="agt"||t==="agust")return 7;
 if(t==="juni"||t==="juli")return t==="juni"?5:6;
 return BLN_ABBR.indexOf(t.slice(0,3))>=0&&t.length<=4?BLN_ABBR.indexOf(t.slice(0,3)):-1;
};
// Tahun tidak tertulis di tab YLM: pakai tahun berjalan; bulan yang jauh di depan bulan sekarang dianggap tahun lalu
const guessYear=mi=>{
 const now=new Date(),y=now.getFullYear(),cm=now.getMonth();
 if(mi-cm>6)return y-1;
 if(cm-mi>6)return y+1;
 return y;
};
const parseSesi=line=>{
 const s=String(line||"").replace(/^sesi\s*:?\s*/i,"").trim();
 const hm=s.match(/\b(senin|selasa|rabu|kamis|jum'?at|sabtu|minggu)\b\s+(pagi|sore)/i);
 const dm=s.match(/(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?/);
 if(!hm)return null;
 const h=hm[1].toLowerCase().replace("'","");
 const block=h.charAt(0).toUpperCase()+h.slice(1)+" "+(hm[2].toLowerCase()==="pagi"?"Pagi":"Sore");
 let date="";
 if(dm){
  const mi=monthIdx(dm[2]);
  if(mi>=0){const yr=dm[3]?+dm[3]:guessYear(mi);date=yr+"-"+pad2(mi+1)+"-"+pad2(dm[1])}
 }
 return{block,date};
};

const catOf=s=>{
 const t=String(s||"").trim().toLowerCase();
 if(t.startsWith("rumah"))return"Rumah";
 if(t.startsWith("pasar"))return"Pasar";
 if(t.startsWith("sekolah"))return"Sekolah";
 if(t.startsWith("kantor"))return"Kantor";
 if(t.startsWith("ruko"))return"Ruko";
 if(t.startsWith("toko"))return"Toko";
 return"";
};
// Untuk baris rekap: "IB" juga dikenali (catOf biasa tidak mengenal IB)
const recCatOf=s=>/^ib\b/i.test(String(s||"").trim())?"IB":catOf(s);
const GRP=new Set(["Pasar","Sekolah","Kantor","Ruko"]);

/* Status kunjungan dari kolom "Visit" yang ikut tersalin:
   NM = tidak ketemu orang -> "-" ; BUY dengan 0 botol = ada orang tapi tidak beli -> "X" ; selain itu "N" */
const stOf=raw=>{
 const t=String(raw||"").trim().split(/\s+/)[0].toUpperCase();
 if(t==="NM")return"-";
 if(t==="BUY")return"X";
 return"N";
};

export function parseYlmPaste(text){
 let lines=String(text||"").replace(/\r/g,"").split("\n");
 // Salinan langsung dari halaman/aplikasi: kolom dipisah tab, judul bagian tanpa "##", dan tanpa baris "Sesi:".
 // Diubah dulu ke bentuk yang sama dengan hasil bookmark.
 const HDR=/^(rumah|toko|pasar|ib\b|phl|pelanggan baru|rekap)/i;
 const SES=/\b(senin|selasa|rabu|kamis|jum'?at|sabtu|minggu)\b\s+(pagi|sore)/i;
 const hasSesi=lines.some(l=>/^\s*sesi\s*:/i.test(l));
 let autoSesi="";
 lines=lines.map(l=>{
  let t=l.replace(/\t+/g," | ").replace(/\s*\|\s*(\|\s*)+/g," | ").trim();
  if(!t)return"";
  if(!hasSesi&&!autoSesi&&SES.test(t)&&t.length<80&&t.indexOf("|")<0){autoSesi=t;return""}
  if(!/^#/.test(t)&&t.indexOf("|")<0&&t.length<40&&HDR.test(t))return"## "+t;
  return t;
 });
 if(autoSesi)lines.unshift("Sesi: "+autoSesi);
 const meta={};
 const entries=[];
 const notes=[];
 let ctx={block:"",date:""};
 let section="",top="";
 const sums=[]; // rekap per potensi (jam in/out + total) dari tabel rekap
 const sessCtx=[];
 const flushCtx=()=>{};
 const bucket=()=>({block:ctx.block,date:ctx.date});
 let pbSkipped=0;
 const routed={pb:0,toko:0,ib:0,phl:0};

 for(const raw of lines){
  const line=raw.trim();
  if(!line)continue;
  let m;
  if(/^sesi\s*:/i.test(line)){const s=parseSesi(line);if(s)ctx={...s};continue}
  if((m=line.match(/^TKU\s*:\s*(.+)$/i))){meta.tku=m[1].trim();continue}
  if((m=line.match(/^Area\s*:\s*(.+)$/i))){meta.area=m[1].trim();continue}
  if((m=line.match(/^Yakult Lady\s*:\s*(.+)$/i))){meta.nama=m[1].trim().toUpperCase();continue}
  if(line.startsWith("##")){
   const h=line.replace(/^#+\s*/,"").trim().toLowerCase();
   // Bagian induk: PHL / Pelanggan Baru / Pelanggan Baru Refresh. Sub-judul di dalamnya
   // ("Rumah, Toko, IB" dan "Pasar, Sekolah, Kantor, Ruko") TIDAK boleh mengganti bagian induk.
   if(h.startsWith("phl")){top="phl";section="phl"}
   else if(h.startsWith("pelanggan baru refresh")){top="pbr";section="pbr"}
   else if(h.startsWith("pelanggan baru")){top="pb";section="pb"}
   else if(h.startsWith("rekap")){top="";section="rekap"}
   else if(top&&h.indexOf(",")>=0){section=top}
   else{
    top="";
    section=h.startsWith("rumah")?"rumah"
     :h.startsWith("pasar")?"inst"
     :h.startsWith("toko")?"toko"
     :h.startsWith("ib")?"ib"
     :"";
   }
   continue;
  }
  if(/^click the plus button|^there'?s no data|^no data/i.test(line))continue;

  const parts=line.split("|").map(x=>x.trim());

  // Rekap per potensi: "05:10 | 08:05 | PASAR |  | 10,10,80,5 |" atau "Jam In | Jam Out | TOKO | 4 | 0,0,100,0 |"
  if(parts.length>=4&&(/^\d{1,2}:\d{2}$/.test(parts[0])||/^jam in$/i.test(parts[0]))&&recCatOf(parts[2])){
   // Kolom kosong (mis. Plg/Lapak) bisa tergabung saat teks dirapikan, jadi angka dicari di kolom mana pun.
   // Angka rekap tidak dipakai sebagai penjualan; yang dipakai hanya jam in/out.
   const tx=parts.slice(3).map(parseTx).find(Boolean)||{OM:0,OS:0,YO:0,YT:0};
   sums.push({cat:recCatOf(parts[2]),jin:parts[0],jout:parts[1],plg:parts[3],tx,...bucket()});
   continue;
  }

  const tx=parts.length>=3?parseTx(parts[2]):null;

  if(section==="rumah"||section==="toko"){
   if(tx&&parts.length>=4){
    const tot=sumTx(tx);
    entries.push({...bucket(),cat:section==="rumah"?"Rumah":"Toko",rawName:parts[0],addr:parts[1],tx,st:tot>0?"":stOf(parts[3]),m:"",sub:""});
   }
   continue;
  }
  // PHL (Pelanggan Hari Lain): masuk menurut kolom POTENSI -> rumah=Rumah, kantor=Kantor, toko=Toko, ib=IB bawah, dst.
  if(section==="phl"){
   const ti=parts.findIndex(x=>parseTx(x));
   if(ti>=0&&parts[0]){
    const tx2=parseTx(parts[ti]);
    if(sumTx(tx2)===0)continue;
    const potRaw=parts.slice(2).map(x=>x.trim().toLowerCase()).find(x=>/^(rumah|toko|ib|pasar|sekolah|kantor|ruko)$/.test(x))||"rumah";
    const base={...bucket(),rawName:parts[0],addr:parts[1]||"",tx:tx2,st:"",m:"",sub:""};
    if(potRaw==="ib"){entries.push({...base,cat:"IB"});routed.ib++}
    else{entries.push({...base,cat:catOf(potRaw)||"Rumah"});routed.phl++}
   }
   continue;
  }
  // IB di bawah Toko -> masuk IB bawah di BK (sumber Jalan/Keramaian ditentukan dari nama)
  if(section==="ib"){
   const ti=parts.findIndex(x=>parseTx(x));
   if(ti>=0){
    const tx2=parseTx(parts[ti]);
    if(sumTx(tx2)>0&&parts[0])entries.push({...bucket(),cat:"IB",rawName:parts[0],addr:"",tx:tx2,st:"",m:"",sub:""});
   }
   continue;
  }
  // Pelanggan Baru / Pelanggan Baru Refresh: tujuan ditentukan kolom POTENSI di sampingnya
  //   RUMAH -> PB | TOKO -> Toko | IB -> IB bawah | Pasar/Sekolah/Kantor/Ruko -> potensi itu (PB)
  if(section==="pb"||section==="pbr"){
   const ti=parts.findIndex(x=>parseTx(x));
   if(ti>=0&&parts[0]){
    const tx2=parseTx(parts[ti]);
    const tot=sumTx(tx2);
    if(tot===0){pbSkipped++;continue}
    const potRaw=parts.slice(2).map(x=>x.trim().toLowerCase()).find(x=>/^(rumah|toko|ib|pasar|sekolah|kantor|ruko)$/.test(x))||"rumah";
    const base={...bucket(),rawName:parts[0],addr:parts[1]||"",tx:tx2,st:"",m:"",sub:""};
    if(potRaw==="ib"){entries.push({...base,cat:"IB"});routed.ib++}
    else if(potRaw==="toko"){entries.push({...base,cat:"Toko"});routed.toko++}
    else{entries.push({...base,cat:catOf(potRaw)||"Rumah",pb:true,pbType:section==="pbr"?"refresh":"baru"});routed.pb++}
   }
   continue;
  }
  if(section==="inst"){
   // NAMA | ALAMAT | PASAR | LAPAK | (tanpa angka penjualan)
   // Versi baru bookmark menambah kolom angka di ujung baris (jumlah dari popup Office Detail): ... | SEKOLAH | SLB | 20,0,45,0
   const cat=catOf(parts[2]);
   if(cat&&parts.length>=3){
    const txI=parts.slice(3).map(parseTx).find(Boolean)||{OM:0,OS:0,YO:0,YT:0};
    entries.push({...bucket(),cat,rawName:parts[0],grp:parts[0],addr:parts[1],tx:txI,st:"",m:"",sub:(parts[3]&&!parseTx(parts[3]))?parts[3]:"",_inst:true});
   }
   continue;
  }
 }

 // Rekap TIDAK dihitung sebagai penjualan (isinya hanya total). Dari rekap hanya JAM yang dipakai:
 // jam in/out per potensi per sesi -> disimpan ke kolom Jam di BK.
 const jam=[];
 const isHm=x=>/^\d{1,2}:\d{2}$/.test(String(x||"").trim());
 const hm2=x=>{const m=String(x).trim().match(/^(\d{1,2}):(\d{2})$/);return m?pad2(+m[1])+":"+m[2]:""};
 sums.forEach(s=>{
  if(s.cat==="IB"||s.cat==="Toko")return; // IB dan Toko tidak punya kolom jam di BK
  const a=isHm(s.jin)?hm2(s.jin):"",b=isHm(s.jout)?hm2(s.jout):"";
  if(!a&&!b)return;
  const old=jam.find(j=>j.cat===s.cat&&j.block===s.block&&j.date===s.date);
  if(old){if(a&&(!old.a||a<old.a))old.a=a;if(b&&(!old.b||b>old.b))old.b=b}
  else jam.push({cat:s.cat,block:s.block,date:s.date,a,b});
 });
 const allocated=[]; // dipertahankan kosong agar tampilan lama tetap jalan
 // Tempat Pasar/Sekolah/Kantor/Ruko tanpa penjualan tidak perlu dibuat sebagai pelanggan.
 const kept=entries.filter(e=>!(e._inst&&sumTx(e.tx)===0));
 const dropInst=entries.length-kept.length;

 // Cek silang: total rekap Rumah/Toko/IB/Pasar/Sekolah/Kantor/Ruko harus sama dengan jumlah baris (Rumah sudah termasuk Pelanggan Baru).
 const check=[];
 ["Rumah","Toko","IB","Pasar","Sekolah","Kantor","Ruko"].forEach(c=>{
  const s=sums.filter(x=>x.cat===c);
  if(!s.length)return;
  const rec=s.reduce((a,x)=>a+sumTx(x.tx),0);
  const rows=kept.filter(e=>e.cat===c).reduce((a,e)=>a+sumTx(e.tx),0);
  if(rec!==rows)check.push(c+": rekap "+rec+" btl, baris terbaca "+rows+" btl");
 });

 if(routed.phl)notes.push("PHL dibaca menurut Potensi: "+routed.phl+" baris (selain IB).");
 if(routed.toko||routed.ib)notes.push("Pelanggan Baru dipilah menurut Potensi: "+routed.pb+" ke PB, "+routed.toko+" ke Toko, "+routed.ib+" ke IB bawah.");
 const res=finalizeEntries(kept.map(({_inst,...e})=>e),meta);
 res.jam=jam;
 res.ylm={sums,jam,allocated,dropInst,pbSkipped,notes,check,ctx};
 return res;
}
