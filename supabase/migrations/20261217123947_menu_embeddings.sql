create extension if not exists vector with schema extensions;

-- one vector per dish from scripts/embed-menu.ts. no index: a restaurant has a few hundred dishes,
-- and comparing with all of them is fast. an hnsw index pays off at tens of thousands of rows
alter table menu_items add column embedding extensions.vector(256);
