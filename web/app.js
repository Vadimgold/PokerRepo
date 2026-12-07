const $ = id => document.getElementById(id);
const tableFromPath = location.pathname.match(/^\/t\/([a-f0-9]{32})\/?$/);
let roomId = tableFromPath?.[1], state, busy = false, timer, noticeTimer;
let seatToken = localStorage.getItem('river.key');
if (!/^[a-f0-9]{64}$/.test(seatToken || '')) {
  seatToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), v=>v.toString(16).padStart(2,'0')).join('');
  localStorage.setItem('river.key',seatToken);
}

// После замены звуков установи true. Все точки воспроизведения отмечены «ЗВУК».
const TABLE_AUDIO_ENABLED = false;
let audio, shuffleBuffer, slideBuffer;
let pendingDeal = 0;
let clockOffset = 0;
const tableNow = () => Date.now() + clockOffset;
let soundOn = TABLE_AUDIO_ENABLED && localStorage.getItem('river.sound') !== 'off';
let lastTurn = '', lastTick = -1;
function reflectSound() {
  $('sound').textContent = !soundOn ? 'Звук выключен' : canPlay() ? 'Звук включён' : 'Включить звук';
  $('sound').setAttribute('aria-pressed',String(Boolean(canPlay())));
}
async function unlockSound() {
  if (!soundOn) return;
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return;
  try {
    audio ||= new Context();
    if (audio.state !== 'running') await audio.resume();
    reflectSound();
    if (pendingDeal && performance.now()-pendingDeal<2000 && canPlay()) playDeal();
  } catch { /* The next gesture can unlock audio on mobile browsers. */ }
}
function unlockFromTable(event) {
  if (!event.target.closest('#sound')) unlockSound();
}
if (TABLE_AUDIO_ENABLED) {
  $('sound').hidden=false;
  document.addEventListener('pointerdown',unlockFromTable,{passive:true});
  document.addEventListener('pointerup',unlockFromTable,{passive:true});
  document.addEventListener('keydown',unlockFromTable);
  $('sound').onclick=async ()=>{
    soundOn=!canPlay();
    localStorage.setItem('river.sound',soundOn?'on':'off');reflectSound();
    // ЗВУК: образец тасовки при включении звука.
    if (soundOn) {await unlockSound();playCards(true);}
    else if (audio) await audio.suspend().catch(()=>{});
  };
  reflectSound();
}
function canPlay() {return soundOn && audio?.state==='running';}
function tone(frequency,delay,duration,volume) {
  if (!canPlay()) return;
  const now=audio.currentTime+delay,osc=audio.createOscillator(),gain=audio.createGain();
  osc.type='sine';osc.frequency.value=frequency;
  gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(volume,now+.011);
  gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
  osc.connect(gain);gain.connect(audio.destination);osc.start(now);osc.stop(now+duration+.01);
  osc.onended=()=>{osc.disconnect();gain.disconnect();};
}
function makeCardAudio(shuffle) {
  const rate=audio.sampleRate;
  const duration=shuffle ? .9 : .24;
  const buffer=audio.createBuffer(1,Math.ceil(rate*duration),rate);
  const samples=buffer.getChannelData(0);
  function scrape(start,duration,pitch,volume) {
    const offset=Math.round(start*rate),length=Math.round(duration*rate);
    let low=0,previous=0;
    for(let i=0;i<length && offset+i<samples.length;i++) {
      const progress=i/length, time=i/rate;
      const noise=Math.random()*2-1;
      low+=.32*(noise-low);
      const paper=low+.24*(noise-previous);
      const snap=Math.sin(2*Math.PI*pitch*time)*Math.exp(-70*time);
      const envelope=Math.min(1,time/.003)*(1-progress)**1.3;
      samples[offset+i]+=volume*envelope*(paper+.42*snap);
      previous=noise;
    }
  }
  if (shuffle) {
    scrape(0,.23,260,.48);
    for(let i=0;i<27;i++) scrape(.15+i*.013+i*i*.00028,.046,380+i*11,.63);
    scrape(.73,.15,210,.7);
  } else {
    scrape(0,.19,450,.83);
    scrape(.155,.08,235,.78);
  }
  let peak=0;
  for(const sample of samples) peak=Math.max(peak,Math.abs(sample));
  for(let i=0;i<samples.length;i++) samples[i]*=.82/peak;
  return buffer;
}
function playCards(shuffle,delay=0) {
  if (!canPlay()) return;
  const source=audio.createBufferSource();
  source.buffer=shuffle ? (shuffleBuffer ||= makeCardAudio(true)) : (slideBuffer ||= makeCardAudio(false));
  source.playbackRate.value=.97+Math.random()*.06;
  source.connect(audio.destination);source.start(audio.currentTime+delay);
  source.onended=()=>source.disconnect();
}
function playDeal() {
  pendingDeal=0;
  // ЗВУК: тасовка колоды в начале раздачи.
  playCards(true);
  // ЗВУК: сдача двух карманных карт.
  playCards(false,.92);playCards(false,1.15);
}
function tableSounds(previous,current) {
  if (!TABLE_AUDIO_ENABLED) return;
  const dealing=previous && current.hand>previous.hand;
  if (dealing) {
    if (canPlay()) playDeal();
    else if (soundOn) pendingDeal=performance.now();
  } else if (previous && current.hand===previous.hand && current.board.length>previous.board.length) {
    // ЗВУК: открытие каждой общей карты, в том числе после олл-ина.
    for (let i=previous.board.length;i<current.board.length;i++)
      playCards(false,(i-previous.board.length)*.16);
  }
  const turn=current.actor===current.me && current.legal ?
    [current.hand,current.stage,current.actor,current.deadline].join('/') : '';
  if (turn!==lastTurn) {
    lastTurn=turn;lastTick=-1;
    if (turn && current.deadline>tableNow()) {
      const delay=dealing ? 1.42 : .06;
      // ЗВУК: очередь игрока принимать решение.
      tone(554,delay,.13,.085);tone(831,delay+.13,.22,.075);
    }
  }
}
function updateClock() {
  if (!state || state.pausedAt || state.actor<0 || !state.deadline) return;
  const remaining=Math.max(0,state.deadline-tableNow());
  const secs=Math.ceil(remaining/1000);
  const label=$('clock');
  if(label) {
    label.textContent=Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0');
    label.classList.toggle('urgent',secs<=10);
    const bar=$('turn-bar');
    bar.style.setProperty('--remaining',Math.min(1,remaining/40000));
    bar.classList.toggle('urgent',secs<=10);
  }
  if(lastTurn && lastTick!==secs && !$('connection').textContent) {
    // ЗВУК: предупреждение за десять секунд и отсчёт последних пяти.
    if(secs>0 && secs<=10 && (lastTick>10 || lastTick<0 || secs<=5)) tone(secs>5?700:940,0,.09,.10);
    // ЗВУК: время хода истекло.
    if(secs===0 && lastTick>0) tone(415,0,.17,.07);
  }
  lastTick=secs;
}
setInterval(updateClock,250);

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
  const time=res.headers.get('X-Table-Time');
  if (time) clockOffset=Number(time)-Date.now();
  if (res.status===204) return {};
  const data=await res.json();
  if (data.removed) {
    roomId=null;state=null;clearTimeout(timer);localStorage.removeItem('river.last');
    $('room').hidden=true;$('lobby').hidden=false;$('entry').hidden=true;
    const message=el('div',undefined,'entry');
    message.append(el('h2','Ты удалён из лобби'),Object.assign(el('a','Создать свой стол'),{href:'/'}));
    if (!$('lobby').querySelector('.removed-message')) {
      message.classList.add('removed-message');$('lobby').append(message);
    }
    throw new Error(data.error);
  }
  if (!res.ok) throw new Error(data.error || 'Сервер недоступен.');
  return data;
}
function schedule() {
  clearTimeout(timer);
  const active=state?.actor>=0 || state?.revealAt;
  const delay=state?.revealAt && !state.pausedAt ? Math.min(1400,Math.max(150,state.revealAt-tableNow()+45)) : state?1400:4500;
  if (roomId && (!document.hidden || active)) timer=setTimeout(refresh,document.hidden?3500:delay);
}
async function refresh() {
  if (!roomId || busy) return;
  try {
    const data=await request(null,state?.version);
    $('connection').textContent='';
    if (data.state) show(data.state);
    else if (data.join) {
      $('form-title').textContent='Занять место'; $('enter').textContent='Войти за стол';
      $('cover-mode').textContent=modeTitle(data.mode);
      $('intro').textContent=modeTitle(data.mode)+' · Игроков: '+data.count+'/9 · Стек '+fmt(data.buyIn)+' · '+stakes(data);
      $('enter').disabled=false;
    }
  } catch(e) {
    if (state) $('connection').textContent='Связь прервана. Восстанавливаем соединение…';
    else { $('intro').textContent=e.message; $('enter').disabled=true; }
  } finally { schedule(); }
}
document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if (!document.hidden) refresh(); else schedule();});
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
  submit(roomId?{move:'join',name}:{name,mode:$('mode').value,buyIn:Number($('buyin').value),blind:Number($('blind').value)});
};
const modeTitle=mode=>mode==='bomb'?'Bomb Pots!':'Техасский холдем';
const stakes=s=>s.mode==='bomb'?'Анте '+s.blind:'Блайнды '+s.blind/2+'/'+s.blind;
function updateSettings() {
  const bomb=$('mode').value==='bomb';
  $('cover-mode').textContent=modeTitle($('mode').value);
  $('stake-label').textContent=bomb?'Анте с игрока':'Большой блайнд';
  $('blind').min=$('blind').step=bomb?'1':'2';
  $('buyin').min=Number($('blind').value)*(bomb?1:2);
  $('mode-help').textContent=bomb?'Каждый вносит анте и получает 4 карты. Торги начинаются с двух флопов. Половину банка на каждом борде выигрывает лучшая комбинация из 2 своих и 3 общих карт.':'По 2 карты на руку, один борд и ставки с префлопа.';
  $('intro').textContent='Выбери режим и отправь друзьям приглашение.';
}
$('mode').onchange=updateSettings;$('blind').oninput=updateSettings;updateSettings();
$('pause').onclick=()=>move(state.pausedAt?'resume':'pause');
$('restart').onclick=()=>{
  if (window.confirm('Вернуть всем стартовые стеки и начать игру с первой раздачи?')) move('restart');
};
$('kick').onclick=()=>{
  const target=$('kick-target').value;
  if (target && window.confirm('Убрать игрока '+target+' из этого лобби?'))
    submit({move:'kick',target,version:state.version});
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

const sixPlaces=[[50,87],[14,71],[14,28],[50,13],[86,28],[86,71]];
const ninePlaces=[[50,89],[25,83],[11,64],[11,33],[32,13],[68,13],[89,33],[89,64],[75,83]];
function drawSeats() {
  const count=state.players.length;
  const places=count<=6?sixPlaces:ninePlaces;
  const seats=places.map(([x,y])=>{
    const slot=el('div','Свободно','seat vacant');
    slot.style.setProperty('--x',x+'%');slot.style.setProperty('--y',y+'%');
    return slot;
  });
  for(let offset=0;offset<count;offset++) {
    const i=(state.me+offset)%count, p=state.players[i];
    const seat=seats[Math.round(offset*places.length/count)];
    seat.className='seat'+(i===state.me?' mine':'')+(i===state.actor?' active':'')+(p.folded?' folded':'');
    const name=el('strong',p.name+(i===state.me?' · ты':''));name.title=p.name;
    if(i===0) {const host=el('span','♛','host-mark');host.title='Администратор';host.setAttribute('aria-label','Администратор');name.prepend(host);}
    seat.replaceChildren(name,el('span',fmt(p.chips),'chips'),el('small',p.status));
    const markers=el('div',undefined,'markers');
    for(const [role,title] of [[p.dealer?'D':'','Дилер'],[p.blindRole,p.blindRole==='SB'?'Малый блайнд':'Большой блайнд']]) {
      if(!role) continue;
      const chip=el('span',role,'marker marker-'+role);
      chip.title=title;chip.setAttribute('aria-label',title);markers.append(chip);
    }
    seat.append(markers);
    if(p.cards.length && i!==state.me && !p.folded) {
      const hand=el('div',undefined,'seat-hand');
      for(const value of p.cards) {
        if(value==null) hand.append(el('span',undefined,'mini back'));
        else {const suit=Math.floor(value/13);hand.append(el('span',ranks[value%13]+suits[suit],'mini'+([1,2].includes(suit)?' red':'')));}
      }
      seat.append(hand);
    }
  }
  $('seats').replaceChildren(...seats);
}
function drawBoard(id,board,previousLength) {
  $(id).replaceChildren(...Array.from({length:5},(_,i)=>{
    const n=card(board[i]);
    if (board[i]!=null && i>=previousLength) n.classList.add('fresh');
    return n;
  }));
}
function show(snapshot) {
  if (!roomId || (state && snapshot.version<=state.version)) return;
  const previous=state;
  state=snapshot; localStorage.setItem('river.last',roomId);
  $('lobby').hidden=true;$('room').hidden=false;
  const bomb=state.mode==='bomb';
  $('room').classList.toggle('bomb',bomb);
  $('table-mode').textContent=modeTitle(state.mode);
  $('hand').textContent=(state.hand?'Раздача №'+state.hand:'Сбор игроков')+' · '+stakes(state);
  drawSeats();
  $('street').textContent=state.stageName;
  const sameHand=previous?.hand===state.hand;
  drawBoard('board',state.board,sameHand?previous.board.length:0);
  $('first-tag').hidden=$('second-row').hidden=!bomb;
  if (bomb) drawBoard('second-board',state.secondBoard,sameHand?previous.secondBoard.length:0);
  const me=state.players[state.me];
  $('pocket').replaceChildren(...Array.from({length:bomb?4:2},(_,i)=>{
    const n=card(me.cards[i]);if(previous && previous.hand!==state.hand && me.cards.length) n.classList.add('fresh');return n;
  }));
  $('stack').textContent='Стек '+fmt(me.chips);
  $('combination').textContent=bomb && state.handLabel?'I · '+state.handLabel+'\nII · '+state.secondLabel:state.handLabel;
  $('pot').textContent=state.stage===5?'Раздача завершена':'Банк · '+fmt(state.pot);
  $('log').replaceChildren(...state.log.map(line=>el('li',line)));
  $('admin-panel').hidden=!state.admin;
  if(state.admin) {
    $('pause').textContent=state.pausedAt?'Продолжить игру':'Пауза';
    const select=$('kick-target'), selected=select.value;
    const targets=state.players.slice(1).filter(p=>!p.removed);
    select.replaceChildren(...targets.map(p=>new Option(p.name,p.name)));
    if(targets.some(p=>p.name===selected)) select.value=selected;
    select.disabled=$('kick').disabled=!targets.length;
  }
  renderActions();tableSounds(previous,state);updateClock();
}
function renderActions() {
  const area=$('actions');area.replaceChildren();
  const player=state.players[state.me];
  if(state.pausedAt) {
    area.append(el('h2','Игра на паузе'),el('p',state.deadline?'На ход осталось '+Math.max(0,Math.ceil((state.deadline-state.pausedAt)/1000))+' сек.':'Раздача продолжится по команде администратора.','small-info'));
    if(state.stage===0 || state.stage===5) area.append(btn('Покинуть стол',()=>move('leave')));
    return;
  }
  if (state.stage===0 || state.stage===5) {
    area.append(el('h2',state.stage===5?'Итог раздачи':'Сбор игроков'));
    for (const win of state.payouts) area.append(el('p',(win.board?'Борд '+win.board+' · ':'')+win.name+' +'+fmt(win.amount)+' · '+win.label,'win'));
    const between=el('div',undefined,'between');area.append(between);
    const ready=state.players.filter(p=>p.chips>0).length>=2;
    if (!ready) area.append(el('p','Для начала нужны два игрока с фишками.','small-info'));
    if (!player.chips) between.append(btn('Получить '+fmt(state.buyIn)+' фишек',()=>move('rebuy'),'secondary wide'));
    const deal=btn(state.hand?'Следующая раздача':'Начать раздачу',()=>move('start'),'main-button wide');
    deal.disabled=!ready;
    if (state.admin) between.append(deal);
    else area.append(el('p','Следующую раздачу начинает администратор.','small-info'));
    between.append(btn('Покинуть стол',()=>move('leave'),'secondary wide'));
    return;
  }
  if(state.revealAt) {
    area.append(el('h2','Олл-ин · вскрытие'),el('p',state.board.length===5?'Определяем победителя…':'Открываем общие карты…','small-info'));
    return;
  }
  const turnLine=el('div',undefined,'turn-line');
  const clock=el('span',undefined,'clock');clock.id='clock';clock.title='Осталось времени на ход';
  turnLine.append(el('h2',state.legal?'Твой ход':'Ходит '+state.players[state.actor].name),clock);area.append(turnLine);
  const bar=el('div',undefined,'turn-bar');bar.id='turn-bar';bar.setAttribute('aria-hidden','true');area.append(bar);
  if (!state.legal) {
    area.append(el('p',!player.cards.length?'Ты присоединишься к следующей раздаче.':player.folded?'Ты сбросил карты.':!player.chips?'Ты в олл-ине.':'Ждём решения игрока.','small-info'));
    return;
  }
  const l=state.legal;
  const layout=el('div',undefined,'action-layout');area.append(layout);
  const row=el('div',undefined,'button-row');
  row.append(btn('Фолд',()=>move('fold'),'secondary fold'),btn(l.call?'Колл '+fmt(l.call):'Чек',()=>move('call'),'main-button'));layout.append(row);
  if (!l.raise) return;
  const label=el('label',state.bet?'Повысить до':'Размер ставки');
  const input=el('input');input.type='number';input.min=l.min;input.max=l.max;input.step=1;
  const slider=el('input');slider.type='range';slider.min=l.min;slider.max=l.max;slider.step=1;slider.setAttribute('aria-label','Размер ставки');
  const confirm=btn('',()=>{if(input.reportValidity()) move('raise',Number(input.value));},'main-button confirm');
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
  const controls=el('div',undefined,'raise-controls');
  controls.append(label,confirm,slider);presets.setAttribute('aria-label','Множители от банка');
  for(const b of presets.children) if(b.textContent.startsWith('×')) b.textContent+=' банка';
  controls.append(presets);layout.append(controls);select(l.min);
}
if(roomId) {
  $('settings').hidden=true;$('form-title').textContent='Занять место';$('intro').textContent='Подключаемся к столу…';
  $('enter').disabled=true;$('enter').textContent='Войти за стол';refresh();
} else {
  const last=localStorage.getItem('river.last');
  if (/^[0-9a-f]{32}$/.test(last || '')) {$('resume').href='/t/'+last;$('resume').hidden=false;}
}

