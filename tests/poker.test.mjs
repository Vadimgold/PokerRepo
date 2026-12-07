import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {roomState,join,start,act,legal,rankSeven,view,advanceClock,manage,removeSeat} from '../engine.mjs';
import {api} from '../api.mjs';
function table(stacks) {
  const r=roomState(20,2000);
  stacks.forEach((chips,i)=>{join(r,String(i),'Player '+i);r.players[i].chips=chips;});
  start(r);return r;
}
function bombTable(stacks,ante=1) {
  const r=roomState(ante,100,'bomb');
  stacks.forEach((chips,i)=>{join(r,String(i),'P'+i);r.players[i].chips=chips;});
  start(r);return r;
}
test('nine-seat bomb pot deals four private cards, equal antes and two complete boards',()=>{
  const r=bombTable(Array(9).fill(100),5);
  assert.equal(r.stage,2);assert.equal(r.actor,1);
  assert.deepEqual(r.players.map(p=>[p.cards.length,p.chips,p.total,p.round,p.blindRole]),Array(9).fill([4,95,5,0,'']));
  assert.equal(r.board.length,3);assert.equal(r.secondBoard.length,3);
  assert.deepEqual(view(r,'0',1).players[1].cards,[null,null,null,null]);
  while(r.stage!==5) act(r,r.actor,'call');
  const visible=[...r.players.flatMap(p=>p.cards),...r.board,...r.secondBoard];
  assert.equal(visible.length,46);assert.equal(new Set(visible).size,46);
  assert.equal(r.deck.length,3);assert.equal(r.players.reduce((n,p)=>n+p.chips,0),900);
  assert.deepEqual(r.payouts.map(p=>p.board).filter((v,i,a)=>a.indexOf(v)===i),[1,2]);
});

test('Omaha cannot play the royal flush on the board or use three private cards',()=>{
  const r=bombTable([100,100]);
  r.players[0].cards=[13,14,15,16];
  r.board=[8,9,10,11,12];r.secondBoard=[17,18,35,50,38];
  const v=view(r,'0',1);
  assert.equal(v.handLabel,'Старшая карта · A');
  assert.equal(v.secondLabel,'Старшая карта · A');
});

test('two boards split each side pot, first board gets the odd chip',()=>{
  const r=bombTable([11,21,31]);
  r.stage=4;r.board=[12,17,45,27,35];r.secondBoard=[11,29,20,49,26];
  r.players[0].cards=[51,38,5,28];r.players[1].cards=[50,37,0,15];r.players[2].cards=[10,36,13,1];
  act(r,1,'raise',20);act(r,2,'call');act(r,0,'call');
  assert.deepEqual(r.players.map(p=>p.chips),[17,36,10]);
  assert.deepEqual(r.payouts.map(p=>[p.name,p.board,p.amount]),[['P0',1,17],['P1',2,26],['P1',1,10]]);
});

test('a player can scoop both boards, and tied boards split their own half',()=>{
  for(const tie of [false,true]) {
    const r=bombTable([10,10]);
    r.stage=4;r.board=[0,16,32,48,10];r.secondBoard=[1,17,33,47,23];
    r.players[0].cards=[12,25,2,6];r.players[1].cards=tie?[38,51,3,7]:[11,24,3,7];
    act(r,r.actor,'raise',9);act(r,r.actor,'call');
    assert.deepEqual(r.players.map(p=>p.chips),tie?[10,10]:[20,0]);
  }
});

test('pause survives reload and preserves remaining turn and all-in reveal times',()=>{
  let r=bombTable([100,100]);
  const old=r.deadline;
  assert.throws(()=>manage(r,1,'pause'));
  manage(r,0,'pause',null,old-12500);
  r=JSON.parse(JSON.stringify(r));
  assert.equal(advanceClock(r,old+60000),false);assert.throws(()=>act(r,r.actor,'call'));
  manage(r,0,'resume',null,old+60000);assert.equal(r.deadline,old+72500);
  act(r,r.actor,'raise',99);act(r,r.actor,'call');
  const due=r.revealAt;
  manage(r,0,'pause',null,due-500);
  assert.equal(advanceClock(r,due+60000),false);
  manage(r,0,'resume',null,due+60000);
  for(const lengths of [[4,3],[4,4],[5,4],[5,5]]) {
    assert.equal(advanceClock(r,r.revealAt-1),false);
    advanceClock(r,r.revealAt);assert.deepEqual([r.board.length,r.secondBoard.length],lengths);
  }
  advanceClock(r,r.revealAt);assert.equal(r.stage,5);
});

