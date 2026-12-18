-- the delivery is copied into the order like the prices: a later change of the zones does not touch it
alter table orders
  add column delivery_address text,
  add column delivery_district text,
  add column delivery_fee integer check (delivery_fee >= 0),
  add column delivery_minutes integer check (delivery_minutes > 0);

alter table orders add constraint orders_delivery_complete check (
  (delivery_address is null and delivery_district is null and delivery_fee is null and delivery_minutes is null)
  or (delivery_address is not null and delivery_district is not null and delivery_fee is not null and delivery_minutes is not null)
);

-- not valid: orders confirmed before addresses existed stay as they are, every new or changed row is checked
alter table orders add constraint orders_confirmed_has_address
  check (status <> 'confirmed' or delivery_address is not null) not valid;
