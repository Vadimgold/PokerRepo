import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {api} from './api.mjs';

const db = new DatabaseSync(process.env.POKER_DB || 'river.sqlite');
db.exec('PRAGMA journal_mode=WAL');
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rooms'").get())
  db.exec(readFileSync(new URL('./drizzle/0000_rooms.sql',import.meta.url),'utf8'));
const localDB = {prepare(sql) {
  const stmt = db.prepare(sql);
  return {bind(...args) {return {
    first:()=>stmt.get(...args),run:()=>({meta:stmt.run(...args)})
  };}};
}};
const assets = {'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};
const port = Number(process.env.PORT || 5189);
const server = http.createServer(async (req,res)=>{
  try {
    const path = new URL(req.url,'http://localhost').pathname;
    if (path.startsWith('/api/')) {
      const chunks = []; let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length>4096) {res.writeHead(413).end();return;}
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      const response = await api(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers,body:req.method==='POST'?body:undefined}),localDB);
      res.writeHead(response.status,Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
    } else {
      const asset = assets[path] || ((path==='/' || /^\/t\/[a-f0-9]{32}\/?$/.test(path)) && ['index.html','text/html']);
      if (!asset) {res.writeHead(404).end();return;}
      res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8','Referrer-Policy':'no-referrer'});
      res.end(readFileSync(new URL('./web/'+asset[0],import.meta.url)));
    }
  } catch {res.writeHead(500).end();}
});
server.listen(port,process.env.POKER_BIND || '0.0.0.0',()=>console.log('River Poker: http://localhost:'+server.address().port));

