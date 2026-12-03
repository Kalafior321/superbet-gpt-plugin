select coalesce(jsonb_agg(q.payload || jsonb_build_object('id',q.id)),'[]'::jsonb) as pending
from (
  select p.id,p.payload
  from fuzja_ev_pilot.paired_predictions p
  left join fuzja_ev_pilot.paired_results r on r.prediction_id=p.id
  where r.prediction_id is null and p.kickoff between now()-interval '7 days' and now()-interval '30 minutes'
  order by p.kickoff,p.id limit 150
) q;
