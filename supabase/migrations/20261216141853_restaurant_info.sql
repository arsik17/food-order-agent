-- what the agent needs to answer questions that are not orders: hours, payment, minimum order, delivery zones
alter table restaurants
  add column timezone text not null default 'Asia/Almaty',
  add column opens_at time,
  add column closes_at time,
  add column min_order integer not null default 0 check (min_order >= 0),
  add column payment_methods text[] not null default '{}';

create table delivery_zones (
  restaurant_id text not null references restaurants (id),
  district text not null,
  minutes integer not null check (minutes > 0),
  fee integer not null check (fee >= 0),
  primary key (restaurant_id, district)
);

alter table delivery_zones enable row level security;
