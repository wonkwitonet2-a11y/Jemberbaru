// Inti "Simpan ke Realisasi BK": dipisah dari App.jsx supaya bisa diuji di Node dan dipakai ulang.
// Logika dipindah apa adanya dari applyRealImp (tidak diubah).
const GRPC={Pasar:{n:"pasar"},Sekolah:{n:"sekolah"},Kantor:{n:"kantor"},Ruko:{n:"ruko"}};
const P=["OM","OS","YO","YT"];
const sum=o=>P.reduce((a,p)=>a+(+o[p]||0),0);
const iso=d=>new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const addDays=(s,n)=>{const d=new Date(s+"T00:00:00");d.setDate(d.getDate()+n);return iso(d)};
const newDay=()=>({sv:{},session:{on:false,start:null,end:null},tx:{},ib:[],track:[],det:{}});
const dayOf=(n,d)=>(n.days[d]=n.days[d]||newDay());
const slotData=(D,se)=>{const tx={},jm={};Object.entries(D.tx).forEach(([k,t])=>{const[s,id]=k.split("|");if(s===se&&(sum(t)>0||t.st||t.m))tx[id]=t});Object.entries(D.jm||{}).forEach(([k,v])=>{const[s,c]=k.split("|");if(s===se&&v&&(v.a||v.b))jm[c]={a:v.a||"",b:v.b||""}});return{tx,ib:D.ib.filter(b=>b.sesi===se),...(Object.keys(jm).length?{jm}:{})}};
const impNorm=s=>String(s||"").trim().toLowerCase().replace(/\s+/g," ");
const impStreetScore=(a,b)=>{const ta=new Set(impNorm(a).replace(/[^a-z0-9\s]/g," ").split(/\s+/).filter(w=>w.length>=3));const tb=impNorm(b).replace(/[^a-z0-9\s]/g," ").split(/\s+/).filter(w=>w.length>=3);if(!ta.size||!tb.length)return 0;return tb.filter(w=>ta.has(w)).length};
const findImpCust=(list,r,effBlock,usedSet)=>{
if(r.cat==="IB")return null;
const nk=impNorm(r.name),gk=impNorm(r.grp),hasG=!!GRPC[r.cat];
const avail=list.filter(c=>!c.inst&&(!usedSet||!usedSet.has(c.id))&&c.block===effBlock&&impNorm(c.name)===nk);
if(!avail.length)return null;
const tier1=avail.filter(c=>c.cats.includes(r.cat)&&(!hasG||impNorm(c.grp)===gk));
const pool=tier1.length?tier1:avail.filter(c=>!r.grp||impNorm(c.grp)===gk);
if(!pool.length)return null;
const rAddr=[r.street,r.rt,r.rw,r.addr].filter(Boolean).join(" ");
return [...pool].sort((a,b)=>(impStreetScore(b.street+" "+b.rt+" "+b.rw,rAddr)-impStreetScore(a.street+" "+a.rt+" "+a.rw,rAddr))||((b.active?1:0)-(a.active?1:0)))[0];
};
export {impNorm,impStreetScore,findImpCust};
export function applyRealRows(n,{parsed,mode,addCust,fbD,fbB}){
  let addedCust=0,addedInst=0,savedTx=0,savedIb=0,totBot=0,pbCount=0;
  const sessSet=new Set();
  const touched=[];
   const base={street:"",desa:"",kecamatan:"",kota:"",rt:"",rw:"",no:"",lat:null,lng:null,active:true,offDate:null,pbDate:null,pbType:null};
   const uid=()=>"c"+Date.now()+"_"+Math.random().toString(36).slice(2,8);
   const bySess=new Map();
   parsed.rows.forEach(r=>{
    const d=r.date||fbD;
    const b=r.block||fbB;
    const se=(b.split(" ")[1]||"Pagi");
    const k=d+"|"+se;
    if(!bySess.has(k))bySess.set(k,{d,se,b,rows:[]});
    bySess.get(k).rows.push({...r,effDate:d,effBlock:b,effSesi:se});
   });
   bySess.forEach(({d,se,b,rows:sRows})=>{
    const day=dayOf(n,d);
    if(mode==="overwrite"){
     /* timpa SEMUA data di tanggal & sesi yang ada di file (termasuk potensi yang sekarang 0 / kosong) */
     Object.keys(day.tx).forEach(k=>{if(k.startsWith(se+"|"))delete day.tx[k]});
     day.ib=day.ib.filter(x=>x.sesi!==se);
     if(day.jm)Object.keys(day.jm).forEach(k=>{if(k.startsWith(se+"|"))delete day.jm[k]});
     n.customers.forEach(c=>{if(c.pbDate===d&&(c.block===b||(c.block||"").split(" ")[1]===se)){c.pbDate=null;c.pbType=null}});
    }else if(day.sv&&day.sv[se]&&day.sv[se].data){
     const sd0=day.sv[se].data;
     Object.entries(sd0.tx||{}).forEach(([cid,t0])=>{if(!day.tx[se+"|"+cid])day.tx[se+"|"+cid]={...t0}});
     if(!day.ib.some(x=>x.sesi===se)&&(sd0.ib||[]).length)(sd0.ib||[]).forEach(x=>day.ib.push({...x}));
    }
    touched.push({d,se,b});
   });
   const usedInSess=new Map();
   let ibSeq=0;
   const ibDone=new Set();
   parsed.rows.forEach(r=>{
    const d=r.date||fbD,effBlock=r.block||fbB,se=effBlock.split(" ")[1]||"Pagi",sk0=d+"|"+se;
    sessSet.add(d+"|"+effBlock);
    const day=dayOf(n,d);
    if(r.cat==="IB"){
     const ibTot=sum(r.tx);
     if(ibTot>0){
      ibSeq++;
      const ibSrc=r.ibSrc||"Keramaian",ibVals={OM:r.tx.OM||0,OS:r.tx.OS||0,YO:r.tx.YO||0,YT:r.tx.YT||0};
      /* mode gabung: IB lama dengan sumber sama di sesi itu diperbarui, bukan ditambah dobel */
      const ibOld=mode==="merge"?day.ib.find(x=>x.sesi===se&&x.src===ibSrc&&!ibDone.has(x.id)):null;
      if(ibOld){Object.assign(ibOld,ibVals,{block:effBlock});ibDone.add(ibOld.id)}
      else{const nid=Date.now()+ibSeq;day.ib.push({id:nid,sesi:se,block:effBlock,src:ibSrc,...ibVals});ibDone.add(nid)}
      savedIb++;totBot+=ibTot;
     }
     return;
    }
    if(!usedInSess.has(sk0))usedInSess.set(sk0,new Set());
    const usedSet=usedInSess.get(sk0);
    let cu=findImpCust(n.customers,r,effBlock,usedSet);
    if(!cu&&addCust){
     if(GRPC[r.cat]&&r.grp){
      const hasInst=n.customers.some(x=>x.inst&&x.cats[0]===r.cat&&x.block===effBlock&&impNorm(x.grp)===impNorm(r.grp));
      if(!hasInst){
       n.customers.push({...base,id:uid(),name:r.grp,cats:[r.cat],block:effBlock,street:r.street||"",kecamatan:r.kecamatan||"",rt:r.rt||"",rw:r.rw||"",grp:r.grp,klas:r.klas||"",jabatan:"",inst:true});
       addedInst++;
      }
     }
     cu={...base,id:uid(),name:r.name||r.rawName.toUpperCase(),cats:[r.cat],block:effBlock,street:r.street||"",kecamatan:r.kecamatan||"",rt:r.rt||"",rw:r.rw||"",...(r.grp?{grp:r.grp}:{}),...(r.klas?{klas:r.klas}:{}),...(r.jabatan?{jabatan:r.jabatan}:{})};
     n.customers.push(cu);
     addedCust++;
    }
    if(!cu)return;
    usedSet.add(cu.id);
    const rTot=sum(r.tx);
    const isPb=!!(r.pb&&rTot>0);
    const pbType=isPb?(r.pbType||"baru"):"baru";
    if(rTot>0||r.st||r.m){
     day.tx[se+"|"+cu.id]={YO:r.tx.YO||0,OM:r.tx.OM||0,OS:r.tx.OS||0,YT:r.tx.YT||0,st:rTot>0?"":(r.st||""),m:r.m||"",pb:isPb,...(isPb?{pbType}:{})};
     if(isPb){
      pbCount++;
      if(!cu.pbDate||d>=addDays(cu.pbDate,7)){cu.pbDate=d;cu.pbType=pbType}
      else if(d<cu.pbDate){cu.pbDate=d;cu.pbType=pbType}
      else if(pbType==="refresh"){cu.pbType="refresh"}
     }
     savedTx++;totBot+=rTot;
    }
   });
   /* Jam in/out dari rekap YLM2 -> kolom Jam per potensi di BK (bukan penjualan) */
   let savedJam=0;
   const jamSess=new Map();
   (parsed.jam||[]).forEach(j=>{
    if(j.cat==="IB"||j.cat==="Toko")return;
    const d=j.date||fbD,b=j.block||fbB,se=(b.split(" ")[1]||"Pagi");
    const day=dayOf(n,d);
    day.jm=day.jm||{};
    const kk=se+"|"+j.cat;
    day.jm[kk]={a:j.a||(day.jm[kk]&&day.jm[kk].a)||"",b:j.b||(day.jm[kk]&&day.jm[kk].b)||""};
    savedJam++;
    jamSess.set(d+"|"+se,{d,se});
   });
   jamSess.forEach(({d,se},k)=>{if(!bySess.has(k))bySess.set(k,{d,se})});
   bySess.forEach(({d,se})=>{
    const day=dayOf(n,d);
    day.sv=day.sv||{};
    day.sv[se]={at:Date.now(),data:JSON.parse(JSON.stringify(slotData(day,se)))};
   });
  return{addedCust,addedInst,savedTx,savedIb,savedJam,totBot,pbCount,sessSet,touched};
}
