const $ = id => document.getElementById(id);
const tableFromPath = location.pathname.match(/^\/t\/([a-f0-9]{32})\/?$/);
let roomId = tableFromPath?.[1], state, busy = false, timer, noticeTimer;
let seatToken = localStorage.getItem('river.key');
if (!/^[a-f0-9]{64}$/.test(seatToken || '')) {
  seatToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), v=>v.toString(16).padStart(2,'0')).join('');
  localStorage.setItem('river.key',seatToken);
}
const fmt = n=>n.toLocaleString('ru-RU');
function el(tag,text,cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function btn(label,fn,cls='secondary') {
  const b=el('button',label,cls); b.type='button'; b.onclick=fn; return b;
}
function notify(msg) {
  clearTimeout(noticeTimer); $('message').textContent=msg; $('message').hidden=false;
  noticeTimer=setTimeout(()=>$('message').hidden=true,5000);
}
async function request(body, since) {
  const path='/api/rooms'+(roomId?'/'+roomId:'')+(since?'?v='+since:'');
  const res=await fetch(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+seatToken,...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):null,cache:'no-store'});
  if (res.status===204) return {};
  const data=await res.json();
  if (!res.ok) throw new Error(data.error || 'Сервер недоступен.');
  return data;
}
function schedule() {
  clearTimeout(timer);
  if (roomId && !document.hidden) timer=setTimeout(refresh,state?1800:4500);
}
async function refresh() {
  if (!roomId || busy) return;
  try {
    const data=await request(null,state?.version);
    $('connection').textContent='';
    if (data.state) show(data.state);
    else if (data.join) {
      $('form-title').textContent='Занять место'; $('enter').textContent='Войти за стол';
      $('intro').textContent='Игроков: '+data.count+'/9 · Стек '+fmt(data.buyIn)+' · Блайнды '+data.blind/2+'/'+data.blind;
      $('enter').disabled=false;
    } else updateTimeout();
  } catch(e) {
    if (state) $('connection').textContent='Связь прервана. Восстанавливаем соединение…';
    else { $('intro').textContent=e.message; $('enter').disabled=true; }
  } finally { schedule(); }
}
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if (!document.hidden) refresh();});
window.addEventListener('online',refresh);
async function submit(body) {
  if (busy) return;
  busy=true; clearTimeout(timer); $('enter').disabled=true;
  $('actions').inert=true;
  try {
    const data=await request(body);
    if (data.left) {localStorage.removeItem('river.last');location.assign('/');return;}
    if (data.id) {roomId=data.id;history.replaceState(null,'','/t/'+roomId);}
    show(data.state);
  } catch(e) {notify(e.message);}
  finally {busy=false;$('enter').disabled=false;$('actions').inert=false;if(roomId) await refresh();}
}
function move(type,amount) {return submit({move:type,amount,version:state.version});}
$('entry').onsubmit=e=>{
  e.preventDefault();const name=$('nick').value.trim();if (!name) {notify('Введи ник.');return;}
  localStorage.setItem('river.name',name);
  submit(roomId?{move:'join',name}:{name,buyIn:Number($('buyin').value),blind:Number($('blind').value)});
};
$('nick').value=localStorage.getItem('river.name') || '';
$('invite').onclick=async ()=>{
  const link=location.origin+'/t/'+roomId;
  try {await navigator.clipboard.writeText(link);notify('Ссылка на стол скопирована.');}
  catch {window.prompt('Скопируй ссылку на стол',link);}
};
const ranks=['2','3','4','5','6','7','8','9','10','J','Q','K','A'], suits=['♣','♦','♥','♠'];
function card(value) {
  if (value==null) {const n=el('span',undefined,'card empty');n.setAttribute('aria-hidden','true');return n;}
  const suit=Math.floor(value/13), n=el('span',undefined,'card'+([1,2].includes(suit)?' red':''));
  n.append(el('b',ranks[value%13]),el('i',suits[suit]));return n;
}
function show(snapshot) {
  if (state && snapshot.version<=state.version) return;
  state=snapshot; localStorage.setItem('river.last',roomId);
  $('lobby').hidden=true;$('room').hidden=false;
  $('hand').textContent=(state.hand?'Раздача №'+state.hand:'Лобби')+' · Блайнды '+state.blind/2+'/'+state.blind;
  $('seats').replaceChildren(...state.players.map((p,i)=>{
    const seat=el('div',undefined,'seat'+(i===state.actor?' active':'')+(p.folded?' folded':''));
    seat.append(el('b',p.name+(i===state.me?' · ты':'')),el('span',fmt(p.chips)),el('small',(state.button===i?'D · ':'')+p.status));
    if (state.stage===5 && i!==state.me && p.cards.some(c=>c!=null))
      seat.append(el('span',p.cards.map(c=>ranks[c%13]+suits[Math.floor(c/13)]).join(' '),'revealed'));
    return seat;
  }));
  $('street').textContent=state.stageName;
  $('board').replaceChildren(...Array.from({length:5},(_,i)=>card(state.board[i])));
  $('pocket').replaceChildren(...Array.from({length:2},(_,i)=>card(state.players[state.me].cards[i])));
  $('pot').textContent=state.stage===5?'Раздача завершена':'Банк · '+fmt(state.pot);
  $('log').replaceChildren(...state.log.map(line=>el('li',line)));
  renderActions();
}
function updateTimeout() {
  const b=$('timeout'); if(b) b.hidden=Date.now()<state.deadline;
}
function renderActions() {
  const area=$('actions');area.replaceChildren();
  const player=state.players[state.me];
  if (state.stage===0 || state.stage===5) {
    area.append(el('h2',state.stage===5?'Итог раздачи':'Сбор игроков'));
    for (const win of state.payouts) area.append(el('p',win.name+' +'+fmt(win.amount)+' · '+win.label,'win'));
    const ready=state.players.filter(p=>p.chips>0).length>=2;
    if (!ready) area.append(el('p','Для начала нужны два игрока с фишками.','small-info'));
    if (!player.chips) area.append(btn('Получить '+fmt(state.buyIn)+' фишек',()=>move('rebuy'),'secondary wide'));
    const deal=btn(state.hand?'Следующая раздача':'Начать раздачу',()=>move('start'),'main-button wide');
    deal.disabled=!ready;area.append(deal,btn('Покинуть стол',()=>move('leave'),'secondary wide'));
    return;
  }
  if (!state.legal) {
    area.append(el('h2','Ходит '+state.players[state.actor].name));
    area.append(el('p',!player.cards.length?'Ты присоединишься к следующей раздаче.':player.folded?'Ты сбросил карты.':!player.chips?'Ты в олл-ине.':'Ждём решения игрока.','small-info'));
    const skip=btn('Завершить просроченный ход',()=>move('timeout'));skip.id='timeout';area.append(skip);updateTimeout();return;
  }
  const l=state.legal;
  area.append(el('h2','Твой ход'));
  const row=el('div',undefined,'button-row');
  row.append(btn('Фолд',()=>move('fold')),btn(l.call?'Колл '+fmt(l.call):'Чек',()=>move('call'),'main-button'));area.append(row);
  if (!l.raise) return;
  const label=el('label',state.bet?'Повысить до':'Размер ставки');
  const input=el('input');input.type='number';input.min=l.min;input.max=l.max;input.step=1;
  const slider=el('input');slider.type='range';slider.min=l.min;slider.max=l.max;slider.step=1;slider.setAttribute('aria-label','Размер ставки');
  const confirm=btn('',()=>{if(input.reportValidity()) move('raise',Number(input.value));},'main-button wide');
  function select(value) {
    const n=Math.min(l.max,Math.max(l.min,Math.round(value)));slider.value=n;input.value=n;
    confirm.textContent=(n===l.max?'Олл-ин до ':state.bet?'Повысить до ':'Поставить ')+fmt(n);confirm.disabled=false;
  }
  input.required=true;
  input.oninput=()=>{if(input.checkValidity()) select(Number(input.value)); else confirm.disabled=true;};
  slider.oninput=()=>select(Number(slider.value));label.append(input);
  const presets=el('div',undefined,'presets');
  for (const factor of [1.5,2,3]) presets.append(btn('×'+String(factor).replace('.',','),()=>select(state.pot*factor),'small'));
  presets.append(btn('Олл-ин',()=>select(l.max),'small'));
  area.append(label,slider,el('span','Быстрая ставка от банка','small-info'),presets,confirm);select(l.min);
}
if(roomId) {
  $('settings').hidden=true;$('form-title').textContent='Занять место';$('intro').textContent='Подключаемся к столу…';
  $('enter').disabled=true;$('enter').textContent='Войти за стол';refresh();
} else {
  const last=localStorage.getItem('river.last');
  if (/^[0-9a-f]{32}$/.test(last || '')) {$('resume').href='/t/'+last;$('resume').hidden=false;}
}

