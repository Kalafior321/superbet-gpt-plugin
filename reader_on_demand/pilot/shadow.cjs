'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/';
const PANEL = 'https://fuzja-pobierz-kursy.onrender.com';
const leagues = [
 ['basketball/nba','NBA','basketball'], ['hockey/nhl','NHL','hockey'],
 ['soccer/eng.1','Premier League','soccer'], ['soccer/esp.1','La Liga','soccer'],
 ['soccer/ita.1','Serie A','soccer'], ['soccer/ger.1','Bundesliga','soccer'],
 ['soccer/fra.1','Ligue 1','soccer'], ['soccer/pol.1','Ekstraklasa','soccer'],
 ['soccer/uefa.champions','Liga Mistrzów','soccer']
];
const leagueMap = new Map(leagues.map(x => [x[0],x]));
const day = 86400000;
const idPattern = /^\d{1,15}$/;
const norm = v => String(v ?? '').trim().toLowerCase().replace(/\s+/g,' ');
const marketOf = x => norm(x.offer?.market);
const rule = code => ({'1':'1x2',X:'1x2','2':'1x2','1X':'double','X2':'double','12':'double',BTTS_YES:'btts',BTTS_NO:'btts',OVER:'total',UNDER:'total',ML1:'winner_ot',ML2:'winner_ot'})[code] || null;

function allowed(sport, pick) {
 const m = marketOf(pick), family = rule(pick.code);
 if (sport === 'soccer') {
   if (family === '1x2') return /^(mecz|1x2|wynik meczu|zwycięzca (meczu|spotkania))$/.test(m);
   if (family === 'double') return /^(podwójna szansa|podwójna szansa meczu)$/.test(m);
   if (family === 'btts') return /^obie drużyny strzelą(?: gola)?$/.test(m);
   if (family === 'total') return /^(liczba goli|liczba bramek|suma goli)$/.test(m) &&
     Number.isFinite(pick.line) && pick.line > 0 && pick.line % 1 === 0.5;
   return false;
 }
 if (sport === 'basketball' && family === 'total') return m === 'liczba punktów (z dogrywką)' &&
   Number.isFinite(pick.line) && pick.line > 0 && pick.line % 1 === 0.5;
 if (!['basketball','hockey'].includes(sport) || family !== 'winner_ot') return false;
 return /^(?:zwycięzca|wygrana) \(z dogrywką(?: i (?:rzutami )?karnymi)?\)$/.test(m);
}

function compare(rows) {
 const pool = rows.filter(x => Number.isFinite(x.p) && x.p >= .70 && x.p <= 1 &&
   Number.isFinite(x.offer?.price) && x.offer.price >= 1.70 && x.offer.price < 1000)
   .map(x => ({...x,raw_ev:x.p*x.offer.price-1}));
 if (!pool.length) return null;
 const tie = (a,b) => a.code.localeCompare(b.code) || (a.line ?? 0)-(b.line ?? 0);
 return {
   baseline:[...pool].sort((a,b)=>b.p-a.p || tie(a,b))[0],
   shadow:[...pool].sort((a,b)=>b.raw_ev-a.raw_ev || b.p-a.p || tie(a,b))[0]
 };
}

