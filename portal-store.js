/* Browser-only storage. Drive access token and record passphrase live in memory. */
(() => {
  const ROOT = 'root', FOLDER = 'application/vnd.google-apps.folder', LOGS = '.workspace-records', MARKER = '.jh-math-room.json', PROFILE = '.jh-math-profile.json';
  const id = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  const rq = r => new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done = tx => new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error || new Error('저장 실패'));});
  async function dbOpen(){
    const r=indexedDB.open('jh-math-portal-v1',1);
    r.onupgradeneeded=()=>{for(const name of ['nodes','events','meta']) r.result.createObjectStore(name,{keyPath:'id'});};
    return rq(r);
  }
  function samplePDF(){
    const body='BT /F1 18 Tf 55 770 Td (Sample worksheet) Tj 0 -45 Td /F1 12 Tf (1. Solve x^2 - 5x + 6 = 0.) Tj 0 -28 Td (2. Explain your solution.) Tj ET';
    const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream'];
    let pdf='%PDF-1.4\n';const offsets=[0];
    objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
    const xref=pdf.length;pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
    return new Blob([pdf],{type:'application/pdf'});
  }
  class LocalStore {
    constructor(db){this.db=db;this.kind='local';this.key='local';}
    async init(){
      const t=this.db.transaction('meta','readonly'), seeded=await rq(t.objectStore('meta').get('seeded'));
      if(seeded){await this.seedTasks();return;}
      const now=Date.now(),folder=(id,name)=>({id,name,parent:ROOT,kind:'folder',created:now,modified:now});
      const file=(id,name,parent,blob)=>({id,name,parent,kind:'file',mime:blob.type,size:blob.size,blob,created:now,modified:now,actor:'teacher'});
      const tx=this.db.transaction(['nodes','meta'],'readwrite'), complete=done(tx);
      [folder('lessons','수업 자료'),folder('assignments','과제'),folder('submission','과제 제출'),
       file('sample-pdf','예시 학습지.pdf','lessons',samplePDF()),
       file('readme','자료실 이용 안내.txt',ROOT,new Blob(['학생 자료실 로컬 데모입니다.\n\n수업 자료 폴더의 예시 PDF를 열어 보세요.\n과제 제출 폴더에 업로드한 파일은 제출로 기록됩니다.\n실제 학생 자료를 업로드하지 마세요.'],{type:'text/plain'}))]
       .forEach(n=>tx.objectStore('nodes').put(n));
      tx.objectStore('meta').put({id:'seeded',value:true});await complete;await this.seedTasks();
    }
    async seedTasks(){
      const tx=this.db.transaction(['meta','nodes'],'readwrite'),complete=done(tx),meta=tx.objectStore('meta'),nodes=tx.objectStore('nodes');
      if(!(await rq(meta.get('task-seeded-v1')))){
        const now=Date.now(),task=(id,parent,name,description)=>({id,parent,name,kind:'task',description,created:now,modified:now,actor:'teacher'});
        const samples=[task('demo-task-1','lessons','이차방정식 연습','문제 PDF와 간단한 해설을 각각 열어 학습해 보세요.'),task('demo-task-2','assignments','교재 복습 과제','교재 12~15쪽 문제를 다시 풀고 어려웠던 풀이를 정리하세요.')];
        const blob=samplePDF(),text=new Blob(['1. (x-2)(x-3)=0 이므로 x=2 또는 x=3입니다.'],{type:'text/plain'});
        samples.push({id:'demo-task-pdf',parent:'demo-task-1',kind:'file',name:'문제.pdf',blob,mime:blob.type,size:blob.size,created:now,modified:now,actor:'teacher'},{id:'demo-task-solution',parent:'demo-task-1',kind:'file',name:'해설.txt',blob:text,mime:text.type,size:text.size,created:now,modified:now,actor:'teacher'});
        for(const node of samples)if(!(await rq(nodes.get(node.id))))nodes.put(node);
        meta.put({id:'task-seeded-v1',value:true});
      }
      // Add a single upcoming assignment to both fresh and previously initialized demos.
      if(!(await rq(meta.get('demo-deadline-seeded-v1')))){
        const existing=await rq(nodes.get('demo-task-2'));
        const parent=await rq(nodes.get('assignments'));
        const now=Date.now(),dueDay=new Date(now+3*86400000+9*3600000).toISOString().slice(0,10);
        if(existing&&!existing.deadline){
          nodes.put({...existing,deadline:dueDay+'T23:59',modified:now});
        }else if(!existing&&parent){
          nodes.put({id:'demo-task-2',parent:'assignments',kind:'task',name:'교재 복습 과제',description:'교재 12~15쪽 문제를 다시 풀고 어려웠던 풀이를 정리하세요.',deadline:dueDay+'T23:59',created:now,modified:now,actor:'teacher'});
        }
        meta.put({id:'demo-deadline-seeded-v1',value:true});
      }
      if(!(await rq(meta.get('demo-attack-seeded-v1')))){
        const problem=await rq(nodes.get('demo-task-pdf'));
        if(problem)nodes.put({...problem,mode:'attack',minutes:0.5,modified:Date.now()});
        meta.put({id:'demo-attack-seeded-v1',value:true});
      }
      await complete;
    }
    async snapshot(){
      const tx=this.db.transaction(['nodes','events'],'readonly');
      const [nodes,events]=await Promise.all([rq(tx.objectStore('nodes').getAll()),rq(tx.objectStore('events').getAll())]);
      return {nodes,events};
    }
    async apply({puts=[],deletes=[],events=[]}){
      const tx=this.db.transaction(['nodes','events'],'readwrite'),complete=done(tx);
      puts.forEach(n=>tx.objectStore('nodes').put(n));deletes.forEach(k=>tx.objectStore('nodes').delete(k));events.forEach(e=>tx.objectStore('events').put(e));await complete;
    }
    async profile(){return (await rq(this.db.transaction('meta','readonly').objectStore('meta').get('local-profile')))?.value||{};}
    async saveProfile(profile){const tx=this.db.transaction('meta','readwrite'),complete=done(tx);tx.objectStore('meta').put({id:'local-profile',value:profile});await complete;}
    async blob(node){return node.blob;}
    async checkpoint(s,e){
      const tx=this.db.transaction(['meta','events'],'readwrite'),complete=done(tx);
      tx.objectStore('meta').put({id:'active-local',value:s});
      if(e)tx.objectStore('events').put(e);await complete;
    }
    async recover(){return (await rq(this.db.transaction('meta','readonly').objectStore('meta').get('active-local')))?.value;}
    async finish(e){const tx=this.db.transaction(['meta','events'],'readwrite'),complete=done(tx);tx.objectStore('meta').delete('active-local');tx.objectStore('events').put(e);await complete;}
  }
  const enc=new TextEncoder(),dec=new TextDecoder();
  const b64=bytes=>{let s='';for(const x of new Uint8Array(bytes))s+=String.fromCharCode(x);return btoa(s);};
  const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  async function derive(pass,salt){
    const key=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:150000,hash:'SHA-256'},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function seal(event,pass){
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},await derive(pass,salt),enc.encode(JSON.stringify(event)));
    return JSON.stringify({version:1,salt:b64(salt),iv:b64(iv),cipher:b64(cipher)});
  }
  async function unseal(text,pass){
    const p=JSON.parse(text);if(p.version!==1)throw new Error('알 수 없는 기록 형식');
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(p.iv)},await derive(pass,un64(p.salt)),un64(p.cipher))));
  }
  function oauthScript(){
    if(window.google?.accounts?.oauth2)return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onload=resolve;s.onerror=()=>reject(new Error('Google 로그인 구성 요소를 불러올 수 없습니다.'));document.head.append(s);
    });
  }
  function validMarker(m){
    return !!m&&m.schema==='jh-math-room/v1'&&typeof m.label==='string'&&m.label.length<=120&&typeof m.studentEmail==='string'&&m.studentEmail.includes('@')&&typeof m.recordKey==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(m.recordKey);
  }
  function parseFolderRoot(value){
    let v=String(value||'').trim();
    if(/^https?:\/\//i.test(v)){
      const url=new URL(v);
      if(url.protocol!=='https:'||url.hostname!=='drive.google.com'||url.username||url.password)throw new Error('Google Drive 폴더 공유 링크를 입력하세요.');
      const folder=url.pathname.match(/\/folders\/([\w-]+)(?:\/|$)/);v=folder?.[1]||(url.pathname==='/open'?url.searchParams.get('id'):'')||'';
    }
    if(!/^[A-Za-z0-9_-]{10,200}$/.test(v))throw new Error('공유 폴더 링크 또는 폴더 ID를 확인하세요. 내 Drive 전체 루트는 사용할 수 없습니다.');
    return v;
  }

  class DriveStore {
    constructor(db,config,token){this.db=db;this.config=config;this.token=token;this.kind='drive';this.key='drive:'+config.folder;this.remote=new Map();this.logId=null;}
    static async authorize(db,clientId,prompt='select_account'){
      if(!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId))throw new Error('사이트에 Google OAuth 웹 클라이언트 ID가 설정되지 않았습니다.');
      if(location.protocol!=='https:'&&location.hostname!=='localhost'&&location.hostname!=='127.0.0.1')throw new Error('Drive 연결은 HTTPS 또는 localhost에서 이용해 주세요.');
      if(!crypto.subtle)throw new Error('기록 암호화를 사용할 수 없는 환경입니다.');
      await oauthScript();
      const token=await new Promise((resolve,reject)=>{
        const c=google.accounts.oauth2.initTokenClient({
          client_id:clientId,
          scope:'https://www.googleapis.com/auth/drive',
          callback:r=>r.error?reject(new Error(r.error)):resolve(r.access_token),
          error_callback:e=>{
            const message=e.type==='popup_failed_to_open'
              ? 'Google 로그인 팝업이 차단되었습니다. 이 사이트의 팝업을 허용한 뒤 페이지를 새로고침하고 다시 시도해 주세요.'
              : e.type||'Google 로그인 창 오류';
            reject(new Error(message));
          }
        });
        c.requestAccessToken({prompt});
      });
      const store=new DriveStore(db,{clientId,folder:'',pass:''},token);
      const identity=await store.api('/about?fields=user(emailAddress,displayName,permissionId)');
      if(!identity.user?.emailAddress)throw new Error('Google 계정 이메일을 확인할 수 없습니다.');
      store.account=identity.user;
      return store;
    }
    async folderInfo(folder){
      if(!/^[\w-]+$/.test(folder))throw new Error('공유 폴더 ID를 확인하세요.');
      let root;
      try{
        root=await this.api('/files/'+encodeURIComponent(folder)+'?fields=id,name,mimeType,trashed,capabilities,owners(emailAddress,permissionId)&supportsAllDrives=true');
      }catch(error){
        if(error.status!==404)throw error;
        error.message='Drive 폴더를 열 수 없습니다. 폴더에서 복사한 링크인지 확인하고, 현재 로그인한 Google 계정에 해당 폴더를 편집자로 공유해 주세요.';
        throw error;
      }
      if(root.mimeType!==FOLDER||root.trashed)throw new Error('지정한 항목은 사용할 수 있는 Drive 폴더가 아닙니다.');
      if(!root.capabilities?.canAddChildren)throw new Error('이 공유 폴더에 파일을 추가할 편집 권한이 없습니다.');
      return root;
    }
    async inspectRoom(folder,admin=false){
      const root=await this.folderInfo(folder);
      const matches=(await this.children(root.id)).filter(f=>f.name===MARKER);
      if(!matches.length)return {folder:root.id,name:root.name,unregistered:true};
      if(matches.length!==1)throw new Error('자료실 등록 표시가 여러 개 있습니다. Drive 폴더에서 관리자와 함께 확인해 주세요.');
      const f=matches[0];
      if(f.mimeType!=='application/json'||Number(f.size)>16384)throw new Error('자료실 등록 표시 형식이 올바르지 않습니다.');
      let marker;
      try{marker=JSON.parse(await (await this.media(f.id)).text());}catch(e){if(e.status)throw e;throw new Error('자료실 등록 표시를 읽을 수 없습니다.');}
      if(!validMarker(marker))throw new Error('자료실 등록 표시가 손상되었습니다. 기존 기록 키를 변경하지 말고 관리자에게 문의하세요.');
      if(!admin&&marker.studentEmail.toLowerCase()!==this.account.emailAddress.toLowerCase())throw new Error('다른 학생의 자료실입니다. 등록된 Google 계정 또는 올바른 폴더를 이용하세요.');
      return {folder:root.id,name:marker.label||root.name,studentEmail:marker.studentEmail,recordKey:marker.recordKey,markerId:f.id};
    }
    async register({folder,label,studentEmail='',admin=false}){
      if(!label?.trim()||label.length>120)throw new Error('자료실 이름을 확인하세요.');
      const email=admin?studentEmail.trim():this.account.emailAddress;
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('학생의 Google 계정 이메일을 확인하세요.');
      const root=await this.folderInfo(folder);
      const items=await this.children(root.id);
      if(items.some(f=>f.name===MARKER))throw new Error('이미 등록된 폴더입니다. 다시 연결해 주세요.');
      if(items.some(f=>f.name===LOGS))throw new Error('기존 기록 폴더가 있지만 등록 표시가 없습니다. 이전 기록 키를 복구하기 전에는 새로 등록할 수 없습니다.');
      const marker={schema:'jh-math-room/v1',label:label.trim(),studentEmail:email,recordKey:b64(crypto.getRandomValues(new Uint8Array(32))),createdAt:new Date().toISOString()};
      for(const name of ['과제','질문']){
        if(!items.some(f=>f.name===name&&f.mimeType===FOLDER))await this.create({name,mimeType:FOLDER,parents:[root.id],appProperties:{actor:admin?'teacher':'student'}});
      }
      const saved=await this.create({name:MARKER,parents:[root.id],mimeType:'application/json'},new Blob([JSON.stringify(marker)],{type:'application/json'}));
      return {folder:root.id,name:marker.label,studentEmail:marker.studentEmail,recordKey:marker.recordKey,markerId:saved.id};
    }
    async useRoom(room,admin=false){
      const verified=await this.inspectRoom(room.folder,admin);
      if(verified.unregistered||verified.markerId!==room.markerId||verified.recordKey!==room.recordKey)throw new Error('자료실 등록 상태가 변경되었습니다. 다시 연결해 주세요.');
      const next=new DriveStore(this.db,{clientId:this.config.clientId,folder:verified.folder,pass:verified.recordKey},this.token);
      next.account=this.account;next.room=verified;next.key='drive:'+verified.folder+':'+(this.account.permissionId||this.account.emailAddress.toLowerCase());
      return next;
    }

    async fetch(url,options={}){
      const timeout=typeof AbortSignal.timeout==='function'?AbortSignal.timeout(options.body instanceof Blob&&options.body.size>1000000?120000:25000):undefined;const res=await fetch(url,{signal:timeout,...options,headers:{Authorization:'Bearer '+this.token,...options.headers}});
      if(!res.ok){
        if(res.status===401)throw Object.assign(new Error('Google 로그인 시간이 만료되었습니다. 다시 연결하세요.'),{status:401});
        const error=await res.json().catch(()=>({}));throw Object.assign(new Error(error.error?.message||'Drive 요청 실패 ('+res.status+')'),{status:res.status});
      }return res;
    }
    async api(path,options={}){const r=await this.fetch('https://www.googleapis.com/drive/v3'+path,options);return r.status===204?null:r.json();}
    async children(parent){
      const result=[];let pageToken='';
      do{
        const p=new URLSearchParams({q:"'"+parent+"' in parents and trashed = false",fields:'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,appProperties,properties,description)',pageSize:'1000',supportsAllDrives:'true',includeItemsFromAllDrives:'true'});
        if(pageToken)p.set('pageToken',pageToken);
        const r=await this.api('/files?'+p);result.push(...r.files);pageToken=r.nextPageToken;
      }while(pageToken);return result;
    }
    async snapshot(){
      const nodes=[],events=[],queue=[{id:this.config.folder,parent:ROOT}];this.remote.clear();this.logId=null;
      for(const entry of queue){
        for(const f of await this.children(entry.id)){
          if(entry.parent===ROOT&&(f.name===MARKER||f.name===PROFILE))continue; if(entry.parent===ROOT&&f.name===LOGS&&f.mimeType===FOLDER){this.logId=f.id;continue;}
          const node={id:f.id,parent:entry.parent,kind:f.mimeType===FOLDER?(f.properties?.jhTask==='v1'?'task':'folder'):'file',name:f.name,mime:f.mimeType,size:Number(f.size||0),created:Date.parse(f.createdTime),modified:Date.parse(f.modifiedTime),actor:f.appProperties?.actor||'drive',description:f.description||'',deadline:f.properties?.jhDeadline||'',mode:['attack','stopwatch'].includes(f.properties?.jhMode)?f.properties.jhMode:'normal',minutes:Number(f.properties?.jhMinutes)||30,annotationOf:f.properties?.jhAnnotationOf||''};
          nodes.push(node);this.remote.set(node.id,node);if(node.kind==='folder'||node.kind==='task')queue.push({id:f.id,parent:f.id});
        }
      }
      let bad=0;
      if(this.logId){
        const logs=await this.children(this.logId);
        for(const f of logs.filter(f=>f.name.endsWith('.record'))){
          try {events.push(await unseal(await (await this.media(f.id)).text(),this.config.pass));}catch{bad++;}
        }
      }
      return {nodes,events,warning:bad?bad+'개의 기록을 읽지 못했습니다. 기록 암호 또는 파일 상태를 확인하세요.':''};
    }
    parent(id){return id===ROOT?this.config.folder:id;}
    async media(id){return (await this.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?alt=media&supportsAllDrives=true')).blob();}
    async blob(node){
      if(node.mime==='application/vnd.google-apps.document'||node.mime==='application/vnd.google-apps.spreadsheet'||node.mime==='application/vnd.google-apps.presentation'){
        return (await this.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(node.id)+'/export?mimeType=application%2Fpdf')).blob();
      }
      if(node.mime?.startsWith('application/vnd.google-apps.'))throw new Error('이 Google 전용 파일 형식은 현재 미리보기를 지원하지 않습니다.');
      return this.media(node.id);
    }
    async create(meta,blob){
      if(!blob)return this.api('/files?fields=id&supportsAllDrives=true',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(meta)});
      const boundary='portal_'+id().replaceAll('-','');
      const data=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',JSON.stringify(meta),'\r\n--'+boundary+'\r\nContent-Type: '+(blob.type||'application/octet-stream')+'\r\n\r\n',blob,'\r\n--'+boundary+'--\r\n']);
      return (await this.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body:data})).json();
    }
    async apply({puts=[],deletes=[],events=[]}){
      const mapping=new Map();
      for(const node of puts){
        const parent=this.parent(mapping.get(node.parent)||node.parent),old=this.remote.get(node.id);
        if(old){
          const q=new URLSearchParams({supportsAllDrives:'true'});
          if(node.parent!==old.parent){q.set('addParents',parent);q.set('removeParents',this.parent(old.parent));}
          const patch=node.kind==='task'?{name:node.name,description:node.description||'',properties:{jhTask:'v1'}}:{name:node.name};
          if(node.kind!=='folder'&&(node.deadline||'')!==(old.deadline||'')){patch.properties ||= {};patch.properties.jhDeadline=node.deadline||null;}
          if(node.kind!=='folder'&&((node.mode||'normal')!==(old.mode||'normal')||Number(node.minutes||30)!==Number(old.minutes||30))){patch.properties ||= {};patch.properties.jhMode=node.mode==='attack'||node.mode==='stopwatch'?node.mode:null;patch.properties.jhMinutes=node.mode==='attack'?String(node.minutes||30):null;}
          if(node.replaceBlob&&node.blob&&node.kind==='file'){await this.fetch('https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(node.id)+'?uploadType=media&supportsAllDrives=true',{method:'PATCH',headers:{'Content-Type':node.mime||'application/pdf'},body:node.blob});}
          await this.api('/files/'+encodeURIComponent(node.id)+'?'+q,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)});
        }else{
          const meta={name:node.name,parents:[parent],appProperties:{actor:node.actor||'drive'}};
          if(node.kind==='folder'||node.kind==='task')meta.mimeType=FOLDER; if(node.kind==='task'){meta.properties={jhTask:'v1'};meta.description=node.description||'';} if(node.kind!=='folder'&&node.deadline){meta.properties ||= {};meta.properties.jhDeadline=node.deadline;} if(node.kind!=='folder'&&(node.mode==='attack'||node.mode==='stopwatch')){meta.properties ||= {};meta.properties.jhMode=node.mode;if(node.mode==='attack')meta.properties.jhMinutes=String(node.minutes||30);} if(node.annotationOf){meta.properties ||= {};meta.properties.jhAnnotationOf=node.annotationOf;}
          const result=await this.create(meta,node.kind==='file'?node.blob:null);mapping.set(node.id,result.id);
        }
      }
      // Trash selected roots; descendants move with their folder.
      const set=new Set(deletes);
      for(const key of deletes){
        if(set.has(this.remote.get(key)?.parent))continue;
        await this.api('/files/'+encodeURIComponent(key)+'?supportsAllDrives=true',{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{"trashed":true}'});
      }
      for(const e of events)await this.record({...e,fileId:mapping.get(e.fileId)||e.fileId,taskId:mapping.get(e.taskId)||e.taskId});
    }
    async profile(){
      const file=(await this.children(this.config.folder)).find(f=>f.name===PROFILE);
      if(!file)return {};
      if(Number(file.size)>300000)throw new Error('프로필 파일이 너무 큽니다.');
      return JSON.parse(await (await this.media(file.id)).text());
    }
    async saveProfile(profile){
      const blob=new Blob([JSON.stringify(profile)],{type:'application/json'});
      const file=(await this.children(this.config.folder)).find(f=>f.name===PROFILE);
      if(file)await this.fetch('https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(file.id)+'?uploadType=media&supportsAllDrives=true',{method:'PATCH',headers:{'Content-Type':'application/json'},body:blob});
      else await this.create({name:PROFILE,parents:[this.config.folder],mimeType:'application/json'},blob);
    }
    async record(event,upsert=false){
      if(!this.logId){
        const known=(await this.children(this.config.folder)).find(f=>f.name===LOGS&&f.mimeType===FOLDER);
        this.logId=known?.id||(await this.create({name:LOGS,mimeType:FOLDER,parents:[this.config.folder]})).id;
      }
      const name=event.id+'.record';
      this.recordIds ||= new Map();
      let fileId=this.recordIds.get(event.id);
      if(!fileId){const found=(await this.children(this.logId)).find(f=>f.name===name);fileId=found?.id;}
      if(fileId&&!upsert)return;
      const blob=new Blob([await seal(event,this.config.pass)],{type:'application/octet-stream'});
      if(fileId){
        try{await this.fetch('https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(fileId)+'?uploadType=media&supportsAllDrives=true',{method:'PATCH',headers:{'Content-Type':'application/octet-stream'},body:blob,keepalive:blob.size<60000});}
        catch(e){if(e.status!==404)throw e;this.recordIds.delete(event.id);fileId=null;}
      }
      if(!fileId)fileId=(await this.create({name,parents:[this.logId]},blob)).id;
      this.recordIds.set(event.id,fileId);
    }
    async savePending(key,value){
      const sealed=await seal(value,this.config.pass);
      const tx=this.db.transaction('meta','readwrite'),complete=done(tx);
      tx.objectStore('meta').put({id:key,sealed});
      await complete;
    }
    async checkpoint(s,e){
      await this.savePending('pending-'+this.key+':'+s.id,{session:s,event:e,final:false});
      if(e)await this.record(e,true);
    }
    async recover(){
      const rows=await rq(this.db.transaction('meta','readonly').objectStore('meta').getAll());
      return Promise.all(rows.filter(x=>x.id.startsWith('pending-'+this.key+':')).map(async row=>{
        if(typeof row.sealed==='string')return unseal(row.sealed,this.config.pass);
        // Upgrade pending checkpoints written before browser-side encryption.
        const sealed=await seal(row.value,this.config.pass);
        const tx=this.db.transaction('meta','readwrite'),complete=done(tx),meta=tx.objectStore('meta');
        const current=await rq(meta.get(row.id));
        if(current&&JSON.stringify(current.value)===JSON.stringify(row.value))meta.put({id:row.id,sealed});
        await complete;
        return row.value;
      }));
    }
    async finish(e){
      const key='pending-'+this.key+':'+e.id;
      await this.savePending(key,{event:e,final:true});
      await this.record(e,true);
      const tx=this.db.transaction('meta','readwrite'),complete=done(tx);tx.objectStore('meta').delete(key);await complete;
    }
    disconnect(){if(this.token)google.accounts.oauth2.revoke(this.token,()=>{});this.token=null;this.config.pass='';}
  }
  window.PortalStore={ROOT,id,dbOpen,LocalStore,DriveStore,seal,unseal,validMarker,MARKER,parseFolderRoot};
})();
