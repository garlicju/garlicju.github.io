/* Browser-side preview rasterization and ZIP/PDF export. */
(() => {
 const PDFJS='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
 const PDFLIB='https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.esm.min.js';
 let pdfModule,libModule;
 const isIPad=()=>/iPad/i.test(navigator.userAgent)||(/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);
 async function pdfjs(){
  if(!pdfModule)pdfModule=import(PDFJS+'legacy/build/pdf.min.mjs').then(m=>{m.GlobalWorkerOptions.workerSrc=PDFJS+'legacy/build/pdf.worker.min.mjs';return m;}).catch(e=>{pdfModule=null;throw new Error('PDF 이미지 변환 기능을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');});
  return pdfModule;
 }
 async function pdflib(){if(!libModule)libModule=import(PDFLIB).catch(e=>{libModule=null;throw new Error('PDF 저장 기능을 불러오지 못했습니다.');});return libModule;}
 const canvasBlob=(c,mime='image/jpeg',quality=.94)=>new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(new Error('이미지를 변환하지 못했습니다.')),mime,quality));
 async function decoded(blob){
  const url=URL.createObjectURL(blob);const img=new Image();img.decoding='sync';img.src=url;
  try{if(img.decode)await img.decode();else await new Promise((resolve,reject)=>{if(img.complete&&img.naturalWidth)resolve();else {img.onload=resolve;img.onerror=reject;}});return {img,url};}
  catch(e){URL.revokeObjectURL(url);throw new Error('이미지 형식을 읽지 못했습니다.');}
 }
 async function rasterPDF(blob,progress=()=>{}){
  const mod=await pdfjs(),loading=mod.getDocument({data:new Uint8Array(await blob.arrayBuffer()),cMapUrl:PDFJS+'cmaps/',cMapPacked:true,standardFontDataUrl:PDFJS+'standard_fonts/',isEvalSupported:false,useSystemFonts:true});
  const pages=[];
  try{
   const doc=await loading.promise;if(doc.numPages>100)throw new Error('한 번에 100쪽 이하의 PDF를 올려 주세요.');
   // A shared pixel budget reduces iPad memory pressure while retaining page aspect ratios.
   let remaining=36000000;
   for(let i=1;i<=doc.numPages;i++){
    progress(i,doc.numPages);const page=await doc.getPage(i),base=page.getViewport({scale:1}),budget=Math.max(100000,Math.floor(remaining/(doc.numPages-i+1)));
    const scale=Math.min(2.2,1600/base.width,2200/base.height,Math.sqrt(budget/(base.width*base.height)));
    const viewport=page.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
    await page.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport,background:'#ffffff'}).promise;
    const image=await decoded(await canvasBlob(canvas,'image/png'));pages.push({...image,width:canvas.width,height:canvas.height,pointWidth:base.width,pointHeight:base.height,strokes:[]});
    remaining-=canvas.width*canvas.height;canvas.width=canvas.height=1;page.cleanup();
   }
   return {kind:'pdf',blob,pages,dispose(){pages.forEach(p=>URL.revokeObjectURL(p.url));}};
  }catch(e){pages.forEach(p=>URL.revokeObjectURL(p.url));throw e;}
  finally{await loading.destroy().catch(()=>{});}
 }
 async function rasterText(blob,progress=()=>{}){
  if(blob.size>2*1024*1024)throw new Error('텍스트 미리보기는 2MB 이하만 지원합니다.');
  const text=await blob.text(),pages=[],lines=[],measure=document.createElement('canvas').getContext('2d');
  measure.font='24px "Malgun Gothic", sans-serif';
  for(const line of text.replace(/\r\n/g,'\n').split('\n')){
   let part='';for(const ch of line){if(part&&measure.measureText(part+ch).width>980){lines.push(part);part='';}part+=ch;}lines.push(part);
   if(lines.length>3000)throw new Error('텍스트가 너무 깁니다. PDF로 나누어 올려 주세요.');
  }
  for(let i=0;i<Math.max(lines.length,1);i+=36){
   progress(Math.floor(i/36)+1,Math.max(1,Math.ceil(lines.length/36)));const canvas=document.createElement('canvas');canvas.width=1100;canvas.height=1500;
   const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,1100,1500);ctx.font=measure.font;ctx.fillStyle='#172739';
   lines.slice(i,i+36).forEach((line,j)=>ctx.fillText(line,60,70+j*38));
   const image=await decoded(await canvasBlob(canvas,'image/png'));pages.push({...image,width:1100,height:1500,pointWidth:595,pointHeight:811,strokes:[]});canvas.width=canvas.height=1;
  }
  return {kind:'text',blob,pages,dispose(){pages.forEach(p=>URL.revokeObjectURL(p.url));}};
 }
 async function prepare(node,blob,progress=()=>{}){
  const ext=node.name.split('.').pop().toLowerCase(),mime=blob.type||node.mime||'';
  if(mime==='application/pdf'||ext==='pdf')return rasterPDF(blob,progress);
  if(/^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(mime)||['png','jpg','jpeg','gif','webp','bmp','avif'].includes(ext)){
   const data=await decoded(blob),{img}=data;return {kind:'image',blob,pages:[{...data,width:img.naturalWidth,height:img.naturalHeight,strokes:[]}],dispose(){URL.revokeObjectURL(data.url);}};
  }
  if(mime.startsWith('text/')||['txt','md','csv','json','log'].includes(ext))return rasterText(blob,progress);
  throw new Error('이 형식은 브라우저에서 이미지로 변환할 수 없습니다. 선생님께 PDF 또는 이미지로 올려 달라고 요청해 주세요.');
 }
 const NS='http://www.w3.org/2000/svg';
 function mount(prepared,container,editable=false){
  const pages=document.createElement('div');pages.className='raster-pages';
  const undo=[];let ink=false;
  for(const [index,p] of prepared.pages.entries()){
   const box=document.createElement('div');box.className='raster-page';box.style.aspectRatio=p.width+' / '+p.height;p.img.alt='페이지 '+(index+1);box.append(p.img);
   if(editable){
    const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 '+p.width+' '+p.height);svg.classList.add('ink-layer');svg.setAttribute('aria-label','필기 영역 '+(index+1));box.append(svg);
    let stroke=null,element=null,pointer=null;
    const pos=e=>{const r=svg.getBoundingClientRect();return [Math.max(0,Math.min(p.width,(e.clientX-r.left)/r.width*p.width)),Math.max(0,Math.min(p.height,(e.clientY-r.top)/r.height*p.height))];};
    const draw=()=>element.setAttribute('d',stroke.points.map(([x,y],i)=>(i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)).join(' '));
    svg.addEventListener('pointerdown',e=>{
     if(!ink||pointer!==null||(e.pointerType==='mouse'&&e.button!==0))return;e.preventDefault();pointer=e.pointerId;svg.setPointerCapture(pointer);
     const point=pos(e);stroke={points:[point,[point[0]+.01,point[1]+.01]],width:Math.max(2,p.width*.0024),color:'#1e4e9b'};element=document.createElementNS(NS,'path');
     element.setAttribute('fill','none');element.setAttribute('stroke',stroke.color);element.setAttribute('stroke-width',stroke.width);element.setAttribute('stroke-linecap','round');element.setAttribute('stroke-linejoin','round');svg.append(element);draw();
    });
    svg.addEventListener('pointermove',e=>{if(e.pointerId!==pointer||!stroke)return;e.preventDefault();for(const ev of e.getCoalescedEvents?.()||[e])stroke.points.push(pos(ev));draw();});
    const end=e=>{if(e.pointerId!==pointer||!stroke)return;p.strokes.push(stroke);undo.push({p,stroke,element});stroke=null;element=null;pointer=null;};
    svg.addEventListener('pointerup',end);svg.addEventListener('pointercancel',end);svg.addEventListener('lostpointercapture',end);
   }
   pages.append(box);
  }
  container.replaceChildren(pages);
  return {setPen(on){ink=!!on;pages.classList.toggle('ink-mode',ink);},undo(){const s=undo.pop();if(s){s.p.strokes.splice(s.p.strokes.indexOf(s.stroke),1);s.element.remove();}},hasInk:()=>prepared.pages.some(p=>p.strokes.length>0)};
 }
 async function annotatedPDF(prepared){
  if(prepared.kind!=='pdf')throw new Error('PDF에만 필기를 저장할 수 있습니다.');
  const lib=await pdflib(),doc=await lib.PDFDocument.create();
  for(const p of prepared.pages){
   const canvas=document.createElement('canvas');canvas.width=p.width;canvas.height=p.height;const c=canvas.getContext('2d',{alpha:false});c.fillStyle='#fff';c.fillRect(0,0,p.width,p.height);c.drawImage(p.img,0,0,p.width,p.height);
   for(const stroke of p.strokes){c.strokeStyle=stroke.color;c.lineWidth=stroke.width;c.lineCap='round';c.lineJoin='round';c.beginPath();stroke.points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();}
   const jpg=await canvasBlob(canvas,'image/jpeg',.96),image=await doc.embedJpg(await jpg.arrayBuffer()),page=doc.addPage([p.pointWidth,p.pointHeight]);page.drawImage(image,{x:0,y:0,width:p.pointWidth,height:p.pointHeight});canvas.width=canvas.height=1;
  }
  return new Blob([await doc.save()],{type:'application/pdf'});
 }
 // ZIP store (no compression); UTF-8 entries and CRC-32; avoid network libraries.
 const enc=new TextEncoder(),table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
 function crc32(data){let c=0xffffffff;for(const b of data)c=table[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
 async function zip(entries){
  const parts=[],central=[];let offset=0,centralSize=0,count=0;const names=new Set();
  for(const e of entries){
   let name=e.name.replace(/[\\/\x00-\x1f]/g,'_')||'file',original=name,serial=2;while(names.has(name)){name=serial+++'_'+original;}names.add(name);
   const n=enc.encode(name),data=new Uint8Array(await e.blob.arrayBuffer()),crc=crc32(data);
   if(data.length>0xffffffff||offset+data.length>0xffffffff||count>=65535)throw new Error('ZIP 파일 크기 제한을 초과했습니다.');
   const local=new Uint8Array(30+n.length),l=new DataView(local.buffer);l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x800,true);l.setUint32(14,crc,true);l.setUint32(18,data.length,true);l.setUint32(22,data.length,true);l.setUint16(26,n.length,true);local.set(n,30);
   const dir=new Uint8Array(46+n.length),d=new DataView(dir.buffer);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint32(16,crc,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,n.length,true);d.setUint32(42,offset,true);dir.set(n,46);
   parts.push(local,data);central.push(dir);offset+=local.length+data.length;centralSize+=dir.length;count++;
  }
  const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,count,true);v.setUint16(10,count,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);return new Blob([...parts,...central,end],{type:'application/zip'});
 }
 globalThis.PortalMedia={isIPad,prepare,mount,annotatedPDF,zip,crc32};
})();
