-- the same limit as MAX_PORTIONS in src/domain/order.ts: the code explains it to the customer,
-- and the table keeps it even if the code has a bug
alter table order_items add constraint order_items_quantity_max check (quantity <= 50);
