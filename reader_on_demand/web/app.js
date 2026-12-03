/* Underdogs FUZJA Web 1.1 — transparent, browser-local analysis. No credentials or bookmaker automation. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const leagueNames = { bl1: 'Bundesliga · poziom 1', bl2: '2. Bundesliga · poziom 2', bl3: '3. Liga · poziom 3' };
  const app = {
    matches: [],
    selected: null,
    search: '',
    view: 'matches',
    market: 'auto',

    underdogs: [],
    recommendations: [],
    installPrompt: null,
    scanning: false,
    superbetEvents: [],
    bridgeConnected: false
  };
  const cacheKey = 'superbet_fuzja_live_v1';
  const bridgeStorageKey = 'fuzja_chrome_bridge_payload';
  // Tampermonkey collector/receiver protocol (FUZJA Collector + ACK Bridge v1).
  // The userscript writes here first, then emits fuzja:cdp-data-ready after verification.
  const collectorStorageKey = 'fuzja_cdp_import_v1';
  const collectorAckKey = 'fuzja_cdp_last_ack_v1';
  const modelCache = new WeakMap();

  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const asNum = v => v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const PRIMARY_MIN = 0.70; // Internal quality gate, not a calibrated win probability shown to users.
  const formatRate = value => Number.isFinite(value) ? value.toFixed(2) : '—';

  const superbetHome = 'https://superbet.pl/';
  const superscoreHome = 'https://superscore.live/pl-PL';
  const moneyPuckHome = 'https://moneypuck.com/';
  const keelStatsHome = 'https://keelstats.com/';
  const superbetOfferBase = 'https://production-superbet-offer-pl.freetls.fastly.net/v2/pl-PL';

  const safeSuperbet = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && (u.hostname === 'superbet.pl' || u.hostname === 'www.superbet.pl') ? u.href : null;
    } catch { return null; }
  };
  const safeSuperscore = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && (u.hostname === 'superscore.live' || u.hostname === 'www.superscore.live') ? u.href : null;
    } catch { return null; }
  };
  const matchUrl = m => safeSuperbet(m.superbetUrl) || superbetHome;
  const hasDirect = m => !!safeSuperbet(m.superbetUrl);
  const superscoreUrl = m => safeSuperscore(m.superscoreUrl) || superscoreHome;

  const setStatus = (text, live = false) => {
    const el = $('connectionStatus');
    if (el) {
      el.textContent = text;
      el.parentElement?.classList.toggle('live', live);
    }
  };

  const showNotice = (message, type = 'info') => {
    const n = $('notice');
    if (!n) return;
    n.hidden = false;
    n.className = 'notice ' + (type === 'error' ? 'error' : type === 'success' ? 'success' : '');
    n.innerHTML = '<span>◈</span><div>' + escape(message) + '</div>';
  };

  const warsawDate = date => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Warsaw' })
        .formatToParts(date)
        .map(x => [x.type, x.value])
    );
    return p.year + '-' + p.month + '-' + p.day;
  };

  const localStart = raw => {
    const str = String(raw || '');
    const u = str.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(str) ? str : str + 'Z';
    const date = new Date(u);
    if (Number.isNaN(date.getTime())) {
      return { date: str.slice(0, 10), time: str.slice(11, 16), ts: 0 };
    }
    return {
      date: warsawDate(date),
      time: new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Warsaw' }).format(date),
      ts: date.getTime()
    };
  };

  const matchTimestamp = m => {
    if (m.startAt) {
      const t = Date.parse(m.startAt);
      if (Number.isFinite(t)) return t;
    }
    if (m.date) {
      const t = Date.parse(m.date + 'T' + (m.time || '00:00') + ':00Z');
      if (Number.isFinite(t)) return t;
    }
    return 0;
  };

  /* Team normalization & fuzzy matching for Superbet integration */
  const TEAM_ALIASES = {
    'bayern munich': 'bayern monachium',
    'fc bayern munchen': 'bayern monachium',
    'borussia monchengladbach': 'b mgladbach',
    'bayer leverkusen': 'bayer leverkusen',
    'rb leipzig': 'rb lipsk',
    '1 fc koln': 'fc koln',
    'manchester united': 'manchester utd',
    'manchester city': 'manchester city',
    'tottenham hotspur': 'tottenham',
    'newcastle united': 'newcastle',
    'west ham united': 'west ham',
    'wolverhampton wanderers': 'wolverhampton',
    'nottingham forest': 'nottingham',
    'brighton hove albion': 'brighton',
    'athletic bilbao': 'ath bilbao',
    'athletic club': 'ath bilbao',
    'atletico madrid': 'atl madryt',
    'real sociedad': 'real sociedad',
    'real betis': 'betis',
    'inter milan': 'inter mediolan',
    'internazionale': 'inter mediolan',
    'ac milan': 'ac milan',
    'as roma': 'roma',
    'ssc napoli': 'napoli',
    'paris saint germain': 'psg',
    'olympique lyonnais': 'lyon',
    'olympique de marseille': 'marsylia',
    'legia warszawa': 'legia warszawa',
    'lech poznan': 'lech poznan',
    'rakow czestochowa': 'rakow czestochowa',
    'jagiellonia bialystok': 'jagiellonia',
    'pogon szczecin': 'pogon szczecin',
    'gornik zabrze': 'gornik zabrze',
    'los angeles lakers': 'la lakers',
    'los angeles clippers': 'la clippers',
    'golden state warriors': 'golden state',
    'new york knicks': 'new york',
    'brooklyn nets': 'brooklyn',
    'oklahoma city thunder': 'oklahoma city',
    'san antonio spurs': 'san antonio',
    'new orleans pelicans': 'new orleans',
    'minnesota timberwolves': 'minnesota',
    'portland trail blazers': 'portland',
    'utah mammoth': 'utah',
    'utah hockey club': 'utah'
  };

  function normalizedTeam(name) {
    const base = String(name || '')
      .toLocaleLowerCase('pl')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ł/g, 'l')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\b(fc|cf|sc|ac|as|sv|vfl|vfb|tsg|fsv|bsc|fk|nk|sk|afc|utd|united|city|club|de|la|el|the|1|04|05|07|98)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return TEAM_ALIASES[base] || base;
  }

  function teamsMatch(a, b) {
    const na = normalizedTeam(a);
    const nb = normalizedTeam(b);
    if (!na || !nb) return false;
    if (na === nb || na.includes(nb) || nb.includes(na)) return true;
    const ta = na.split(' ').filter(w => w.length > 2);
    const tb = nb.split(' ').filter(w => w.length > 2);
    if (!ta.length || !tb.length) return false;
    const common = ta.filter(w => tb.includes(w));
    return common.length >= 1 && common.length / Math.min(ta.length, tb.length) >= 0.6;
  }

  /* Persistence */
  const save = () => {
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ savedAt: new Date().toISOString(), matches: app.matches.slice(0, 300) }));
    } catch {}
  };

  const restore = () => {
    try {
      const state = JSON.parse(localStorage.getItem(cacheKey) || 'null');
      if (Array.isArray(state?.matches) && state.matches.length) {
        app.matches = state.matches.map(m=>({...m,markets:[]}));
        renderAll();
        showNotice('Przywrócono ' + app.matches.length + ' meczów z poprzedniej sesji. Kliknij „Pobierz i analizuj”, aby odświeżyć.', 'success');
      }
    } catch {}
  };

  /* Data parsers */
  function parseSeasonMatch(raw, shortcut, season) {
    const t1 = raw?.team1, t2 = raw?.team2;
    if (!t1?.teamName || !t2?.teamName) return null;
    const startRaw = raw.matchDateTimeUTC || raw.matchDateTime || '';
    const when = localStart(startRaw);
    const final = (raw.matchResults || []).find(r => r.resultTypeID === 2);
    const goalsH = asNum(final?.pointsTeam1), goalsA = asNum(final?.pointsTeam2);
    return {
      id: 'ol:' + shortcut + ':' + raw.matchID,
      sport: 'soccer',
      league: leagueNames[shortcut] || shortcut,
      leagueShortcut: shortcut,
      season,
      homeTeam: t1.teamName,
      awayTeam: t2.teamName,
      homeId: String(t1.teamId || ''),
      awayId: String(t2.teamId || ''),
      date: when.date,
      time: when.time,
      startAt: when.ts ? new Date(when.ts).toISOString() : '',
      homeGoals: goalsH,
      awayGoals: goalsA,
      finished: !!raw.matchIsFinished && goalsH != null && goalsA != null,
      source: 'OpenLigaDB',
      sourceUrl: 'https://api.openligadb.de/getmatchdata/' + shortcut + '/' + season,
      markets: []
    };
  }

  function parseEspnEvent(raw, league, sport) {
    const competition = raw?.competitions?.[0], competitors = competition?.competitors || [];
    const home = competitors.find(x => x.homeAway === 'home'), away = competitors.find(x => x.homeAway === 'away');
    if (!home?.team?.displayName || !away?.team?.displayName) return null;
    const start = new Date(raw.date);
    const finished = competition?.status?.type?.completed === true;
    return {
      id: 'espn:' + raw.id,
      sport,
      league,
      homeTeam: home.team.displayName,
      awayTeam: away.team.displayName,
      homeId: String(home.team.id || ''),
      awayId: String(away.team.id || ''),
      date: Number.isNaN(start.getTime()) ? '' : warsawDate(start),
      time: Number.isNaN(start.getTime()) ? '' : new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Warsaw' }).format(start),
      startAt: Number.isNaN(start.getTime()) ? '' : start.toISOString(),
      homeGoals: finished ? asNum(home.score) : null,
      awayGoals: finished ? asNum(away.score) : null,
      finished,
      source: 'ESPN',
      sourceUrl: String(raw.links?.[0]?.href || ''),
      markets: []
    };
  }

  const resultFor = (m, id) => {
    const home = m.homeId === id;
    const gf = home ? m.homeGoals : m.awayGoals;
    const ga = home ? m.awayGoals : m.homeGoals;
    return { gf, ga, home, pts: gf > ga ? 3 : gf === ga ? 1 : 0, win: gf > ga, draw: gf === ga };
  };

  function withHistory(match, seasonMatches) {
    const targetTs = matchTimestamp(match);
    const prior = Array.from(new Map(seasonMatches.filter(m => m.finished && matchTimestamp(m) < targetTs).map(m => [m.id,m])).values());
    const latest = id => prior
      .filter(m => m.homeId === id || m.awayId === id)
      .sort((a, b) => matchTimestamp(b) - matchTimestamp(a))
      .slice(0, 10)
      .map(m => resultFor(m, id));

    const table = Array.from(new Set(seasonMatches.flatMap(m => [m.homeId, m.awayId]))).map(id => {
      const games = prior.filter(m => m.homeId === id || m.awayId === id);
      return games.reduce((acc, m) => {
        const r = resultFor(m, id);
        acc.pts += r.pts;
        acc.gf += r.gf;
        acc.ga += r.ga;
        return acc;
      }, { id, pts: 0, gf: 0, ga: 0 });
    });
    table.sort((a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf);
    const rank = id => {
      const i = table.findIndex(s => s.id === id);
      return i < 0 ? null : i + 1;
    };
    return {
      ...match,
      homeRecent: latest(match.homeId),
      awayRecent: latest(match.awayId),
      homePosition: rank(match.homeId),
      awayPosition: rank(match.awayId),
      teamCount: table.length
    };
  }

  function parseHistory(text) {
    if (Array.isArray(text)) {
      return text
        .map(r => ({ gf: asNum(r.gf ?? r.goalsScored), ga: asNum(r.ga ?? r.goalsConceded), home: !!(r.home ?? r.isHome) }))
        .filter(r => r.gf !== null && r.ga !== null)
        .map(r => ({ ...r, pts: r.gf > r.ga ? 3 : r.gf === r.ga ? 1 : 0, win: r.gf > r.ga, draw: r.gf === r.ga }))
        .slice(0, 10);
    }
    if (!text) return [];
    return String(text).split(/[;,|]/).map(chunk => {
      const m = chunk.match(/(\d+)\s*[:\-]\s*(\d+)\s*(H|A|D)?/i);
      if (!m) return null;
      const gf = Number(m[1]), ga = Number(m[2]);
      return { gf, ga, home: (m[3] || '').toUpperCase() === 'H', pts: gf > ga ? 3 : gf === ga ? 1 : 0, win: gf > ga, draw: gf === ga };
    }).filter(Boolean).slice(0, 10);
  }

  function parseImportedMatch(item, i) {
    if (!item || typeof item !== 'object' || !(item.homeTeam || item.home) || !(item.awayTeam || item.away)) return null;
    const rawD = String(item.kickoff || item.date || '');
    const when = rawD.includes('T') ? localStart(rawD) : { date: rawD.slice(0, 10), time: item.time || '', ts: 0 };
    let markets = Array.isArray(item.markets)
      ? item.markets.filter(x => x && typeof x === 'object').slice(0, 200).map(x => ({
          market: String(x.market || ''),
          selection: String(x.selection || ''),
          price: asNum(x.price),
          quotedAt: String(x.quotedAt || ''),
          sourceUrl: String(x.sourceUrl || '')
        }))
      : [];
    // Collector v1 may expose a raw market object but always provides odds1X2.
    // Keep the import deliberately narrow: only validated 1/X/2 is promoted to markets.
    // Support legacy odds1X2 object format from older FUZJA crawlers
    if (!markets.length && item.odds1X2 && typeof item.odds1X2 === 'object') {
      const o1 = asNum(item.odds1X2['1'] ?? item.odds1X2.home);
      const ox = asNum(item.odds1X2['X'] ?? item.odds1X2.draw);
      const o2 = asNum(item.odds1X2['2'] ?? item.odds1X2.away);
      if (o1) markets.push({ market: '1X2', selection: '1', price: o1 });
      if (ox) markets.push({ market: '1X2', selection: 'X', price: ox });
      if (o2) markets.push({ market: '1X2', selection: '2', price: o2 });
    }
    const rawSport = String(item.sport || item.discipline || '').toLocaleLowerCase('pl');
    const sport = rawSport.includes('basket') || rawSport.includes('kosz')
      ? 'basketball'
      : rawSport.includes('hockey') || rawSport.includes('hokej')
        ? 'hockey'
        : 'soccer';
    return {
      id: String(item.id || 'import-' + i),
      sport,
      homeTeam: String(item.homeTeam || item.home),
      awayTeam: String(item.awayTeam || item.away),
      league: String(item.league || 'Import FUZJA'),
      date: when.date || '',
      time: when.time || '',
      startAt: when.ts ? new Date(when.ts).toISOString() : String(item.startAt || ''),
      homeRecent: parseHistory(item.homeRecent || item.homeResults),
      awayRecent: parseHistory(item.awayRecent || item.awayResults),
      homePosition: asNum(item.homePosition),
      awayPosition: asNum(item.awayPosition),
      teamCount: asNum(item.teamCount),
      superbetUrl: safeSuperbet(item.superbetUrl) || safeSuperbet(item.sourceUrl),
      superscoreUrl: safeSuperscore(item.superscoreUrl),
      source: 'Crawler FUZJA · import',
      sourceUrl: String(item.sourceUrl || ''),
      scrapedAt: String(item.scrapedAt || ''),
      markets
    };
  }

  /* Statistical & Mathematical Engine */
  const summary = recent => {
    const a = (recent || []).filter(r => Number.isFinite(r.gf) && Number.isFinite(r.ga));
    const len = a.length;
    return {
      n: len,
      ppg: len ? a.reduce((s, r) => s + (r.pts ?? (r.gf > r.ga ? 3 : r.gf === r.ga ? 1 : 0)), 0) / len : 0,
      gf: len ? a.reduce((s, r) => s + r.gf, 0) / len : 0,
      ga: len ? a.reduce((s, r) => s + r.ga, 0) / len : 0,
      o15: len ? a.filter(r => r.gf + r.ga >= 2).length / len : 0,
      o25: len ? a.filter(r => r.gf + r.ga >= 3).length / len : 0,
      btts: len ? a.filter(r => r.gf > 0 && r.ga > 0).length / len : 0,
      wins: len ? a.filter(r => r.gf > r.ga).length : 0
    };
  };

  const factorialCache = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
  const pmf = (lambda, k) => Math.exp(-lambda) * Math.pow(lambda, k) / (factorialCache[k] || 1);
  const erf = x => {
    const s = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
    return s * (1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-a * a));
  };
  const normalCdf = (x, mean, sd) => 0.5 * (1 + erf((x - mean) / (sd * Math.SQRT2)));

  function evaluateUnderdog(m, h, a, p1, p2) {
    const tableSuggestAway = m.homePosition != null && m.awayPosition != null && m.homePosition < m.awayPosition;
    const tableSuggestHome = m.homePosition != null && m.awayPosition != null && m.homePosition > m.awayPosition;
    const outsiderHome = (tableSuggestHome && h.ppg > a.ppg + 0.30) || (!tableSuggestAway && m.homePosition == null && h.ppg >= a.ppg + 0.70 && p1 >= 0.42);
    const outsiderAway = (tableSuggestAway && a.ppg > h.ppg + 0.30) || (!tableSuggestHome && m.awayPosition == null && a.ppg >= h.ppg + 0.70 && p2 >= 0.38);
    if (outsiderHome) {
      return { underdog: true, underdogSide: 'home', underdogTeam: m.homeTeam, underdogProb: p1, signal: `${m.homeTeam} ma lepszą formę (${h.ppg.toFixed(2)} pkt/m) od wyżej notowanego rywala` };
    }
    if (outsiderAway) {
      return { underdog: true, underdogSide: 'away', underdogTeam: m.awayTeam, underdogProb: p2, signal: `${m.awayTeam} ma lepszą formę (${a.ppg.toFixed(2)} pkt/m) od wyżej notowanego rywala` };
    }
    return { underdog: false, underdogSide: null, underdogTeam: null, underdogProb: 0, signal: null };
  }

  function model(m) {
    if (modelCache.has(m)) return modelCache.get(m);
    const h = summary(m.homeRecent), a = summary(m.awayRecent), minimal = h.n < 3 || a.n < 3;
    const hasAny = h.n > 0 && a.n > 0;
    if (!hasAny) {
      const emptyRes = { h, a, limited: true, prob: null, underdog: false, underdogSide: null, underdogTeam: null, underdogProb: 0, signal: 'Brak wiarygodnej próbki' };
      modelCache.set(m, emptyRes);
      return emptyRes;
    }

    if (m.sport === 'basketball') {
      const homeMargin = h.gf - h.ga, awayMargin = a.gf - a.ga;
      const z = clamp((homeMargin - awayMargin) / 10 + 0.18, -2.2, 2.2);
      const p1 = clamp(1 / (1 + Math.exp(-z)), 0.10, 0.90), p2 = 1 - p1;
      const homeMean = (h.gf + a.ga) / 2, awayMean = (a.gf + h.ga) / 2, totalMean = homeMean + awayMean, marginMean = homeMean - awayMean;
      const ud = evaluateUnderdog(m, h, a, p1, p2);
      const res = {
        h, a, limited: minimal,
        prob: { p1, px: 0, p2, homeMean, awayMean, totalMean, marginMean },
        ...ud,
        signal: ud.signal || (minimal ? 'Mała próbka — ostrożnie' : 'Forma i bilans punktowy NBA')
      };
      modelCache.set(m, res);
      return res;
    }

    if (m.sport === 'hockey') {
      const dampH = Math.min(1, h.n / 8), dampA = Math.min(1, a.n / 8);
      const lh = clamp((3.10 + ((h.gf + a.ga) / 2 - 3.10) * (dampH + dampA) / 2) * 1.04, 1.4, 5.5);
      const la = clamp((2.85 + ((a.gf + h.ga) / 2 - 2.85) * (dampH + dampA) / 2) * 0.97, 1.4, 5.5);
      let pHomeHcp15 = 0, pAwayHcp15 = 0;
      let p1 = 0, px = 0, p2 = 0, pOver45 = 0, pOver55 = 0, pOver65 = 0, pOver75 = 0, pHome25 = 0, pAway25 = 0, pHome35 = 0, pAway35 = 0;
      for (let home = 0; home <= 12; home++) {
        for (let away = 0; away <= 12; away++) {
          const p = pmf(lh, home) * pmf(la, away);
          if (home > away) p1 += p; else if (home < away) p2 += p; else px += p;
          if (home + away >= 5) pOver45 += p;
          if (home + away >= 6) pOver55 += p;
          if (home + away >= 7) pOver65 += p;
          if (home + away >= 8) pOver75 += p;
          if (home + 1.5 > away) pHomeHcp15 += p;
          if (away + 1.5 > home) pAwayHcp15 += p;
          if (home >= 3) pHome25 += p;
          if (home >= 4) pHome35 += p;
          if (away >= 3) pAway25 += p;
          if (away >= 4) pAway35 += p;
        }
      }
      const pML1 = p1 + px * 0.52;
      const pML2 = p2 + px * 0.48;
      const ud = evaluateUnderdog(m, h, a, pML1, pML2);
      const res = {
        h, a, limited: minimal,
        prob: { p1, px, p2, pML1, pML2, pOver45, pOver55, pOver65, pOver75, pHome25, pAway25, pHome35, pAway35, pHomeHcp15, pAwayHcp15, lh, la },
        ...ud,
        signal: ud.signal || (minimal ? 'Mała próbka NHL — ostrożnie' : 'Model bramkowy NHL (60 min + OT)')
      };
      modelCache.set(m, res);
      return res;
    }

    // Soccer Poisson model
    const dampH = Math.min(1, h.n / 8), dampA = Math.min(1, a.n / 8);
    const lh = clamp((1.35 + ((h.gf + a.ga) / 2 - 1.35) * (dampH + dampA) / 2) * 1.06, 0.25, 3.7);
    const la = clamp((1.15 + ((a.gf + h.ga) / 2 - 1.15) * (dampH + dampA) / 2) * 0.96, 0.25, 3.7);
    let p1 = 0, px = 0, p2 = 0, pOver05 = 0, pOver15 = 0, pOver25 = 0, pOver35 = 0, pOver45 = 0, pBTTS = 0, pHome05 = 0, pHome15 = 0, pAway05 = 0, pAway15 = 0;
    for (let home = 0; home <= 10; home++) {
      for (let away = 0; away <= 10; away++) {
        const p = pmf(lh, home) * pmf(la, away);
        if (home > away) p1 += p; else if (home < away) p2 += p; else px += p;
        if (home + away >= 1) pOver05 += p;
        if (home + away >= 2) pOver15 += p;
        if (home + away >= 3) pOver25 += p;
        if (home + away >= 4) pOver35 += p;
        if (home + away >= 5) pOver45 += p;
        if (home > 0 && away > 0) pBTTS += p;
        if (home >= 1) pHome05 += p;
        if (home >= 2) pHome15 += p;
        if (away >= 1) pAway05 += p;
        if (away >= 2) pAway15 += p;
      }
    }
    const ud = evaluateUnderdog(m, h, a, p1 + px, p2 + px);
    const res = {
      h, a, limited: minimal,
      prob: { p1, px, p2, pOver05, pOver15, pOver25, pOver35, pOver45, pBTTS, pHome05, pHome15, pAway05, pAway15, lh, la },
      ...ud,
      signal: ud.signal || (minimal ? 'Mała próbka — ostrożnie' : 'Sygnał z ostatnich 5–10 meczów')
    };
    modelCache.set(m, res);
    return res;
  }

  /* Match model candidate with verified Superbet market offer */
  function offeredForPick(m, pick) {
    const offers = Array.isArray(m.markets) ? m.markets.filter(x => Number.isFinite(x.price) && x.price > 1.01) : [];
    if (!offers.length) return null;
    const norm = s => String(s || '').toLocaleLowerCase('pl').replace(/\s+/g, ' ').trim();

    for (const o of offers) {
      const mkt = norm(o.market);
      if (/połowa|połowy|połowie|kwarta|kwarty|kwarcie|tercja|tercji|period|half|quarter/.test(mkt)) continue;
      const sel = norm(o.selection);
      const combined = mkt + ' ' + sel;
      if (/zawodnik|rzuty|zbiórki|asysty/.test(mkt)) continue;
      const selectionLine = sel.replace(',','.').match(/(?:^|\s|\()([+-]?\d+(?:\.\d+)?)(?=\s|\)|$)/)?.[1];
      const sameLine = pick.line != null && (selectionLine != null ? Number(selectionLine) === pick.line : o.line === pick.line);
      if ((pick.code === 'HCP_H' || pick.code === 'HCP_A') && mkt.includes('handicap') && sameLine &&
          teamsMatch(o.selection.replace(/\s*\([^)]*\)\s*$/, ''),pick.code==='HCP_H'?m.homeTeam:m.awayTeam)) return o;

      if (pick.code === '1') {
        if ((mkt.includes('1x2') || mkt.includes('zwyciezca') || mkt.includes('zwycięzca') || mkt === 'mecz') && !mkt.includes('dogryw') && (sel === '1' || teamsMatch(sel, m.homeTeam))) return o;
      }
      if (pick.code === 'X') {
        if ((mkt.includes('1x2') || mkt.includes('zwyciezca') || mkt.includes('zwycięzca') || mkt === 'mecz') && (sel === 'x' || sel === 'remis')) return o;
      }
      if (pick.code === '2') {
        if ((mkt.includes('1x2') || mkt.includes('zwyciezca') || mkt.includes('zwycięzca') || mkt === 'mecz') && !mkt.includes('dogryw') && (sel === '2' || teamsMatch(sel, m.awayTeam))) return o;
      }
      if (pick.code === 'ML1') {
        if ((/^(?:zwyci[ęe]zca|wygrana)\s*\(z dogrywką(?: i (?:rzutami )?karnymi)?\)$|^moneyline$/.test(mkt)) && (sel === '1' || teamsMatch(sel, m.homeTeam))) return o;
      }
      if (pick.code === 'ML2') {
        if ((/^(?:zwyci[ęe]zca|wygrana)\s*\(z dogrywką(?: i (?:rzutami )?karnymi)?\)$|^moneyline$/.test(mkt)) && (sel === '2' || teamsMatch(sel, m.awayTeam))) return o;
      }
      if (pick.code === '1X' && (mkt.includes('szansa') || mkt.includes('podwój')) && (sel === '1x' || sel.includes('1 lub remis'))) return o;
      if (pick.code === 'X2' && (mkt.includes('szansa') || mkt.includes('podwój')) && (sel === 'x2' || sel.includes('2 lub remis'))) return o;
      if (pick.code === '12' && (mkt.includes('szansa') || mkt.includes('podwój')) && (sel === '12' || sel.includes('bez remisu'))) return o;

      if (pick.code === 'BTTS_YES' && (mkt.includes('obie') || mkt.includes('btts')) && (sel.includes('tak') || sel === 'yes')) return o;
      if (pick.code === 'BTTS_NO' && (mkt.includes('obie') || mkt.includes('btts')) && (sel.includes('nie') || sel === 'no')) return o;

      if (pick.line != null && (pick.code === 'OVER' || pick.code === 'UNDER')) {
        const isTeamMkt = mkt.includes('drużyn') || mkt.includes('druzyn') || mkt.includes(normalizedTeam(m.homeTeam)) || mkt.includes(normalizedTeam(m.awayTeam));
        if (!isTeamMkt && (mkt.includes('goli') || mkt.includes('punkt') || mkt.includes('suma') || mkt.includes('total'))) {
          if (sameLine) {
            if (pick.code === 'OVER' && (sel.includes('powyżej') || sel.includes('powyzej') || sel.includes('over') || sel.includes('+'))) return o;
            if (pick.code === 'UNDER' && (sel.includes('poniżej') || sel.includes('ponizej') || sel.includes('under') || sel.includes('-'))) return o;
          }
        }
      }

      if (pick.line != null && (pick.code === 'HOME_OVER' || pick.code === 'AWAY_OVER')) {
        const targetTeam = pick.code === 'HOME_OVER' ? m.homeTeam : m.awayTeam;
        if (teamsMatch(combined, targetTeam) && sameLine && (sel.includes('powyżej') || sel.includes('powyzej') || sel.includes('over'))) {
          return o;
        }
      }
    }
    return null;
  }

  function allCandidates(m, a = model(m)) {
    if (!a.prob || a.limited) return [];
    const p = a.prob, c = [];
    const add = (key, code, name, prob, line = null) => {
      if (Number.isFinite(prob)) c.push({ key, code, name, p: clamp(prob, 0, 1), line });
    };

    if (m.sport === 'basketball') {
      add('winner', 'ML1', 'Zwycięzca: ' + m.homeTeam, p.p1);
      add('winner', 'ML2', 'Zwycięzca: ' + m.awayTeam, p.p2);
      const points = (m.markets||[]).filter(o=> /^Liczba punktów \(z dogrywką\)$/i.test(o.market) && o.line>=150 && o.line<=300).map(o=>o.line);
      const totals = points.length ? [...new Set(points)] : [200.5, 210.5, 220.5, 230.5, 240.5];
      totals.forEach(line => {
        add('totals', 'OVER', 'Suma punktów over ' + line, 1 - normalCdf(line, p.totalMean, 15), line);
        add('totals', 'UNDER', 'Suma punktów under ' + line, normalCdf(line, p.totalMean, 15), line);
      });
      [95.5, 100.5, 105.5, 110.5, 115.5, 120.5, 125.5].forEach(line => {
        add('teams', 'HOME_OVER', m.homeTeam + ' over ' + line, 1 - normalCdf(line, p.homeMean, 10), line);
        add('teams', 'AWAY_OVER', m.awayTeam + ' over ' + line, 1 - normalCdf(line, p.awayMean, 10), line);
      });
      [3.5, 5.5, 7.5, 9.5].forEach(line => {
        add('handicap', 'HCP_H', m.homeTeam + ' +' + line, 1 - normalCdf(-line, p.marginMean, 13), line);
        add('handicap', 'HCP_A', m.awayTeam + ' +' + line, normalCdf(line, p.marginMean, 13), line);
      });
    } else if (m.sport === 'hockey') {
      add('winner', 'ML1', 'Zwycięzca (z OT/SO): ' + m.homeTeam, p.pML1);
      add('winner', 'ML2', 'Zwycięzca (z OT/SO): ' + m.awayTeam, p.pML2);
      add('winner', '1', '1 (60 min) · ' + m.homeTeam, p.p1);
      add('winner', 'X', 'X (60 min) · remis', p.px);
      add('winner', '2', '2 (60 min) · ' + m.awayTeam, p.p2);
      add('double', '1X', '1X · ' + m.homeTeam + ' lub remis', p.p1 + p.px);
      add('double', 'X2', 'X2 · ' + m.awayTeam + ' lub remis', p.p2 + p.px);
      add('totals', 'OVER', 'Over 4.5 gola', p.pOver45, 4.5);
      add('totals', 'OVER', 'Over 5.5 gola', p.pOver55, 5.5);
      add('totals', 'OVER', 'Over 6.5 gola', p.pOver65, 6.5);
      add('totals', 'UNDER', 'Under 5.5 gola', 1 - p.pOver55, 5.5);
      add('totals', 'UNDER', 'Under 6.5 gola', 1 - p.pOver65, 6.5);
      add('totals', 'UNDER', 'Under 7.5 gola', 1 - p.pOver75, 7.5);
      add('teams', 'HOME_OVER', m.homeTeam + ' over 2.5 gola', p.pHome25, 2.5);
      add('teams', 'AWAY_OVER', m.awayTeam + ' over 2.5 gola', p.pAway25, 2.5);
      add('handicap', 'HCP_H', m.homeTeam + ' +1.5', p.pHomeHcp15, 1.5);
      add('handicap', 'HCP_A', m.awayTeam + ' +1.5', p.pAwayHcp15, 1.5);
    } else {
      add('winner', '1', '1 · ' + m.homeTeam, p.p1);
      add('winner', 'X', 'X · remis', p.px);
      add('winner', '2', '2 · ' + m.awayTeam, p.p2);
      add('double', '1X', '1X · ' + m.homeTeam + ' lub remis', p.p1 + p.px);
      add('double', 'X2', 'X2 · ' + m.awayTeam + ' lub remis', p.p2 + p.px);
      add('double', '12', '12 · bez remisu', p.p1 + p.p2);
      add('totals', 'OVER', 'Over 0.5 gola', p.pOver05, 0.5);
      add('totals', 'OVER', 'Over 1.5 gola', p.pOver15, 1.5);
      add('totals', 'OVER', 'Over 2.5 gola', p.pOver25, 2.5);
      add('totals', 'OVER', 'Over 3.5 gola', p.pOver35, 3.5);
      add('totals', 'UNDER', 'Under 2.5 gola', 1 - p.pOver25, 2.5);
      add('totals', 'UNDER', 'Under 3.5 gola', 1 - p.pOver35, 3.5);
      add('totals', 'UNDER', 'Under 4.5 gola', 1 - p.pOver45, 4.5);
      add('btts', 'BTTS_YES', 'Obie drużyny strzelą — tak', p.pBTTS);
      add('btts', 'BTTS_NO', 'Obie drużyny strzelą — nie', 1 - p.pBTTS);
      add('teams', 'HOME_OVER', m.homeTeam + ' over 0.5', p.pHome05, 0.5);
      add('teams', 'HOME_OVER', m.homeTeam + ' over 1.5', p.pHome15, 1.5);
      add('teams', 'AWAY_OVER', m.awayTeam + ' over 0.5', p.pAway05, 0.5);
      add('teams', 'AWAY_OVER', m.awayTeam + ' over 1.5', p.pAway15, 1.5);
    }
    return c.sort((x, y) => y.p - x.p);
  }

  function marketCandidates(m, a = model(m)) {
    const all = allCandidates(m, a);
    if (app.market === 'verified') return all;
    return all.filter(x => x.p >= PRIMARY_MIN && (app.market === 'auto' || app.market === x.key));
  }

  function pickGroups(m) {
    const all = allCandidates(m).map(pick => ({ ...pick, offer: offeredForPick(m, pick) })).filter(x => x.offer);
    const thresholdFiltered = all.filter(x => x.p >= PRIMARY_MIN && (app.market === 'auto' || app.market === 'verified' || app.market === x.key));

    const main = [];
    for (const k of ['winner', 'double', 'totals', 'handicap', 'teams', 'btts']) {
      const hit = thresholdFiltered.find(x => x.key === k && x.offer.price >= 1.70);
      if (hit && hit.offer.price >= 1.70) main.push(hit);
    }
    main.sort((x,y) => y.p - x.p).splice(4);
    return { main, all: main, verifiedAll: all };
  }

  const marketOverview = {
    soccer: [
      ['Wynik 1X2', x => x.key === 'winner'],
      ['Podwójna szansa', x => x.key === 'double'],
      ['Suma goli', x => x.key === 'totals'],
      ['Obie drużyny strzelą', x => x.key === 'btts'],
      ['Gole gospodarzy', x => x.code === 'HOME_OVER'],
      ['Gole gości', x => x.code === 'AWAY_OVER']
    ],
    basketball: [
      ['Zwycięzca (z dogrywką)', x => x.key === 'winner'],
      ['Handicap punktowy', x => x.key === 'handicap'],
      ['Suma punktów', x => x.key === 'totals'],
      ['Punkty gospodarzy', x => x.code === 'HOME_OVER'],
      ['Punkty gości', x => x.code === 'AWAY_OVER'],
      ['Punkty zawodników', null]
    ],
    hockey: [
      ['Zwycięzca (z dogrywką)', x => x.code === 'ML1' || x.code === 'ML2'],
      ['Wynik po 60 minutach', x => x.code === '1' || x.code === 'X' || x.code === '2'],
      ['Podwójna szansa', x => x.key === 'double'],
      ['Suma goli', x => x.key === 'totals'],
      ['Gole gospodarzy', x => x.code === 'HOME_OVER'],
      ['Gole gości', x => x.code === 'AWAY_OVER']
    ]
  };
  const displaySelection = name => name.replace(/\bover\b/gi, 'powyżej').replace(/\bunder\b/gi, 'poniżej');

  function marketRows(m, a, groups) {
    const rows = marketOverview[m.sport] || marketOverview.soccer;
    return '<section class="tip-group market-overview"><h4>6 głównych rynków</h4><ul>' + rows.map(([label, matches]) => {
      let status;
      if (!matches) {
        const offered = m.markets?.some(o => /^punkty zawodnik/i.test(o.market) && Number.isFinite(o.price) && o.price > 1.01);
        status = offered ? 'W ofercie · bez analizy zawodników' : 'Brak potwierdzonej oferty';
      } else if (a.limited || !a.prob) {
        status = 'Brak danych do analizy';
      } else if (groups.main.some(matches)) {
        status = 'W typach głównych';
      } else {
        const offered = groups.verifiedAll.filter(matches);
        const qualified = offered.find(x => x.p >= PRIMARY_MIN && x.offer.price >= 1.70);
        const marketSelected = app.market === 'auto' || app.market === 'verified';
        status = qualified && !marketSelected && app.market !== qualified.key ? 'Poza wybranym filtrem rynku' : qualified ? displaySelection(qualified.name)
          : offered.length ? 'Bez typu spełniającego progi' : 'Brak dopasowanej linii Superbet';
      }
      return '<li class="market-overview-row"><strong>' + escape(label) + '</strong><span>' + escape(status) + '</span></li>';
    }).join('') + '</ul></section>';
  }

  const bestPicks = m => pickGroups(m).all;
  const recommendation = m => bestPicks(m)[0] || null;

  function whiteCrowPick(m) {
    const a = model(m);
    if (a.limited || !a.prob || a.h.n < 5 || a.a.n < 5) return null;
    const football = m.sport === 'soccer';
    const home = offeredForPick(m, {code: football ? '1' : 'ML1'});
    const away = offeredForPick(m, {code: football ? '2' : 'ML2'});
    if (!home || !away || Math.max(home.price,away.price) < Math.min(home.price,away.price) * 1.12) return null;
    const isHome = home.price > away.price;
    const team = isHome ? m.homeTeam : m.awayTeam;
    const safer = new Set(isHome ? ['1X','HCP_H','HOME_OVER'] : ['X2','HCP_A','AWAY_OVER']);
    const winCode = football ? (isHome ? '1' : '2') : (isHome ? 'ML1' : 'ML2');
    const choices = allCandidates(m, a).filter(x => safer.has(x.code) || x.code === winCode)
      .map(x=>({...x, offer:offeredForPick(m,x)}))
      .filter(x=>x.offer && x.offer.price >= 1.60 && (safer.has(x.code) ? x.p >= 0.58 : x.p >= 0.49));
    const pick = choices.find(x=>safer.has(x.code)) || choices[0];
    return pick ? {...pick, outsider:team} : null;
  }

  const marketLabels = {winner:'Zwycięzca / wynik', double:'Podwójna szansa', totals:'Suma meczu', teams:'Suma drużyny', handicap:'Handicap', btts:'Obie drużyny strzelą'};
  function noTip(a,m) {
    if (a.limited || !a.prob) return 'Brak typów: brak wystarczających statystyk.';
    if (!m.markets?.length) return 'Brak typów: nie dopasowano kursów Superbet.';
    return 'Brak typów spełniających filtry.';
  }
  function pickRows(title, picks, a, m) {
    if (!picks.length) return '';
    const sample = 'Śr. zdobyte / stracone: ' + m.homeTeam + ' ' + formatRate(a.h.gf) + ' / ' + formatRate(a.h.ga) + '; ' + m.awayTeam + ' ' + formatRate(a.a.gf) + ' / ' + formatRate(a.a.ga) + '. Statystyki: ' + (m.statsSource || m.source || 'import użytkownika') + '.';
    return '<section class="tip-group"><h4>' + escape(title) + '</h4><ol>' + picks.map(x => {
      const selection = displaySelection(x.name);
      return '<li class="tip-row"><small class="tip-market">' + escape(marketLabels[x.key] || x.offer.market) +
        '</small><strong>' + escape(selection) + '</strong><small>' + escape(x.outsider ? x.outsider + ' jest outsiderem wg kursów na zwycięstwo. ' + sample : sample) + '</small><small class="tip-odds">' +
        'Kurs Superbet: ' + x.offer.price.toFixed(2) + '</small></li>';
    }).join('') + '</ol></section>';
  }

  /* UI Rendering */
  function matchCard(m, index, outsiderOnly = false) {
    const a = model(m);

    const groups = pickGroups(m);
    const crow = whiteCrowPick(m);
    const tip = groups.all[0];

    const hot = outsiderOnly && crow ? 'Outsider: ' + crow.outsider : tip ? `Typy główne: ${groups.main.length}/4` : noTip(a, m);

    const statsLink = m.sport === 'soccer'
      ? '<a class="small-link" href="' + escape(superscoreUrl(m)) + '" target="_blank" rel="noopener noreferrer">Superscore</a>'
      : m.sport === 'hockey'
        ? '<a class="small-link" href="' + moneyPuckHome + '" target="_blank" rel="noopener noreferrer">MoneyPuck</a>'
        : '<a class="small-link" href="' + keelStatsHome + '" target="_blank" rel="noopener noreferrer">Keel Stats</a>';

    const crowRow = outsiderOnly && crow ? pickRows('Typ outsidera', [crow], a, m) : '';
    return '<article class="match-card ' + (app.selected?.id === m.id ? 'selected' : '') + '">' +
      '<div class="match-meta"><span class="league-label">' + escape(m.league) + '</span><span class="time-label">' + escape(m.date) + ' · ' + escape(m.time || '—') + '</span></div>' +
      '<div class="match-body"><div class="teams"><div class="team">' + escape(m.homeTeam) + '</div><div class="team">' + escape(m.awayTeam) + '</div></div><div class="signal">' + escape(hot) + '</div></div>' +
      crowRow +
      (outsiderOnly ? '' : pickRows('Typy główne', groups.main, a, m) + marketRows(m, a, groups)) +
      '<div class="match-actions"><a class="small-link" href="' + escape(matchUrl(m)) + '" target="_blank" rel="noopener noreferrer">Superbet ' + (hasDirect(m) ? '· mecz' : '· oferta') + '</a>' + statsLink + '<button class="analyze-btn" data-match="' + index + '">Szczegóły</button></div>' +
      '</article>';
  }

  function renderAll() {
    const query = app.search.trim().toLocaleLowerCase('pl');
    const view = app.matches.filter(m => (m.homeTeam + ' ' + m.awayTeam + ' ' + m.league).toLocaleLowerCase('pl').includes(query));
    $('matchCount').textContent = String(view.length);
    $('matchList').innerHTML = view.length
      ? view.map(m => matchCard(m, app.matches.indexOf(m))).join('')
      : '<div class="empty-state"><strong>Brak meczów w wybranym zakresie</strong>Zmień datę, ligę lub zaimportuj dane.</div>';

    app.underdogs = view.filter(m => whiteCrowPick(m));
    app.recommendations = app.matches.map(m => ({ match: m, picks: bestPicks(m), tip: recommendation(m) })).filter(x => x.tip);
    $('underdogList').innerHTML = app.underdogs.length
      ? app.underdogs.map(m => matchCard(m, app.matches.indexOf(m), true)).join('')
      : '<div class="empty-state"><strong>Brak typów outsiderów w tym skanie</strong>Potrzebujemy kursów na zwycięstwo obu stron i historii wyników. Nie uzupełniamy listy na siłę.</div>';

    document.querySelectorAll('[data-match]').forEach(btn => btn.addEventListener('click', () => {
      const match = app.matches[Number(btn.dataset.match)];
      if (match) selectMatch(match);
    }));
  }

  function selectMatch(m, scroll = true) {
    app.selected = m;
    renderAll();
    const a = model(m);
    const groups = pickGroups(m);
    $('analysisTitle').textContent = m.homeTeam + ' – ' + m.awayTeam;
    $('superbetHeaderLink').href = matchUrl(m);
    const addr = $('addressBarText');
    if (addr) addr.textContent = hasDirect(m) ? matchUrl(m) : 'https://superbet.pl/ · ' + m.homeTeam + ' vs ' + m.awayTeam;

    const sample = '<div class="analysis-grid">' +
      '<div class="metric"><label>FORMA GOSP. (' + escape(m.homeTeam) + ')</label><b>' + a.h.wins + '/' + a.h.n + '</b><small>śr. zdobyte ' + formatRate(a.h.gf) + ' · stracone ' + formatRate(a.h.ga) + '</small></div>' +
      '<div class="metric"><label>FORMA GOŚCI (' + escape(m.awayTeam) + ')</label><b>' + a.a.wins + '/' + a.a.n + '</b><small>śr. zdobyte ' + formatRate(a.a.gf) + ' · stracone ' + formatRate(a.a.ga) + '</small></div>' +
      '<div class="metric"><label>POZYCJA W TABELI</label><b>' + (m.homePosition ?? '—') + ' vs ' + (m.awayPosition ?? '—') + '</b><small>liczba drużyn: ' + (m.teamCount || '—') + '</small></div>' +
      '<div class="metric"><label>SYGNAŁ MODELU</label><b>' + (a.underdog ? '♞ BIAŁY KRUK' : a.limited ? 'MAŁA PRÓBKA' : 'AKTYWNY') + '</b><small>' + escape(a.signal) + '</small></div>' +
      '</div>';

    const crow = app.view === 'underdogs' ? whiteCrowPick(m) : null;
    const tips = crow ? pickRows('Typ outsidera', [crow], a, m) : pickRows('Typy główne', groups.main, a, m);
    $('analysisContent').innerHTML = (tips || '<p class="tip-empty">' + escape(noTip(a,m)) + '</p>') + marketRows(m, a, groups) +
      '<details><summary>Statystyki meczu</summary>' + sample + '</details>' + (m.markets?.length ?
      '<details><summary>Kursy Superbet (' + m.markets.length + ')</summary>' + m.markets.map(x =>
        '<div class="market-row"><span>' + escape(x.market + ' · ' + x.selection) + '</span><strong>' + escape(x.price) + '</strong></div>').join('') + '</details>' : '');

    if (scroll && window.innerWidth <= 850) {
      $('workspace').classList.add('analysis-mobile');
      $('layoutBtnText').textContent = 'Lista';
    }
  }

  /* Data fetching: Superbet public feed + OpenLigaDB + ESPN */
  async function fetchJsonSafe(url) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }

  function parseOfferMarkets(odds) {
    return (Array.isArray(odds) ? odds : []).flatMap(o => {
      const price = asNum(o?.price);
      const market = String(o?.marketName || '').trim();
      const code = String(o?.code ?? '').trim();
      const selection = code === '0' && market === 'Mecz' ? 'X' : String(o?.name || code).trim();
      if (o?.status !== 'active' || !price || price <= 1 || price >= 1000 || !market || !selection) return [];
      const line = asNum(String(o?.specialBetValue ?? '').replace(',','.'));
      return [{market,selection,price,line}];
    });
  }

  async function fetchSuperbetDayEvents(dateStr, sport, lastDay = dateStr) {
    // Oferta przedmeczowa podaje czasy w UTC. Poprzedni dzień obejmuje mecze po północy czasu PL.
    const prev = isoDate(new Date(Date.parse(dateStr + 'T12:00:00Z') - 86400000));
    const url = `${superbetOfferBase}/events/by-date?offerState=prematch&startDate=${encodeURIComponent(prev + ' 00:00:00')}&endDate=${encodeURIComponent(lastDay + ' 23:59:59')}`;
    const payload = await fetchJsonSafe(url);
    if (!payload || payload.error || !Array.isArray(payload.data)) return null;
    const sportId = {soccer:5,basketball:4,hockey:3}[sport];
    return payload.data.flatMap(ev => {
      if (ev?.sportId !== sportId || (sport === 'basketball' && ev.tournamentId !== 164) || (sport === 'hockey' && ev.tournamentId !== 139)) return [];
      const [homeTeam, awayTeam, ...rest] = String(ev?.matchName || '').split(/\s*[·•]\s*|\s+[-–]\s+|\s+vs\.?\s+/i).map(x=>x.trim());
      const startAt = ev.utcDate;
      if (!homeTeam || !awayTeam || rest.length || !Number.isFinite(Date.parse(startAt))) return [];
      const markets = parseOfferMarkets(ev.odds);
      const eventId = /^\d{4,15}$/.test(String(ev.eventId)) ? String(ev.eventId) : null;
      return markets.length ? [{homeTeam,awayTeam,startAt,markets,eventId,sportId}] : [];
    });
  }

  function mergeSuperbetMarkets(matches) {
    return matches.map(m => {
      const hits = app.superbetEvents.filter(sb => {
        const distance = Math.abs(Date.parse(m.startAt) - Date.parse(sb.startAt));
        return distance <= 20 * 60000 && normalizedTeam(m.homeTeam) === normalizedTeam(sb.homeTeam) &&
          normalizedTeam(m.awayTeam) === normalizedTeam(sb.awayTeam);
      });
      return hits.length === 1 ? {...m, markets:hits[0].markets,eventId:hits[0].eventId,sportId:hits[0].sportId} : m;
    });
  }

  async function loadDetailedMarkets(matches) {
    const term = app.search.trim().toLocaleLowerCase('pl');
    const chosen = matches.filter(m => m.eventId && (!term || (m.homeTeam+' '+m.awayTeam+' '+m.league).toLocaleLowerCase('pl').includes(term))).slice(0,24);
    const byId = new Map();
    for(let i=0;i<chosen.length;i+=6) {
      await Promise.all(chosen.slice(i,i+6).map(async m=>{
        const payload = await fetchJsonSafe(superbetOfferBase+'/events/'+m.eventId);
        if (!payload || payload.error || !Array.isArray(payload.data)) return;
        const hit = payload.data.find(x=>String(x.eventId)===m.eventId && x.sportId===m.sportId && Date.parse(x.utcDate)===Date.parse(m.startAt));
        if (!hit) return;
        const markets = parseOfferMarkets(hit.odds);
        if (markets.length) byId.set(m.id,{...m,markets,detailedOffer:true});
      }));
    }
    return matches.map(m=>byId.get(m.id)||m);
  }

  async function scanSoccerOpenLiga(targetDate, region) {
    const shortcuts = region.includes('germany') || region === 'europe' ? ['bl1', 'bl2', 'bl3'] : [];
    if (!shortcuts.length) return [];
    const season = new Date(targetDate || Date.now()).getMonth() >= 6
      ? new Date(targetDate || Date.now()).getFullYear()
      : new Date(targetDate || Date.now()).getFullYear() - 1;
    const out = [];
    for (const sc of shortcuts) {
      const raw = await fetchJsonSafe(`https://api.openligadb.de/getmatchdata/${sc}/${season}`);
      if (!Array.isArray(raw)) continue;
      const parsed = raw.map(r => parseSeasonMatch(r, sc, season)).filter(Boolean);
      const dayMatches = parsed.filter(m => m.date === targetDate);
      for (const m of dayMatches) out.push(withHistory(m, parsed));
    }
    return out;
  }

  async function scanEspnLeague(path, leagueLabel, sport, targetDate) {
    const compactDate = targetDate.replace(/-/g, '');
    const priorDate = isoDate(new Date(Date.parse(targetDate + 'T12:00:00Z') - 86400000)).replace(/-/g, '');
    const getDay = day => fetchJsonSafe(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${day}`);
    const dayData = await Promise.all([getDay(priorDate),getDay(compactDate)]);
    const events = dayData.flatMap(day => Array.isArray(day?.events) ? day.events : []);
    const matches = [...new Map(events.map(e=>[e.id,e])).values()].map(e => parseEspnEvent(e, leagueLabel, sport)).filter(m => m && m.date === targetDate);
    if (!matches.length) return [];

    // Fetch last 14 days of finished games for recent form history
    const historyPool = [];
    const base = new Date(targetDate + 'T12:00:00Z');
    const lookbackDates = [];
    for (let d = 1; d <= 14; d++) {
      const prev = new Date(base.getTime() - d * 86400000);
      lookbackDates.push(isoDate(prev).replace(/-/g, ''));
    }
    const batches = await Promise.all(
      lookbackDates.map(dt => dt === priorDate ? dayData[0] : getDay(dt))
    );
    for (const b of batches) {
      if (Array.isArray(b?.events)) {
        for (const ev of b.events) {
          const p = parseEspnEvent(ev, leagueLabel, sport);
          if (p && p.finished) historyPool.push(p);
        }
      }
    }
    return matches.map(m => withHistory(m, [...historyPool, ...matches]));
  }

  const isoDate = d => [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0')].join('-');
  const warsawHour = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Europe/Warsaw', hour:'numeric', hourCycle:'h23'
  });
  // Group a local evening with the next morning, even when Warsaw changes clocks.
  const warsawSlate = timestamp => {
    const instant = new Date(timestamp);
    const date = warsawDate(instant);
    if (Number(warsawHour.format(instant)) >= 12) return date;
    return isoDate(new Date(Date.parse(date + 'T12:00:00Z') - 86400000));
  };

  const ESPN_SOCCER_MAP = {
    'europe-england': [['soccer/eng.1', 'Premier League'], ['soccer/eng.2', 'Championship']],
    'europe-germany': [['soccer/ger.1', 'Bundesliga']],
    'europe-spain': [['soccer/esp.1', 'La Liga']],
    'europe-italy': [['soccer/ita.1', 'Serie A']],
    'europe-france': [['soccer/fra.1', 'Ligue 1']],
    'europe-poland': [['soccer/pol.1', 'PKO BP Ekstraklasa']],
    'europe-other': [['soccer/ned.1', 'Eredivisie'], ['soccer/por.1', 'Primeira Liga'], ['soccer/uefa.champions', 'Liga Mistrzów']],
    'europe': [['soccer/eng.1', 'Premier League'], ['soccer/esp.1', 'La Liga'], ['soccer/ita.1', 'Serie A'], ['soccer/fra.1', 'Ligue 1'], ['soccer/pol.1', 'PKO BP Ekstraklasa']],
    'north-usa': [['soccer/usa.1', 'MLS']],
    'north-mexico': [['soccer/mex.1', 'Liga MX']],
    'north-america': [['soccer/usa.1', 'MLS'], ['soccer/mex.1', 'Liga MX']],
    'south-brazil': [['soccer/bra.1', 'Brasileirão Série A']],
    'south-argentina': [['soccer/arg.1', 'Liga Profesional']],
    'south-other': [['soccer/conmebol.libertadores', 'Copa Libertadores']],
    'south-america': [['soccer/bra.1', 'Brasileirão Série A'], ['soccer/arg.1', 'Liga Profesional']],
    'asia': [['soccer/afc.champions', 'AFC Champions League']],
    'africa': [['soccer/caf.nations', 'CAF']],
    'oceania': [['soccer/aus.1', 'A-League']]
  };

  async function useSuperscorePrimary(matches, now) {
    // The published team pages expose soccer form. For unsupported teams/sports keep the labeled free fallback.
    const cache = new Map();
    const get = name => {
      if (!cache.has(name)) cache.set(name, fetchJsonSafe('/api/superscore?team=' + encodeURIComponent(name)));
      return cache.get(name);
    };
    const q = app.search.trim().toLocaleLowerCase('pl');
    const chosen = matches.filter(m => m.sport === 'soccer' && Date.parse(m.startAt) > now.getTime() &&
      (!q || (m.homeTeam + ' ' + m.awayTeam + ' ' + m.league).toLocaleLowerCase('pl').includes(q))).slice(0,8);
    const enriched = new Map(await Promise.all(chosen.map(async m=>{
      const [h,a]=await Promise.all([get(m.homeTeam),get(m.awayTeam)]);
      const verified = x => x?.source === 'Superscore' && Array.isArray(x.form) && x.form.length >= 3;
      if (!verified(h) || !verified(a)) return [m.id,m];
      return [m.id,{...m,homeRecent:h.form,awayRecent:a.form,superscoreUrl:h.url,statsSource:'Superscore'}];
    })));
    return matches.map(m => enriched.get(m.id) || m);
  }

  async function runScan() {
    if (app.scanning) return;
    app.scanning = true;
    const btn = $('scanBtn');
    const btnText = $('scanBtnText');
    if (btn) btn.disabled = true;
    if (btnText) btnText.textContent = 'Skanowanie...';
    setStatus('SKANOWANIE ŹRÓDEŁ...', true);

    try {
      const val = $('leagueSelect')?.value || 'espn|basketball|nba|NBA';
      const [, sport, region] = val.split('|');
      const targetDate = $('dateInput')?.value || warsawDate(new Date());

      const now = new Date();
      const sameDay = targetDate === warsawDate(now);
      const hour = 3600000;
      const nearEnd = now.getTime() + 12 * hour;
      const allowNight = sameDay && (sport === 'basketball' || sport === 'hockey');
      const maxEnd = allowNight ? now.getTime() + 36 * hour : nearEnd;
      const lastDay = sameDay ? warsawDate(new Date(maxEnd)) : targetDate;
      const scanDays = [targetDate];
      for (let t = Date.parse(targetDate + 'T12:00:00Z') + 24 * hour; isoDate(new Date(t)) <= lastDay; t += 24 * hour) {
        scanDays.push(isoDate(new Date(t)));
      }
      const oddsTask = fetchSuperbetDayEvents(targetDate, sport, lastDay);
      app.superbetEvents = [];

      let results = [];
      if (sport === 'basketball') {
        results = (await Promise.all(scanDays.map(day => scanEspnLeague('basketball/nba', 'NBA · USA', 'basketball', day)))).flat();
      } else if (sport === 'hockey') {
        results = (await Promise.all(scanDays.map(day => scanEspnLeague('hockey/nhl', 'NHL · Hokej na lodzie', 'hockey', day)))).flat();
      } else {
        const espnList = ESPN_SOCCER_MAP[region] || ESPN_SOCCER_MAP['europe'];
        const [olMatches, ...espnGroups] = await Promise.all([
          ...scanDays.map(day => scanSoccerOpenLiga(day, region)),
          ...espnList.flatMap(([path, label]) => scanDays.map(day => scanEspnLeague(path, label, 'soccer', day)))
        ]);
        const seen = new Set();
        for (const m of [...olMatches, ...espnGroups.flat()]) {
          const sig = normalizedTeam(m.homeTeam) + '|' + normalizedTeam(m.awayTeam) + '|' + m.date;
          if (!seen.has(sig)) {
            seen.add(sig);
            results.push(m);
          }
        }
      }

      const seenMatches = new Set();
      results = results.filter(m => {
        const starts = Date.parse(m.startAt);
        if (m.finished || !Number.isFinite(starts) || starts < now.getTime() || (sameDay && starts > maxEnd)) return false;
        const key = normalizedTeam(m.homeTeam) + '|' + normalizedTeam(m.awayTeam) + '|' + m.date;
        if (seenMatches.has(key)) return false;
        seenMatches.add(key);
        return true;
      });
      const [odds, withStats] = await Promise.all([oddsTask, useSuperscorePrimary(results, now)]);
      results = withStats;

      app.superbetEvents = odds || [];
      if (sport !== 'soccer') {
        const league = sport === 'basketball' ? 'NBA · USA' : 'NHL · Hokej na lodzie';
        for(const m of app.superbetEvents) {
          const start = new Date(m.startAt), date = warsawDate(start);
          if (!scanDays.includes(date) || start < now || (sameDay && start.getTime() > maxEnd)) continue;
          if (results.some(x=>normalizedTeam(x.homeTeam) === normalizedTeam(m.homeTeam) && normalizedTeam(x.awayTeam) === normalizedTeam(m.awayTeam) && Math.abs(Date.parse(x.startAt)-start.getTime())<=20*60000)) continue;
          results.push({...m,id:'sb:'+m.startAt+'|'+m.homeTeam+'|'+m.awayTeam,sport,league,date,time:new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'}).format(start),source:'Superbet · terminarz'});
        }
      }
      results = mergeSuperbetMarkets(results).sort((a, b) => matchTimestamp(a) - matchTimestamp(b));
      const near = allowNight ? results.filter(m => matchTimestamp(m) <= nearEnd) : results;
      const useNight = allowNight && !near.length && results.length > 0;
      if (allowNight) {
        const firstNight = useNight ? warsawSlate(matchTimestamp(results[0])) : '';
        results = useNight ? results.filter(m=>warsawSlate(matchTimestamp(m)) === firstNight) : near;
      }
      results = await loadDetailedMarkets(results);
      if (($('leagueSelect')?.value || val) !== val) return;
      app.matches = results;
      save();
      renderAll();

      const matchedOdds = results.filter(m => m.markets?.length).length;
      if (results.length) {
        const search = app.search.trim().toLocaleLowerCase('pl');
        const visible = results.filter(m => !search || (m.homeTeam + ' ' + m.awayTeam + ' ' + m.league).toLocaleLowerCase('pl').includes(search));
        const eligible = app.view === 'underdogs' && app.underdogs.length ? app.underdogs : visible;
        const first = eligible.find(m => m.id === app.selected?.id) || eligible.find(m => bestPicks(m).length) || eligible[0];
        const qualified = visible.filter(m=>bestPicks(m).length).length;
        const full = visible.filter(m=>m.detailedOffer).length;
        const oddsText = odds === null ? 'Superbet nie odpowiedział.' : `Kursy dopasowano do ${matchedOdds} z ${results.length} meczów. Szerszą ofertę pobrano dla ${full}.`;
        const stats = [...new Set(visible.filter(m=>m.homeRecent?.length && m.awayRecent?.length).map(m => m.statsSource || m.source))].filter(Boolean).join(', ');
        showNotice(`${useNight ? 'Najbliższa noc NBA/NHL: brak meczów w 12 godzinach, pokazuję następne. ' : ''}${oddsText} ${qualified ? 'Typy dla ' + qualified + ' meczów.' : 'Brak typów dla wybranych meczów.'} ${stats ? 'Statystyki: ' + stats + '.' : 'Nie ma historii dla obu drużyn.'} Typy outsiderów: ${app.underdogs.length}.`, qualified ? 'success' : 'info');
        if (first) selectMatch(first, false);
        else { app.selected = null; $('analysisTitle').textContent = 'Brak pasujących drużyn'; $('analysisContent').textContent = 'Zmień filtr drużyny.'; }
      } else {
        app.selected = null; $('analysisTitle').textContent = 'Brak spotkań'; $('analysisContent').textContent = 'Nie zweryfikowano terminarza w tym zakresie.';
        showNotice('Nie znaleziono nadchodzących meczów w wybranym zakresie. Możliwy brak danych terminarza.', 'info');
      }
      setStatus(`GOTOWY · ${results.length} MECZÓW`, matchedOdds > 0);
    } catch (err) {
      showNotice('Błąd podczas skanowania: ' + (err?.message || 'sprawdź połączenie z internetem'), 'error');
      setStatus('BŁĄD SKANU', false);
    } finally {
      app.scanning = false;
      if (btn) btn.disabled = false;
      if (btnText) btnText.textContent = 'Pobierz i analizuj';
    }
  }

  /* JSON Import / Export & Chrome Bridge */
  function loadJsonPayload(rawText) {
    try {
      const data = JSON.parse(rawText);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.matches)
          ? data.matches
          : Array.isArray(data?.wydarzenia)
            ? data.wydarzenia
            : [];
      const parsed = list.map((item, i) => parseImportedMatch(item, i)).filter(Boolean);
      if (!parsed.length) {
        showNotice('Nie rozpoznano poprawnych spotkań w podanym pliku JSON.', 'error');
        return;
      }
      app.matches = mergeSuperbetMarkets(parsed);
      save();
      renderAll();
      switchView('matches');
      showNotice(`Zaimportowano ${parsed.length} meczów z pliku/crawlera FUZJA.`, 'success');
      selectMatch(app.matches[0], false);
    } catch (e) {
      showNotice('Nieprawidłowy format JSON: ' + e.message, 'error');
    }
  }

  function importCollectorPayload(rawText, automatic = false) {
    try {
      const payload = JSON.parse(rawText || '');
      if (!payload?.payloadId || !Array.isArray(payload.matches)) return false;
      const accepted = payload.matches.filter(m =>
        m && m.homeTeam && m.awayTeam && m.odds1X2 && m.odds1X2['1'] && m.odds1X2['2']
      );
      if (!accepted.length) {
        showNotice('Bridge odebrał paczkę, ale bez zweryfikowanych kursów 1X2.', 'error');
        return false;
      }
      const parsed = accepted.map((m, i) => parseImportedMatch({
        ...m,
        id: m.id || `${payload.payloadId}-${i}`,
        sourceUrl: m.sourceUrl || payload.sourceUrl,
        scrapedAt: payload.capturedAt
      }, i)).filter(Boolean);
      app.matches = mergeSuperbetMarkets(parsed);
      save();
      renderAll();
      switchView('matches');
      selectMatch(app.matches[0], false);
      const ack = JSON.parse(localStorage.getItem(collectorAckKey) || 'null');
      const suffix = ack?.ok ? ' ACK potwierdzony.' : ' Odbiornik gotowy.';
      showNotice(`${automatic ? 'Automatycznie ' : ''}wczytano ${parsed.length} meczów z FUZJA Collector.${suffix}`, 'success');
      setStatus(`BRIDGE ACK · ${parsed.length} MECZÓW`, true);
      return true;
    } catch (e) {
      if (!automatic) showNotice('Nie można odczytać paczki FUZJA Collector: ' + e.message, 'error');
      return false;
    }
  }

  function receiveCollectorPayload() {
    const raw = localStorage.getItem(collectorStorageKey);
    if (!raw) {
      showNotice('Brak paczki FUZJA Collector. Na karcie źródła wybierz „Zapisz (ACK)”.', 'info');
      return;
    }
    importCollectorPayload(raw);
  }

  function exportReport() {
    const report = {
      schema: 'fuzja-crawler-v1',
      exportedAt: new Date().toISOString(),
      matchesCount: app.matches.length,
      underdogsCount: app.underdogs.length,
      matches: app.matches
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fuzja_raport_${warsawDate(new Date())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function downloadExtensionBundle() {
    const manifest = JSON.stringify({
      manifest_version: 3,
      name: 'UNDERDOGS FUZJA Chrome Bridge',
      version: '1.1.0',
      description: 'Odczytuje widoczne kursy z otwartej karty Superbet.pl i przesyła lokalnie do UNDERDOGS FUZJA.',
      permissions: ['activeTab', 'scripting', 'storage'],
      host_permissions: ['https://superbet.pl/*', 'https://www.superbet.pl/*'],
      action: { default_popup: 'popup.html' }
    }, null, 2);

    const popupHtml = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><style>body{width:280px;padding:12px;background:#080d15;color:#e8effa;font-family:sans-serif;font-size:12px}button{width:100%;padding:9px;background:#b9ff58;color:#080d15;border:none;border-radius:7px;font-weight:700;cursor:pointer;margin-top:8px}#st{margin-top:8px;color:#8a9cb8}</style></head><body><b>FUZJA Chrome Bridge 1.1</b><p>Otwórz Superbet.pl z listą meczów, a następnie kliknij poniżej:</p><button id="read">Odczytaj kursy z Superbet</button><div id="st">Gotowy.</div><script src="popup.js"></script></body></html>`;

    const popupJs = `document.getElementById('read').addEventListener('click', async () => {
  const st = document.getElementById('st');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !tab.url.includes('superbet.pl')) {
    st.textContent = 'Otwórz najpierw kartę superbet.pl!';
    return;
  }
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const cards = Array.from(document.querySelectorAll('[class*="event"], [data-testid*="event"]'));
      const matches = [];
      for (const el of cards) {
        const lines = el.innerText.split('\\n').map(s => s.trim()).filter(Boolean);
        const odds = lines.filter(s => /^\\d+\\.\\d{2}$/.test(s)).map(Number);
        const names = lines.filter(s => s.length > 2 && !/^\\d/.test(s) && !['1','X','2','+'].includes(s));
        if (names.length >= 2 && odds.length >= 2) {
          const mk = odds.length >= 3
            ? [{ market: '1X2', selection: '1', price: odds[0] }, { market: '1X2', selection: 'X', price: odds[1] }, { market: '1X2', selection: '2', price: odds[2] }]
            : [{ market: 'Zwycięzca (z dogrywką)', selection: '1', price: odds[0] }, { market: 'Zwycięzca (z dogrywką)', selection: '2', price: odds[1] }];
          matches.push({ homeTeam: names[0], awayTeam: names[1], superbetUrl: location.href, markets: mk });
        }
      }
      return { schema: 'fuzja-crawler-v1', scrapedAt: new Date().toISOString(), matches };
    }
  });
  await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
  st.textContent = 'Skopiowano ' + (result?.matches?.length || 0) + ' meczów do schowka! Wklej JSON w FUZJI.';
});`;

    const bundle = {
      'manifest.json': manifest,
      'popup.html': popupHtml,
      'popup.js': popupJs
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'fuzja-chrome-bridge-v1.1.json';
    a.click();
    showNotice('Pobrano pakiet rozszerzenia Chrome Bridge (JSON z plikami manifest.json, popup.html, popup.js).', 'success');
  }

  function switchView(viewName) {
    app.view = viewName;
    document.querySelectorAll('.tab[data-view]').forEach(t => {
      const active = t.dataset.view === viewName;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    ['matches', 'underdogs', 'import'].forEach(v => {
      const el = $(v + 'View');
      if (el) el.hidden = v !== viewName;
    });
  }

  /* Initialization */
  document.addEventListener('DOMContentLoaded', () => {
    const dateInput = $('dateInput');
    if (dateInput && !dateInput.value) dateInput.value = warsawDate(new Date());

    document.querySelectorAll('.tab[data-view]').forEach(tab => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });

    $('marketSelect')?.addEventListener('change', e => {
      app.market = e.target.value;
      renderAll();
      if (app.selected) selectMatch(app.selected, false);
    });

    $('leagueSelect')?.addEventListener('change', () => {
      // A football team or market filter should not silently hide NBA/NHL results.
      app.search = '';
      app.market = 'auto';
      if ($('searchInput')) $('searchInput').value = '';
      if ($('marketSelect')) $('marketSelect').value = 'auto';
      app.matches = [];
      app.selected = null;
      renderAll();
      $('analysisTitle').textContent = 'Wybierz spotkanie';
      $('analysisContent').textContent = 'Kliknij „Pobierz i analizuj” dla wybranej ligi.';
      showNotice('Zmieniono ligę. Uruchom skan.', 'info');
    });

    $('searchInput')?.addEventListener('input', e => {
      app.search = e.target.value;
      renderAll();
    });

    $('scanBtn')?.addEventListener('click', runScan);
    $('importBtn')?.addEventListener('click', () => loadJsonPayload($('jsonInput')?.value || ''));
    $('receiveCollectorBtn')?.addEventListener('click', receiveCollectorPayload);
    $('exportBtn')?.addEventListener('click', exportReport);
    $('downloadExtBtn')?.addEventListener('click', downloadExtensionBundle);

    // The receiver script dispatches this event after its localStorage read-back ACK.
    window.addEventListener('fuzja:cdp-data-ready', () => {
      importCollectorPayload(localStorage.getItem(collectorStorageKey), true);
    });
    // Covers a receiver that saves the packet before this application finishes loading.
    const pendingCollector = localStorage.getItem(collectorStorageKey);
    if (pendingCollector) importCollectorPayload(pendingCollector, true);

    $('jsonFile')?.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if ($('jsonInput')) $('jsonInput').value = String(reader.result || '');
        loadJsonPayload(String(reader.result || ''));
      };
      reader.readAsText(file);
    });

    $('layoutBtn')?.addEventListener('click', () => {
      const ws = $('workspace');
      if (!ws) return;
      if (window.innerWidth <= 850) {
        const isMobileAnalysis = ws.classList.toggle('analysis-mobile');
        $('layoutBtnText').textContent = isMobileAnalysis ? 'Lista' : 'Analiza';
      } else {
        const isWide = ws.classList.toggle('analysis-wide');
        $('layoutBtnText').textContent = isWide ? 'Standard' : 'Analiza';
      }
    });

    document.querySelector('.copy-link')?.addEventListener('click', async () => {
      const url = $('superbetHeaderLink')?.href || superbetHome;
      try {
        await navigator.clipboard.writeText(url);
        showNotice('Skopiowano link Superbet: ' + url, 'success');
      } catch {}
    });

    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      app.installPrompt = e;
      const btn = $('installBtn');
      if (btn) btn.hidden = false;
    });

    $('installBtn')?.addEventListener('click', async () => {
      if (!app.installPrompt) return;
      app.installPrompt.prompt();
      await app.installPrompt.userChoice;
      app.installPrompt = null;
      $('installBtn').hidden = true;
    });

    window.addEventListener('message', event => {
      if (event.origin === location.origin && event.source === window && event.data?.schema === 'fuzja-crawler-v1') {
        loadJsonPayload(JSON.stringify(event.data));
      }
    });

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    restore();
  });
})();
