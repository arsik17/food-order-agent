-- a confirmed order waits here until the crm accepts it. it is written in the same statement
-- that confirms the order, so an order can never be confirmed without being queued for the crm
create table crm_outbox (
  id bigint generated always as identity primary key,
  order_id uuid not null unique references orders (id),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  -- a worker that took a row holds it until then, so two workers never send the same order at once
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index on crm_outbox (next_attempt_at) where status = 'pending';

alter table crm_outbox enable row level security;
