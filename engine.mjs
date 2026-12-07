export class GameError extends Error {}
function requireRule(condition, message) {
  if (!condition) throw new GameError(message);
}
export const stages = ['Ожидание', 'Префлоп', 'Флоп', 'Тёрн', 'Ривер', 'Итог'];
const categoryNames = ['Старшая карта', 'Пара', 'Две пары', 'Тройка', 'Стрит', 'Флеш', 'Фулл-хаус', 'Каре', 'Стрит-флеш'];

function shuffledDeck() {
  const deck = Array.from({length: 52}, (_, i) => i);
  const sample = new Uint32Array(1);
  for (let n = deck.length; n > 1; n--) {
    const limit = 2 ** 32 - 2 ** 32 % n;
    do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
    const j = sample[0] % n;
    [deck[n-1], deck[j]] = [deck[j], deck[n-1]];
  }
  return deck;
}

function rankFive(cards) {
  const values = cards.map(c => c % 13 + 2).sort((a,b) => b-a);
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const groups = [...counts.keys()].sort((a,b) => counts.get(b)-counts.get(a) || b-a);
  const flush = cards.length === 5 && cards.every(c => Math.floor(c/13) === Math.floor(cards[0]/13));
  const straight = groups.length === 5 ? (values[0]-values[4] === 4 ? values[0] :
    values.join() === '14,5,4,3,2' ? 5 : 0) : 0;
  let kind = 0, kickers = groups;
  if (flush && straight) { kind = 8; kickers = [straight]; }
  else if (counts.get(groups[0]) === 4) kind = 7;
  else if (counts.get(groups[0]) === 3 && counts.get(groups[1]) === 2) kind = 6;
  else if (flush) kind = 5;
  else if (straight) { kind = 4; kickers = [straight]; }
  else if (counts.get(groups[0]) === 3) kind = 3;
  else if (counts.get(groups[1]) === 2) kind = 2;
  else if (counts.get(groups[0]) === 2) kind = 1;
  let score = kind;
  for (let i=0; i<5; i++) score = score * 15 + (kickers[i] || 0);
  return score;
}

export function rankSeven(cards) {
  if (cards.length <= 5) return rankFive(cards);
  let best = -1;
  for (let i=0; i<cards.length; i++) {
    const remaining = cards.filter((_, k) => k !== i);
    if (remaining.length === 5) best = Math.max(best, rankFive(remaining));
    else for (let j=i; j<remaining.length; j++)
      best = Math.max(best, rankFive(remaining.filter((_, k) => k !== j)));
  }
  return best;
}

function handScore(cards, board, mode) {
  if (mode !== 'bomb') return rankSeven([...cards,...board]);
  let best = -1;
  for (let a=0; a<cards.length; a++) for (let b=a+1; b<cards.length; b++)
    for (let i=0; i<board.length; i++) for (let j=i+1; j<board.length; j++)
      for (let k=j+1; k<board.length; k++)
        best = Math.max(best,rankFive([cards[a],cards[b],board[i],board[j],board[k]]));
  return best;
}

function handLabel(cards, board, mode) {
  if (!cards.length) return '';
  const score = handScore(cards,board,mode);
  if (score<0) return '';
  const category = Math.floor(score / 15**5);
  const ranks = '23456789TJQKA'.split('');
  ranks[8] = '10';
  const first = ranks[Math.floor(score / 15**4) % 15 - 2];
  const second = ranks[Math.floor(score / 15**3) % 15 - 2];
  if (category === 2 || category === 6) return categoryNames[category] + ' · ' + first + ' и ' + second;
  return categoryNames[category] + ' · ' + first;
}

