import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
const read = path=>readFile(path,'utf8');
const assets = {};
for (const [key,file,type] of [['/','index.html','text/html'],['/style.css','style.css','text/css'],['/app.js','app.js','text/javascript']])
  assets[key] = [await read('web/'+file),type+'; charset=utf-8'];
const engine = (await read('engine.mjs')).replace(/^export /gm,'');
const api = (await read('api.mjs')).replace(/^import .*?;\s*/,'').replace(/^export /gm,'');
const worker = `
const assets = ${JSON.stringify(assets)};
export default {async fetch(request, env) {
  const path = new URL(request.url).pathname;
  if (path.startsWith('/api/')) return api(request,env.DB);
  const asset = assets[path] || (/^\\/t\\/[a-f0-9]{32}\\/?$/.test(path) && assets['/']);
  if (!Array.isArray(asset)) return new Response('Not found',{status:404});
  return new Response(asset[0],{headers:{'Content-Type':asset[1],'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
}};
`;
await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js',[engine,api,worker].join('\n'));
try {
  await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
} catch (error) {
  // The standalone Workers package can be deployed without a Sites manifest.
  if (error.code !== 'ENOENT') throw error;
}

