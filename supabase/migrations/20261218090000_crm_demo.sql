-- the demo crm keeps its deals apart from the bot's tables, the way a real crm would have its own database
create schema crm;

create table crm.deals (
  idempotency_key text primary key,
  payload jsonb not null,
  received_at timestamptz not null default now()
);

alter table crm.deals enable row level security;
revoke all on schema crm from anon, authenticated;