function settle(p, event) {
 const c = event?.competitions?.[0], state = c?.status?.type;
 if (!event || String(event.id) !== p.result_id ||
     Math.abs(Date.parse(event.date) - Date.parse(p.kickoff)) > 20*60000 ||
     !Number.isFinite(Date.parse(event.date)) || !Number.isFinite(Date.parse(p.kickoff)) ||
     state?.completed !== true) return null;
 if (p.sport === 'soccer' ? !['STATUS_FULL_TIME','STATUS_FINAL'].includes(state.name) :
     !['basketball','hockey'].includes(p.sport) || !['STATUS_FINAL','STATUS_FINAL_OVERTIME','STATUS_FINAL_OT','STATUS_FINAL_SO','STATUS_FINAL_SHOOTOUT'].includes(state.name) ||
     !(p.sport === 'basketball' ? ['ML1','ML2','OVER','UNDER'] : ['ML1','ML2']).includes(p.code)) return null;
 const h = c.competitors?.find(x=>x.homeAway==='home'), a = c.competitors?.find(x=>x.homeAway==='away');
 if (String(h?.id ?? h?.team?.id) !== p.home_id || String(a?.id ?? a?.team?.id) !== p.away_id ||
     !/^\d{1,3}$/.test(String(h?.score ?? '')) || !/^\d{1,3}$/.test(String(a?.score ?? ''))) return null;
 const hs = +h.score, as = +a.score;
 if (p.sport !== 'soccer' && hs === as) return null;
 const values = { '1': hs>as, X:hs===as, '2':hs<as,'1X':hs>=as,'X2':hs<=as,'12':hs!==as,
                  ML1:hs>as, ML2:hs<as, BTTS_YES:hs>0&&as>0,BTTS_NO:hs===0||as===0 };
 if (['OVER','UNDER'].includes(p.code)) {
   if (!(p.line > 0 && p.line % 1 === 0.5)) return null;
   values[p.code] = p.code === 'OVER' ? hs+as>p.line : hs+as<p.line;
 }
 return Object.hasOwn(values,p.code) ? {outcome:values[p.code]?'win':'loss',home_score:hs,away_score:as,status:state.name} : null;
}

function readModel(fetcher = fetch) {
 const source = fs.readFileSync(path.join(__dirname,'../web/app.js'),'utf8');
 // Load the checked-in browser model without executing DOM initialization or remote code.
 const boundary = '\n  /* Initialization */';
 if (source.split(boundary).length !== 2) throw Error('MODEL_BOUNDARY_CHANGED');
 const responses=new Map();
 const sandbox = {URL, AbortSignal, fetch:async (url,opts) => {
   const target=new URL(url,PANEL);
   if (!target.pathname.includes('/events/by-date')) return fetcher(target,opts);
   if (!responses.has(target.href)) responses.set(target.href,fetcher(target,opts).then(async r=>({ok:r.ok,data:await r.json()})));
   const saved=await responses.get(target.href);
   return {ok:saved.ok,json:async()=>saved.data};
 }};
 vm.runInNewContext(source.split(boundary)[0] + '\n globalThis.modelApi={allCandidates,offeredForPick,app,fetchSuperbetDayEvents,mergeSuperbetMarkets,loadDetailedMarkets,scanEspnLeague,useSuperscorePrimary,warsawDate};\n})();',sandbox,{timeout:1000,filename:'app.js'});
 return { ...sandbox.modelApi, hash: crypto.createHash('sha256').update(source).digest('hex').slice(0,16) };
}

