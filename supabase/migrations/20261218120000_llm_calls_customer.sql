-- links a model call to the chat it served, so a bad answer can be found by customer, not by time
alter table llm_calls add column customer_id uuid references customers (id);
create index on llm_calls (customer_id, created_at desc);
