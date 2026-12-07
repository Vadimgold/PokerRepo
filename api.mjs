import {GameError,roomState,join,manage,removeSeat,act,view,advanceClock} from './engine.mjs';

function reply(data, status=200) {
  return Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Table-Time':String(Date.now())}});
}

export async function api(request, db) {
  try {
    const url = new URL(request.url);
    const route = /^\/api\/rooms(?:\/([a-f0-9]{32}))?$/.exec(url.pathname);
    if (!route) return reply({error:'Стол не найден.'},404);
    const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) return reply({error:'Для входа требуется ключ игрока.'},401);
    const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),
      b=>b.toString(16).padStart(2,'0')).join('');
    let body = {};
    if (request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > 4096) return reply({error:'Слишком большой запрос.'},413);
      try { body = JSON.parse(raw); } catch { return reply({error:'Некорректный запрос.'},400); }
      if (!body || typeof body !== 'object') return reply({error:'Некорректный запрос.'},400);
    } else if (request.method !== 'GET') return reply({error:'Метод недоступен.'},405);
    if (!route[1]) {
      if (request.method !== 'POST') return reply({error:'Нужна ссылка на стол.'},404);
      const id = crypto.randomUUID().replaceAll('-','');
      const r = roomState(body.blind, body.buyIn, body.mode);
      join(r,key,body.name);
      await db.prepare('INSERT INTO rooms (id, version, state) VALUES (?, 1, ?)').bind(id,JSON.stringify(r)).run();
      return reply({id,state:view(r,key,1)},201);
    }
    const id = route[1];
    const readRoom = () => db.prepare('SELECT version,state FROM rooms WHERE id=?').bind(id).first();
    const saveRoom = (room,version) => db.prepare('UPDATE rooms SET state=?,version=version+1 WHERE id=? AND version=?').bind(JSON.stringify(room),id,version).run();
    let row = await readRoom();
    if (!row) return reply({error:'Стол по этой ссылке не найден.'},404);
    let r = JSON.parse(row.state);
    const removed = () => reply({removed:true,error:'Администратор удалил тебя из этого лобби.'},403);
    if (r.blocked?.includes(key)) return removed();
    let me = r.players.findIndex(p=>p.key === key);
    if (me >= 0 && advanceClock(r)) {
      const result = await saveRoom(r,row.version);
      if (result.meta.changes === 1) row.version++;
      else {
        row = await readRoom();
        r = JSON.parse(row.state);
        if (r.blocked?.includes(key)) return removed();
        me = r.players.findIndex(p=>p.key === key);
      }
      if (body.move === 'timeout' && me >= 0) return reply({state:view(r,key,row.version)});
    }
    if (request.method === 'GET') {
      if (me < 0) return reply({join:true,mode:r.mode || 'holdem',blind:r.blind,buyIn:r.buyIn,count:r.players.length});
      if (url.searchParams.get('v') === String(row.version)) return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
      return reply({state:view(r,key,row.version)});
    }
    if (body.move === 'join') {
      if (me >= 0) return reply({state:view(r,key,row.version)});
      join(r,key,body.name);
    } else {
      if (me < 0) return reply({error:'Ты не за этим столом.'},403);
      if (row.version !== body.version) return reply({error:'Стол уже обновился. Проверь текущий ход.'},409);
      if (['start','pause','resume','kick','restart'].includes(body.move)) {
        if (me!==0) return reply({error:'Только администратор управляет столом.'},403);
        manage(r,me,body.move,body.target);
      }
      else if (body.move === 'rebuy') {
        if (r.players[me].chips || (r.stage !== 0 && r.stage !== 5)) throw new GameError('Новый стек доступен между раздачами игроку без фишек.');
        r.players[me].chips = r.buyIn; r.players[me].status = 'Новый стек';
      } else if (body.move === 'leave') {
        if (r.stage !== 0 && r.stage !== 5) throw new GameError('Покинуть место можно между раздачами.');
        removeSeat(r,me);
      } else if (body.move === 'timeout') {
        throw new GameError('Время хода ещё не истекло.');
      } else act(r,me,body.move,body.amount);
    }
    const saved = await saveRoom(r,row.version);
    if (saved.meta.changes !== 1) return reply({error:'Стол обновился. Повтори действие.'},409);
    return reply(body.move === 'leave' ? {left:true} : {state:view(r,key,row.version+1)});
  } catch (e) {
    if (e instanceof GameError) return reply({error:e.message},400);
    console.error('Room storage unavailable',e.name);
    return reply({error:'Не удалось получить подтверждение сервера. Обновляем стол.'},503);
  }
}

