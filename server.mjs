import http from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProvider, SafeProviderError, validateLearnRequest } from './provider.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 16384;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const STATIC = new Map([
  ['/','index.html'],['/index.html','index.html'],['/styles.css','styles.css'],
  ['/app.mjs','app.mjs'],['/study-engine.mjs','study-engine.mjs'],['/demo.mjs','demo.mjs'],
  ['/pdf-loader.mjs','pdf-loader.mjs'],['/assets/noesis-symbol.svg','assets/noesis-symbol.svg'],
  ['/fixtures/noesis-demo.pdf','fixtures/noesis-demo.pdf'],['/assets/noesis-banner.svg','assets/noesis-banner.svg'],
  ['/pdfjs/pdf.mjs','node_modules/pdfjs-dist/build/pdf.mjs'],
  ['/pdfjs/pdf.worker.mjs','node_modules/pdfjs-dist/build/pdf.worker.mjs']
]);
const EXTRA = new Map([
  ['cmaps',new Set(['.bcmap'])],['standard_fonts',new Set(['.pfb','.ttf','.otf','.woff','.woff2'])],
  ['iccs',new Set(['.icc'])],['wasm',new Set(['.wasm'])]
]);
const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml',
  '.bcmap':'application/octet-stream','.pfb':'application/octet-stream',
  '.ttf':'font/ttf','.otf':'font/otf','.woff':'font/woff','.woff2':'font/woff2',
  '.icc':'application/vnd.iccprofile','.wasm':'application/wasm','.pdf':'application/pdf'
};
const ERR_HTTP = {
  provider_disabled:503, invalid_request:400, forbidden:403, busy:429, timeout:504,
  provider_unavailable:502, invalid_output:502, too_large:413, unsupported_media_type:415,
  method_not_allowed:405, not_found:404
};
const headers = {
  'Content-Security-Policy':CSP,'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'no-store',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
};
function respond(res,status,type,payload,isHead=false){
  if (res.destroyed || res.writableEnded) return;
  const data=Buffer.isBuffer(payload)?payload:Buffer.from(payload);
  res.writeHead(status,{...headers,'Content-Type':type,'Content-Length':data.byteLength});
  res.end(isHead?undefined:data);
}
function json(res,status,body,isHead=false){respond(res,status,'application/json; charset=utf-8',JSON.stringify(body),isHead);}
function reject(res,code,isHead=false){json(res,ERR_HTTP[code]??500,{error:code},isHead);}
function methodNotAllowed(res,allow,isHead=false){res.setHeader('Allow',allow);reject(res,'method_not_allowed',isHead);}
function publicRelativePath(rawUrl){
  if (STATIC.has(rawUrl)) return STATIC.get(rawUrl);
  const match=/^\/pdfjs\/(cmaps|standard_fonts|iccs|wasm)\/([A-Za-z0-9][A-Za-z0-9._-]{0,110})$/.exec(rawUrl);
  if (!match||match[2].includes('..')||!EXTRA.get(match[1]).has(path.extname(match[2]).toLowerCase())) return null;
  return `node_modules/pdfjs-dist/${match[1]}/${match[2]}`;
}
function inside(root,file) {
  const rel=path.relative(root,file);
  return rel!==''&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith(`..${path.sep}`);
}
async function serveStatic(root,rawUrl,res,isHead){
  const relative=publicRelativePath(rawUrl);
  if (!relative){reject(res,'not_found',isHead);return;}
  try {
    const base = await realpath(root);
    const target=path.resolve(base,relative);
    if (!inside(base,target)){reject(res,'not_found',isHead);return;}
    const actual=await realpath(target);
    // Do not follow symlinks/junctions outside the trusted local project.
    // Also reject file aliases elsewhere inside the workspace.
    if (!inside(base,actual)||path.relative(target,actual)!==''){reject(res,'not_found',isHead);return;}
    const info=await stat(actual);
    if(!info.isFile()){reject(res,'not_found',isHead);return;}
    const type=MIME[path.extname(relative).toLowerCase()];
    if(!type){reject(res,'not_found',isHead);return;}
    if(isHead){
      res.writeHead(200,{...headers,'Content-Type':type,'Content-Length':info.size});res.end();
    } else respond(res,200,type,await readFile(actual));
  } catch {reject(res,'not_found',isHead);}
}
function readJSON(req,signal){
  return new Promise((resolve,rejectBody)=>{
    const chunks=[];let bytes=0,settled=false;
    const fail=code=>{
      if(settled)return;
      settled=true;
      cleanup();
      // Drain without buffering any further bytes.
      req.once('error',()=>{});req.resume();rejectBody(new SafeProviderError(code));
    };
    const onData=chunk=>{
      bytes+=chunk.byteLength;
      if(bytes>MAX_BODY){fail('too_large');return;}
      chunks.push(chunk);
    };
    const onError=()=>fail('invalid_request');
    const onTimeout=()=>fail('timeout');
    const onEnd=()=>{
      if(settled)return;
      try{
        const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes));
        const value=JSON.parse(text);
        settled=true;cleanup();resolve(value);
      }catch{fail('invalid_request');}
    };
    const cleanup=()=>{
      req.removeListener('data',onData);req.removeListener('end',onEnd);
      req.removeListener('error',onError);req.removeListener('aborted',onError);
      signal?.removeEventListener('abort',onTimeout);
    };
    req.on('data',onData);req.once('end',onEnd);req.once('error',onError);req.once('aborted',onError);
    if(signal?.aborted)onTimeout();else signal?.addEventListener('abort',onTimeout,{once:true});
  });
}
function originMatches(req){
  const p=req.socket.localPort;
  // Bind IPv4 numeric loopback and only accept its precise Host. This avoids
  // external DNS alias/rebinding to a local API and cross-origin POSTs.
  if(req.headers.host!==`127.0.0.1:${p}`)return false;
  return true;
}
function postOriginMatches(req){
  return req.headers.origin===`http://127.0.0.1:${req.socket.localPort}` &&
    (!req.headers['sec-fetch-site']||req.headers['sec-fetch-site']==='same-origin');
}
export function createNoesisServer({root=ROOT,provider=createProvider()}={}){
  const server=http.createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:8000}, async (req,res)=>{
    const method=req.method,rawUrl=req.url,isHead=method==='HEAD';
    // Treat all malformed/encoded/query URLs as not-found rather than decoding.
    if(!originMatches(req)){reject(res,'forbidden',isHead);return;}
    if(typeof rawUrl!=='string'||!rawUrl.startsWith('/')||/[?#%\\]/.test(rawUrl)||rawUrl.includes('//')){reject(res,'not_found',isHead);return;}
    if(rawUrl==='/api/provider'){
      if(method!=='GET'&&method!=='HEAD'){methodNotAllowed(res,'GET, HEAD',isHead);return;}
      json(res,200,{enabled:provider.enabled===true},isHead);return;
    }
    if(rawUrl==='/api/learn'){
      if(method!=='POST'){methodNotAllowed(res,'POST',isHead);return;}
      if(!postOriginMatches(req)){req.resume();reject(res,'forbidden');return;}
      if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(req.headers['content-type']||'').trim()) || req.headers['content-encoding'] && req.headers['content-encoding']!=='identity'){
        req.resume();reject(res,'unsupported_media_type');return;
      }
      const length=req.headers['content-length'];
      if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>MAX_BODY)){req.resume();reject(res,'too_large');return;}
      const caller=new AbortController();
      const aborted=()=>caller.abort();
      req.once('aborted',aborted);res.once('close',aborted);
      const bodyDeadline = setTimeout(aborted,10000);
      try{
        const body=await readJSON(req,caller.signal);
        clearTimeout(bodyDeadline);
        const request=validateLearnRequest(body);
        if(!provider.enabled){reject(res,'provider_disabled');return;}
        if(caller.signal.aborted){reject(res,'timeout');return;}
        const result=await provider.learn(request,caller.signal);
        if(!caller.signal.aborted)json(res,200,{text:result.text});
      }catch(e){
        const code=e instanceof SafeProviderError && Object.hasOwn(ERR_HTTP,e.code)? e.code : 'provider_unavailable';
        reject(res,code);
      }finally{
        clearTimeout(bodyDeadline);req.removeListener('aborted',aborted);res.removeListener('close',aborted);
      }
      return;
    }
    if(method!=='GET'&&method!=='HEAD'){methodNotAllowed(res,'GET, HEAD',isHead);return;}
    await serveStatic(root,rawUrl,res,isHead);
  });
  server.maxRequestsPerSocket=100;
  server.keepAliveTimeout=5000;
  server.on('clientError',(_err,socket)=>{if(socket.writable)socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');});
  return server;
}

function runCLI(){
  const arg=process.argv[2]??'4174';
  if(!/^\d{1,5}$/.test(arg)||Number(arg)<1024||Number(arg)>65535||process.argv.length>3){
    console.error('Usage: node server.mjs [port 1024–65535]');process.exitCode=1;return;
  }
  const server=createNoesisServer();
  server.on('error',()=>{console.error('NOESIS could not start on the requested local port.');process.exitCode=1;});
  server.listen(Number(arg),'127.0.0.1',()=>console.log(`NOESIS is available at http://127.0.0.1:${arg}/`));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))runCLI();