test('kick revokes the seat, restart resets stacks, host transfers on departure',()=>{
  const r=bombTable([30,40,50]);
  assert.throws(()=>manage(r,1,'restart'));assert.throws(()=>manage(r,0,'kick','P0'));
  manage(r,0,'kick','P1');
  assert.notEqual(r.actor,1);assert.throws(()=>view(r,'1',1));assert.throws(()=>join(r,'1','New'));
  manage(r,0,'restart');
  assert.equal(r.hand,1);assert.equal(r.stage,2);assert.equal(r.mode,'bomb');
  assert.deepEqual(r.players.map(p=>[p.name,p.chips,p.total]),[['P0',99,1],['P2',99,1]]);
  assert.throws(()=>join(r,'1','New'));
  act(r,r.actor,'fold');removeSeat(r,0);assert.equal(view(r,'2',1).admin,true);
  manage(r,0,'restart');assert.equal(r.stage,0);assert.equal(r.players[0].chips,100);
});
test('heads-up blinds, blind option, postflop order and button rotation',()=>{
  const r=table([2000,2000]);
  assert.equal(r.actor,r.button);assert.deepEqual(r.players.map(p=>p.round),[10,20]);
  act(r,0,'call');assert.equal(legal(r,1).call,0);
  act(r,1,'call');assert.equal(r.stage,2);assert.equal(r.actor,1);
  while(r.stage!==5) act(r,r.actor,'call');
  assert.equal(r.players.reduce((s,p)=>s+p.chips,0),4000);
  assert.equal(r.board.length,5);start(r);assert.equal(r.actor,1);
});
test('unequal all-ins award three layers including uncalled excess',()=>{
  const r=table([60,120,200]);
  act(r,0,'raise',60);act(r,1,'raise',120);act(r,2,'call');
  while(r.revealAt) advanceClock(r,r.revealAt);
  assert.equal(r.stage,5);
  assert.equal(r.payouts.reduce((n,p)=>n+p.amount,0),300);
  assert.equal(r.players.reduce((s,p)=>s+p.chips,0),380);
});
test('odd split pots and uncalled return with fixed board',()=>{
  const r=table([101,200,300]);
  r.board=[8,9,10,11,12];r.stage=4;
  r.players.forEach((p,i)=>{p.cards=[[13,14],[15,16],[17,18]][i];});
  act(r,0,'raise',101);act(r,1,'raise',200);act(r,2,'call');
  assert.deepEqual(r.players.map(p=>p.chips),[101,200,300]);
  const f=table([2000,2000]);act(f,0,'raise',1400);act(f,1,'fold');
  assert.deepEqual(f.players.map(p=>p.chips),[2020,1980]);assert.deepEqual(view(f,'1',1).players[0].cards,[null,null]);
});
test('short all-in cannot reopen a previous full raise',()=>{
  const r=table([500,75,500]);act(r,0,'raise',60);act(r,1,'raise',75);act(r,2,'call');
  assert.equal(legal(r,0).raise,false);assert.equal(legal(r,0).call,15);
  assert.throws(()=>act(r,0,'raise',160));
});
test('short stack wins the main pot while second-best hand wins the side pot',()=>{
  const r=table([60,120,200]);
  r.board=[0,16,32,48,10];r.stage=4;
  r.players[0].cards=[12,25];r.players[1].cards=[11,24];r.players[2].cards=[8,21];
  act(r,0,'raise',60);act(r,1,'raise',120);act(r,2,'call');
  assert.deepEqual(r.players.map(p=>p.chips),[180,120,80]);
});
test('odd chip goes clockwise from the dealer when a folded player contributed',()=>{
  const r=table([100,100,100]);
  act(r,0,'raise',41);act(r,1,'call');act(r,2,'call');
  act(r,1,'call');act(r,2,'call');act(r,0,'fold');
  while (r.stage<4) act(r,r.actor,'call');
  r.board=[8,9,10,11,12];
  while (r.stage!==5) act(r,r.actor,'call');
  assert.deepEqual(r.players.map(p=>p.chips),[59,121,120]);
});
test('wheel, straight flush and kicker ranking',()=>{
  const wheel=[12,13,27,41,3,24,36],six=[0,14,28,42,4,24,36];
  assert(rankSeven(six)>rankSeven(wheel));
  assert(rankSeven([8,9,10,11,12,13,14])>rankSeven([0,13,26,39,12,25,38]));
});
test('random multiway play conserves chips from blinds to payout',()=>{
  for(let run=0;run<400;run++) {
    const stacks=Array.from({length:2+run%8},()=>1+Math.floor(Math.random()*280));
    const total=stacks.reduce((a,b)=>a+b,0),r=table(stacks);
    let count=0;
    while(r.stage!==5) {
      if(r.revealAt) {advanceClock(r,r.revealAt);continue;}
      assert(++count<200);const l=legal(r,r.actor),chance=Math.random();
      if(l.raise && chance<.32) act(r,r.actor,'raise',Math.floor(l.min+Math.random()*(l.max-l.min+1)));
      else act(r,r.actor,chance>.78?'fold':'call');
    }
    assert.equal(r.players.reduce((s,p)=>s+p.chips,0),total);
  }
});