async function ingest() {
 const api = readModel();
 const now = new Date();
 const first = api.warsawDate(now), last = api.warsawDate(new Date(+now+12*3600000));
 const days = [...new Set([first,last])];
 const odds = {};
 // Each read covers this Warsaw window; all selections are compared on the same captured offer.
 for (const sport of ['basketball','hockey','soccer']) odds[sport] = await api.fetchSuperbetDayEvents(first,sport,last);
 const readAt = now;
 const pairs = [];
 const stats = [];
 for(const [route,label,sport] of leagues) {
   if(!odds[sport]) { stats.push([route,'odds-unavailable',0,0]); continue; }
   const matches = (await Promise.all(days.map(d=>api.scanEspnLeague(route,label,sport,d)))).flat();
   const upcoming = matches.filter(m=>!m.finished && Date.parse(m.startAt) > Date.now()+300000 &&
     Date.parse(m.startAt) <= +now+12*3600000 && /^espn:\d+$/.test(m.id) &&
     idPattern.test(m.homeId) && idPattern.test(m.awayId));
   const enriched = sport==='soccer' ? await api.useSuperscorePrimary(upcoming,now) : upcoming;
   api.app.superbetEvents = odds[sport];
   const before = pairs.length;
   const joined = await api.loadDetailedMarkets(api.mergeSuperbetMarkets(enriched).filter(m=>m.eventId && m.markets.length));
   for(const m of joined) {
     // Require the independent fixture and bookmaker both to put this match in the future.
     const sb = odds[sport].find(e=>e.eventId===m.eventId);
     if (!sb || Math.min(Date.parse(m.startAt),Date.parse(sb.startAt)) <= Date.now()+300000) continue;
     const pool = api.allCandidates(m).map(x=>({...x,offer:api.offeredForPick(m,x)})).filter(x=>x.offer&&allowed(sport,x));
     for(const family of new Set(pool.map(x=>rule(x.code)))) {
       const ab=compare(pool.filter(x=>rule(x.code)===family));
       if (!ab) continue;
       const pack = x=>({code:x.code,line:x.line,price:x.offer.price,p:x.p,raw_ev:x.raw_ev,offer_market:x.offer.market,selection:x.offer.selection});
       pairs.push({
         route, sport, family, result_id:m.id.slice(5), bookmaker_id:m.eventId,
         kickoff:m.startAt, bookmaker_kickoff:new Date(sb.startAt).toISOString(),
         home_id:m.homeId,away_id:m.awayId,home:m.homeTeam,away:m.awayTeam,
         stats_source:m.statsSource||m.source,offer_source:'Superbet',
         read_at:readAt.toISOString(),model_version:'pilot-v1-'+api.hash,
         baseline:pack(ab.baseline),shadow:pack(ab.shadow)
       });
     }
   }
   stats.push([route,'ok',joined.length,pairs.length-before]);
 }
 const safe=pairs.filter(p=>Math.min(Date.parse(p.kickoff),Date.parse(p.bookmaker_kickoff))>Date.now()+120000);
 return {stats,pairs:safe};
}

async function reconcile(rows) {
 const requests = new Map();
 const fetchOne = (route, d) => {
   const k=route+'|'+d;
   if (!requests.has(k)) requests.set(k, (async()=>{
     try {
       const r=await fetch(ESPN+route+'/scoreboard?dates='+d,{signal:AbortSignal.timeout(12000)});
       if(!r.ok) return [];
       const data=await r.json();
       return Array.isArray(data.events) ? data.events : [];
     } catch { return []; }
   })());
   return requests.get(k);
 };
 const output=[];
 for(const p of rows) {
   if(!leagueMap.has(p.route) || !idPattern.test(p.result_id)||!Number.isFinite(Date.parse(p.kickoff))) continue;
   const ds=[-1,0,1].map(off=>new Date(Date.parse(p.kickoff)+off*day).toISOString().slice(0,10).replace(/-/g,''));
   const sources=(await Promise.all(ds.map(d=>fetchOne(p.route,d)))).flat();
   for(const ev of sources) {
     const get = x => settle({...p,code:x.code,line:x.line},ev);
     const baseline=get(p.baseline), shadow=get(p.shadow);
     if(baseline&&shadow) {
       output.push({id:p.id,baseline:baseline.outcome,shadow:shadow.outcome,status:baseline.status,home_score:baseline.home_score,away_score:baseline.away_score});
       break;
     }
   }
 }
 return output;
}
module.exports={settle, compare, allowed, readModel};
if(require.main===module) (async()=>{
 const [mode,input] = process.argv.slice(2);
 if (mode === 'scan') console.log(JSON.stringify(await ingest()));
 else if (mode === 'settle' && input) console.log(JSON.stringify(await reconcile(JSON.parse(fs.readFileSync(input,'utf8')))));
 else throw Error('Usage: shadow.cjs scan | settle pending.json');
})().catch(err=>{console.error(err.message);process.exitCode=1;});
