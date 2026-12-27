(() => {
'use strict';
const {ROOT,id,dbOpen,LocalStore,DriveStore,parseFolderRoot}=window.PortalStore;
const {dayKey,dayStart,nextDay,activeMs,recordOf,dedupe,groupByDay,DAY,monthKey,shiftMonth,monthBounds,monthCells,deadlineValue,validDeadline,deadlineInfo,heatColor}=window.PortalLearning;
const $=id=>document.getElementById(id), el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
const actorName=a=>a==='teacher'?'선생님':a==='student'?'학생':'Drive';
const modes={normal:'일반',attack:'타임어택',stopwatch:'스톱워치'};
const time=ms=>{let n=Math.floor(Math.max(0,ms||0)/1000);return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':');};
const date=ms=>Number.isFinite(ms)?new Date(ms).toLocaleString('ko-KR',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'-';
const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const emptyHTML=$('preview').innerHTML;
let db,store,nodes=new Map(),events=[],current=ROOT,role='student',selection=new Set(),anchor=null,clipboard=null,history=[ROOT],historyIndex=0,opened=null,session=null,url=null,busy=false,ready=false;
let entryBusy=false,loadingDialog=null;
const loadingOverlay=$('portal-loading'),loadingText=$('portal-loading-text');
const portalMain=document.querySelector('.portal-main'),portalHeader=document.querySelector('.bar');
let profileData={},prepared=null,ink=null,inkSaved=true,viewTimer=null;let uploadTarget=ROOT,dragged=[],lastCheckpoint=0,openTask=null,checkpointInFlight=null,selectedDay=null,calendarMonth=null,calendarBounds=null,pendingWarning='',profileDays=new Map();
const folder=k=>k===ROOT||nodes.get(k)?.kind==='folder';
const task=k=>nodes.get(k)?.kind==='task';
const attachments=k=>children(k).filter(n=>n.kind==='file').sort((a,b)=>(a.created||0)-(b.created||0)||a.name.localeCompare(b.name,'ko'));
const downloadable=n=>n.kind==='file'||n.kind==='task';
const getTask=n=>n.kind==='task'?n:task(n.parent)?nodes.get(n.parent):n;
const nameOf=k=>k===ROOT?'자료실':nodes.get(k)?.name||'삭제된 항목';
const children=k=>[...nodes.values()].filter(n=>n.parent===k);
const path=k=>{const p=[];let seen=new Set();while(k!==ROOT&&nodes.has(k)&&!seen.has(k)){seen.add(k);p.unshift(k);k=nodes.get(k).parent;}return [ROOT,...p];};
const below=(child,parent)=>path(child).includes(parent);
const chosen=()=>[...selection].map(k=>nodes.get(k)).filter(Boolean);
const status=(msg)=>{$('status').textContent=msg;};
const fail=e=>{const msg=e?.message||String(e);status(msg);$('error-detail').textContent=msg;if(!$('error-dialog').open)$('error-dialog').showModal();};
const event=(type,node,extra={})=>{const group=getTask(node);return {id:id(),type,fileId:node.id,fileName:node.name,taskId:group.id,taskTitle:group.name,actor:role,at:Date.now(),...extra};};
const visible=()=>{
 const q=$('file-search').value.trim().toLocaleLowerCase(),sort=$('sort-select').value;
 return children(current).filter(n=>!q||n.name.toLocaleLowerCase().includes(q)).sort((a,b)=>
  (a.kind!==b.kind?(a.kind==='folder'?-1:1):sort==='modified'?(b.modified||0)-(a.modified||0):sort==='size'?(b.size||0)-(a.size||0):0)||a.name.localeCompare(b.name,'ko',{numeric:true}));
};
function updateControls(){
 const a=chosen(),one=a.length===1,files=a.filter(downloadable);

 $('reauth-btn').disabled=!ready||busy;
 $('open-btn').disabled=!ready||busy||!one;$('rename-btn').disabled=!ready||busy||!one;$('delete-btn').disabled=!ready||busy||!a.length;
 $('download-btn').disabled=!ready||busy||!files.length;$('new-task-btn').disabled=!ready||busy;
 $('new-folder-btn').disabled=!ready||busy;$('upload-btn').disabled=!ready||busy;$('refresh-btn').disabled=!ready||busy;
 $('drive-btn').disabled=!ready||busy;$('back-btn').disabled=historyIndex<=0;$('forward-btn').disabled=historyIndex>=history.length-1;$('up-btn').disabled=current===ROOT;
 $('explorer-status').textContent=visible().length+'개 항목'+(a.length?' · '+a.length+'개 선택됨':'')+(clipboard?' · '+clipboard.ids.length+'개 '+(clipboard.cut?'잘라냄':'복사됨'):'');
}
function updateLoading(){
 const loading=busy||entryBusy;
 portalMain.inert=portalHeader.inert=$('context-menu').inert=loading;
 portalMain.setAttribute('aria-busy',String(loading));
 loadingOverlay.hidden=!loading;
 if(loading)closeMenu();
}
function setLoadingDialog(dialog,message='처리 중…'){
 if(loadingDialog)loadingDialog.querySelector('form').inert=false;
 loadingDialog=dialog;
 if(dialog)dialog.querySelector('form').inert=true;
 (dialog||document.body).append(loadingOverlay);
 loadingText.textContent=message;
 updateLoading();
}
document.addEventListener('cancel',event=>{
 if(event.target===loadingDialog)event.preventDefault();
},true);
async function refresh(){
 const data=await store.snapshot();nodes=new Map(data.nodes.map(n=>[n.id,n]));events=dedupe(data.events);profileData=await store.profile();
 if(role==='student'&&store.kind==='drive'){
  const pending=await store.recover();events=dedupe([...events,...pending.map(p=>p.event).filter(Boolean)]);
 }
 if(!folder(current)){current=ROOT;history=[ROOT];historyIndex=0;}
 selection=new Set([...selection].filter(k=>nodes.get(k)?.parent===current));
 renderExplorer();renderHistory();if(openTask){const n=nodes.get(openTask.id);if(n){openTask=n;renderTaskStrip();updateViewerTime();}}if(data.warning)status(data.warning);
}
async function work(fn){
 if(!ready||busy||entryBusy)return;
 busy=true;updateControls();updateLoading();
 try{await fn();}catch(e){fail(e);if(store?.kind==='drive'){try{await refresh();}catch{}}}
 finally{busy=false;updateControls();updateLoading();}
}
const apply=async data=>{await store.apply(data);await refresh();};
function clearSelection(){selection.clear();anchor=null;renderList();}
function navigate(target,push=true){
 if(!folder(target))return;
 current=target;selection.clear();anchor=null;$('file-search').value='';
 if(push&&history[historyIndex]!==target){history=history.slice(0,historyIndex+1);history.push(target);historyIndex=history.length-1;}
 renderExplorer();
}
function historyMove(delta){
 let x=historyIndex+delta;
 while(x>=0&&x<history.length){if(folder(history[x])){historyIndex=x;navigate(history[x],false);return;}x+=delta;}
}
function renderExplorer(){
 const tree=$('folder-tree');tree.replaceChildren();
 function branch(k,depth){
  const b=el('button',(k===ROOT?'⌂ ':'▸ ')+nameOf(k),'tree-row'+(current===k?' active':''));b.type='button';b.title=nameOf(k);b.style.paddingLeft=(6+Math.min(depth,8)*11)+'px';b.onclick=()=>navigate(k);attachDrop(b,k);tree.append(b);
  for(const item of children(k).filter(n=>n.kind==='folder').sort((a,b)=>a.name.localeCompare(b.name,'ko')))branch(item.id,depth+1);
 }
 branch(ROOT,0);renderList();renderUpcoming();
}
function iconFor(n){
 if(n.kind==='folder')return ['▰','folder'];if(n.kind==='task')return ['▤','task'];
 const ext=n.name.split('.').pop().toLowerCase();
 if(n.mime==='application/pdf'||ext==='pdf')return ['PDF','pdf'];
 if(n.mime?.startsWith('image/')||['png','jpg','jpeg','gif','webp','bmp'].includes(ext))return [ext.toUpperCase().slice(0,4),'image'];
 return [ext===n.name.toLowerCase()?'FILE':ext.toUpperCase().slice(0,4),''];
}
function selectRow(k,e={}){selection=new Set([k]);anchor=k;renderSelection();}
function deadlines(){return [...nodes.values()].filter(n=>n.kind!=='folder'&&validDeadline(n.deadline)).sort((a,b)=>a.deadline.localeCompare(b.deadline));}
function jumpTo(n){navigate(n.parent);selectRow(n.id);if($('workspace').classList.contains('collapsed'))collapsed(false);document.getElementById('file-'+n.id)?.scrollIntoView({block:'nearest'});}
function renderUpcoming(){const list=$('upcoming-list');list.replaceChildren();for(const n of deadlines().filter(n=>deadlineInfo(n.deadline).state!=='overdue')){const b=el('button',undefined,'upcoming-row');b.append(el('strong',n.name),el('small',deadlineInfo(n.deadline).label));b.onclick=()=>jumpTo(n);list.append(b);}}
function renderSelection(){
 for(const row of $('file-list').querySelectorAll('.file-row'))row.setAttribute('aria-selected',String(selection.has(row.dataset.id)));
 if(anchor&&selection.has(anchor))$('file-list').setAttribute('aria-activedescendant','file-'+anchor);else $('file-list').removeAttribute('aria-activedescendant');
 updateControls();
}
function renderList(){
 const list=$('file-list'),rows=visible();list.replaceChildren();
 if(!rows.length)list.append(el('div',$('file-search').value?'검색 결과가 없습니다.':'빈 폴더입니다. 파일을 끌어 놓거나 업로드하세요.','file-empty'));
 for(const n of rows){
  const row=el('div',undefined,'file-row');row.id='file-'+n.id;row.dataset.id=n.id;row.draggable=true;row.setAttribute('role','option');row.setAttribute('aria-selected',String(selection.has(n.id)));row.title=n.name;
  if(clipboard?.cut&&clipboard.ids.includes(n.id))row.classList.add('cut');
  const [icon,kind]=iconFor(n);row.append(el('span',icon,'file-icon '+kind));const info=el('span',undefined,'file-info');
  info.append(el('strong',n.name),el('small',n.kind==='folder'?children(n.id).length+'개 항목':n.kind==='task'?attachments(n.id).length+'개 첨부 · '+(n.description||'설명 없음'):size(n.size||0)+' · '+actorName(n.actor)+' · '+date(n.modified)));const due=deadlineInfo(n.deadline);if(due)info.append(el('small','마감 '+due.label+' · '+due.tag,'deadline-chip '+due.state));row.append(info);
  let hold=null,origin=null,longPressed=false;
 row.onpointerdown=e=>{if(e.pointerType==='mouse')return;origin=[e.clientX,e.clientY];longPressed=false;hold=setTimeout(()=>{longPressed=true;selectRow(n.id);showMenu({clientX:origin[0],clientY:origin[1]});},550);};
 row.onpointermove=e=>{if(origin&&Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>12)clearTimeout(hold);};row.onpointerup=row.onpointercancel=()=>{clearTimeout(hold);origin=null;};
 row.onclick=e=>{if(longPressed){longPressed=false;e.stopPropagation();return;}selectRow(n.id,e);list.focus({preventScroll:true});};
  row.ondblclick=()=>{selection=new Set([n.id]);activate(n);};
  row.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();if(!selection.has(n.id))selectRow(n.id);showMenu(e);};
  row.ondragstart=e=>{if(!selection.has(n.id))selectRow(n.id);dragged=[...selection];e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-portal-items',JSON.stringify(dragged));e.dataTransfer.setData('text/plain',n.name);};
  row.ondragend=()=>{dragged=[];document.querySelectorAll('.drop-target').forEach(x=>x.classList.remove('drop-target'));};
  if(n.kind==='folder'||n.kind==='task')attachDrop(row,n.id);
  list.append(row);
 }renderSelection();
}
function attachDrop(target,k){
 target.addEventListener('dragover',e=>{if(!ready||busy)return;if(e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes('application/x-portal-items')){e.preventDefault();e.stopPropagation();target.classList.add('drop-target');e.dataTransfer.dropEffect=e.dataTransfer.types.includes('Files')?'copy':'move';}});
 target.addEventListener('dragleave',e=>{if(!target.contains(e.relatedTarget))target.classList.remove('drop-target');});
 target.addEventListener('drop',e=>{if(!ready||busy)return;e.preventDefault();e.stopPropagation();target.classList.remove('drop-target');handleDrop(e,k);});
}
function handleDrop(e,target){
 if(e.dataTransfer.files.length){const files=[...e.dataTransfer.files];const items=[...e.dataTransfer.items];if(items.some(i=>i.webkitGetAsEntry?.()?.isDirectory)){status('폴더 자체 업로드는 아직 지원하지 않습니다. 파일을 선택해 주세요.');return;}work(()=>upload(files,target));}
 else{let ids=dragged;try{ids=JSON.parse(e.dataTransfer.getData('application/x-portal-items'));}catch{}if(Array.isArray(ids)&&ids.length)work(()=>move(ids,target));}
}
function validName(s){return !!s.trim()&&s.length<=180&&!/[\\/:*?"<>|\u0000-\u001f]/.test(s)&&s!=='.'&&s!=='..'&&s!=='.workspace-records'&&s!=='.jh-math-room.json'&&s!=='.jh-math-profile.json';}
function uniqueName(parent,name,except=null,extra=[]){
 const used=new Set([...children(parent).filter(n=>n.id!==except).map(n=>n.name.toLowerCase()),...extra.map(n=>n.toLowerCase())]);
 if(!used.has(name.toLowerCase()))return name;
 const dot=name.lastIndexOf('.'),stem=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):'';
 for(let i=2;i<10000;i++){const candidate=stem+' ('+i+')'+ext;if(!used.has(candidate.toLowerCase()))return candidate;}throw new Error('같은 이름이 너무 많습니다.');
}
function requestName(title,initial,parent,except=null){
 return new Promise(resolve=>{
  const d=$('name-dialog'),input=$('name-input'),form=$('name-form');$('name-title').textContent=title;input.value=initial;$('name-error').textContent='';d.returnValue='cancel';
  const submit=e=>{if(e.submitter?.value==='cancel')return;const v=input.value.trim();if(!validName(v)||uniqueName(parent,v,except)!==v){e.preventDefault();$('name-error').textContent='사용할 수 없는 이름이거나 같은 이름이 이미 존재합니다.';}};
  form.addEventListener('submit',submit);
  d.addEventListener('close',()=>{form.removeEventListener('submit',submit);resolve(d.returnValue==='ok'?input.value.trim():null);},{once:true});
  d.showModal();input.focus();input.select();
 });
}
async function newFolder(){
 const name=await requestName('새 폴더','새 폴더',current);if(!name)return;
 const now=Date.now();await apply({puts:[{id:id(),kind:'folder',name,parent:current,created:now,modified:now,actor:role}]});status('폴더를 만들었습니다.');
}
function warnAdmin(n){return role==='teacher'||n.actor!=='teacher'||confirm('선생님이 만든 항목입니다. 정말 변경하시겠습니까?');} async function rename(){
 const n=chosen()[0];if(chosen().length!==1)return;
 if(n.kind==='task'){await editTask(n);return;}if(!warnAdmin(n))return;
 const name=await requestName('이름 변경',n.name,n.parent,n.id);if(!name||name===n.name)return;
 await apply({puts:[{...n,name,modified:Date.now()}]});if(opened?.id===n.id){opened={...opened,name};if(openTask?.id===n.id)openTask=opened;updateViewerTime();}status('이름을 변경했습니다.');
}
function roots(ids){const set=new Set(ids.filter(k=>nodes.has(k)));return [...set].filter(k=>!path(k).slice(0,-1).some(p=>set.has(p)));}
function descendants(k){return [k,...children(k).flatMap(n=>n.kind!=='file'?descendants(n.id):[n.id])];}
async function remove(){
 const ids=roots([...selection]);if(!ids.length)return;
 const all=ids.flatMap(k=>nodes.get(k).kind!=='file'?descendants(k):[k]);
 if(all.some(k=>nodes.get(k)?.actor==='teacher')&&role!=='teacher'&&!confirm('선생님이 만든 항목이 포함되어 있습니다. 정말 삭제하시겠습니까?'))return; if(!confirm(ids.length+'개 선택 항목을 삭제할까요? 하위 파일도 삭제됩니다. 학습·제출 기록은 남습니다.'))return;
 if((openTask&&all.includes(openTask.id))||(opened&&all.includes(opened.id)))await closeFile('deleted');
 await apply({deletes:all});selection.clear();renderList();status('삭제했습니다.');
}
function setClipboard(cut){if(!selection.size)return;clipboard={cut,ids:roots([...selection])};renderList();status(cut?'잘라냈습니다. 대상 폴더에서 붙여넣으세요.':'복사했습니다. 대상 폴더에서 붙여넣으세요.');}
async function move(ids,target){
 if(!folder(target)&&!task(target))return;const selected=roots(ids);
 if(task(target)&&selected.some(k=>nodes.get(k)?.kind!=='file'))throw new Error('자료에는 실제 파일만 첨부할 수 있습니다.');
 if(selected.some(k=>below(target,k)))throw new Error('폴더를 자기 자신 또는 하위 폴더로 이동할 수 없습니다.');
 const puts=[],names=[];
 for(const k of selected){const n=nodes.get(k);if(!n||n.parent===target)continue;const name=uniqueName(target,n.name,null,names);names.push(name);puts.push({...n,parent:target,name,modified:Date.now()});}
 if(!puts.length)return;
 await apply({puts});status('항목을 이동했습니다.');
}
async function paste(){
 if(!clipboard)return;const ids=roots(clipboard.ids);
 if(clipboard.cut){await move(ids,current);clipboard=null;renderList();return;}
 if(ids.some(k=>below(current,k)))throw new Error('폴더를 자기 자신 또는 하위 폴더에 복사할 수 없습니다.');
 const puts=[],used=[];
 async function copy(k,parent,top=false){
  const n=nodes.get(k);if(!n)return;const newId=id(),name=top?uniqueName(parent,n.name,null,used):n.name;if(top)used.push(name);
  const clone={...n,id:newId,parent,name,modified:Date.now(),created:Date.now(),actor:role,mode:role==='teacher'?n.mode||'normal':'normal',minutes:role==='teacher'?n.minutes||0:0,annotationOf:'',deadline:role==='teacher'?n.deadline||'':''};
  if(n.kind==='file'){if(n.mime?.startsWith('application/vnd.google-apps.'))throw new Error('Google 전용 문서는 Drive에서 복사해 주세요.');clone.blob=await store.blob(n);}
  puts.push(clone);if(n.kind!=='file')for(const c of children(k))await copy(c.id,newId);
 }
 for(const k of ids)await copy(k,current,true);
 await apply({puts});status('복사한 항목을 붙여넣었습니다.');
}
function requestTask(title,initial,parent,preselected=[],editing=false){
 return new Promise(resolve=>{
  const d=$('task-dialog'),form=$('task-form');$('task-dialog-title').textContent=title;
  $('task-name').value=initial.name||'';$('task-desc').value=initial.description||'';$('task-files').value='';$('task-files-label').hidden=editing;
  $('task-desc').placeholder=role==='student'?'이 문제 풀어 주세요! 등':'문제집 쪽수, 풀어야 할 문제, 안내 사항 등';
  $('task-deadline-fields').hidden=role!=='teacher';$('task-deadline-date').disabled=$('task-deadline-time').disabled=role!=='teacher';const due=deadlineInfo(initial.deadline);$('task-deadline-date').value=due?.day||'';$('task-deadline-time').value=due?.clock||'23:59';
  $('task-files-info').textContent=preselected.length?preselected.map(f=>f.name).join(', '):'첨부 없이 저장할 수도 있습니다.';$('task-error').textContent='';d.returnValue='cancel';
  const submit=e=>{if(e.submitter?.value==='cancel')return;const n=$('task-name').value.trim();if(!validName(n)||uniqueName(parent,n,initial.id)!==n){e.preventDefault();$('task-error').textContent='올바른 제목을 입력하세요. 같은 제목이 이미 있는지 확인해 주세요.';}else if(role==='teacher'&&$('task-deadline-date').value&&!deadlineValue($('task-deadline-date').value,$('task-deadline-time').value)){e.preventDefault();$('task-error').textContent='유효한 마감 날짜와 시간을 입력하세요.';}};
  form.addEventListener('submit',submit);
  d.addEventListener('close',()=>{form.removeEventListener('submit',submit);resolve(d.returnValue==='ok'?{name:$('task-name').value.trim(),description:$('task-desc').value.trim(),deadline:role==='teacher'?deadlineValue($('task-deadline-date').value,$('task-deadline-time').value):initial.deadline||'',files:[...preselected,...$('task-files').files]}:null);},{once:true});
  d.showModal();$('task-name').focus();$('task-name').select();
 });
}
function fileNodes(files,parent,group){
 const puts=[],logs=[],used=[];
 for(const file of files){
  if(file.size>50*1024*1024)throw new Error(file.name+' : 파일당 50 MB까지 지원합니다.');
  if(!validName(file.name))throw new Error('지원하지 않는 파일 이름: '+file.name);
  const name=uniqueName(parent,file.name,null,used),now=Date.now(),n={id:id(),parent,kind:'file',name,mime:file.type||'application/octet-stream',size:file.size,blob:file,created:now,modified:now,actor:role};
  used.push(name);puts.push(n);const details={taskId:group.id,taskTitle:group.name};logs.push(event('upload',n,details));
  if(role==='student'&&(validDeadline(group.deadline)||path(group.parent).some(k=>['과제','과제 제출'].includes(nameOf(k)))))logs.push(event('submission',n,{...details,automatic:true}));
 }return {puts,logs};
}
async function newTask(parent=current,preselected=[]){
 if(!folder(parent))throw new Error('대상 폴더가 없습니다.');
 const base=preselected.length===1?preselected[0].name.replace(/\.[^.]+$/,''):preselected.length>1?'새 자료 묶음':'새 자료';
 const info=await requestTask('새 자료',{name:uniqueName(parent,base)},parent,preselected);if(!info)return;
 const now=Date.now(),group={id:id(),parent,kind:'task',name:info.name,description:info.description,deadline:role==='teacher'?info.deadline:'',created:now,modified:now,actor:role};
 const {puts,logs}=fileNodes(info.files,group.id,group);await apply({puts:[group,...puts],events:logs});status('자료를 만들었습니다. 첨부 '+puts.length+'개');
}
async function editTask(n){if(!warnAdmin(n))return;
 const info=await requestTask('자료 정보 편집',n,n.parent,[],true);if(!info)return;
 await apply({puts:[{...n,name:info.name,description:info.description,deadline:role==='teacher'?info.deadline:n.deadline,modified:Date.now()}]});
 if(openTask?.id===n.id){openTask=nodes.get(n.id)||openTask;renderTaskStrip();updateViewerTime();}status('자료 정보를 수정했습니다.');
}
async function editDeadline(n){
 if(role!=='teacher'||!n||n.kind==='folder')return;
 const d=$('deadline-dialog'),form=$('deadline-form'),due=deadlineInfo(n.deadline);
 $('deadline-file-name').textContent=n.name;$('deadline-date').value=due?.day||'';$('deadline-time').value=due?.clock||'23:59';$('deadline-error').textContent='';d.returnValue='cancel';
 const result=await new Promise(resolve=>{
  const submit=e=>{if(e.submitter?.value==='cancel')return;if($('deadline-date').value&&!deadlineValue($('deadline-date').value,$('deadline-time').value)){e.preventDefault();$('deadline-error').textContent='유효한 마감 날짜와 시간을 입력하세요.';}};
  form.addEventListener('submit',submit);d.addEventListener('close',()=>{form.removeEventListener('submit',submit);resolve(d.returnValue==='ok'?deadlineValue($('deadline-date').value,$('deadline-time').value):null);},{once:true});d.showModal();$('deadline-date').focus();
 });
 if(result===null||role!=='teacher')return;
 await apply({puts:[{...n,deadline:result,modified:Date.now()}]});
 status(result?'마감일을 설정했습니다.':'마감일을 해제했습니다.');
}

async function upload(files,target){
 if(task(target)){
  const group=nodes.get(target),{puts,logs}=fileNodes(files,target,group);if(!puts.length)return;
  await apply({puts,events:logs});status(puts.length+'개 첨부자료를 추가했습니다.');
 }else await newTask(target,files);
}
function saveBlob(blob,name){const a=el('a');const u=URL.createObjectURL(blob);a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),30000);}
async function download(list){
 for(const n of list){if(n.kind==='task'){const entries=[];if(n.description||!attachments(n.id).length)entries.push({name:'자료 설명.txt',blob:new Blob([n.description||n.name],{type:'text/plain'})});for(const f of attachments(n.id))entries.push({name:f.mime?.startsWith('application/vnd.google-apps.')?f.name+'.pdf':f.name,blob:await store.blob(f)});saveBlob(await PortalMedia.zip(entries),n.name+'.zip');}else if(n.kind==='file'){saveBlob(await store.blob(n),n.mime?.startsWith('application/vnd.google-apps.')?n.name+'.pdf':n.name);}}
}
function selectTab(tab){
 const show=!!openTask;$('preview-panel').hidden=!show;$('history-panel').hidden=show;$('viewer-toolbar').hidden=!show;
 if(!show){$('open-name').textContent='학습 프로필';$('open-meta').textContent='';$('deadline-display').hidden=true;renderHistory();}
}
function modeOf(n){return {mode:modes[n?.mode]?n.mode:'normal',target:Math.round((Number(n?.minutes)||30)*60000)};}
async function editMode(n){if(role!=='teacher'||!n)return;const d=$('mode-dialog'),f=$('mode-form');$('mode-file').textContent=n.name;f.reset();f.querySelector('input[value="'+modeOf(n).mode+'"]').checked=true;const seconds=Math.round((Number(n.minutes)||30)*60);$('attack-minutes').value=Math.floor(seconds/60);$('attack-seconds').value=seconds%60;f.dispatchEvent(new Event('change'));d.returnValue='cancel';const ok=await new Promise(r=>{d.addEventListener('close',()=>r(d.returnValue==='ok'),{once:true});d.showModal();});if(ok){await apply({puts:[{...n,mode:new FormData(f).get('mode'),minutes:Number($('attack-minutes').value)+Number($('attack-seconds').value)/60,modified:Date.now()}]});if(opened?.id===n.id)opened=nodes.get(n.id);if(openTask)renderTaskStrip();}}
$('mode-form').addEventListener('change',()=>{const a=new FormData($('mode-form')).get('mode')==='attack';$('minutes-field').hidden=!a;$('attack-minutes').disabled=$('attack-seconds').disabled=!a;validateAttackTime();});
function validateAttackTime(){const m=$('attack-minutes'),s=$('attack-seconds');s.setCustomValidity(!s.disabled&&Number(m.value)*60+Number(s.value)<=0?'제한 시간은 1초 이상이어야 합니다.':'');}
$('attack-minutes').addEventListener('input',validateAttackTime);$('attack-seconds').addEventListener('input',validateAttackTime);
async function gate(n,setting,prepare){
 if(role!=='student'||setting.mode==='normal')return {ok:true,data:await prepare(()=>{})};
 const dialog=$('start-dialog'),start=$('start-btn');
 $('start-message').textContent=n.name+' 가 '+modes[setting.mode]+' 모드로 설정되어 있습니다. “시작”을 눌러 학습을 시작하세요.';
 $('prepare-status').textContent='';
 start.disabled=true;
 dialog.returnValue='cancel';
 const result=new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='start'),{once:true}));
 dialog.showModal();
 setLoadingDialog(dialog,'자료 준비 중…');
 let data;
 try{
  data=await prepare((page,total)=>{
   loadingText.textContent=total?'자료 준비 중… ('+page+'/'+total+')':'자료 준비 중…';
  });
 }catch(error){
  dialog.close('error');
  throw error;
 }finally{
  setLoadingDialog(null);
 }
 $('prepare-status').textContent='준비 완료';
 start.disabled=false;
 start.focus();
 const ok=await result;
 if(!ok)data?.dispose();
 return {ok,data:ok?data:null};
}
function saveEvent(e){events=dedupe([...events,e]);}
function updateViewerTime(){
 if(!openTask)return;
 $('open-name').textContent=openTask.name;
 const studies=events.filter(e=>e.type==='study'&&e.actor==='student'&&(e.taskId||e.fileId)===openTask.id&&e.id!==session?.id);
 const stored=studies.reduce((v,e)=>v+(Number(e.active)||0),0),live=session?activeMs(session):0;
 
 $('open-meta').textContent=opened&&opened.id!==openTask.id?opened.name:openTask.kind==='task'?'첨부 '+attachments(openTask.id).length+'개':'';
 $('total-time').textContent=time(stored+live);
 $('viewer-download').hidden=!opened||opened.kind!=='file';
 const due=deadlineInfo(openTask.deadline);$('deadline-display').hidden=!due;$('deadline-display').textContent=due?'마감 '+due.label+' · '+due.tag:'';$('deadline-display').className='deadline-view '+(due?.state||'');$('deadline-edit-btn').hidden=role!=='teacher';
}
async function checkpoint(force=false){
 if(!session||!store||role!=='student')return;
 if(checkpointInFlight){if(!force)return checkpointInFlight;const expected=session.id;await checkpointInFlight.catch(()=>{});if(!session||session.id!==expected)return;}
 const target=store,snapshot={...session,spans:(session.spans||[]).map(x=>[...x]),heartbeat:Date.now()};
 session.heartbeat=snapshot.heartbeat;lastCheckpoint=snapshot.heartbeat;
 const record=recordOf(snapshot,snapshot.heartbeat,'checkpoint');saveEvent(record);
 checkpointInFlight=target.checkpoint(snapshot,record).then(()=>{pendingWarning='';}).catch(e=>{pendingWarning='학습 기록 동기화 대기 · '+e.message;status(pendingWarning);throw e;}).finally(()=>{checkpointInFlight=null;});
 return checkpointInFlight;
}
function tick(){
 if(!session)return;
 const timer=viewTimer||session,elapsed=activeMs(timer),remaining=timer.mode==='attack'?timer.target-elapsed:elapsed;
 $('timer').textContent=(remaining<0?'＋':'')+time(timer.mode==='attack'&&remaining>=0?Math.ceil(remaining/1000)*1000:Math.abs(remaining));$('timer').classList.toggle('overtime',remaining<0);updateViewerTime();
 if(timer.mode==='attack'&&remaining<=0&&!timer.notified&&!busy&&!document.querySelector('dialog[open]')){timer.notified=true;$('attack-expired-message').textContent=(opened?.name||openTask?.name||'자료')+'의 제한 시간이 종료되었습니다. 계속 학습할 수 있으며 이후에는 초과 시간이 표시됩니다.';$('attack-expired').showModal();}
 if(!checkpointInFlight&&Date.now()-lastCheckpoint>=10000)checkpoint().catch(()=>{});
}
async function closeSession(reason='closed'){
 if(!session)return;
 const closing=session,record=recordOf(closing,Date.now(),reason);session=null;
 if(checkpointInFlight)await checkpointInFlight.catch(()=>{});
 try{await store.finish(record);pendingWarning='';}
 catch(e){if(store.kind==='local'){session=closing;throw e;}pendingWarning='Drive 저장 대기 · 다시 인증하거나 새로 연결하면 복구됩니다. '+e.message;status(pendingWarning);}
 saveEvent(record);
}
const minZoom=50,maxZoom=300,zoomStep=25;
let previewZoom=100;
function setPreviewZoom(value){
 const allowed=!ink&&(prepared?.kind==='image'||prepared?.kind==='pdf');
 $('preview-zoom').hidden=!allowed;
 const preview=$('preview');
 const pages=allowed?preview.querySelector('.raster-pages'):null;
 if(!pages){previewZoom=100;return;}
 const zoom=Number.isFinite(value)?Math.min(maxZoom,Math.max(minZoom,Math.round(value))):previewZoom;
 if(zoom!==previewZoom){
  const page=pages.firstElementChild;
  const pageLeft=()=>page.getBoundingClientRect().left-preview.getBoundingClientRect().left;
  const x=(preview.clientWidth/2-pageLeft())/page.offsetWidth;
  const y=(preview.scrollTop+preview.clientHeight/2)/pages.offsetHeight;
  pages.style.setProperty('--preview-width',zoom+'%');
  pages.style.setProperty('--preview-cap',zoom*10+'px');
  preview.scrollLeft+=pageLeft()+x*page.offsetWidth-preview.clientWidth/2;
  preview.scrollTop=y*pages.offsetHeight-preview.clientHeight/2;
  previewZoom=zoom;
 }
 const input=$('preview-zoom-value');
 if(input.value!==String(previewZoom))input.value=previewZoom;
 $('preview-zoom-out').disabled=previewZoom===minZoom;
 $('preview-zoom-in').disabled=previewZoom===maxZoom;
}
function clearMedia(){prepared?.dispose();prepared=null;ink=null;inkSaved=true;viewTimer=null;setPreviewZoom(100);}
function pauseClock(s,now=Date.now()){if(!s||s.runningAt==null)return;s.spans?.push([s.runningAt,now]);s.activeBase=activeMs(s,now);s.runningAt=null;}
function renderTaskStrip(){if(!openTask)return;const bundled=openTask.kind==='task';$('task-strip').hidden=false;const tabs=$('attachment-tabs');tabs.replaceChildren();tabs.hidden=!bundled;if(bundled){for(const n of attachments(openTask.id)){const b=el('button',n.name+(n.mode&&n.mode!=='normal'?' · '+modes[n.mode]:''),opened?.id===n.id?'active':'');b.type='button';b.title=n.name;b.onclick=()=>work(()=>openAttachment(n));tabs.append(b);}if(!attachments(openTask.id).length)tabs.append(el('span','첨부자료 없음','dialog-sub'));}$('task-description').textContent=openTask.description||'';$('task-description').hidden=!bundled||!openTask.description;$('attachment-add').hidden=$('attachment-remove').hidden=$('task-edit').hidden=!bundled;$('attachment-remove').disabled=!opened||opened.kind!=='file';$('mode-edit-btn').hidden=role!=='teacher'||(!opened&&bundled&&attachments(openTask.id).length>0);for(const k of ['ink-toggle','ink-undo','ink-save'])$(k).hidden=!ink;updateViewerTime();}
function overview(){const v=$('preview');v.replaceChildren();const b=el('div',undefined,'task-overview');b.append(el('h2',openTask?.name||'자료'),el('p',openTask?.description||'첨부자료에서 학습할 파일을 선택하세요.'));if(openTask?.kind==='task'&&!attachments(openTask.id).length&&role==='student'&&!opened&&!session){const x=el('button','학습 시작','portal-btn primary-action');x.onclick=()=>work(()=>openAttachment(null));b.append(x);}v.append(b);}
async function saveInk(){if(!ink||!prepared||inkSaved)return;const source=nodes.get(opened.annotationOf)||opened,old=children(source.parent).find(n=>n.annotationOf===source.id&&n.actor==='student');if(!old&&!ink.hasInk())return;const blob=await PortalMedia.annotatedPDF(prepared),now=Date.now(),n={...(old||{}),id:old?.id||id(),kind:'file',parent:source.parent,name:old?.name||uniqueName(source.parent,source.name.replace(/\.pdf$/i,'')+' - 풀이.pdf'),mime:'application/pdf',size:blob.size,blob,created:old?.created||now,modified:now,actor:'student',mode:'normal',annotationOf:source.id,replaceBlob:!!old};await apply({puts:[n],events:[event('upload',n),event('submission',n,{automatic:true})]});inkSaved=true;status('풀이 PDF를 저장했습니다.');}
async function openAttachment(n){if(!openTask)return;const group=openTask,display=n||group,setting=modeOf(display);if(!n&&attachments(group.id).length)return;if(n&&opened?.id===n.id)return;await saveInk();const was=session?.runningAt!=null;pauseClock(session);pauseClock(viewTimer);let r;try{r=await gate(display,setting,async progress=>{if(!n)return null;const solved=role==='student'&&PortalMedia.isIPad()&&!n.annotationOf?children(n.parent).find(f=>f.annotationOf===n.id&&f.actor==='student'):null;const src=solved||n;return PortalMedia.prepare(src,await store.blob(src),progress);});}catch(e){if(was){session.runningAt=Date.now();if(viewTimer)viewTimer.runningAt=Date.now();}throw e;}if(!r.ok){if(was){session.runningAt=Date.now();if(viewTimer)viewTimer.runningAt=Date.now();}return;}clearMedia();opened=display;prepared=r.data;if(prepared){const editable=role==='student'&&PortalMedia.isIPad()&&prepared.kind==='pdf';const c=PortalMedia.mount(prepared,$('preview'),editable);if(editable){ink=c;ink.setPen(false);$('ink-toggle').setAttribute('aria-pressed','false');}}else overview();$('preview').scrollTo(0,0);setPreviewZoom(100);$('timer-block').hidden=role!=='student';if(role==='student'){const now=Date.now();if(!session)session={id:id(),taskId:group.id,taskTitle:group.name,fileId:group.id,fileName:group.name,actor:role,mode:'normal',target:0,started:now,activeBase:0,runningAt:now,spans:[],heartbeat:now};else session.runningAt=now;viewTimer={mode:setting.mode,target:setting.target,activeBase:0,runningAt:now};$('mode-label').textContent=setting.mode==='attack'?'타임어택 · 남은 시간':modes[setting.mode]+' · 현재 공부 시간';$('pause-btn').hidden=false;$('pause-btn').textContent='일시정지';checkpoint(true).catch(()=>{});tick();}renderTaskStrip();}
async function activate(n){if(!n)return;if(n.kind==='folder'){navigate(n.id);return;}if(busy||!ready)return;await work(async()=>{await closeFile('switch');if(matchMedia('(max-width:620px)').matches)collapsed(true);openTask=n;selectTab('preview');renderTaskStrip();overview();$('timer-block').hidden=true;if(n.kind==='task'){const fs=attachments(n.id);if(fs.length)await openAttachment(fs[0]);else if(role==='student')await openAttachment(null);}else{await openAttachment(n);if(!opened)await closeFile('cancel');}});}
async function closeFile(reason='closed'){await saveInk();await closeSession(reason);clearMedia();opened=null;openTask=null;$('preview').innerHTML=emptyHTML;$('task-strip').hidden=true;$('timer-block').hidden=true;selectTab('profile');}
async function togglePause(){if(!session||!viewTimer)return;const now=Date.now();if(session.runningAt==null){session.runningAt=viewTimer.runningAt=now;$('pause-btn').textContent='일시정지';}else{pauseClock(session,now);pauseClock(viewTimer,now);$('pause-btn').textContent='계속';}checkpoint(true).catch(()=>{});tick();}
function historyRecords(){return [...events].sort((a,b)=>b.at-a.at);}
const typeName=t=>({upload:'업로드',submission:'제출',study:'학습'}[t]||t);
function recordDetail(e){if(e.type==='study')return (modes[e.mode]||'일반')+' · 공부 '+time(e.active)+' · 열람 '+time(e.duration)+(e.mode==='attack'?' · 제한 '+time(e.target):'')+(e.reason==='checkpoint'?' · 최근 저장':e.reason==='recovered'?' · 종료 복구':'');return e.automatic?'자동 제출 기록':'파일 '+typeName(e.type);}
function showDay(day){
 selectedDay=day;for(const cell of $('calendar-grid').querySelectorAll('.calendar-cell')){cell.classList.toggle('selected',cell.dataset.day===day);cell.setAttribute('aria-pressed',String(cell.dataset.day===day));}
 $('day-title').textContent=day+' 학습 기록';const items=[...(profileDays.get(day)?.values()||[])].sort((a,b)=>b.active-a.active);
 $('day-total').textContent=time(items.reduce((sum,x)=>sum+x.active,0));const body=$('day-items');body.replaceChildren();
 if(!items.length)return;
 for(const item of items){
  const row=el('div',undefined,'day-item');row.append(el('strong',item.title),el('span',time(item.active),'duration'));
  const details=[];
  for(const e of item.submissions)details.push('제출 '+e.fileName+' · '+date(e.at));
  for(const e of item.uploads)details.push('업로드 '+e.fileName+' · '+date(e.at));
  if(details.length)row.append(el('small',details.join('\n')));body.append(row);
 }
}
function renderProfile(){const a=$('profile-avatar');a.replaceChildren();const image=profileData?.image;if(typeof image==='string'&&/^data:image\/(jpeg|png|webp);base64,/.test(image)){const img=el('img');img.alt='프로필 이미지';img.src=image;a.append(img);}else a.textContent='∑';$('profile-name').textContent=profileData?.name||roomActive?.name||'학생';$('profile-subtitle').textContent=profileData?.line||'일별 학습 및 제출 기록';}
async function profileImage(file){if(file.size>10*1024*1024)throw new Error('프로필 이미지가 너무 큽니다. (최대 10 MB)');const u=URL.createObjectURL(file);try{const img=new Image();img.src=u;await img.decode();const c=document.createElement('canvas'),scale=Math.min(1,320/Math.max(img.width,img.height));c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.82);}finally{URL.revokeObjectURL(u);}}
$('profile-edit').onclick=()=>work(async()=>{const d=$('profile-dialog');$('profile-input-name').value=profileData?.name||roomActive?.name||'학생';$('profile-input-line').value=profileData?.line||'';$('profile-input-image').value='';$('profile-remove-image').checked=false;d.returnValue='cancel';const ok=await new Promise(r=>{d.addEventListener('close',()=>r(d.returnValue==='ok'),{once:true});d.showModal();});if(!ok)return;const name=$('profile-input-name').value.trim();if(!name)throw new Error('이름을 입력하세요.');const f=$('profile-input-image').files[0],image=f?await profileImage(f):$('profile-remove-image').checked?'':profileData?.image||'';const next={name,line:$('profile-input-line').value.trim(),image,updated:Date.now()};await store.saveProfile(next);profileData=next;renderProfile();status('프로필을 저장했습니다.');});
function renderHistory(){
 const summary=$('record-summary');summary.replaceChildren();const study=events.filter(e=>e.type==='study'&&e.actor==='student');
 const total=study.reduce((sum,e)=>sum+(Number(e.active)||0),0);
 profileDays=groupByDay(events,k=>nodes.get(k)?.name);renderProfile();
 const activeDays=[...profileDays.values()].filter(m=>[...m.values()].some(x=>x.active>0)).length;
 for(const [label,val] of [['총 공부 시간',time(total)],['학습한 날',activeDays+'일'],['제출 기록',events.filter(e=>e.type==='submission').length+'건']]){const card=el('div',undefined,'record-stat');card.append(el('small',label),el('strong',val));summary.append(card);}
 renderCalendar();
}
function dayDuration(ms){
 if(ms<=0)return '';
 const minutes=Math.floor(ms/60000);if(!minutes)return '<1분';
 const h=Math.floor(minutes/60),m=minutes%60;return h?(h+'시간'+(m?' '+m+'분':'')):m+'분';
}
function renderCalendar(){
 const today=dayKey(Date.now());calendarBounds=monthBounds(events,today);const latest=deadlines().at(-1)?.deadline.slice(0,7);if(latest&&latest>calendarBounds.last)calendarBounds.last=latest;
 if(!calendarMonth||calendarMonth<calendarBounds.first||calendarMonth>calendarBounds.last)calendarMonth=monthKey(today);
 $('calendar-month').textContent=calendarMonth.replace('-','.');
 $('calendar-range').textContent='한국 시간 (KST)';
 $('calendar-prev').hidden=calendarMonth<=calendarBounds.first;$('calendar-next').hidden=calendarMonth>=calendarBounds.last;
 const grid=$('calendar-grid');grid.replaceChildren();
 for(const day of monthCells(calendarMonth,today)){
  if(!day){const blank=el('div',undefined,'calendar-blank');blank.setAttribute('aria-hidden','true');grid.append(blank);continue;}
  const records=profileDays.get(day.key),ms=[...(records?.values()||[])].reduce((sum,x)=>sum+x.active,0);
  const color=heatColor(ms);
  const b=el('button',undefined,'calendar-cell'+(day.future?' future':'')+(day.today?' today':''));b.type='button';b.dataset.day=day.key;b.disabled=day.future;if(!day.future){b.style.setProperty("--heat-bg",color.background);b.style.setProperty("--heat-border",color.border);b.style.setProperty("--heat-ink",color.ink);}
  b.append(el('span',String(day.number),'day-number'));if(day.today)b.append(el('span','오늘','today-marker'));
  if(ms>0&&!day.future)b.append(el('span',dayDuration(ms),'day-duration'));
  b.setAttribute('aria-label',day.key+' 공부 '+time(ms)+(day.future?' · 미래 날짜':''));b.title=day.key+' · '+time(ms)+(records?.size?' · '+records.size+'개 과제':'');
  if(!day.future){b.onmouseenter=()=>showDay(day.key);b.onfocus=()=>showDay(day.key);b.onclick=()=>showDay(day.key);}const wrap=el('div',undefined,'calendar-day-wrap');wrap.append(b);for(const n of deadlines().filter(n=>n.deadline.slice(0,10)===day.key)){const chip=el('button',n.name,'calendar-deadline');chip.title=n.name+' · '+deadlineInfo(n.deadline).label;chip.onclick=()=>jumpTo(n);wrap.append(chip);}grid.append(wrap);
 }
 if(!selectedDay||monthKey(selectedDay)!==calendarMonth||selectedDay>today){
  const recent=[...profileDays.keys()].filter(k=>monthKey(k)===calendarMonth&&k<=today).sort().pop();
  selectedDay=calendarMonth===monthKey(today)?today:recent||calendarMonth+'-01';
 }
 if(selectedDay<=today)showDay(selectedDay);else{$('day-title').textContent='마감 일정';$('day-total').textContent='';$('day-items').replaceChildren();}
}
function changeCalendarMonth(delta){
 const next=shiftMonth(calendarMonth,delta);
 if(!calendarBounds||next<calendarBounds.first||next>calendarBounds.last)return;
 calendarMonth=next;selectedDay=null;renderCalendar();
}