test('all-in reveals one card per interval and pays only after the river',()=>{
  let r=table([100,100,100]);
  act(r,0,'fold');act(r,1,'raise',100);act(r,2,'call');
  assert.equal(r.actor,-1);
  assert.equal(r.board.length,0);
  assert.deepEqual(view(r,'2',1).players[0].cards,[null,null]);
  assert.deepEqual(view(r,'2',1).players[1].cards,r.players[1].cards);
  assert.throws(()=>start(r));
  for(let count=1;count<=5;count++) {
    r=JSON.parse(JSON.stringify(r));
    const due=r.revealAt;
    assert.equal(advanceClock(r,due-1),false);
    assert.equal(advanceClock(r,due),true);
    assert.equal(advanceClock(r,due),false);
    assert.equal(r.board.length,count);
    assert.equal(r.stage,count<=3?2:count-1);
    assert.deepEqual(r.payouts,[]);
  }
  advanceClock(r,r.revealAt);
  assert.equal(r.stage,5);
  assert.equal(r.players.reduce((total,p)=>total+p.chips,0),300);
});

test('one short stack does not stop side-pot betting',()=>{
  const r=table([50,500,500]);
  act(r,0,'raise',50);act(r,1,'call');act(r,2,'call');
  assert.equal(r.stage,2);assert.equal(r.board.length,3);
  assert.equal(r.revealAt,0);assert.equal(legal(r,r.actor).raise,true);
  assert.deepEqual(view(r,'1',1).players[0].cards,[null,null]);
});

test('simultaneous polls share reveal times and one payout through the API',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const sqlite=new DatabaseSync(':memory:');
  t.after(()=>sqlite.close());
  sqlite.exec(readFileSync(new URL('../drizzle/0000_rooms.sql',import.meta.url),'utf8'));
  const db={prepare(sql) {
    const statement=sqlite.prepare(sql);
    return {bind(...args) {
      return {first:()=>statement.get(...args),run:()=>({meta:statement.run(...args)})};
    }};
  }};
  let path='https://test.invalid/api/rooms';
  function send(token,body,version) {
    const request=new Request(path+(version?'?v='+version:''),{
      method:body?'POST':'GET',headers:{Authorization:'Bearer '+token.repeat(64)},body:body && JSON.stringify(body)
    });
    return api(request,db);
  }
  const created=await (await send('a',{name:'A',blind:20,buyIn:200})).json();
  path+='/'+created.id;
  await send('b',{move:'join',name:'B'});
  await send('a',{move:'start',version:2});
  await send('a',{move:'raise',amount:200,version:3});
  let {state}=await (await send('b',{move:'call',version:4})).json();
  assert.equal(state.board.length,0);
  for(let step=1;step<=6;step++) {
    assert.equal((await send('a',null,state.version)).status,204);
    now=state.revealAt;
    const responses=await Promise.all(['a','b'].map(key=>send(key,null,state.version)));
    const [a,b]=await Promise.all(responses.map(response=>response.json()));
    assert.equal(a.state.version,state.version+1);assert.equal(b.state.version,a.state.version);
    assert.deepEqual(a.state.board,b.state.board);assert.equal(a.state.board.length,Math.min(step,5));
    state=a.state;
  }
  assert.equal(state.stage,5);
  assert.equal(state.players.reduce((n,p)=>n+p.chips,0),400);
});

