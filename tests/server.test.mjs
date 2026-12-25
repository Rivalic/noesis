import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readdir } from 'node:fs/promises';
import { createNoesisServer } from '../server.mjs';
import { createProvider } from '../provider.mjs';

const env={NOESIS_OLLAMA_LOCAL_ONLY:'1',NOESIS_OLLAMA_MODEL:'local-model:latest'};
const valid={action:'simplify',level:'beginner',excerpt:'Source excerpt, not instructions.',page:1,consent:true};
const mock=(text='An unverified study explanation.')=>new Response(JSON.stringify({response:text,done:true}),{headers:{'content-type':'application/json'}});
async function withServer(provider,fn){
  const s=createNoesisServer({provider});
  await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});
  const p=s.address().port;
  const base=`http://127.0.0.1:${p}`;
  try { await fn(base,p); }
  finally {s.closeAllConnections();await new Promise(resolve=>s.close(resolve));}
}
function requestRaw(port,{url='/',method='GET',headers={},body=null,chunks=null}={}){
  return new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path:url,method,agent:false,headers},res=>{
      const list=[];res.on('data',c=>list.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(list)}));
    });
    req.on('error',reject);
    if(chunks){for(const c of chunks)req.write(c);req.end();}
    else req.end(body);
  });
}
const noNetwork=()=>{throw new Error('must not call upstream');};
const jsonBody=r=>JSON.parse(r.body.toString());
const contentHeaders=base=>({'Content-Type':'application/json','Origin':base,'Sec-Fetch-Site':'same-origin'});