function csvExport(){
 // Prefix formula-like cells before quoting to avoid CSV formula injection.
 const cell=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 const lines=[['시각','유형','파일','작업자','기록'],...historyRecords().map(e=>[date(e.at),typeName(e.type),e.fileName,actorName(e.actor),recordDetail(e)])];
 saveBlob(new Blob(['\ufeff',lines.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'학습-제출-기록.csv');
}
function closeMenu(){$('context-menu').hidden=true;}
function showMenu(e){
 const a=chosen(),one=a.length===1,files=a.some(downloadable),m=$('context-menu');m.replaceChildren();
 const actions=[['열기',()=>activate(a[0]),!one],['다운로드',()=>work(()=>download(a)),!files],['이름 변경',()=>work(rename),!one],...(role==='teacher'?[['마감일 설정',()=>work(()=>editDeadline(a[0])),!one||a[0]?.kind==='folder'],['모드 설정',()=>work(()=>editMode(a[0])),!one||a[0]?.kind==='folder'||(a[0]?.kind==='task'&&attachments(a[0].id).length>0)]]:[]),['복사',()=>setClipboard(false),!a.length],['잘라내기',()=>setClipboard(true),!a.length],['붙여넣기',()=>work(paste),!clipboard],['새 폴더',()=>work(newFolder),false],['새 자료',()=>work(()=>newTask()),false],['파일 업로드',()=>pickUpload(current),false],['삭제',()=>work(remove),!a.length]];
 for(const [label,fn,disabled] of actions){const b=el('button',label);b.disabled=disabled;b.onclick=()=>{closeMenu();fn();};m.append(b);}
 m.hidden=false;m.style.left=Math.max(0,Math.min(e.clientX,innerWidth-m.offsetWidth-5))+'px';m.style.top=Math.max(0,Math.min(e.clientY,innerHeight-m.offsetHeight-5))+'px';
}
function pickUpload(target){if(!ready||busy)return;uploadTarget=target;$('upload-input').click();}
function collapsed(value){$('workspace').classList.toggle('collapsed',value);$('expand-btn').hidden=!value;if(value)$('expand-btn').focus();else $('collapse-btn').focus();}
function setWidth(value){const n=Math.max(30,Math.min(65,value));$('workspace').style.setProperty('--left-width',n+'%');$('splitter').setAttribute('aria-valuenow',String(Math.round(n)));}
$('splitter').addEventListener('pointerdown',e=>{if(e.button!==0)return;$('splitter').setPointerCapture(e.pointerId);});
$('splitter').addEventListener('pointermove',e=>{if(!$('splitter').hasPointerCapture(e.pointerId))return;const r=$('workspace').getBoundingClientRect();setWidth((e.clientX-r.left)/r.width*100);});
$('splitter').addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setWidth(Number($('splitter').getAttribute('aria-valuenow'))+(e.key==='ArrowRight'?2:-2));}});
$('collapse-btn').onclick=()=>collapsed(true);$('expand-btn').onclick=()=>collapsed(false);
$('back-btn').onclick=()=>historyMove(-1);$('forward-btn').onclick=()=>historyMove(1);$('up-btn').onclick=()=>navigate(nodes.get(current)?.parent||ROOT);
$('new-task-btn').onclick=()=>work(()=>newTask());$('new-folder-btn').onclick=()=>work(newFolder);$('upload-btn').onclick=()=>pickUpload(current);
$('upload-input').onchange=()=>{const files=[...$('upload-input').files];$('upload-input').value='';if(files.length)work(()=>upload(files,uploadTarget));};
$('open-btn').onclick=()=>activate(chosen()[0]);$('rename-btn').onclick=()=>work(rename);$('delete-btn').onclick=()=>work(remove);$('download-btn').onclick=()=>work(()=>download(chosen()));
$('viewer-download').onclick=()=>{if(opened?.kind==='file')work(async()=>{if(ink&&!inkSaved)await saveInk();if(ink&&prepared?.kind==='pdf'){const blob=ink.hasInk()?await PortalMedia.annotatedPDF(prepared):prepared.blob;saveBlob(blob,opened.name.replace(/\.pdf$/i,'')+' - 풀이.pdf');}else await download([opened]);});};
$('mode-edit-btn').onclick=()=>work(()=>editMode(opened||openTask));
$('ink-toggle').onclick=()=>{if(!ink)return;const on=$('ink-toggle').getAttribute('aria-pressed')!=='true';ink.setPen(on);$('ink-toggle').setAttribute('aria-pressed',String(on));};
$('ink-undo').onclick=()=>{if(ink){ink.undo();inkSaved=false;}};
$('ink-save').onclick=()=>work(saveInk);
$('preview').addEventListener('pointerdown',()=>{if(ink&&$('ink-toggle').getAttribute('aria-pressed')==='true')inkSaved=false;});
$('preview-zoom-out').onclick=()=>setPreviewZoom(previewZoom-zoomStep);
$('preview-zoom-reset').onclick=()=>setPreviewZoom(100);
$('preview-zoom-in').onclick=()=>setPreviewZoom(previewZoom+zoomStep);
const zoomInput=$('preview-zoom-value');
zoomInput.onchange=()=>setPreviewZoom(zoomInput.valueAsNumber);
zoomInput.onkeydown=e=>{
 if(e.key==='Enter'){e.preventDefault();setPreviewZoom(zoomInput.valueAsNumber);zoomInput.blur();}
};

