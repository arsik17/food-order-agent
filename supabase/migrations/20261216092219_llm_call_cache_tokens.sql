alter table llm_calls
  add column cache_read_tokens integer not null default 0,
  add column cache_write_tokens integer not null default 0;
