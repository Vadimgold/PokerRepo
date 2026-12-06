import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {roomState,join,start,act,legal,rankSeven,view} from '../engine.mjs';
import {api} from '../api.mjs';
function table(stacks) {
  const r=roomState(20,2000);
  stacks.forEach((chips,i)=>{join(r,String(i),'Player '+i);r.players[i].chips=chips;});
  start(r);return r;
}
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
      assert(++count<200);const l=legal(r,r.actor),chance=Math.random();
      if(l.raise && chance<.32) act(r,r.actor,'raise',Math.floor(l.min+Math.random()*(l.max-l.min+1)));
      else act(r,r.actor,chance>.78?'fold':'call');
    }
    assert.equal(r.players.reduce((s,p)=>s+p.chips,0),total);
  }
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

