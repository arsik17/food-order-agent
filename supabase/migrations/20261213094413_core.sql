-- one list of allergen codes for menu items and customers
create domain allergen_list as text[]
  not null default '{}'
  check (value <@ array['gluten', 'milk', 'eggs', 'nuts', 'fish', 'sesame']);

create table restaurants (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table menu_items (
  id text primary key,
  restaurant_id text not null references restaurants (id),
  name text not null,
  category text not null,
  price integer not null check (price > 0),
  ingredients text[] not null default '{}',
  removable text[] not null default '{}',
  allergens allergen_list,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  check (removable <@ ingredients)
);

create index on menu_items (restaurant_id);

create table customers (
  id uuid primary key default gen_random_uuid(),
  telegram_chat_id bigint not null unique,
  allergies allergen_list,
  created_at timestamptz not null default now()
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers (id),
  restaurant_id text not null references restaurants (id),
  status text not null default 'new'
    check (status in ('new', 'sent_to_crm', 'crm_failed')),
  raw_message text not null,
  created_at timestamptz not null default now()
);

create index on orders (customer_id);

create table order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders (id) on delete cascade,
  menu_item_id text not null references menu_items (id),
  quantity integer not null check (quantity > 0),
  unit_price integer not null check (unit_price > 0),
  removed_ingredients text[] not null default '{}'
);

create index on order_items (order_id);

create table llm_calls (
  id bigint generated always as identity primary key,
  order_id uuid references orders (id) on delete set null,
  purpose text not null,
  provider text not null,
  model text not null,
  prompt_version text not null,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer not null,
  cost_usd numeric(10, 6),
  status text not null check (status in ('ok', 'error')),
  error text,
  response jsonb,
  created_at timestamptz not null default now()
);

create index on llm_calls (order_id);

-- only the server works with these tables, through the service role key.
-- rls on and no policies means anon and authenticated get nothing
alter table restaurants enable row level security;
alter table menu_items enable row level security;
alter table customers enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table llm_calls enable row level security;
