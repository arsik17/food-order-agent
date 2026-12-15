create table messages (
  id bigint generated always as identity primary key,
  customer_id uuid not null references customers (id) on delete cascade,
  restaurant_id text not null references restaurants (id),
  role text not null check (role in ('customer', 'bot')),
  text text not null,
  created_at timestamptz not null default now()
);

create index on messages (customer_id, restaurant_id, created_at desc);

alter table messages enable row level security;

-- an order now waits for the customer's confirmation before it goes anywhere
alter table orders drop constraint orders_status_check;
update orders set status = 'pending' where status = 'new';
alter table orders alter column status set default 'pending';
alter table orders add constraint orders_status_check
  check (status in ('pending', 'confirmed', 'cancelled', 'sent_to_crm', 'crm_failed'));

create unique index orders_one_pending_per_customer
  on orders (customer_id, restaurant_id)
  where status = 'pending';
