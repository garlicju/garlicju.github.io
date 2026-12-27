// Local, dependency-free HTTP preview. This file is not needed by GitHub Pages.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const port = Number(process.env.PORT || 8000);
const allowedRoot = new Set([
  'index.html','portal.html','resume.html','legacy-original.html',
  'styles.css','tutor.css','tutor.js','portal.css','portal.js',
  'portal-store.js','portal-learning.js','portal-config.js','portal-media.js'
]);
const types = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.png':'image/png','.jpg':'image/jpeg',
  '.jpeg':'image/jpeg','.svg':'image/svg+xml','.webp':'image/webp',
  '.pdf':'application/pdf','.mp4':'video/mp4','.webm':'video/webm',
  '.woff':'font/woff','.woff2':'font/woff2'
};
const server = http.createServer(async (req,res)=>{
  const fail = status => {res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8'});res.end(String(status));};
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  try {
    let name=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname).replace(/^\/+/,'');
    if (!name) name='index.html';
    if (name.includes('\\') || name.includes('\0') || name.split('/').some(x=>x==='..'||x.startsWith('.'))) return fail(403);
    if (!allowedRoot.has(name) && !name.startsWith('assets/') && !name.startsWith('portfolio/')) return fail(404);
    const file=await fs.promises.realpath(path.join(root,name));
    const relative=path.relative(root,file);
    if(relative.startsWith('..')||path.isAbsolute(relative)||!types[path.extname(file).toLowerCase()])return fail(403);
    const stat=await fs.promises.stat(file);
    if(!stat.isFile())return fail(404);
    res.writeHead(200,{'Content-Type':types[path.extname(file).toLowerCase()],'Content-Length':stat.size,'Cache-Control':'no-store','Referrer-Policy':'strict-origin-when-cross-origin'});
    if(req.method==='HEAD')return res.end();
    fs.createReadStream(file).pipe(res);
  } catch { fail(404); }
});
server.listen(port,'127.0.0.1',()=>console.log('Local site preview: http://127.0.0.1:'+server.address().port+'/'));
