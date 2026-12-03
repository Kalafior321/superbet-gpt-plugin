const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('reader_on_demand/web/app.js','utf8');
const fixture = (id, date) => ({id, date, competitions:[{competitors:[
 {homeAway:'home',team:{id:'home'+id,displayName:'Gospodarze '+id}},
 {homeAway:'away',team:{id:'away'+id,displayName:'Goście '+id}}
]}]});
function boot(time = '2026-12-02T22:00:00Z', events = [fixture('one','2026-12-03T02:00:00Z')], storage = {}) {
 const nodes=new Map(), listeners={}, windowEvents={};
 const elem=id=>{if(!nodes.has(id)) nodes.set(id,{textContent:'',value:'',classList:{add(){},remove(){},toggle(){}},addEventListener(k,v){this[k]=v}});return nodes.get(id)};
 let offerResolve;
 const calls=[];
 const now=time;
 class TestDate extends Date { constructor(...args){ super(...(args.length?args:[now])); } static now(){return Date.parse(now)} }
 const ctx={Date:TestDate,document:{getElementById:elem,querySelectorAll:()=>[],querySelector:()=>null,addEventListener:(k,v)=>listeners[k]=v},
 window:{addEventListener(k,v){windowEvents[k]=v},innerWidth:390}, localStorage:{getItem(k){return storage[k]??null},setItem(){}},
 navigator:{},location:{protocol:'http:'},AbortSignal,URL,Intl,setTimeout,clearTimeout,
 fetch: async url=>{calls.push(url); if(url.includes('fastly'))return new Promise(resolve=>{offerResolve=resolve}); return {ok:true,json:async()=>({events})};}};
 vm.createContext(ctx);
 vm.runInContext(source.replace(/\}\)\(\);\s*$/,'globalThis.unit={app,pickGroups,matchCard,selectMatch,whiteCrowPick,renderAll,mergeSuperbetMarkets,parseOfferMarkets,offeredForPick};})();'),ctx);
 elem('leagueSelect').value='espn|basketball|nba';elem('dateInput').value='2026-12-03';listeners.DOMContentLoaded();
 return {elem,unit:ctx.unit,calls,windowEvents,finishOffer:(value)=>offerResolve(value)};
}
test('one click starts both sources without waiting and shows a clear no-data state', async()=>{
 const b=boot();
 const run=b.elem('scanBtn').click();
 assert.ok(b.calls.some(x=>x.includes('fastly')));
 assert.ok(b.calls.some(x=>x.includes('espn')), 'stats must start before odds resolve');
 b.finishOffer({ok:false,status:503});
 await run;
 assert.match(b.elem('notice').innerHTML,/Superbet.*(nie odpowiedział|niedostęp)/i);
 assert.match(b.elem('matchList').innerHTML,/Brak typów/i);
 assert.equal(b.elem('scanBtn').disabled,false);
});
test('reversed home-away match is never bound to positional odds',()=>{
 const b=boot(), m={homeTeam:'Klub Alfa',awayTeam:'Klub Beta',markets:[]};
 b.unit.app.superbetEvents=[{homeTeam:'Klub Beta',awayTeam:'Klub Alfa',markets:[{market:'1X2',selection:'1',price:2.1}]}];
 assert.equal(b.unit.mergeSuperbetMarkets([m])[0].markets.length,0);
});
test('price-only match never looks like a tip or a qualified model',()=>{
 const b=boot(),m={id:'a',sport:'soccer',league:'Test',date:'2026-12-03',homeTeam:'Klub Alfa',awayTeam:'Klub Beta',markets:[{market:'1X2',selection:'1',price:1.9}]};
 const html=b.unit.matchCard(m,0);
 assert.match(html,/Brak typów/i);
 assert.match(html,/brak wystarczających statystyk/i);
 assert.doesNotMatch(html,/1\.90/);
});
test('tips are separate, named and explained; EV and tax do not render',()=>{
 const b=boot();
 const rows=Array(8).fill({gf:4,ga:0,home:true});
 const m={id:'a',sport:'soccer',league:'Test',date:'2026-12-03',homeTeam:'Klub Alfa',awayTeam:'Klub Beta',homeRecent:rows,awayRecent:Array(8).fill({gf:0,ga:4,home:false}),markets:[{market:'1X2',selection:'1',price:1.75},{market:'Suma goli',selection:'Powyżej 1.5',price:1.80}],statsSource:'Superscore'};
 const html=b.unit.matchCard(m,0);
 assert.match(html,/<ol><li class="tip-row">/);
 assert.match(html,/Śr\. zdobyte.*Statystyki: Superscore/);
 assert.doesNotMatch(html,/\bEV\b|podatek/i);
 assert.ok(b.unit.pickGroups(m).main.length<=4);
});
test('uses individual ESPN dates to cover midnight in Poland',async()=>{
 const b=boot();const run=b.elem('scanBtn').click();b.finishOffer({ok:false,status:503});await run;
 assert.ok(b.calls.some(x=>x.includes('dates=20261202') && !x.includes('20261202-')));
 assert.ok(b.calls.some(x=>x.includes('dates=20261203') && !x.includes('20261202-')));
 assert.ok(!b.calls.some(x=>/dates=\d{8}-\d{8}/.test(x)));
});
test('full offer maps exact lines, excludes suspended and player selections from game totals',()=>{
 const b=boot();
 const odds=b.unit.parseOfferMarkets([
  {marketName:'Liczba punktów (z dogrywką)',name:'powyżej 220.5',specialBetValue:'220.5',price:1.9,status:'block'},
  {marketName:'Punkty zawodnika (z dogrywką)',name:'powyżej 220.5',specialBetValue:'220.5',price:2.1,status:'active'},
  {marketName:'Liczba punktów (z dogrywką)',name:'powyżej 220.5',specialBetValue:'220.5',price:1.83,status:'active'}
 ]);
 const m={homeTeam:'Dom Jeden',awayTeam:'Gość Dwa',sport:'basketball',markets:odds};
 assert.equal(odds.length,2);
 assert.equal(b.unit.offeredForPick(m,{code:'OVER',line:220.5}).price,1.83);
 assert.equal(b.unit.offeredForPick(m,{code:'OVER',line:20.5}),null);
});
test('shows six sport-specific market rows on every match, even without odds or stats',()=>{
 const b=boot();
 const expected={
  soccer:['Wynik 1X2','Podwójna szansa','Suma goli','Obie drużyny strzelą','Gole gospodarzy','Gole gości'],
  basketball:['Zwycięzca (z dogrywką)','Handicap punktowy','Suma punktów','Punkty gospodarzy','Punkty gości','Punkty zawodników'],
  hockey:['Zwycięzca (z dogrywką)','Wynik po 60 minutach','Podwójna szansa','Suma goli','Gole gospodarzy','Gole gości']
 };
 for(const [sport,labels] of Object.entries(expected)){
  const m={id:sport,sport,league:'Test',date:'2026-12-03',homeTeam:'Klub Alfa',awayTeam:'Klub Beta',markets:[{market:'1X2',selection:'1',price:1.9}]};
  const html=b.unit.matchCard(m,0);
  assert.match(html,/6 głównych rynków/);
  assert.deepEqual([...html.matchAll(/<li class="market-overview-row"><strong>(.*?)<\/strong>/g)].map(x=>x[1]),labels);
  assert.doesNotMatch(html,/Typy dodatkowe|1\.90/);
  b.unit.selectMatch(m,false);
  assert.equal((b.elem('analysisContent').innerHTML.match(/class="market-overview-row"/g)||[]).length,6);
 }
});
test('shows an honest distinct market status, without duplicate recommendations or invented NBA player types',()=>{
 const b=boot();
 const m={id:'a',sport:'basketball',league:'Test',date:'2026-12-03',homeTeam:'Klub Alfa',awayTeam:'Klub Beta',
  homeRecent:Array(8).fill({gf:130,ga:98,home:true}),awayRecent:Array(8).fill({gf:105,ga:126,home:false}),
  markets:[
   {market:'Zwycięzca (z dogrywką)',selection:'1',price:1.9},
   {market:'Punkty zawodnika (z dogrywką)',selection:'Powyżej 20.5',price:1.8}
  ],statsSource:'ESPN'};
 const html=b.unit.matchCard(m,0);
 assert.match(html,/W typach głównych/);
 assert.match(html,/Punkty zawodników<\/strong><span>W ofercie · bez analizy zawodników/);
 assert.match(html,/Brak dopasowanej linii Superbet/);
 assert.doesNotMatch(html,/Powyżej 20\.5/);
 assert.equal(b.unit.pickGroups(m).all.length,b.unit.pickGroups(m).main.length);
});
test('morning NBA scan automatically includes the upcoming night without changing the date input',async()=>{
 const b=boot('2026-12-02T07:00:00Z');
 b.elem('dateInput').value='2026-12-02';
 const run=b.elem('scanBtn').click();
 b.finishOffer({ok:false,status:503});
 await run;
 assert.equal(b.unit.app.matches.length,1);
 assert.match(b.elem('notice').innerHTML,/najbliższa noc/i);
 assert.equal(b.elem('dateInput').value,'2026-12-02');
});
test('Underdogs displays a backed handicap for the actual outsider, not a percent or unrelated tip',()=>{
 const b=boot();
 const m={id:'a',sport:'basketball',league:'NBA',date:'2026-12-03',homeTeam:'Klub Alfa',awayTeam:'Klub Beta',
  homeRecent:Array(8).fill({gf:112,ga:111,home:true}),awayRecent:Array(8).fill({gf:110,ga:110,home:false}),statsSource:'ESPN',
  markets:[{market:'Zwycięzca (z dogrywką)',selection:'1',price:1.55},{market:'Zwycięzca (z dogrywką)',selection:'2',price:2.55},
           {market:'Handicap (z dogrywką)',selection:'Klub Beta (+5.5)',line:5.5,price:1.8}]};
 const tip=b.unit.whiteCrowPick(m);
 assert.equal(tip.code,'HCP_A');
 b.unit.app.matches=[m];
 b.unit.renderAll();
 const html=b.elem('underdogList').innerHTML;
 assert.match(html,/Typ outsidera/);
 assert.match(html,/Klub Beta \+5\.5/);
 assert.doesNotMatch(html,/%|Typy główne/);
 assert.doesNotMatch(b.unit.matchCard(m,0),/\d+%/);
 assert.equal(b.unit.whiteCrowPick({...m,awayRecent:[]}),null);
 assert.equal(b.unit.whiteCrowPick({...m,markets:[m.markets[2]]}),null);
});
test('NHL winner with overtime and shootout is distinct from 60-minute result and double chance',()=>{
 const b=boot();
 const m={sport:'hockey',homeTeam:'Klub Alfa',awayTeam:'Klub Beta',markets:[
  {market:'Mecz',selection:'1',price:3.1},
  {market:'Zwycięzca (z dogrywką i rzutami karnymi)',selection:'1',price:2.3},
  {market:'Podwójna szansa',selection:'1X',price:1.69}
 ]};
 assert.equal(b.unit.offeredForPick(m,{code:'ML1'})?.price,2.3);
 assert.equal(b.unit.offeredForPick(m,{code:'1'})?.price,3.1);
 assert.equal(b.unit.offeredForPick(m,{code:'1X'})?.price,1.69);
});
async function overnightScan(now, date, sport, times){
 const b=boot(now,times.map(([id,ts])=>fixture(id,ts)));
 b.elem('dateInput').value=date;
 b.elem('leagueSelect').value=sport === 'nba' ? 'espn|basketball|nba' : 'multi|hockey|all';
 const run=b.elem('scanBtn').click();
 b.finishOffer({ok:false,status:503});
 await run;
 return {ids:Array.from(b.unit.app.matches,m=>m.id), notice:b.elem('notice').innerHTML};
}
for(const sport of ['nba','nhl']) test(sport+' fallback keeps matches on both sides of Warsaw midnight',async()=>{
 const actual=await overnightScan('2026-12-03T08:00:00Z','2026-12-03',sport,[
  ['a','2026-12-03T22:30:00Z'],['b','2026-12-04T00:00:00Z'],['c','2026-12-04T02:00:00Z'],['later','2026-12-04T15:00:00Z']
 ]);
 assert.deepEqual(actual.ids,['espn:a','espn:b','espn:c']);
 assert.match(actual.notice,/najbliższa noc/i);
});
test('standard twelve hours retain priority over the overnight fallback',async()=>{
 const actual=await overnightScan('2026-12-03T08:00:00Z','2026-12-03','nba',[
  ['a','2026-12-03T19:00:00Z'],['late','2026-12-03T22:30:00Z'],['after','2026-12-04T00:00:00Z']
 ]);
 assert.deepEqual(actual.ids,['espn:a']);
 assert.doesNotMatch(actual.notice,/najbliższa noc/i);
});
test('Warsaw fall-back clock change keeps both occurrences of 02:30 in one slate',async()=>{
 const actual=await overnightScan('2026-10-24T06:00:00Z','2026-10-24','nhl',[
  ['before','2026-10-24T21:30:00Z'],['summer','2026-10-25T00:30:00Z'],['winter','2026-10-25T01:30:00Z'],['next','2026-10-25T11:00:00Z']
 ]);
 assert.deepEqual(actual.ids,['espn:before','espn:summer','espn:winter']);
});
test('the published scan does not accept a preloaded collector or any bridge events',()=>{
 const legacy=JSON.stringify({payloadId:'old',matches:[{homeTeam:'Klub Alfa',awayTeam:'Klub Beta',odds1X2:{'1':2.1,X:3.1,'2':3.5}}]});
 const b=boot(undefined,undefined,{fuzja_cdp_import_v1:legacy});
 assert.equal(b.unit.app.matches.length,0);
 assert.equal(b.windowEvents['fuzja:cdp-data-ready'],undefined);
 assert.equal(b.windowEvents.message,undefined);
 const html=fs.readFileSync('reader_on_demand/web/index.html','utf8');
 assert.doesNotMatch(html,/Crawler \/ Import|receiveCollectorBtn|jsonFile|downloadExtBtn/);
 assert.equal((html.match(/id="scanBtn"/g)||[]).length,1);
});