$('close-file-btn').onclick=()=>work(async()=>{await closeFile('finished');if(pendingWarning)status(pendingWarning);});
$('pause-btn').onclick=()=>work(togglePause);
$('history-export').onclick=csvExport;
$('calendar-prev').onclick=()=>changeCalendarMonth(-1);$('calendar-next').onclick=()=>changeCalendarMonth(1);
$('deadline-edit-btn').onclick=()=>{if(role==='teacher'&&openTask)work(()=>editDeadline(openTask));};
$('attachment-add').onclick=()=>{if(openTask?.kind==='task')$('attachment-input').click();};
$('attachment-input').onchange=()=>{const files=[...$('attachment-input').files];$('attachment-input').value='';if(files.length&&openTask?.kind==='task')work(()=>upload(files,openTask.id));};
$('task-edit').onclick=()=>{if(openTask?.kind==='task')work(()=>editTask(openTask));};
$('attachment-remove').onclick=()=>work(async()=>{if(!opened||opened.kind!=='file'||openTask?.kind!=='task')return;const file=opened;if(!warnAdmin(file)||!confirm(file.name+' 첨부를 삭제할까요?'))return;await saveInk();clearMedia();opened=null;pauseClock(session);$('timer-block').hidden=true;await apply({deletes:[file.id]});renderTaskStrip();overview();});
$('file-search').oninput=()=>{selection.clear();anchor=null;renderList();};$('sort-select').onchange=renderList;
$('file-list').onclick=e=>{if(e.target===$('file-list')||e.target.classList.contains('file-empty'))clearSelection();};
$('file-list').oncontextmenu=e=>{e.preventDefault();clearSelection();showMenu(e);};
$('file-region').addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes('application/x-portal-items')){e.preventDefault();$('file-region').classList.add('drop-target');}});
$('file-region').addEventListener('dragleave',e=>{if(!$('file-region').contains(e.relatedTarget))$('file-region').classList.remove('drop-target');});
$('file-region').addEventListener('drop',e=>{e.preventDefault();$('file-region').classList.remove('drop-target');handleDrop(e,current);});
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
document.addEventListener('drop',e=>{if(e.dataTransfer.files.length)e.preventDefault();});
document.addEventListener('click',e=>{if(!$('context-menu').contains(e.target))closeMenu();});

