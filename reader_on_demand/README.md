# FUZJA - ręczny odczyt kursów (PWA/WWW)

Deploy as Python Web Service on Render (branch pinned). `buildCommand`: `pip install -r reader_on_demand/requirements.txt`; `startCommand`: `cd reader_on_demand && uvicorn main:app --host 0.0.0.0 --port $PORT`. Set `APP_ACCESS_PASSWORD` (minimum 6 znaków) and random `SESSION_SIGNING_KEY` (>=32 chars) as private Render env vars. Do not put secrets in JavaScript. HTTPS required for session cookie.

Manual click only: user enters access password once (HttpOnly cookie), `POST /api/manual-odds` fetches source with a 60-second global cooldown and max 24 attempts per 24 hours per instance; it cannot place bets or write to D1/Supabase. `GET /health` reveals transport readiness only. Scheduled collectors are unchanged. Invalid/blocked sources produce explicit errors, never fake odds. Original quote timestamp is unconfirmed (`reported_unverified`) even if transport succeeded. Third-party feed endpoint is not a verified official Superbet API and may refuse access.

Run `pytest -q reader_on_demand/tests` or `python -m unittest discover -s reader_on_demand/tests -v`. Static assets are an installable PWA.
## Panel 1.3

Przycisk „Pobierz i analizuj” uruchamia w przeglądarce terminarz, dane sportowe i publiczną ofertę Superbet. Analiza jest przedmeczowa, nie potwierdza czasu wyceny u bukmachera i nie zapisuje danych w D1/Supabase. Statystyki piłkarskie z obsługiwanych stron drużyn Superscore pobiera ograniczony, cache'owany endpoint tego serwisu; brak danych uruchamia jawnie opisane źródło zapasowe. Starsze API /api/manual-odds pozostaje za dotychczasowym logowaniem; panel go nie wywołuje. Testy panelu: `node --test tests/one-click.test.cjs`.
