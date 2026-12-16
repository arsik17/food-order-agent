# order-agent

## git

- conventional commits: `feat`, `fix`, `chore`, `test`, `docs`, `refactor`
- one short lowercase line, no trailing period, no body
- one logical change per commit
- secrets live only in `.env` (gitignored), `.env.example` is committed

## code

- simple and readable over clever
- strict TypeScript, no `any`
- zod only at boundaries: model output, incoming webhooks, env. Inside, trust the types
- never swallow errors: handle them or rethrow
- every new dependency needs a stated reason
- code and identifiers in English, customer-facing text in Russian
- comments only where the reason is not obvious from the code

## architecture

- layers: `domain` depends on nothing, services depend only on `domain`, adapters implement interfaces
- design up front what is expensive to change later: data schema, layer boundaries, adapter interfaces (model, messenger, CRM)
- do not build features that are not in the plan

## tests and evals

- domain logic is covered by unit tests
- no model calls in tests, those belong to evals
- evals run manually, not in CI, because every run costs money

## llm

- any prompt change means rerunning evals before the commit
- model ids and prompts live in one place
- providers sit behind one thin interface, one adapter per provider, no multi-provider wrappers
- every model call is logged: provider, model, prompt version, tokens, latency, cost
- model output is not trusted: zod on the way in, database constraints on the way out

## readme

- update it as the project changes, not at the end
- keep a limitations section: what does not work and why