export function roomState(blind, buyIn, mode='holdem') {
  requireRule(['holdem','bomb'].includes(mode),'Неизвестный режим игры.');
  if (mode==='bomb') requireRule(Number.isInteger(blind) && blind>=1 && blind<=1000,'Анте должно быть целым числом от 1 до 1000.');
  else requireRule(Number.isInteger(blind) && blind >= 2 && blind <= 1000 && blind % 2 === 0, 'Большой блайнд должен быть чётным числом от 2 до 1000.');
  requireRule(Number.isInteger(buyIn) && buyIn >= (mode==='bomb'?blind:blind*2) && buyIn <= 1000000, 'Проверь стартовый стек: минимум одно анте или два больших блайнда, максимум 1 000 000.');
  return {mode,blind, buyIn, players:[], hand:0, stage:0, board:[], secondBoard:[], deck:[], button:-1,
    actor:-1, bet:0, increment:blind, log:[], payouts:[], deadline:0, showdown:false};
}
export function join(r, key, nickname) {
  requireRule(!r.blocked?.includes(key),'Администратор удалил тебя из этого лобби.');
  if (r.players.some(p => p.key === key)) return;
  const name = typeof nickname === 'string' ? nickname.trim() : '';
  requireRule(name.length >= 1 && name.length <= 20, 'Ник должен содержать от 1 до 20 символов.');
  requireRule(!r.players.some(p => p.name.toLowerCase() === name.toLowerCase()), 'Этот ник уже занят.');
  requireRule(r.players.length < 9, 'Все девять мест заняты.');
  r.players.push({key, name, chips:r.buyIn, cards:[], folded:false, round:0, total:0, last:null, status:'За столом'});
}
const inHand = p => p.cards.length && !p.folded;
const available = p => inHand(p) && p.chips > 0;
function next(r, from, predicate) {
  for (let i=1; i<=r.players.length; i++) {
    const seat = (from+i+r.players.length) % r.players.length;
    if (predicate(r.players[seat])) return seat;
  }
  return -1;
}
function pay(p, amount) {
  const chips = Math.min(amount, p.chips);
  p.chips -= chips; p.round += chips; p.total += chips;
}
function assignTurn(r, index) {
  r.actor = index;
  r.turnMs = 40000;
  r.deadline = Date.now() + r.turnMs;
}
// Rooms saved by the earlier version used a two-minute deadline.
function turnDeadline(r) {
  return r.deadline && !r.turnMs ? r.deadline - 80000 : r.deadline;
}
export function start(r) {
  requireRule(!r.pausedAt,'Игра на паузе.');
  requireRule(r.stage === 0 || r.stage === 5, 'Раздача уже началась.');
  requireRule(r.players.filter(p => p.chips > 0).length >= 2, 'Для раздачи нужны хотя бы два игрока с фишками.');
  const bomb = r.mode==='bomb';
  r.stage = 1; r.hand++; r.board = []; r.secondBoard=[]; r.deck = shuffledDeck(); r.payouts = []; r.showdown = false;
  r.bet = r.blind; r.increment = r.blind; r.log = [];
  for (const p of r.players) {
    p.cards = []; p.folded = false; p.round = 0; p.total = 0; p.last = null;
    p.status = p.chips ? 'В игре' : 'Без фишек';
  }
  r.button = next(r, r.button, p => p.chips > 0);
  const headsUp = r.players.filter(p => p.chips > 0).length === 2;
  const small = headsUp ? r.button : next(r, r.button, p => p.chips > 0);
  const big = next(r, small, p => p.chips > 0);
  r.revealAt = 0;
  r.players.forEach((p,i) => {
    p.dealer = i === r.button;
    p.blindRole = bomb ? '' : i === small ? 'SB' : i === big ? 'BB' : '';
  });
  for (let pass=0; pass<(bomb?4:2); pass++) {
    for (let k=1; k<=r.players.length; k++) {
      const p = r.players[(r.button+k)%r.players.length];
      if (p.chips) p.cards.push(r.deck.pop());
    }
  }
  if (bomb) {
    for (const p of r.players.filter(inHand)) {
      pay(p,r.blind);
      r.log.push(p.name+' · анте '+p.round);
      p.status=p.chips?'В игре':'Олл-ин';
    }
    dealStreet(r);
    advance(r,r.button);
    return;
  }
  for (const [i,size,label] of [[small,r.blind/2,'МБ'],[big,r.blind,'ББ']]) {
    const p = r.players[i]; pay(p,size); p.status = label + ' ' + p.round;
    r.log.push(p.name + ' · ' + p.status);
  }
  advance(r, big);
}
function finish(r, live) {
  r.revealAt = 0;
  r.payouts = []; r.showdown = live.length > 1;
  const boards = r.mode==='bomb' && r.showdown ? [r.board,r.secondBoard] : [r.board];
  const rankings = boards.map(board=>new Map(live.map(p=>[p,r.showdown?handScore(p.cards,board,r.mode):0])));
  const order = Array.from({length:r.players.length}, (_,i) => r.players[(r.button+i+1)%r.players.length]);
  let previous = 0;
  const levels = [...new Set(r.players.map(p => p.total).filter(Boolean))].sort((a,b) => a-b);
  for (const level of levels) {
    const contributors = order.filter(p => p.total >= level);
    const amount = (level-previous)*contributors.length; previous = level;
    if (contributors.length === 1) {
      contributors[0].chips += amount;
      r.log.push(contributors[0].name + ' · возврат ' + amount);
      continue;
    }
    const eligible = live.length === 1 ? live : contributors.filter(inHand);
    rankings.forEach((scores,index)=>{
      const share = rankings.length===1 ? amount : index===0 ? Math.ceil(amount/2) : Math.floor(amount/2);
      const high = Math.max(...eligible.map(p => scores.get(p)));
      const winners = eligible.filter(p => scores.get(p) === high);
      winners.forEach((p,i) => {
        const won = Math.floor(share/winners.length) + Number(i < share%winners.length);
        if (!won) return;
        p.chips += won;
        const board = rankings.length===2 ? index+1 : 0;
        let result = r.payouts.find(x => x.name === p.name && x.board===board);
        if (!result) {
          result = {name:p.name, board, amount:0, label:r.showdown ? categoryNames[Math.floor(high / 15**5)] : 'Все соперники сбросили'};
          r.payouts.push(result);
        }
        result.amount += won;
      });
    });
  }
  for (const p of r.players) { p.round = 0; p.total = 0; }
  r.stage = 5; r.actor = -1; r.bet = 0; r.deadline = 0;
  for (let i=r.players.length-1;i>=0;i--) if (r.players[i].removed) removeSeat(r,i);
}
function dealStreet(r) {
  r.stage++;
  r.deck.pop();
  const count = r.stage === 2 ? 3 : 1;
  const boards = r.mode==='bomb' ? [r.board,r.secondBoard] : [r.board];
  for (const board of boards) for (let i=0;i<count;i++) board.push(r.deck.pop());
  r.bet=0; r.increment=r.blind;
  for (const p of r.players) {p.round=0; p.last=null;}
  r.log.push(stages[r.stage]);
}
function advance(r, after) {
  while (true) {
    const live = r.players.filter(inHand);
    if (live.length === 1) { finish(r,live); return; }
    const active = live.filter(available);
    if (active.length < 2) r.bet = Math.max(...live.map(p => p.round));
    const seat = next(r, after, p => available(p) &&
      (p.round < r.bet || (active.length > 1 && p.last === null)));
    if (seat >= 0) {
      const p=r.players[seat];
      if (!p.removed) {assignTurn(r,seat); return;}
      p.folded=p.round<r.bet; p.last=r.bet;
      p.status=p.folded?'Фолд':'Чек';
      r.log.push(p.name+' · '+p.status); after=seat;
      continue;
    }
    if (r.stage === 4) { finish(r,live); return; }
    if (active.length < 2) {
      r.actor = -1;
      r.deadline = 0;
      r.revealAt = Date.now() + 1800;
      return;
    }
    dealStreet(r);
    after = r.button;
  }
}

