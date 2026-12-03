-- Isolated audit data; not part of fuzja_shared or the public Data API.
create schema if not exists fuzja_ev_pilot;
revoke all on schema fuzja_ev_pilot from public, anon, authenticated, service_role;
create table if not exists fuzja_ev_pilot.paired_predictions (
  id bigint generated always as identity primary key,
  recorded_at timestamptz not null default clock_timestamp(),
  kickoff timestamptz not null,
  bookmaker_kickoff timestamptz not null,
  bookmaker_id text not null check (bookmaker_id ~ '^[0-9]{4,15}$'),
  family text not null check (family in ('1x2','double','total','btts','winner_ot')),
  model_version text not null check (model_version ~ '^pilot-v1-[0-9a-f]{16}$'),
  read_at timestamptz not null,
  payload jsonb not null,
  constraint pilot_before_start check (recorded_at < least(kickoff, bookmaker_kickoff)),
  constraint pilot_fresh_capture check (read_at <= recorded_at and recorded_at - read_at <= interval '25 minutes'),
  constraint pilot_one_midpoint_per_event unique (bookmaker_id, family, model_version)
);
alter table fuzja_ev_pilot.paired_predictions enable row level security;
revoke all on fuzja_ev_pilot.paired_predictions from public, anon, authenticated, service_role;
create table if not exists fuzja_ev_pilot.paired_results (
  prediction_id bigint primary key references fuzja_ev_pilot.paired_predictions(id),
  checked_at timestamptz not null default clock_timestamp(),
  baseline text not null check (baseline in ('win','loss')),
  shadow text not null check (shadow in ('win','loss')),
  home_score integer not null check (home_score between 0 and 999),
  away_score integer not null check (away_score between 0 and 999),
  source text not null default 'ESPN',
  result_status text not null
);
alter table fuzja_ev_pilot.paired_results enable row level security;
revoke all on fuzja_ev_pilot.paired_results from public, anon, authenticated, service_role;
create function fuzja_ev_pilot.block_rewrite() returns trigger
  language plpgsql set search_path = '' as $$
begin
  raise exception 'FUZJA pilot rows are append-only';
end
$$;
create trigger pilot_predictions_append_only before update or delete on fuzja_ev_pilot.paired_predictions
  for each row execute function fuzja_ev_pilot.block_rewrite();
create trigger pilot_results_append_only before update or delete on fuzja_ev_pilot.paired_results
  for each row execute function fuzja_ev_pilot.block_rewrite();

-- Uses the database clock; clients cannot supply recorded_at through this routine.
create function fuzja_ev_pilot.ingest(batch jsonb) returns integer
  language sql set search_path = '' as $$
 with stamp as materialized (select clock_timestamp() as ts),
 rows as (
  insert into fuzja_ev_pilot.paired_predictions
      (recorded_at,kickoff,bookmaker_kickoff,bookmaker_id,family,model_version,read_at,payload)
  select ts, (p->>'kickoff')::timestamptz, (p->>'bookmaker_kickoff')::timestamptz,
      p->>'bookmaker_id',p->>'family',p->>'model_version',(p->>'read_at')::timestamptz,p
  from jsonb_array_elements(batch) as b(p) cross join stamp
  where ts < least((p->>'kickoff')::timestamptz,(p->>'bookmaker_kickoff')::timestamptz)
    and (p->>'read_at')::timestamptz between ts-interval '25 minutes' and ts
    and p->>'offer_source'='Superbet'
    and (p#>>'{baseline,price}')::numeric between 1.70 and 999.99
    and (p#>>'{shadow,price}')::numeric between 1.70 and 999.99
    and (p#>>'{baseline,p}')::numeric between .70 and 1
    and (p#>>'{shadow,p}')::numeric between .70 and 1
  on conflict do nothing returning 1
 )
 select count(*)::integer from rows
$$;
create function fuzja_ev_pilot.record_results(batch jsonb) returns integer
  language sql set search_path = '' as $$
 with inserted as (
  insert into fuzja_ev_pilot.paired_results
   (prediction_id,baseline,shadow,home_score,away_score,result_status)
  select pred.id, p->>'baseline',p->>'shadow',(p->>'home_score')::integer,(p->>'away_score')::integer,p->>'status'
  from jsonb_array_elements(batch) as b(p)
  join fuzja_ev_pilot.paired_predictions pred on pred.id=(p->>'id')::bigint
  where greatest(pred.kickoff,pred.bookmaker_kickoff) < clock_timestamp()-interval '30 minutes'
  on conflict do nothing returning 1
 )
 select count(*)::integer from inserted
$$;
revoke all on function fuzja_ev_pilot.block_rewrite() from public, anon, authenticated, service_role;
revoke all on function fuzja_ev_pilot.ingest(jsonb) from public, anon, authenticated, service_role;
revoke all on function fuzja_ev_pilot.record_results(jsonb) from public, anon, authenticated, service_role;