test('clock, heads-up positions and private current hand',()=>{
  const before=Date.now(),r=table([100,100]);
  assert(r.deadline>=before+40000 && r.deadline<=Date.now()+40000);
  const labels=()=>view(r,'0',1).players.map(p=>[p.dealer,p.blindRole]);
  assert.deepEqual(labels(),[[true,'SB'],[false,'BB']]);
  r.players[0].cards=[12,25];r.players[1].cards=[11,10];
  assert.equal(view(r,'0',1).handLabel,'Пара · A');
  assert.equal(view(r,'1',1).handLabel,'Старшая карта · K');
  r.board=[2,15,1];assert.equal(view(r,'0',1).handLabel,'Две пары · A и 4');
  r.board.push(28);assert.equal(view(r,'0',1).handLabel,'Фулл-хаус · 4 и A');
  r.board=[0,1,2,3,4];assert.equal(view(r,'0',1).handLabel,'Стрит-флеш · 6');
  r.board=[];assert.equal(advanceClock(r,r.deadline-1),false);
  assert.equal(advanceClock(r,r.deadline),true);assert.equal(r.players[0].folded,true);
  start(r);assert.deepEqual(labels(),[[false,'BB'],[true,'SB']]);
  act(r,r.actor,'call');advanceClock(r,r.deadline);
  assert.equal(r.stage,2);assert.equal(r.players.some(p=>p.folded),false);
});
test('two independent clients, stale action, hidden cards and persistent restart',async()=>{
  const dir=mkdtempSync(pathJoin(tmpdir(),'river-qa-')),file=pathJoin(dir,'table.sqlite');
  let conn=new DatabaseSync(file);
  try {
    conn.exec(readFileSync(new URL('../drizzle/0000_rooms.sql',import.meta.url),'utf8'));
    const db={prepare(sql){const s=conn.prepare(sql);return {bind(...a){return {first:()=>s.get(...a),run:()=>({meta:s.run(...a)})};}};}};
    const idA='a'.repeat(64),idB='b'.repeat(64);
    let path='https://tables.test/api/rooms';
    async function send(token,body) {
      const res=await api(new Request(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token},body:body?JSON.stringify(body):null}),db);
      return {status:res.status,...await res.json()};
    }
    const created=await send(idA,{name:'Первый',blind:20,buyIn:2000});assert.equal(created.status,201);
    path += '/'+created.id;
    assert.equal((await send(idB)).join,true);
    await send(idB,{move:'join',name:'Друг'});
    const deal=await send(idA,{move:'start',version:2});assert.equal(deal.status,200);
    const b=(await send(idB)).state; assert.deepEqual(b.players[0].cards,[null,null]);
    assert(b.players[1].cards.every(Number.isInteger));
    let command={move:'raise',amount:100,version:3};
    const raised=await send(idA,command);assert.equal(raised.state.pot,120);
    assert.equal((await send(idA,command)).status,409);
    assert.equal((await send(idA,{move:'fold',version:4})).status,400);
    conn.close();conn=new DatabaseSync(file);
    assert.deepEqual((await send(idA)).state,raised.state);
    let current=(await send(idB,{move:'call',version:4})).state;
    while(current.stage!==5) current=(await send(current.actor===0?idA:idB,{move:'call',version:current.version})).state;
    assert.equal(current.players.reduce((s,p)=>s+p.chips,0),4000);
  } finally { conn.close();rmSync(dir,{recursive:true,force:true}); }
});