// Move the shared table forward against its persisted clock, even after a reconnect.
export function advanceClock(r, now = Date.now()) {
  if (r.pausedAt) return false;
  if (r.actor >= 0 && now >= turnDeadline(r)) {
    act(r,r.actor,legal(r,r.actor).call ? 'fold' : 'call');
    return true;
  }
  if (!r.revealAt || now < r.revealAt) return false;
  while (r.revealAt && now >= r.revealAt) {
    if (r.mode==='bomb' && r.secondBoard.length<r.board.length) {
      r.secondBoard.push(r.deck.pop());
      r.revealAt+=1800;
      continue;
    }
    const count = r.board.length;
    if (count === 5) {
      finish(r,r.players.filter(inHand));
      break;
    }
    if (count === 0 || count >= 3) {
      r.stage++;
      r.deck.pop();
      r.log.push(stages[r.stage]);
      r.bet = 0;
      for (const p of r.players) p.round = 0;
    }
    r.board.push(r.deck.pop());
    r.revealAt += 1800;
  }
  return true;
}
export function legal(r, i) {
  if (r.pausedAt || i !== r.actor || i < 0) return null;
  const p = r.players[i], max = p.chips + p.round;
  const min = r.bet === 0 ? r.blind : r.bet + r.increment;
  const reopened = p.last === null || r.bet - p.last >= r.increment;
  return {call:Math.min(p.chips,r.bet-p.round), min:Math.min(min,max), max,
    raise:max > r.bet && reopened && r.players.some(q => q !== p && available(q))};
}
export function act(r, i, move, amount) {
  const l = legal(r,i);
  requireRule(l, 'Сейчас ход другого игрока.');
  const p = r.players[i];
  if (move === 'fold') { p.folded = true; p.status = 'Фолд'; }
  else if (move === 'call') {
    pay(p,l.call); p.last = r.bet;
    p.status = l.call ? 'Колл ' + l.call : 'Чек';
  } else if (move === 'raise') {
    requireRule(l.raise && Number.isInteger(amount) && amount >= l.min && amount <= l.max, 'Недопустимый размер ставки.');
    const change = amount-r.bet;
    p.status = (r.bet ? 'Рейз до ' : 'Ставка ') + amount;
    pay(p,amount-p.round); r.bet = amount;
    if (change >= r.increment) r.increment = change;
    p.last = amount;
  } else throw new GameError('Неизвестный ход.');
  if (!p.chips && !p.folded) p.status += ' · олл-ин';
  r.log.push(p.name + ' · ' + p.status);
  advance(r,i);
}
export function removeSeat(r,index) {
  r.players.splice(index,1);
  if (index<=r.button) r.button--;
  if (index<r.actor) r.actor--;
}

