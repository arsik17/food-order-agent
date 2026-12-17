-- a confirmed order ends one dialog: the next message starts a new one, without the old order in the history
alter table orders add column confirmed_at timestamptz;

update orders set confirmed_at = created_at
where status in ('confirmed', 'sent_to_crm', 'crm_failed');

alter table orders add constraint orders_confirmed_at_check
  check ((status in ('pending', 'cancelled')) = (confirmed_at is null));

create index orders_customer_confirmed_at_idx on orders (customer_id, restaurant_id, confirmed_at desc);
