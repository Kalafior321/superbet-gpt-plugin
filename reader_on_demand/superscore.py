"""Read recent completed scores from known public Superscore team pages."""
from functools import lru_cache
from html import unescape
import re
from time import monotonic
import unicodedata

from urllib.request import build_opener, HTTPRedirectHandler, Request

ORIGIN = "https://superscore.live/pl-PL/pilka-nozna/druzyny/"
TEAMS = {
    'barcelona': 'fc-barcelona/h151dnaq', 'real madrid': 'real-madrid/pqed3sdy',
    'legia warszawa': 'legia-warszawa/4bfrc4lo', 'wisla krakow': 'wisla-krakow/1f2fumpy',
    'lech poznan': 'lech-poznan/rssvbkoj', 'jagiellonia bialystok': 'jagiellonia-bialystok/bsvhrzud',
    'manchester united': 'manchester-united/a2w1pze6', 'liverpool': 'liverpool/5stjmdog',
    'chelsea': 'chelsea/dqjz40ob', 'crystal palace': 'crystal-palace/7lcl57fa',
    'everton': 'everton/dwe6lne1', 'sunderland': 'sunderland/1a8s0v72',
    'club brugge': 'club-brugge-kv/6k4usor3'
}
ALIASES = {'jagiellonia': 'jagiellonia bialystok', 'club brugge kv': 'club brugge',
           'manchester utd': 'manchester united'}
TOOLTIP = re.compile(r'class="tooltip__content">([^<]{1,250})<')
SCORE = re.compile(r'^.+?\s/\s(.+?)\s+(\d{1,2})\s*:\s*(\d{1,2})\s+(.+)$')


def team_key(team):
    text = ''.join(c for c in unicodedata.normalize('NFD', team.casefold().replace('ł','l'))
                   if unicodedata.category(c) != 'Mn')
    key = ' '.join(x for x in re.findall(r'[a-z0-9]+',text) if x != 'fc')
    return ALIASES.get(key,key)


def extract_form(html, team):
    output = []
    seen = set()
    key = team_key(team)
    for row in TOOLTIP.findall(html):
        row = unescape(row)
        match = SCORE.fullmatch(row)
        if not match or row in seen:
            continue
        home, hg, ag, away = match.groups()
        h, a = team_key(home) == key, team_key(away) == key
        if h == a:
            continue
        seen.add(row)
        gf, ga = map(int,(hg,ag) if h else (ag,hg))
        output.append(dict(gf=gf,ga=ga,home=h,pts=3 if gf>ga else 1 if gf==ga else 0,
                           win=gf>ga,draw=gf==ga))
    return list(reversed(output[-5:]))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


_opener = build_opener(NoRedirect())


@lru_cache(maxsize=42)
def _load(key, bucket):
    url = ORIGIN + TEAMS[key]
    req = Request(url, headers={'Accept':'text/html'})
    with _opener.open(req, timeout=7) as res:
        if res.status != 200:
            raise RuntimeError('Superscore unavailable')
        buf = res.read(2_000_001)
        if len(buf) > 2_000_000:
            raise RuntimeError('Superscore response too large')
    return {'source':'Superscore','url':url,'form':extract_form(buf.decode('utf-8'),key)}


def get_superscore_form(key):
    return _load(key, int(monotonic() // 300))
