import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
import main

PASSWORD='test-password'
SESSION_KEY='s'*48
class ManualReadTests(unittest.TestCase):
    def setUp(self):
        self.env=patch.dict(os.environ, {'APP_ACCESS_PASSWORD':PASSWORD, 'SESSION_SIGNING_KEY':SESSION_KEY})
        self.env.start()
        self.addCleanup(self.env.stop)
        main.STATS.update(last_attempt=0,last_status='not_requested',count=0,window_start=0)
        main.BAD_LOGINS.clear()
        self.client=TestClient(main.app, base_url='https://testserver')
        self.addCleanup(self.client.close)

    def login(self):
        r=self.client.post('/api/login',json={'password':PASSWORD})
        self.assertEqual(r.status_code,200)
        self.assertIn('httponly',r.headers['set-cookie'].lower())
        self.assertIn('secure',r.headers['set-cookie'].lower())

    def test_browser_opens_without_source_fetch(self):
        with patch.object(main,'fetch_feed') as f:
            self.assertEqual(self.client.get('/').status_code,200)
            self.assertEqual(self.client.get('/health').status_code,200)
            self.assertEqual(self.client.get('/api/session').status_code,200)
            f.assert_not_called()

    def test_requires_login(self):
        with patch.object(main,'fetch_feed') as f:
            r=self.client.post('/api/manual-odds',json={'sport':'football'})
            self.assertEqual(r.status_code,401)
            f.assert_not_called()

    def test_wrong_password(self):
        with patch.object(main,'fetch_feed') as f:
            r=self.client.post('/api/login',json={'password':'wrong'})
            self.assertEqual(r.status_code,401)
            self.assertEqual(self.client.get('/api/session').json()['authenticated'],False)
            f.assert_not_called()

    def test_limit_wrong_password(self):
        for _ in range(5):
            self.assertEqual(self.client.post('/api/login',json={'password':'wrong'}).status_code,401)
        self.assertEqual(self.client.post('/api/login',json={'password':PASSWORD}).status_code,429)

    def test_outside_slot_on_demand_is_allowed(self):
        self.login()
        data={'source':'Superbet public offer feed (direct read)', 'event_count':1,'selections_count':2,
              'events':[{'home':'Team A','away':'Team B','start_utc':'2026-12-03T12:00:00+00:00','selections':[{'price':1.88,'market_name':'1X2','outcome_name':'1'}]}],
              'observed_at_utc':'2026-12-02T22:15:00Z','request_url':'https://production-superbet-offer-pl.freetls.fastly.net/v3/pl-PL/events',
              'quote_time_verified':False}
        with patch.object(main,'fetch_feed',return_value=data) as f:
            r=self.client.post('/api/manual-odds',json={'sport':'football','days':1})
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json()['trigger'],'manual_user_button')
        self.assertFalse(r.json()['eligible_for_predictions'])
        self.assertEqual(r.headers.get('Cache-Control'),'no-store')
        f.assert_called_once_with(sport='football',days=1)

    def test_cooldown_does_not_call_source(self):
        self.login()
        main.STATS['last_attempt']=main.time.monotonic()
        with patch.object(main,'fetch_feed') as f:
            self.assertEqual(self.client.post('/api/manual-odds',json={'sport':'football'}).status_code,429)
            f.assert_not_called()

    def test_unsupported_sport(self):
        self.login()
        with patch.object(main,'fetch_feed') as f:
            self.assertEqual(self.client.post('/api/manual-odds',json={'sport':'unknown'}).status_code,422)
            f.assert_not_called()

    def test_upstream_403_fails_without_fabrication(self):
        self.login()
        with patch.object(main,'fetch_feed',side_effect=RuntimeError('HTTP 403 blocked')) as f:
            r=self.client.post('/api/manual-odds',json={'sport':'football'})
        self.assertEqual(r.status_code,503)
        self.assertEqual(r.json()['detail']['code'],'UPSTREAM_ACCESS_DENIED')
        f.assert_called_once()

    def test_cross_origin_denied(self):
        self.login()
        with patch.object(main,'fetch_feed') as f:
            r=self.client.post('/api/manual-odds',json={'sport':'football'},headers={'Origin':'https://evil.example'})
            self.assertEqual(r.status_code,403)
            f.assert_not_called()

    def test_invalid_body_no_source(self):
        self.login()
        with patch.object(main,'fetch_feed') as f:
            self.assertEqual(self.client.post('/api/manual-odds',json={'days':50}).status_code,422)
            f.assert_not_called()

    def test_logout_revokes_cookie(self):
        self.login()
        self.assertEqual(self.client.post('/api/logout').status_code,200)
        self.assertEqual(self.client.post('/api/manual-odds',json={'sport':'football'}).status_code,401)

    def test_no_fake_live_on_empty_feed(self):
        self.login()
        data={'event_count':0,'selections_count':0,'events':[],'source':'Superbet public offer feed (direct read)','live_fetch_confirmed':True}
        with patch.object(main,'fetch_feed',return_value=data):
            r=self.client.post('/api/manual-odds',json={'sport':'football'})
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json()['event_count'],0)
        self.assertFalse(r.json()['quote_time_verified'])
        self.assertFalse(r.json()['ready_for_predictions'])

if __name__=='__main__':unittest.main()
class SuperscoreTests(unittest.TestCase):
    def setUp(self):
        self.client=TestClient(main.app, base_url='https://testserver')
        self.addCleanup(self.client.close)

    def test_public_page_has_one_scan_and_no_password_prompt(self):
        page=self.client.get('/').text
        self.assertIn('Pobierz i analizuj', page)
        self.assertEqual(page.count('id="scanBtn"'),1)
        self.assertNotIn('id="refreshOddsBtn"',page)
        self.assertNotIn('type="password"',page)

    def test_unknown_team_url_does_not_make_an_upstream_request(self):
        with patch.object(main,'get_superscore_form') as fetch:
            r=self.client.get('/api/superscore',params={'team':'https://example.com'})
        self.assertEqual(r.status_code,404)
        fetch.assert_not_called()

    def test_stats_unavailable_does_not_report_success(self):
        with patch.object(main,'get_superscore_form',side_effect=RuntimeError('offline')):
            r=self.client.get('/api/superscore',params={'team':'Liverpool'})
        self.assertEqual(r.status_code,502)
        self.assertEqual(r.json()['status'],'unavailable')

    def test_completed_results_for_requested_team_only(self):
        from superscore import extract_form
        rows=['ndz 08 lis / Crystal Palace 1:3 Liverpool',
              'ndz 22 lis / Liverpool 4:0 Manchester United',
              'sob 05 gru / Chelsea - Liverpool',
              'sob 05 gru / Chelsea 5:0 Everton']
        html=''.join('<div class="tooltip__content">'+r+'<div>' for r in rows)
        self.assertEqual([(r['gf'],r['ga'],r['home']) for r in extract_form(html,'Liverpool')],[(4,0,True),(3,1,False)])
