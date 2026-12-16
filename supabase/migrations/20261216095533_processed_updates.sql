-- messengers resend an update when they are not sure it arrived, so every update id is kept once
create table processed_updates (
  channel text not null,
  update_id bigint not null,
  created_at timestamptz not null default now(),
  primary key (channel, update_id)
);

alter table processed_updates enable row level security;