export function manage(r, me, move, target, now=Date.now()) {
  requireRule(me===0,'Только администратор управляет столом.');
  if (move==='start') return start(r);
  if (move==='pause') {
    requireRule(!r.pausedAt,'Игра уже на паузе.');
    r.pausedAt=now;
  } else if (move==='resume') {
    requireRule(r.pausedAt,'Игра уже продолжается.');
    const elapsed=now-r.pausedAt;
    if (r.deadline) r.deadline+=elapsed;
    if (r.revealAt) r.revealAt+=elapsed;
    r.pausedAt=0;
    if (r.players[r.actor]?.removed) advance(r,r.actor-1);
  } else if (move==='restart') {
    const seated=r.players.filter(p=>!p.removed);
    Object.assign(r,roomState(r.blind,r.buyIn,r.mode),{pausedAt:0,revealAt:0});
    for (const p of seated) join(r,p.key,p.name);
    if (r.players.length>=2) start(r);
  } else if (move==='kick') {
    const index=r.players.findIndex(p=>p.name===target && !p.removed);
    requireRule(index>0,'Выбери другого игрока за столом.');
    const p=r.players[index];
    (r.blocked ||= []).push(p.key);
    if (r.stage===0 || r.stage===5 || !p.cards.length) removeSeat(r,index);
    else {
      p.removed=true;
      r.log.push(p.name+' · удалён из лобби');
      if (index===r.actor && !r.pausedAt) advance(r,index-1);
    }
  }
}

export function view(r, key, version) {
  const me = r.players.findIndex(p => p.key === key);
  requireRule(me >= 0 && !r.players[me].removed, 'Сначала зайди за стол.');
  return {version, me, blind:r.blind,buyIn:r.buyIn,hand:r.hand,stage:r.stage,stageName:stages[r.stage], board:r.board,
    mode:r.mode || 'holdem',secondBoard:r.secondBoard || [],pausedAt:r.pausedAt || 0,admin:me===0,
    button:r.button, actor:r.actor, bet:r.bet, deadline:turnDeadline(r), revealAt:r.revealAt || 0,
    handLabel:handLabel(r.players[me].cards,r.board,r.mode),
    secondLabel:r.mode==='bomb' ? handLabel(r.players[me].cards,r.secondBoard,r.mode) : '',
    pot:r.players.reduce((s,p) => s+p.total,0),
    players:r.players.map((p,i) => ({name:p.name,chips:p.chips, round:p.round, folded:p.folded,removed:!!p.removed,status:p.removed?'Удалён':p.status,
      dealer:p.dealer ?? (i===r.button && !!p.cards.length),
      blindRole:p.blindRole ?? (r.log[0]?.startsWith(p.name+' · МБ ') ? 'SB' : r.log[1]?.startsWith(p.name+' · ББ ') ? 'BB' : ''),
      cards:i===me || ((r.showdown || r.revealAt) && inHand(p)) ? p.cards : p.cards.map(()=>null)})),
    log:r.log.slice(-30),payouts:r.payouts,legal:legal(r,me)};
}