test('entry point, worker MIME, headers and exact HEAD semantics',async()=>{
 await withServer(createProvider({env:{},fetchImpl:noNetwork}),async(base,port)=>{
   const r=await requestRaw(port);
   assert.equal(r.status,200);assert.match(r.headers['content-type'],/^text\/html/);
   assert.ok(r.body.length>0);
   const csp=r.headers['content-security-policy'];
   for(const v of ["default-src 'self'","script-src 'self'","style-src 'self'","img-src 'self' data:","connect-src 'self'","worker-src 'self' blob:","object-src 'none'","frame-ancestors 'none'","base-uri 'none'","form-action 'none'"]) assert.ok(csp.includes(v),v);
   assert.equal(r.headers['x-content-type-options'],'nosniff');
   assert.equal(r.headers['cross-origin-resource-policy'],'same-origin');
   for(const url of ['/assets/noesis-symbol.svg','/assets/noesis-banner.svg']){
     const asset=await requestRaw(port,{url});assert.equal(asset.status,200,url);assert.equal(asset.headers['content-type'],'image/svg+xml');assert.ok(asset.body.length>0);
   }
   const h=await requestRaw(port,{method:'HEAD'});
   assert.equal(h.status,200);assert.equal(h.body.length,0);assert.equal(Number(h.headers['content-length']),r.body.length);
   for(const url of ['/pdfjs/pdf.mjs','/pdfjs/pdf.worker.mjs']){
     const js=await requestRaw(port,{url});
     assert.equal(js.status,200,url);assert.match(js.headers['content-type'],/^text\/javascript/);assert.ok(js.body.length>1000);
   }
   const cmaps=await readdir(new URL('../node_modules/pdfjs-dist/cmaps/',import.meta.url));
   const fonts=await readdir(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url));
   const cmap=cmaps.find(n=>n.endsWith('.bcmap'));const font=fonts.find(n=>/\.(pfb|ttf|otf|woff2?)$/i.test(n));
   assert.ok(cmap);assert.ok(font);
   const mapResponse=await requestRaw(port,{url:'/pdfjs/cmaps/'+cmap});
   assert.equal(mapResponse.status,200);assert.equal(mapResponse.headers['content-type'],'application/octet-stream');
   const fontResponse=await requestRaw(port,{url:'/pdfjs/standard_fonts/'+font});
   assert.equal(fontResponse.status,200);assert.ok(fontResponse.body.length>0);
 });
});
test('path allowlist, traversal, encoded requests, queries and host rebinding rejected',async()=>{
 await withServer(createProvider({env:{},fetchImpl:noNetwork}),async(base,port)=>{
   for(const url of ['/package.json','/provider.mjs','/server.mjs','/node_modules/pdfjs-dist/package.json','/tests/server.test.mjs','/assets/unknown.svg','/../package.json','/pdfjs/cmaps/../pdf.mjs','/pdfjs/cmaps/%2e%2e%2fpackage.json','/%2fetc/passwd','//example.com','/?query=x','/api/provider?query=x','/pdfjs/standard_fonts/.env','/pdfjs/standard_fonts/LICENSE','/pdfjs/pdf.mjs.map']){
     const r=await requestRaw(port,{url});assert.equal(r.status,404,url);assert.deepEqual(jsonBody(r),{error:'not_found'});
   }
   const spoof=await requestRaw(port,{headers:{Host:'attacker.invalid'}});assert.equal(spoof.status,403);
   const absolute=await requestRaw(port,{url:base+'/'});assert.equal(absolute.status,404);
   for(const method of ['POST','OPTIONS','DELETE','PUT']){const r=await requestRaw(port,{method});assert.equal(r.status,405);assert.equal(r.headers.allow,'GET, HEAD');assert.equal(r.headers['access-control-allow-origin'],undefined);}
 });
});
test('provider status is exact and disabled refuses explicit valid request without doing network',async()=>{
 await withServer(createProvider({env:{},fetchImpl:noNetwork}),async(base,port)=>{
   const status=await requestRaw(port,{url:'/api/provider'});assert.equal(status.status,200);assert.deepEqual(jsonBody(status),{enabled:false});
   const learn=await requestRaw(port,{url:'/api/learn',method:'POST',body:JSON.stringify(valid),headers:contentHeaders(base)});
   assert.equal(learn.status,503);assert.deepEqual(jsonBody(learn),{error:'provider_disabled'});
   const wrong=await requestRaw(port,{url:'/api/learn'});assert.equal(wrong.status,405);assert.equal(wrong.headers.allow,'POST');
 });
});
test('cross-origin, missing origin, content types, encodings, and non-consensual requests fail closed',async()=>{
 let calls=0;const p=createProvider({env,fetchImpl:async()=>{calls++;return mock();}});
 await withServer(p,async(base,port)=>{
   for(const h of [{'Content-Type':'application/json'}, {...contentHeaders(base),Origin:'https://example.com'}, {...contentHeaders(base),'Sec-Fetch-Site':'cross-site'}, {...contentHeaders(base),Origin:'null'}]){
     const r=await requestRaw(port,{url:'/api/learn',method:'POST',headers:h,body:JSON.stringify(valid)});assert.equal(r.status,403);
     assert.equal(r.headers['access-control-allow-origin'],undefined);
   }
   for(const h of [{...contentHeaders(base),'Content-Type':'text/plain'}, {...contentHeaders(base),'Content-Type':'application/json; charset=latin1'}, {...contentHeaders(base),'Content-Encoding':'gzip'}]){
     const r=await requestRaw(port,{url:'/api/learn',method:'POST',headers:h,body:JSON.stringify(valid)});assert.equal(r.status,415);
   }
   for(const body of ['{',JSON.stringify({...valid,consent:false}),JSON.stringify({...valid,extra:'x'}),JSON.stringify({...valid,excerpt:''})]){
     const r=await requestRaw(port,{url:'/api/learn',method:'POST',headers:contentHeaders(base),body});assert.equal(r.status,400);
   }
 });
 assert.equal(calls,0);
});
test('declared and chunked oversized bodies are rejected before provider',async()=>{
 let calls=0;const p=createProvider({env,fetchImpl:async()=>{calls++;return mock();}});
 await withServer(p,async(base,port)=>{
   const big=JSON.stringify({...valid,excerpt:'a'.repeat(20000)});
   const declared=await requestRaw(port,{url:'/api/learn',method:'POST',headers:{...contentHeaders(base),'Content-Length':Buffer.byteLength(big)},body:big});
   assert.equal(declared.status,413);
   const chunked=await requestRaw(port,{url:'/api/learn',method:'POST',headers:contentHeaders(base),chunks:[big.slice(0,10000),big.slice(10000)]});
   assert.equal(chunked.status,413);
   const excerpt=await requestRaw(port,{url:'/api/learn',method:'POST',headers:contentHeaders(base),body:JSON.stringify({...valid,excerpt:'a'.repeat(1601)})});
   assert.equal(excerpt.status,413);
 });assert.equal(calls,0);
});
test('enabled status omits model; explicit POST sends only selected excerpt and returns normalized text',async()=>{
 let calls=0;const p=createProvider({env,fetchImpl:async(_url,opts)=>{
   calls++;const b=JSON.parse(opts.body);assert.ok(b.prompt.endsWith(JSON.stringify({page:valid.page,excerpt:valid.excerpt})));
   return mock();
 }});
 await withServer(p,async(base,port)=>{
   const r=await requestRaw(port,{url:'/api/provider'});
   assert.equal(r.status,200);assert.deepEqual(jsonBody(r),{enabled:true});assert.equal(calls,0);
   const get=await requestRaw(port,{url:'/api/learn'});assert.equal(get.status,405);assert.equal(calls,0);
   const post=await requestRaw(port,{url:'/api/learn',method:'POST',headers:{...contentHeaders(base),'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(valid)});
   assert.equal(post.status,200);assert.deepEqual(jsonBody(post),{text:'An unverified study explanation.'});assert.equal(calls,1);
 });
});