document.addEventListener('keydown',e=>{
 if(!ready||busy||document.getElementById('workspace').hidden||document.querySelector('dialog[open]')||e.target.closest?.('input,textarea,select,[contenteditable]'))return;
 const inExplorer=$('explorer').contains(document.activeElement)||document.activeElement===document.body;
 if(!inExplorer)return;const ctrl=e.ctrlKey||e.metaKey,key=e.key.toLowerCase(),list=visible();
 const consume=fn=>{e.preventDefault();fn();};
 if(e.altKey&&key==='arrowleft')consume(()=>historyMove(-1));else if(e.altKey&&key==='arrowright')consume(()=>historyMove(1));else if(e.altKey&&key==='arrowup')consume(()=>navigate(nodes.get(current)?.parent||ROOT));
 else if(ctrl&&e.shiftKey&&key==='n')consume(()=>work(newFolder));
 else if(ctrl&&key==='c')consume(()=>setClipboard(false));else if(ctrl&&key==='x')consume(()=>setClipboard(true));else if(ctrl&&key==='v')consume(()=>work(paste));else if(ctrl&&key==='u')consume(()=>pickUpload(current));else if(ctrl&&key==='d')consume(()=>work(()=>download(chosen())));
 else if(key==='escape')consume(()=>{closeMenu();clearSelection();});else if(key==='f2')consume(()=>work(rename));else if(key==='delete')consume(()=>work(remove));
 else if(key==='enter'&&e.target===$('file-list')&&chosen().length===1)consume(()=>activate(chosen()[0]));
 else if(['arrowup','arrowdown'].includes(key)&&e.target===$('file-list')&&list.length)consume(()=>{let i=list.findIndex(n=>n.id===anchor);i=Math.max(0,Math.min(list.length-1,i+(key==='arrowdown'?1:-1)));selectRow(list[i].id,e);document.getElementById('file-'+list[i].id)?.scrollIntoView({block:'nearest'});});
});
$('refresh-btn').onclick=()=>work(async()=>{await recoverSession();await refresh();status(pendingWarning||'파일과 기록을 새로고침했습니다.');});
function resetBrowser(){selectedDay=null;calendarMonth=null;calendarBounds=null;pendingWarning='';current=ROOT;selection.clear();anchor=null;clipboard=null;history=[ROOT];historyIndex=0;$('file-search').value='';}
async function recoverSession(){
 if(role!=='student')return;
 const saved=await store.recover();const list=Array.isArray(saved)?saved:saved?[{session:saved}]:[];
 for(const p of list){if(session&&p.session?.id===session.id)continue;const record=p.final?p.event:p.session?.id&&Number.isFinite(p.session.heartbeat)?recordOf(p.session,p.session.heartbeat,'recovered'):null;if(!record)continue;try{await store.finish(record);saveEvent(record);}catch(e){pendingWarning='기록 동기화 대기 · '+e.message;status(pendingWarning);}}
}
let driveAuth=null,roomActive=null,adminMode=false,registrationTarget=null;
const adminEmails=(window.PORTAL_CONFIG?.adminEmails||[]).map(x=>String(x).trim().toLowerCase()).filter(Boolean);
const configuredClient=()=>String(window.PORTAL_CONFIG?.oauthClientId||'').trim();
const secureOrigin=()=>location.protocol==='https:'||['localhost','127.0.0.1'].includes(location.hostname);
const invite=window.PORTAL_CONFIG?.invite;
const inviteCutoff=Date.parse(invite?.nextRotation);
const inviteStorageKey='jh-math-portal-invite-v1';
let inviteAccepted=false;
try{inviteAccepted=localStorage.getItem(inviteStorageKey)==='accepted';}catch{}
function inviteIssue(){
 if(!secureOrigin()||!globalThis.crypto?.subtle)return '초대 코드 확인은 HTTPS 또는 localhost에서 이용해 주세요.';
 if(!/^[a-f0-9]{64}$/.test(invite?.digest||'')||!Number.isFinite(inviteCutoff))return '초대 코드가 아직 설정되지 않았습니다. 선생님에게 문의해 주세요.';
 if(Date.now()>=inviteCutoff)return '초대 코드 교체 시각이 지났습니다. 페이지를 새로고침한 뒤 선생님에게 새 코드를 확인해 주세요.';
 return '';
}
async function acceptInvite(){
 const issue=inviteIssue();
 if(issue)throw new Error(issue);
 const field=$('invite-code'),code=field.value.trim();
 field.value='';
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));
 const digest=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(digest!==invite.digest)throw new Error('초대 코드가 일치하지 않습니다. 선생님에게 받은 코드를 확인해 주세요.');
 if(Date.now()>=inviteCutoff)throw new Error(inviteIssue());
 inviteAccepted=true;
 let remembered=true;
 try{localStorage.setItem(inviteStorageKey,'accepted');}catch{remembered=false;}
 resetEntry();
 if(!remembered&&configuredClient())entryError('이 브라우저에서는 초대 코드 확인 상태를 저장할 수 없습니다. 다음 방문 시 다시 입력해 주세요.');
 $('entry-connect').focus();
}
function entryError(msg=''){$('entry-error').textContent=msg;}
function setEntryBusy(value){
 entryBusy=value;for(const k of ['entry-connect','entry-signout','entry-root','root-submit','register-submit','root-forget'])$(k).disabled=value;
 updateLoading();
}
function showWorkspace(){
 $('entry-screen').hidden=true;$('workspace').hidden=false;$('room-controls').hidden=false;document.body.classList.add('study-active');updateControls();
}
function showEntry(){
 $('entry-screen').hidden=false;$('workspace').hidden=true;$('room-controls').hidden=true;document.body.classList.remove('study-active');
}
function resetEntry(){
 showEntry();$('room-title').textContent='학생 자료실';$('room-subtitle').textContent='수업 자료 · 과제 · 학습 기록';$('source-badge').textContent='연결 전';
 $('entry-invite').hidden=inviteAccepted;$('entry-actions').hidden=!inviteAccepted;
 $('entry-guide').hidden=!inviteAccepted;
 $('entry-account').hidden=true;$('entry-account').textContent='';$('entry-connect').hidden=false;$('entry-signout').hidden=true;$('entry-root').hidden=true;
 if(!inviteAccepted){
  $('entry-title').textContent='학생 자료실에 연결하기';$('entry-message').textContent='선생님에게 받은 초대 코드를 입력해 주세요.';
  const rotation=$('invite-rotation');
  rotation.textContent=Number.isFinite(inviteCutoff)?'다음 코드 교체 · '+new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'long',timeStyle:'medium',hourCycle:'h23'}).format(inviteCutoff)+' (한국 시간)':'';
  const issue=inviteIssue();
  $('invite-submit').disabled=!!issue;
  entryError(issue);
  return;
 }
 $('entry-title').textContent='학생 자료실에 연결하기';$('entry-message').textContent='수업 자료와 과제, 질문, 학습 기록을 확인할 수 있어요.';
 if(!configuredClient())entryError('Google 로그인이 아직 설정되지 않았습니다. 사이트 관리자에게 문의해 주세요.');
 else if(!secureOrigin())entryError('Google Drive 연결은 HTTPS로 배포된 사이트 또는 localhost에서 이용해 주세요.');
 else entryError();
 $('entry-connect').disabled=!configuredClient()||!secureOrigin();
}
function cacheKey(){return 'jh-math-portal-root-v2:'+encodeURIComponent(driveAuth.account.permissionId||driveAuth.account.emailAddress.toLowerCase());}
function cachedRoot(){
 if(adminMode||!driveAuth)return '';
 try{return localStorage.getItem(cacheKey())||'';}catch{return '';}
}
function rememberRoot(folder){
 if(adminMode||!driveAuth)return true;
 try{localStorage.setItem(cacheKey(),folder);return true;}catch{return false;}
}
function forgetRoot(){
 if(adminMode||!driveAuth)return;
 try{localStorage.removeItem(cacheKey());}catch{}
 $('root-input').value='';$('root-forget').hidden=true;$('root-error').textContent='기억한 폴더 링크를 지웠습니다.';
}
function showRootEntry(){
 showEntry();$('entry-title').textContent=adminMode?'학생 자료실 연결':'공유 폴더 연결';
 $('room-title').textContent=adminMode?'관리자 자료실':'학생 자료실';$('source-badge').textContent='Google Drive';
 $('entry-message').textContent=adminMode?'관리할 학생의 Drive 폴더 링크를 입력하세요. 관리자 연결은 이 브라우저에 기억하지 않습니다.':'선생님과 공유한 Drive 폴더 링크를 입력하세요. 연결에 성공하면 이 브라우저에 기억합니다.';
 $('entry-guide').hidden=adminMode;
 $('entry-connect').hidden=true;$('entry-root').hidden=false;$('entry-signout').hidden=false;$('entry-account').hidden=false;
 $('entry-account').textContent=driveAuth.account.emailAddress+(adminMode?' · 관리자':' · 학생');
}
function promptRoot(initial='',message=''){
 showRootEntry();$('root-title').textContent=adminMode?'학생 Drive 루트 연결':'공유 Drive 루트 연결';
 $('root-help').textContent=adminMode?'관리할 학생의 공유 폴더 링크를 붙여넣으세요. 이 링크는 저장하지 않습니다.':'공유받은 학생 개인 자료실 폴더 링크를 붙여넣으세요. 성공하면 이 브라우저가 링크를 기억합니다.';
 $('root-input').value=initial;$('root-error').textContent=message;$('root-forget').hidden=adminMode||!cachedRoot();
 if(!$('root-dialog').open)$('root-dialog').showModal();$('root-input').focus();$('root-input').select();
}
function promptRegister(room){
 registrationTarget=room;$('room-label').value=room.name||'수학 자료실';$('register-student-label').hidden=!adminMode;
 $('register-student-email').required=adminMode;$('register-student-email').value=adminMode?'':driveAuth.account.emailAddress;
 $('register-error').textContent='';if($('root-dialog').open)$('root-dialog').close();$('register-dialog').showModal();
}
async function connectRoot(folder){
 const room=await driveAuth.inspectRoom(folder,adminMode);
 if(room.unregistered){promptRegister(room);return;}
 await openRoom(room);if($('root-dialog').open)$('root-dialog').close();if($('register-dialog').open)$('register-dialog').close();
}

