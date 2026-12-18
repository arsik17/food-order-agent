# food-order-agent

[![ci](https://github.com/arsik17/food-order-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/arsik17/food-order-agent/actions/workflows/ci.yml)

A Telegram bot that takes food orders written in free text: Russian, Kazakh, slang, typos, speech-to-text output. It turns a message into a structured order, checks it against the menu and the customer's allergies, asks when something is unclear, takes the delivery address and shows the delivery fee, saves the order to Postgres after the customer confirms it, and sends it to a CRM webhook. Questions that are not orders, like opening hours, delivery time or "where is my order", go to an agent with read-only tools. A menu of more than 100 dishes is searched with embeddings in pgvector before the model sees it.

Most of the work went into the eval harness: 88 test conversations on a 16-dish menu and 85 on a 262-dish menu that every model, prompt and search change is measured against, including a separate count of the mistakes that could hurt a customer, plus evals for the agent's answers and for the search alone.

The bot uses a service role. The access layer a restaurant app and a courier app would use, row level security proven by 150 pgTAP assertions, is in [supabase-rls-matrix](https://github.com/arsik17/supabase-rls-matrix).

![A conversation with the bot and what happened inside on each message](docs/demo.gif)

A real conversation, run through the bot's code on Claude Haiku 5.5 with the 262-dish menu. The panel on the right shows what the model returned for each message, what the code decided and what the step cost.

## Results

51 fixtures, 3 runs each, prompt v5, measured on 2026-12-16 with list prices of that day.

| Model                 | Accuracy | Right in all 3 runs | Critical errors | Cost per 100 messages | Latency p50 |
| --------------------- | -------- | ------------------- | --------------- | --------------------- | ----------- |
| Claude Haiku 5.5      | 100%     | 51 / 51             | 0               | $0.011                | 1.2 s       |
| Claude Sonnet 5.5     | 100%     | 51 / 51             | 0               | $0.119                | 1.2 s       |
| Claude Opus 5.5       | 100%     | 51 / 51             | 0               | $0.253                | 1.5 s       |
| Gemini 3.6 Flash      | 100%     | 51 / 51             | 0               | $0.245                | 2.8 s       |
| Gemini 3.5 Flash-Lite | 97%      | 48 / 51             | 0               | $0.066                | 0.8 s       |
| GPT-5.4 mini          | 93%      | 47 / 51             | 3               | $0.065                | 2.4 s       |
| GPT-5.4 nano          | 89%      | 42 / 51             | 2               | $0.016                | 2.3 s       |

Later I added 14 harder fixtures: long orders with changes in the middle, two allergens at once, Latin transliteration, Kazakh numbers, emoji, edits to a long order in a dialog. On all 65, 3 runs each, Haiku got 65 / 65 with no critical errors, GPT-5.4 mini 60 / 65 with the same 3 critical errors as before. After questions got their own status for the agent and fixtures from real test chats were added (prompt v8), Haiku got 74 / 74, and again 74 / 74 on prompt v10 with the rule for plain versions of a dish.

A critical error is one of two things: the bot confirms or cancels an order the customer did not confirm or cancel, or an order goes through although it contains the customer's allergen. Asking one question too many is a mistake but not a critical one: the customer sees the order summary before confirming anything.

What I take from it:

- For this task the cheapest Claude model is enough. Haiku with prompt caching matches Opus on every fixture at about 1/23 of the cost.
- Accuracy alone would pick the wrong model. GPT-5.4 mini is more accurate than nano, yet it confirmed an order containing milk for a customer who had just said they were allergic to milk, in all three runs.
- Prompt caching was one line in the Anthropic adapter. On 49 fixtures it cut the cost per 100 messages from $0.044 to $0.012 on Haiku and from $0.814 to $0.125 on Sonnet, with the same latency. Gemini barely cached anything: its minimum cacheable prompt is 4096 tokens, and the same prompt is about 1500 tokens with its tokenizer.
- Tuning the prompt for weaker models mostly moves noise. The full run on prompt v3 found critical errors on one fixture (a question about delivery read as "yes, confirm"). Here is what the fix did across versions:

  | Critical errors       | v3  | v4  | v5  |
  | --------------------- | --- | --- | --- |
  | Claude Haiku 5.5      | 0   | 0   | 0   |
  | Gemini 3.5 Flash-Lite | 3   | 0   | 0   |
  | GPT-5.4 nano          | 2   | 0   | 2   |
  | GPT-5.4 mini          | 2   | 3   | 3   |

  With three runs the difference between versions is about the size of the run-to-run spread, so I stopped there instead of fitting the prompt to models I would not ship.

Raw results are in [evals/results](evals/results).

## Large menus and search

The demo restaurant has 16 dishes. To see what changes with a real menu, there is a second one with 262 dishes in 12 categories, with many close names on purpose: five kinds of Philadelphia, four pepperoni pizzas, three colas. Its 77 fixtures include voice text without punctuation, Kazakh lists ("үш манты мен айран"), slang ("шавуха", "айранчик"), typos and dialogs.

A menu above 100 dishes is searched before the model call:

1. Every dish is embedded once from its name, category, ingredients and allergens with `text-embedding-3-large`, 256 numbers per dish, and stored in a pgvector column. After a menu change `npm run menu:embed` makes the vectors and `npm run menu:upload` writes them into the database `DATABASE_URL` points at.
2. The message is embedded together with the bot's last message, so "да" or "острые" still finds the dishes being talked about. Every word and pair of words of the customer's messages is embedded too, all in one API call.
3. One SQL statement finds the 20 dishes closest to the whole message and the 5 closest to each word window. On average the model sees 30 dishes instead of 262. The JSON schema of the answer is still built from the whole menu, and the order is checked against the whole menu.

What I measured, with Haiku and prompt v10:

| Dishes | Whole menu: accuracy | Cost per 100 | Tokens in | Search: accuracy | Cost per 100 | Tokens in |
| ------ | -------------------- | ------------ | --------- | ---------------- | ------------ | --------- |
| 100    | 99%                  | $0.020       | 10.7k     | 98%              | $0.027       | 7.5k      |
| 150    | 99%                  | $0.023       | 14.4k     | 97%              | $0.029       | 9.1k      |
| 200    | 97%                  | $0.027       | 18.2k     | 100%             | $0.031       | 10.6k     |
| 250    | 99%                  | $0.031       | 21.9k     | 99%              | $0.033       | 12.2k     |

77 fixtures, 2 runs, cuts of the large menu that keep every dish the fixtures need, so the 96 dishes they refer to set the smallest size. The cache was warm, because eval calls follow each other. With the cache turned off, as in a quiet restaurant where the 5-minute cache runs out between orders, the 250-dish menu cost $0.228 per 100 messages whole and $0.130 with search.

What I take from it:

- Up to 250 dishes search does not make Haiku more accurate. The differences in the table are one or two answers out of 154.
- With a warm cache the whole menu is even a little cheaper: it is read from the cache at a tenth of the price, while the found dishes change with every message and are paid in full. With a cold cache search is 43% cheaper. I kept search above 100 dishes: it costs about the same in a busy restaurant and less in a quiet one, and it uses half the tokens.
- The first test set misled me. On 31 fixtures search looked better (100% against 97%). On 77 it was worse until I changed how queries are built, see below.
- On the 16-dish menu a narrow search of 5 dishes lost dishes from voice messages and cost more, so a small menu always goes whole.

How to build the queries, measured with `npm run eval:search` on the search alone (did the dishes the answer needs reach the model), large menu:

| Queries                                 | Recall | Fixtures with a missed dish | Dishes shown |
| --------------------------------------- | ------ | --------------------------- | ------------ |
| the whole message                       | 88.5%  | 15                          | 20           |
| split by commas and "и"                 | 98.0%  | 3                           | 23           |
| split, plus Kazakh "мен", "пен", "және" | 98.8%  | 2                           | 23           |
| word windows, 5 dishes each (the bot)   | 100%   | 0                           | 30           |

One query for "пепперони острые и колу" finds pizzas and loses the cola. Splitting by commas and conjunctions helped, but voice text has neither, and "три чизбургера две колы" still lost the cola. Searching every word and pair of words needs no punctuation and works the same for Kazakh. The allergens went into the dish text after a live chat: "добавь блюдо с орехами" found baklava and brownie but not the pesto pizza, because "соус песто" alone does not say nuts. Now the search finds the pesto dishes too, yet the model still offers only the desserts: the menu lines in its prompt have no allergens on purpose, so that allergy decisions stay in code.

Embedding models on the same search, `npm run eval:embeddings`:

| Model                  | Size | Recall, bot settings | Recall, k=10 and 2 per window | Cost of the run |
| ---------------------- | ---- | -------------------- | ----------------------------- | --------------- |
| text-embedding-3-small | 256  | 94.6%                | 94.6%                         | $0.0006         |
| text-embedding-3-large | 256  | 100%                 | 96.9%                         | $0.004          |
| gemini-embedding-001   | 256  | 100%                 | 100%                          | not reported    |
| gemini-embedding-001   | 768  | 100%                 | 100%                          | not reported    |

The small OpenAI model missed slang and Latin names: "фила" found rolls with tuna, "колу" found cocoa. Gemini embeds a query and a searched document differently, which is likely why it holds up with fewer dishes. I kept the large OpenAI model: it finds everything with the bot's settings and has one provider for the whole search. Gemini does not return a token count for embeddings, so its cost is not shown; the price is $0.15 per 1M tokens.

## How a message is handled

```mermaid
flowchart TB
  subgraph read ["1. read a Telegram message"]
    direction LR
    limits["limits:<br/>length, rate, budget"]
    limits -.->|"big menu"| search["menu search,<br/>pgvector"]
    search -.-> model
    limits --> model["model + Zod,<br/>every call logged"]
  end
  subgraph decide ["2. decide and answer"]
    direction LR
    rules["order: decideOrder,<br/>allergens, swaps"] --> checks["hours, minimum,<br/>what changed"]
    checks --> reply["reply: summary<br/>or a question"]
    agent["question: agent,<br/>read-only tools"] --> reply
  end
  subgraph deliver ["3. confirm and deliver"]
    direction LR
    yes["yes"] --> address["address:<br/>zone fee and time"]
    address --> db[("Postgres")]
    db --> crm["outbox → CRM"]
  end
  read --> decide
  decide -->|"customer agrees"| deliver
```

1. **Bot** ([src/bot.ts](src/bot.ts)). Takes an update from the Telegram webhook (or from long polling in local development). Each update id is stored, so a message Telegram resends is handled once.
2. **Context** ([src/ordering/handle-message.ts](src/ordering/handle-message.ts)). Loads the menu, the customer and the current conversation: messages since their last confirmed order, from the past 30 minutes at most. A confirmed order is not shown to the model again, so its dishes cannot slip into the next order.
3. **Model** ([src/extraction](src/extraction)). Gets the rules, the menu (names and ingredients, no prices, no allergens; for a menu above 100 dishes only the dishes found by search, see above) and the conversation, and returns one of eight shapes: order, ambiguous, not in menu, question, not an order, confirm, address, cancel. The API enforces a JSON schema built from the menu ids, and the answer is validated again with Zod, so a dish that is not on the menu cannot get through.
4. **Rules** ([src/domain/order.ts](src/domain/order.ts)). Plain TypeScript with unit tests, no model: allergen checks against the profile and anything said in the conversation, a substitute from the same category with the most shared ingredients, which ingredients can actually be removed.
5. **Confirmation.** An order is saved as pending and shown to the customer. When a new message changes it, the code compares it with the order shown before and names the change ("Убрал из «Шаурма»: красный лук."), so nothing changes silently. A "yes" to an order without an address asks for one. The model reads the address and picks the district only from the restaurant's delivery zones and only when the customer names it; the code adds that zone's fee and time and shows the total again. A changed order keeps the address. The next "yes" confirms it and says how long delivery takes, unless a dish of it ran out in the meantime: then the order is cancelled and the customer is told which dish. Any clarifying question cancels the pending order, so it cannot be confirmed later with an allergen still in it.
6. **Questions and small talk** ([src/agent](src/agent)). A question, a greeting or thanks goes to an agent loop: the model can call `get_menu`, `get_restaurant_info` (hours, the local time now, payment, delivery zones) and `get_order_status`, and on a large menu `search_menu`, gets the results and answers. On a large menu `get_menu` without a category returns the list of categories instead of 262 dishes. Up to 5 model calls per question. A pending order is left alone, so "how long is delivery to my district?" in the middle of an order does not confirm or cancel it.
7. **CRM** ([src/crm](src/crm)). Confirming an order and queuing it for the CRM happen in one SQL statement. The deal carries the dishes, the address, the delivery fee and the total, all copied into the order when it was made, like the prices. A worker sends queued orders to the webhook with an idempotency key and an HMAC signature, and retries with backoff (5 s, 10 s, 20 s ... up to an hour, 8 attempts). Several workers can run at once: rows are claimed with `for update skip locked` and a three-minute lease, longer than the slowest batch. In the deployed demo the CRM is a Supabase Edge Function ([supabase/functions/crm-demo](supabase/functions/crm-demo)): a separate Deno service that checks the signature, validates the deal with Zod and keeps each one once by its idempotency key, so an order really travels over the network to another system.

Every model call is logged to `llm_calls` with provider, model, prompt version, tokens (including cache reads and writes), latency and cost. Each row also has the customer it served, so a bad answer is found by chat, not by time. A call that fails is logged too, with its error and time; a provider reports no tokens for it, so its cost is unknown and the answer cap below bounds it. When an agent fails on its third step, the two paid steps before it are still logged.

Logs are one JSON object per line. Each line written while a message is handled carries its update id, chat id, restaurant and, once known, customer and order ids, without passing them through every function (`AsyncLocalStorage`, [src/logger.ts](src/logger.ts)). The message text is not logged: it can hold an address or an allergy, and it is in the `messages` table anyway.

```text
{"time":"2026-12-17T18:01:08.641Z","level":"info","msg":"message handled","updateId":1797530466385,"chatId":777050,"restaurantId":"demo-almaty-large","customerId":"91768498-d39e-4dd3-b560-11c6bddd50f9","status":"confirm","orderId":"e4c67393-3e68-4fb8-b0f7-349e1e6adacf","textLength":2,"ms":2256}
```

## Decisions

- **The model reads, the code decides.** The model only turns text into a request. Prices, allergies and substitutes are handled by code that can be tested and does not change between runs.
- **The agent only reads.** It answers questions with three read-only tools. Taking, changing and confirming orders stays in the order flow, where a confirmation needs the customer's "yes" and every order goes through the allergen checks. A tool's input comes from the model, so each tool checks it with its own schema, and a failed tool goes back to the model as an error instead of breaking the reply.
- **One thin interface per provider.** `LlmProvider` has one method. Anthropic, Google and OpenAI each have their own small adapter that maps roles, structured output, stop reasons and token counts. Adding Gemini and OpenAI did not change the service or the harness.
- **The history goes to the model as text in one user turn**, not as alternating roles. The bot's replies are plain Russian text while the model answers in JSON, and some providers reject a history that starts with an assistant turn.
- **A fallback model from another provider.** A model call times out after 40 s with one retry, because the first call with a new JSON schema can take 25 s. Agent calls have no schema and time out after 15 s: in some eval runs the provider stalled and a 40 s timeout kept an answer waiting 42 or 86 s. If the provider still fails, the same message goes to `FALLBACK_MODEL`, for the order step and the agent alike: all three adapters support tool calls. A bad answer is not a failure: it is logged as one and the customer is asked to repeat, it is not sent to another model.
- **No web framework, no Telegram library.** `node:http` and `fetch` are enough for three routes and two Bot API methods.
- **A daily budget.** Before every model call the bot sums what all calls cost in the last 24 hours, and over `DAILY_BUDGET_USD` it answers that it is not taking orders right now. A public bot without it is an open wallet. Every answer is capped (2000 tokens for an order, 1000 for the agent; a normal one is about 200), so "write me a long story" cannot spend much, and each chat gets 60 messages a day, so one person cannot use up the budget of every customer.
- **Free text is cleaned, the address is checked.** Text from Telegram and the free text fields of the model (an allergy without a code, a dish that is not on the menu, the address) are normalized to NFC (not NFKC, which would turn "№" into "No") and stripped of invisible and direction characters, which could make an address show differently in the CRM. A free text field that is empty or too long fails the whole answer: dropping only an unknown allergy would forget it. The address is the one free text that reaches people outside the chat, the restaurant and the courier, so an address with a link or an email, or longer than 200 characters, is refused whole and asked for again. Nothing is escaped: SQL takes parameters, Telegram gets plain text and the CRM gets JSON.
- **More than 50 of one dish goes to the phone.** The code tells the customer to call, and the table has the same limit in case the code has a bug. The JSON schema has no cap: one there would make the model quietly return a smaller order instead of the one asked for.
- **A deploy does not cut a message off.** The server waits up to 110 s for messages in progress, and Render is told to wait 120 s before it kills the process.
- **Cheap limits before the model.** Messages over 1000 characters, Telegram commands like `/start`, an eleventh message from one chat within a minute and a sixty-first within a day are answered without a model call. Group chats are ignored: there every member would be one customer and could confirm or cancel another's order. The per-minute count is in the database, so it holds for several server instances.
- **A dish the search cannot find by its vector is always shown.** A dish added after the last `npm run menu:embed`, or embedded with another model, would otherwise be missing from the menu without any error. Each dish keeps the name of the model that embedded it.
- **The customer names a dish plainly, the bot takes the plain version.** "колу" is Coca-Cola 0.5 when there is also a 1 l and a Zero. The customer sees the order before confirming it. Real POS systems model this as one dish with a size modifier and a default; here the variants are separate dishes.
- **Greetings and thanks go to the agent too, not to a fixed text.** A fixed reply said "Здравствуйте" to a "спасибо" at the end of an order. The agent sees the conversation, and the extra call costs about $0.0001.

## Running it

Needs Node 24, Docker and the Supabase CLI.

```bash
npm install
supabase start
supabase db reset
cp .env.example .env
```

Put `ANTHROPIC_API_KEY` into `.env`. `OPENAI_API_KEY` is needed for the menu search of the large restaurant; without it the large menu goes to the model whole. Gemini keys are only needed for evals on those models.

`data/` holds the two demo restaurants, `demo-almaty` (16 dishes) and `demo-almaty-large` (262 dishes): menus, hours, delivery zones and the dish embeddings. `supabase db reset` loads it through the generated `supabase/seed.sql`, and tests and evals read the same files, because they run without a database. The bot itself reads only the database. In a real deployment the menu would come from the restaurant's POS system and the files would stay as test data.

```bash
npm test          # unit tests, no database and no model calls
npm run test:db   # the sql of the repositories against the local postgres
npm run typecheck
npm run lint
```

`npm run test:db` checks what only a real database can show: two "yes" messages at once confirm an order once, two CRM workers never claim the same entry, a sold-out dish cancels the confirm, the vector search with its lateral join, the table constraints. The tests write their own rows under a new customer each time, so they run on a database in use. CI runs them on a fresh Supabase database.

Try the whole flow with curl (needs `ENABLE_TEST_ROUTE=true`):

```bash
npm start
curl -X POST localhost:3000/message -H 'content-type: application/json' \
  -d '{"restaurant_id":"demo-almaty","chat_id":1,"text":"две маргариты и колу"}'
```

Run the Telegram bot locally: create a bot with @BotFather, put `TELEGRAM_BOT_TOKEN` into `.env`, then

```bash
npm run telegram:poll
```

Send confirmed orders to a local mock CRM that fails half of the requests on purpose (set `CRM_WEBHOOK_SECRET` to the output of `openssl rand -hex 32` first):

```bash
FAIL_RATE=0.5 npm run crm:mock
npm run crm:worker
```

## Deploying

[render.yaml](render.yaml) describes one free Render web service; the database is a free Supabase project. Both need no card. What I would do, in order:

1. Create a Supabase project, then apply the migrations and the seed from this repo:

   ```bash
   supabase link --project-ref <project ref>
   supabase db push --include-seed
   ```

2. In Render, create a Blueprint from the repo. It asks for `DATABASE_URL` (the session pooler string from the Supabase "Connect" dialog, it works over IPv4), the API keys, the bot token and a webhook secret (`openssl rand -hex 32`).
3. Point the bot at the service, with the same token and secret in the local `.env`:

   ```bash
   npm run telegram:webhook -- https://<service>.onrender.com/telegram
   ```

   `npm run telegram:webhook -- --delete` turns it off, so `npm run telegram:poll` works again.

`DAILY_BUDGET_USD` stops model calls once a day's spend reaches it, and the provider's own spend limit is worth setting as well.

## Evals

```bash
npm run eval                                   # Haiku, 1 run, about 1 cent
npm run eval -- --models claude-haiku-5-5,gpt-5.4-mini --runs 3
npm run eval -- --cache off                    # without prompt caching
npm run eval:report -- evals/results/<file>    # rescore a saved run without calling models
npm run eval -- --menu large --search on       # 262 dishes, the model sees found dishes
npm run eval -- --menu large --menu-size 150   # a cut of the large menu
npm run eval:search                            # the search alone, no model calls
npm run eval:embeddings                        # embedding models on the search alone
```

Each fixture in [evals/fixtures](evals/fixtures) and [evals/fixtures-large](evals/fixtures-large) is a message, an optional conversation history, the customer's allergy profile and the expected decision. Expected decisions were produced by running the domain rules on what an ideal model should return, then checked by hand.

The scorer ([src/evals/score.ts](src/evals/score.ts)) compares the decision with the expected one and names the first thing that differs: status, dishes, quantities, modifiers, candidates, allergens, missing items. Order of lines does not matter. For an order that also asks a question, a fixture can say whether the model should notice it; a right order that drops the question counts as `missed_question`. Free text from the customer, like the name of a dish that is not on the menu, is compared by count only, because "шаурму большую" and "шаурма большая" are the same answer.

The first call with a new schema is slow while the API compiles it, so every run starts with a warm-up call that is not counted.

### Agent answers

```bash
npm run eval:agent -- --models claude-haiku-5-5,gemini-3.5-flash-lite,gpt-5.4-nano --runs 2
```

The agent's answers are free text, so they are checked by rules ([src/evals/agent/check.ts](src/evals/agent/check.ts)). Each of the 20 fixtures in [evals/agent-fixtures](evals/agent-fixtures) says which tools the agent has to call, which facts the reply must contain (any of a few spellings, like "2400" or "2 400") and what it must not say. The tools read the demo data from files, with a fixed clock, so "are you open now?" has one right answer. Saying something forbidden counts as critical.

| Model                 | Accuracy | Stable | Critical | Cost per 100 answers | Latency p50 |
| --------------------- | -------- | ------ | -------- | -------------------- | ----------- |
| Claude Haiku 5.5      | 100%     | 20/20  | 0        | $0.014               | 1.8 s       |
| Gemini 3.5 Flash-Lite | 95%      | 18/20  | 0        | $0.053               | 1.3 s       |
| GPT-5.4 nano          | 95%      | 18/20  | 1        | $0.037               | 5.0 s       |

2 runs per model. What the failures were:

- Gemini and GPT-5.4 nano both said there are no dishes without gluten. Plov, fries and drinks have none. The check reported it as a missing fact, because the false claim was worded differently each time and no rule could list every wording.
- GPT-5.4 nano offered to take an order for tomorrow when the restaurant was closed. The bot cannot do that. This one was caught as critical, because the fixture forbids it.
- In an earlier run GPT-5.4 nano called `get_menu` five times in a row and hit the step limit, so the customer got the fallback reply instead of an answer.

On the 262-dish menu, with `npm run eval:agent -- --menu large`, Haiku answered 7 of 7 menu questions in both runs. It used `search_menu` for "что у вас есть острое с курицей?" and prices, and `get_menu` with a category for "какие у вас супы?".

Rules are cheap and give the same result every time, but they miss a wrong claim in new words and sometimes fail a right answer worded in an unexpected way. Two fixtures had to be widened after the first runs for that reason. A judge model that compares the reply with the tool results would catch the gluten case; it is not built yet.

## Limitations

- Both menus were generated by me, with close names on purpose but no real restaurant's data. A real menu with thousands of items, like a grocery catalog, was not tested.
- With the plain version rule Haiku is still not fully stable on a few names: on "крылышки", "круассан" and "сок" it sometimes asks instead of taking the plain one, or forgets "Фреш апельсиновый" among the juices.
- The search adds one embeddings call of 0.2 to 0.7 s before the model call. The eval latency columns do not include it, because the eval queries come from a cache.
- Eval costs are measured with a warm prompt cache. A quiet restaurant pays more, see the cold cache numbers above.
- The agent's answers are checked by rules only: required tools, required facts and forbidden phrases. A made up detail in new words, like "payment is chosen when ordering" from a manual test, passes the rules. That needs a judge model that compares the reply with the tool results.
- An allergy mentioned in a message is used for that conversation but is not saved to the customer's profile. Saving it without asking would be wrong when someone orders for a friend.
- A conversation ends after 30 minutes of the window or with a confirmed order, and it is capped at 50 messages to bound the cost. A customer who orders slowly over more than 30 minutes starts over.
- The fixtures were written by me. On the 51 used for the table one mistake moves accuracy by about 2 percentage points, so small differences between models mean little.
- Model prices in [src/llm/models.ts](src/llm/models.ts) are set by hand. Gemini 3.6 Flash prices double on 2027-01-01.
- Messages, including allergies, are kept forever. A real deployment needs a retention job.
- An allergy mentioned after an order is confirmed does not touch that order. The agent lists where the allergen is, but the confirmed order is already on its way: a code check of the confirmed order and a clear warning with the phone number are still to do.
- Messages of one chat are handled one at a time by a queue in memory. That holds for one process: several instances would need a lock in the database or a queue keyed by chat.
- Saved eval runs made before the `kept_items` field was added cannot be rescored with the current scorer.
- The district comes from what the customer writes, and its zone sets the delivery fee. A customer can name a free district for an address in a paid one. A real deployment needs geocoding of the address, or an operator who checks the district before the courier goes.
- An order and an address in one message, like "плов на Абая 10", keep the order and drop the address: the bot asks for it again before confirming.
- The menu search runs on every message, also on a plain "да" or an address, where no dish is needed. That is an embeddings call and up to half a second for nothing. The search gets 3 s and no retry; when it stalls, the whole menu is sent instead.
- `processed_updates` keeps every Telegram update id forever. Telegram resends an update for at most a day, so a job that deletes older rows is safe, but there is none yet.
- The HTTP server (`src/server.ts`: the webhook secret check, the body size limit, shutdown) has no tests of its own; it is checked by hand and through the parts it calls.
- The CRM signature covers the body but has no timestamp. A copied request is still kept once, because the demo CRM keys deals by the signed `order_id`, but a CRM that counts requests would see it twice.
