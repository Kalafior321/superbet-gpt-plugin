select p.model_version,p.payload->>'sport' sport,p.family,count(*) recorded,
 count(r.prediction_id) settled,
 count(*) filter(where r.prediction_id is not null and (p.payload->'baseline')<>(p.payload->'shadow')) different_settled,
 count(distinct p.bookmaker_id) filter(where r.prediction_id is not null and (p.payload->'baseline')<>(p.payload->'shadow')) different_matches,
 count(*) filter(where r.prediction_id is null and p.kickoff<now()-interval '7 days') unresolved,
 round(sum(case r.baseline when 'win' then (p.payload#>>'{baseline,price}')::numeric-1 when 'loss' then -1 end),2) baseline_units,
 round(sum(case r.shadow when 'win' then (p.payload#>>'{shadow,price}')::numeric-1 when 'loss' then -1 end),2) shadow_units
from fuzja_ev_pilot.paired_predictions p left join fuzja_ev_pilot.paired_results r on r.prediction_id=p.id
group by 1,2,3 order by 1,2,3;

-- Both arms grouped by the same, predeclared baseline-price band of each pair.
select p.model_version,p.payload->>'sport' sport,p.family,
 case
  when (p.payload#>>'{baseline,price}')::numeric<2 then '1.70–1.99'
  when (p.payload#>>'{baseline,price}')::numeric<3 then '2.00–2.99'
  else '3.00+'
 end baseline_price_band,
 count(*) paired, count(*) filter(where r.baseline='win') baseline_wins,
 count(*) filter(where r.shadow='win') shadow_wins,
 round(sum(case r.baseline when 'win' then (p.payload#>>'{baseline,price}')::numeric-1 else -1 end),2) baseline_units,
 round(sum(case r.shadow when 'win' then (p.payload#>>'{shadow,price}')::numeric-1 else -1 end),2) shadow_units
from fuzja_ev_pilot.paired_predictions p join fuzja_ev_pilot.paired_results r on r.prediction_id=p.id
group by 1,2,3,4 order by 1,2,3,4;
