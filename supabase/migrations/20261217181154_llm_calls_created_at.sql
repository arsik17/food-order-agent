-- every message sums the spend of the last 24 hours to keep the daily budget, so that sum has to stay cheap
create index on llm_calls (created_at);
