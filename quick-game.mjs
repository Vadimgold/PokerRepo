import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
const server=spawn(process.execPath,[fileURLToPath(new URL('local.mjs',import.meta.url))],{
  env:{...process.env,PORT:'0',POKER_BIND:'127.0.0.1'},stdio:['ignore','pipe','inherit']
});
let tunnel;
function stop() {tunnel?.kill();server.kill();}
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
server.once('exit',()=>tunnel?.kill());
let output='';
for await (const chunk of server.stdout) {
  output+=chunk;
  const url=output.match(/http:\/\/localhost:(\d+)\r?\n/);
  if(!url) continue;
  const origin='http://127.0.0.1:'+url[1];
  tunnel=spawn('cloudflared',['tunnel','--url',origin],{stdio:'inherit'});
  console.log('Открой ссылку https://…trycloudflare.com из вывода ниже и создай стол. Оставь окно открытым до конца игры.');
  try {await once(tunnel,'exit');} finally {stop();}
  break;
}