async function openRoom(room){
 const next=await driveAuth.useRoom(room,adminMode);await next.snapshot();
 await closeFile('room-change');store=next;roomActive=room;role=adminMode?'teacher':'student';
 resetBrowser();await recoverSession();await refresh();
 $('room-title').textContent=adminMode?'관리자 자료실':room.name;$('room-subtitle').textContent=adminMode?room.name+' · '+room.studentEmail:'수업 자료 · 과제 · 학습 기록';
 $('source-badge').textContent=adminMode?'관리자':'Google Drive';$('room-select-btn').hidden=false;$('room-select-btn').textContent=adminMode?'학생 폴더 변경':'폴더 변경';$('drive-folder-link').hidden=false;
 $('drive-folder-link').href='https://drive.google.com/drive/folders/'+encodeURIComponent(room.folder);
 $('reauth-btn').hidden=false;$('drive-btn').textContent='연결 해제';
 $('connection-note').textContent=adminMode?'관리자 화면 · 공유받은 학생 자료와 학습·제출 기록을 확인합니다.':'Google Drive 연결됨 · 이 폴더를 선생님에게 편집자로 공유하면 자료와 기록이 함께 연동됩니다.';
 const remembered=rememberRoot(room.folder);
 showWorkspace();selectTab('profile');status(pendingWarning||(remembered?'자료실에 연결했습니다.':'연결했습니다. 이 브라우저에서는 폴더 링크를 기억하지 못했습니다.'));
}
async function entryAction(fn){
 if(entryBusy||busy||!ready)return;
 setEntryBusy(true);entryError();
 try{await fn();}catch(e){entryError(e?.message||String(e));if(!$('workspace').hidden)status(e?.message||String(e));}
 finally{setEntryBusy(false);if(!configuredClient()||!secureOrigin())$('entry-connect').disabled=true;}
}
async function connectAccount(prompt='select_account'){
 if(!inviteAccepted||!configuredClient()||!secureOrigin()){resetEntry();return;}
 $('entry-message').textContent='Google 계정을 확인하는 중입니다…';
 try{
  driveAuth=await DriveStore.authorize(db,configuredClient(),prompt);
  adminMode=adminEmails.includes(driveAuth.account.emailAddress.toLowerCase());
  showRootEntry();
  const cached=cachedRoot();
  if(cached){try{await connectRoot(parseFolderRoot(cached));return;}catch(e){promptRoot(cached,'기억한 폴더에 연결하지 못했습니다. '+e.message);return;}}
  promptRoot();
 }catch(e){$('entry-message').textContent='Google 계정으로 계속을 눌러 자료실을 연결하세요.';throw e;}
}

