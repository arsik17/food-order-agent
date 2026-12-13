-- generated from evals/menu.small.json, do not edit by hand
insert into restaurants (id, name) values ('demo-almaty', 'Demo Almaty');

insert into menu_items (id, restaurant_id, name, category, price, ingredients, removable, allergens) values
  ('pizza_margherita', 'demo-almaty', 'Маргарита', 'pizza', 2900, array['тесто', 'томатный соус', 'моцарелла', 'базилик']::text[], array['базилик']::text[], array['gluten', 'milk']::text[]),
  ('pizza_pepperoni', 'demo-almaty', 'Пепперони', 'pizza', 3400, array['тесто', 'томатный соус', 'моцарелла', 'пепперони', 'халапеньо']::text[], array['халапеньо']::text[], array['gluten', 'milk']::text[]),
  ('pizza_chicken_bbq', 'demo-almaty', 'Барбекю с курицей', 'pizza', 3600, array['тесто', 'соус барбекю', 'моцарелла', 'курица', 'красный лук']::text[], array['красный лук']::text[], array['gluten', 'milk']::text[]),
  ('pizza_pesto_chicken', 'demo-almaty', 'Песто с курицей', 'pizza', 3800, array['тесто', 'соус песто с кедровым орехом', 'моцарелла', 'курица', 'томаты черри']::text[], array['томаты черри']::text[], array['gluten', 'milk', 'nuts']::text[]),
  ('pizza_four_cheese', 'demo-almaty', 'Четыре сыра', 'pizza', 3700, array['тесто', 'сливочный соус', 'моцарелла', 'пармезан', 'дорблю', 'чеддер']::text[], '{}', array['gluten', 'milk']::text[]),
  ('roll_philadelphia', 'demo-almaty', 'Филадельфия', 'rolls', 3900, array['рис', 'лосось', 'сливочный сыр', 'огурец', 'нори']::text[], array['огурец']::text[], array['fish', 'milk']::text[]),
  ('roll_california', 'demo-almaty', 'Калифорния', 'rolls', 3200, array['рис', 'снежный краб', 'огурец', 'икра тобико', 'кунжут', 'нори']::text[], array['кунжут']::text[], array['fish', 'sesame']::text[]),
  ('roll_kappa', 'demo-almaty', 'Каппа маки', 'rolls', 1200, array['рис', 'огурец', 'кунжут', 'нори']::text[], array['кунжут']::text[], array['sesame']::text[]),
  ('burger_classic', 'demo-almaty', 'Классический бургер', 'burgers', 2800, array['булка', 'говяжья котлета', 'чеддер', 'маринованный огурец', 'лук', 'соус с майонезом']::text[], array['чеддер', 'маринованный огурец', 'лук']::text[], array['gluten', 'milk', 'eggs']::text[]),
  ('burger_chicken', 'demo-almaty', 'Чикен бургер', 'burgers', 2600, array['булка', 'куриная котлета в панировке', 'салат', 'томат', 'соус с майонезом']::text[], array['салат', 'томат']::text[], array['gluten', 'eggs']::text[]),
  ('plov', 'demo-almaty', 'Плов', 'hot', 2400, array['рис', 'говядина', 'морковь', 'лук', 'нут']::text[], array['нут']::text[], '{}'),
  ('salad_caesar', 'demo-almaty', 'Цезарь с курицей', 'salads', 2700, array['салат романо', 'курица', 'гренки', 'пармезан', 'соус цезарь с анчоусами']::text[], array['гренки', 'пармезан']::text[], array['gluten', 'milk', 'eggs', 'fish']::text[]),
  ('fries', 'demo-almaty', 'Картофель фри', 'sides', 1100, array['картофель', 'соль']::text[], '{}', '{}'),
  ('drink_cola', 'demo-almaty', 'Coca-Cola 0.5', 'drinks', 700, '{}', '{}', '{}'),
  ('drink_ayran', 'demo-almaty', 'Айран 0.5', 'drinks', 600, '{}', '{}', array['milk']::text[]),
  ('drink_water', 'demo-almaty', 'Вода без газа 0.5', 'drinks', 400, '{}', '{}', '{}');
