const test=require('node:test');
const assert=require('node:assert/strict');
const {settle, compare, allowed} = require('./shadow.cjs');
const base={sport:'soccer',code:'1',line:null,kickoff:'2026-12-03T19:00:00Z',home_id:'5',away_id:'6',result_id:'123'};
function result({name='STATUS_FULL_TIME', scores=['2','1'],id='123',date=base.kickoff,home='5',away='6'}={}) {
 return {id,date,competitions:[{status:{type:{name,completed:true}},competitors:[
  {homeAway:'home',id:home,score:scores[0]}, {homeAway:'away',id:away,score:scores[1]}
 ]}]};
}
test('result: strict event, teams, kickoff, final status, and numeric scores',()=>{
 assert.equal(settle(base,result()).outcome,'win');
 assert.equal(settle(base,result({id:'124'})),null);
 assert.equal(settle(base,result({home:'8'})),null);
 assert.equal(settle(base,result({date:'2026-12-04T19:00:00Z'})),null);
 assert.equal(settle(base,result({name:'STATUS_FINAL_AET'})),null);
 assert.equal(settle(base,result({scores:['','0']})),null);
});
test('settle by correct family and do not infer NHL regulation from final score',()=>{
 assert.equal(settle({...base,code:'UNDER',line:2.5},result()).outcome,'loss');
 assert.equal(settle({...base,code:'BTTS_YES'},result()).outcome,'win');
 assert.equal(settle({...base,sport:'hockey',code:'1'},result({name:'STATUS_FINAL'})),null);
 assert.equal(settle({...base,sport:'hockey',code:'ML1'},result({name:'STATUS_FINAL_SO'})).outcome,'win');
});
test('EV shadow has the same candidates and uses top price times p, without changing baseline',()=>{
 const rows=[{p:.8, code:'OVER', line:1.5, offer:{price:1.71}},{p:.72,code:'OVER',line:2.5,offer:{price:2.20}},{p:.69,code:'OVER',line:3.5,offer:{price:5}}];
 const x=compare(rows);
 assert.equal(x.baseline.line,1.5);
 assert.equal(x.shadow.line,2.5);
 assert.ok(Math.abs(x.shadow.raw_ev-.584)<1e-10);
});
test('exclude ambiguous offers and pushes from pilot',()=>{
 assert.equal(allowed('soccer',{code:'OVER',line:2.5,offer:{market:'Liczba goli'}}),true);
 assert.equal(allowed('soccer',{code:'OVER',line:2.5,offer:{market:'Liczba goli (z dogrywką)'}}),false);
 assert.equal(allowed('soccer',{code:'OVER',line:2,offer:{market:'Liczba goli'}}),false);
 assert.equal(allowed('basketball',{code:'ML1',offer:{market:'Zwycięzca (z dogrywką)'}}),true);
 assert.equal(allowed('hockey',{code:'ML1',offer:{market:'Mecz'}}),false);
});
test('NBA totals accept only explicit full game including overtime and half points',()=>{
 assert.equal(allowed('basketball',{code:'OVER',line:220.5,offer:{market:'Liczba punktów (z dogrywką)'}}),true);
 assert.equal(allowed('basketball',{code:'OVER',line:220.5,offer:{market:'Liczba punktów'}}),false);
 assert.equal(settle({...base,sport:'basketball',code:'OVER',line:220.5},result({name:'STATUS_FINAL',scores:['111','110']})).outcome,'win');
});
test('pinned model can load outside the browser without running UI',()=>{
 const api=require('./shadow.cjs').readModel();
 assert.equal(typeof api.allCandidates,'function');
 assert.equal(typeof api.loadDetailedMarkets,'function');
 assert.match(api.hash,/^[a-f0-9]{16}$/);
});