async function signOut(){
 await closeFile('disconnect');
 if(driveAuth){driveAuth.disconnect();driveAuth=null;}roomActive=null;registrationTarget=null;adminMode=false;store=new LocalStore(db);nodes.clear();events=[];resetBrowser();resetEntry();
}
$('entry-connect').onclick=()=>entryAction(()=>connectAccount());
$('entry-invite').onsubmit=e=>{e.preventDefault();if(!inviteAccepted)entryAction(acceptInvite);};
$('entry-signout').onclick=()=>entryAction(signOut);
$('entry-root').onclick=()=>{if(driveAuth&&!entryBusy)promptRoot(adminMode?'':cachedRoot());};
$('root-forget').onclick=forgetRoot;
$('root-cancel').onclick=()=>$('root-dialog').close();
$('root-form').onsubmit=async e=>{
 e.preventDefault();if(entryBusy||!driveAuth)return;
 setEntryBusy(true);setLoadingDialog($('root-dialog'));$('root-error').textContent='';
 try{await connectRoot(parseFolderRoot($('root-input').value));}
 catch(err){$('root-error').textContent=err.message;entryError(err.message);}
 finally{setEntryBusy(false);setLoadingDialog(null);}
};
$('register-cancel').onclick=()=>{$('register-dialog').close();promptRoot(adminMode?'':registrationTarget?.folder||'');};
$('register-form').onsubmit=async e=>{
 e.preventDefault();if(entryBusy||!driveAuth||!registrationTarget)return;
 setEntryBusy(true);setLoadingDialog($('register-dialog'));$('register-error').textContent='';
 try{
  const room=await driveAuth.register({folder:registrationTarget.folder,label:$('room-label').value.trim(),studentEmail:$('register-student-email').value,admin:adminMode});
  await openRoom(room);$('register-dialog').close();registrationTarget=null;
  status('공유 폴더 등록 완료. 학생과 선생님 계정에 해당 폴더의 편집 권한을 부여해 주세요.');
 }catch(err){$('register-error').textContent=err.message;entryError(err.message);}
 finally{setEntryBusy(false);setLoadingDialog(null);}
};
$('room-select-btn').onclick=()=>work(async()=>{
 const previous=roomActive?.folder;await closeFile('room-change');roomActive=null;promptRoot(adminMode?'':previous||cachedRoot());
});

$('drive-btn').onclick=()=>work(signOut);
$('reauth-btn').onclick=()=>work(async()=>{
 if(store.kind!=='drive'||!driveAuth)return;
 const next=await DriveStore.authorize(db,configuredClient(),'select_account');
 if(next.account.emailAddress.toLowerCase()!==driveAuth.account.emailAddress.toLowerCase())throw new Error('기존 연결과 같은 Google 계정으로 다시 인증해 주세요.');
 driveAuth=next;store.token=next.token;await recoverSession();await refresh();status(pendingWarning||'Google 인증을 갱신했습니다.');
});
window.addEventListener('pagehide',()=>{if(session)checkpoint().catch(()=>{});});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&session)checkpoint().catch(()=>{});});
setInterval(tick,250);
(async()=>{try{
 db=await dbOpen();store=new LocalStore(db);ready=true;resetEntry();updateControls();
 // Existing Google authorization may allow immediate cached-folder access. A popup blocked by
 // the browser is handled by the explicit continuation button, without saving tokens.
 if(inviteAccepted&&configuredClient()&&secureOrigin())await entryAction(()=>connectAccount(''));
}catch(e){entryError(e?.message||String(e));updateControls();}})();
})();
