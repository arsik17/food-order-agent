-- which model made a dish's vector. a vector from another model cannot be compared with the query,
-- so the search treats such a dish like a new one without a vector
alter table menu_items add column embedding_model text;

update menu_items set embedding_model = 'text-embedding-3-large' where embedding is not null;

alter table menu_items add constraint menu_items_embedding_model_check
  check ((embedding is null) = (embedding_model is null));
