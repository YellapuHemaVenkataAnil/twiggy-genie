# Architecture

## System

```mermaid
flowchart LR
  EXT[Claude, Cursor, MCP Inspector]
  WEB[React app]
  FRIEND[Friend with a group link]
  subgraph SVC[One Node.js service]
    REST["REST /api"]
    MCP["MCP /mcp"]
    GEN[Genie agent]
    CORE[Commerce core<br/>rules, guardrails, ETA, orders]
    SIM[Status simulator]
  end
  DB[(MongoDB Atlas)]
  LLM[Gemini]
  EXT -->|Streamable HTTP, bearer token| MCP
  WEB -->|JSON and SSE| REST
  FRIEND -->|add dishes only| REST
  REST -->|chat| GEN
  GEN -->|MCP client, the customer's token| MCP
  GEN <--> LLM
  MCP --> CORE
  REST --> CORE
  SIM --> CORE
  CORE --> DB
```

| Part | Folder | Responsibility |
|---|---|---|
| Commerce core | `server/src/commerce` | All business rules. REST and MCP both call it, so they cannot disagree |
| MCP server | `server/src/mcp` | Eight tools with typed input and output schemas, bound to the token's user |
| Genie | `server/src/genie` | Model loop, consent, conversation memory. The model reaches the catalogue only through `/mcp` |
| REST API | `server/src/http` | Accounts, profile, cart panel, order tracking, chat stream |
| Web app | `web` | Chat with tool trace, live cart, tracking, profile |
| Evals | `evaluation` | Runs the sample intents end to end and judges them from records |

## Data model

```mermaid
erDiagram
  USER ||--o| CART : has
  USER ||--o{ ORDER : places
  USER ||--o{ CONFIRMATION : owns
  USER ||--o{ CONVERSATION : has
  CONVERSATION ||--o{ MESSAGE : contains
  USER ||--o{ GROUPORDER : hosts
  RESTAURANT ||--o{ DISH : serves
  CONFIRMATION ||--o| ORDER : "used by"
```

| Collection | Contents | Constraint or index |
|---|---|---|
| users | login, reset code hash, token version, diet, allergens, city, address, location, budget | unique email |
| restaurants, dishes | the dataset, keeping its ids (R001, D0001) | city, restaurant, price |
| carts | one restaurant, lines, restrictions stated while ordering | one per user; version checked on save |
| orderconfirmations | owner, snapshot fingerprint, required approvals, expiry | used once |
| grouporders | link code, host, restaurant, who added what, expiry | one open link per host |
| orders | price snapshot, address, status history | unique confirmation id |
| conversations, messages | pending preview, stated restrictions; one document per turn | owner checked on every read |

Orders copy names and prices, so later catalogue changes do not rewrite history.

## Authentication

Passwords are hashed with bcrypt. A JWT carries the user id and token version: 7 days for web sessions, 60 days for evaluation tokens. `authenticate()` in `auth/tokens.ts` is the single route from a token to a user, for REST and MCP alike. The profile is read from the database on each request. No endpoint or tool accepts a user id.

**Forgotten password.** A 6-digit code is emailed through Brevo's HTTP API (Render's free plan blocks SMTP). Only a keyed hash is stored. Six digits can be guessed, so a code lasts 10 minutes and allows 5 tries, and an account gets at most 5 codes a day, one a minute. A reset raises the token version, which ends every earlier session. Asking for a code gets the same answer for any address. The shared demo account cannot be reset.

`POST /api/eval/token` creates a new user for each call. The request has no address, so the location is the centre of that city's restaurants.

## MCP flow

`/mcp` is stateless. Each request is authenticated, then gets its own server instance bound to that user. Both the 2026-07-28 protocol and 2025-era clients are served. Failures return a tool error with a stable code such as `ALLERGEN_BLOCKED`, so an assistant can explain it or choose again.

## Agent flow

```mermaid
sequenceDiagram
  participant C as Customer
  participant G as Genie code
  participant M as Model
  participant T as /mcp
  C->>G: "something spicy under 300, no peanuts"
  G->>G: read stated allergy and limit
  loop up to 8 steps
    G->>M: history, profile, tools (no place_order)
    M-->>G: tool call
    G->>T: call, with stated restrictions written in
    T-->>G: result
  end
  G->>T: preview_order, if the cart changed and the model did not
  G-->>C: preview and "reply yes"
  C->>G: "yes"
  G->>T: place_order (no model involved)
  T-->>C: order, then live status
```

**Ask or act.** The model is told to act when the request says what to eat or gives a limit, and to ask one question when it is too vague to search or refers to something that does not exist.

**Your usual.** `commerce/usual.ts` picks the basket the customer has ordered most often (the latest wins a tie) from their last 50 orders, skipping cancelled ones and any that is now closed, out of stock or unsafe for the profile. It is returned by `view_cart`, so outside assistants get it too and the eight tool names stay as specified. Genie adds it through `add_to_cart`, so every guardrail and the yes still apply.

**Swaps.** "Swap the paneer for something less spicy" is checked by `genie/swap.ts`: the new dish must really be milder (or cheaper), it takes over the old quantity unless the customer gives one, and the old dish is removed even if the model forgets.

**Language.** Replies written by code come in English or Hinglish (`genie/replies.ts`), following the customer's last full message.

**Voice.** The browser turns speech into text and reads replies aloud. The server sees an ordinary message, so a spoken "haan" passes the same consent check as a typed one. Genie stops talking before the microphone opens, so it cannot hear itself say "yes".

**Time and weather.** `commerce/suggest.ts` picks up to three dishes for the time of day and weather, all safe, open and within budget. Weather comes from Open-Meteo or wttr.in, whichever answers first, is cached for 30 minutes, and is asked for by city centre, never by customer. Without it, only the time is used.

**Empty searches.** A search with no results returns `no_match_reason`: nothing of that kind in the city, none safe for this customer, or none within the price or time limit. Without it the model guessed, and told a customer with a soy allergy that there was no Chinese food.

## Why the confirmation id lives in code

A prompt is a request; a model can ignore it or be talked out of it. The database cannot.

`preview_order` stores a random id with the owner and a fingerprint of items, quantities, prices, total and address. `place_order` succeeds only if the id:

1. exists and belongs to the caller,
2. is unused and less than 10 minutes old,
3. still matches the cart, prices and address,
4. passes stock, opening, diet and allergen checks again,
5. comes with every extra approval the preview listed (above ₹2,000, over budget, uncheckable allergy).

The id is claimed inside a transaction, so two simultaneous calls create one order. Only the newest preview is valid.

An id proves a preview happened, not that a person agreed. Genie therefore withholds `place_order` from the model: code places the order only when the very next message after a preview is nothing but a yes. Asking only to see the cart is answered by code and keeps the preview open. For outside assistants the server cannot see the person. It marks `place_order` as destructive so clients can prompt, and tells the assistant to wait for a yes.

## Guardrails

| Risk | Control |
|---|---|
| Allergen or diet breach | One module, `commerce/guardrails.ts`, checked at add, preview and placement |
| Allergy spelled differently ("peanuts", "nuts", "lactose") | Mapped to dataset tags. Fish is untagged, so matched by name. Unknown ones need approval |
| Model forgets what the customer said | Stated allergies, diet and limits are read by code and written into tool calls; the cart keeps them |
| Prompt injection in restaurant descriptions | Descriptions never appear in any tool result, so no model reads them. No tool can change an address or profile |
| Budget | A limit stated for an order blocks; the profile budget needs approval |
| Closed restaurant | `is_open: false` refuses at add and at placement |
| Cross-user access | Every query filters by the token's user; a foreign id looks like a missing one |
| Silent substitute | If the customer names a dish (two or more words) or a restaurant, code refuses to add anything else until the next message |
| Invented or unobtainable dish | The search tool lists the only dishes this customer can get; code corrects a claim of adding something that was not added |
| Endless searching | At most 4 look-ups per message, and the last step has no tools |
| Model quota | Falls back to the next of three models; one at its daily limit is rested for an hour |
| Abuse | Rate limits on token, login, password reset, chat and `/mcp` |

## Orders for later

`preview_order` takes an optional `deliver_at`, so the time is part of the preview and of the fingerprint: a different time needs a new yes. It must leave room for cooking, travel and the 10 minutes a preview lasts, and be within 7 days. The order stays `PLACED`, and can be cancelled, until the simulator starts it in time to arrive as scheduled. In chat, common phrasings ("tomorrow at 8 pm", "kal raat 8 baje") are read by code, which overrides the model.

## Payments (test mode)

Paying is a separate step after an order exists, so it cannot weaken the confirmation. An order is cash on delivery unless paid online. The payment is one conditional write: a double click pays once, and cancelling refunds. No card or bank details are accepted. It is not an MCP tool, so no assistant can pay. A real gateway would replace `commerce/payments.ts` and add a signed webhook.

## Model providers

Genie tries its Gemini models in turn. If all fail before any text is shown and `BACKUP_LLM_KEY` is set, `genie/backup-llm.ts` sends the same conversation to an OpenAI-style service (Groq by default). The guardrails sit outside the model, so they hold for any provider.

## Installable app

The web app has a manifest and a service worker, so phones and desktops can install it. The worker stores only an offline page. Menus, prices and carts are never cached.

## Group orders

The host shares a link with a random 128-bit code. Friends need no account. The code grants two things: adding dishes from that one restaurant, and removing a line the same friend added.

- Friends' dishes go through the same cart function as any other, so the host's allergy, diet and spending rules hold. Friends are told only that a dish does not suit the order.
- A friend's dish changes the cart fingerprint, so an open preview stops being valid and the host sees a new total before saying yes.
- If the host lowers a dish, the newest friends' portions go first and the host's own last, so a friend removing a dish can never take the host's.
- Ordering closes the link inside the same transaction. A link lasts 2 hours and holds 30 lines.
- Friends' names are limited to letters, numbers and simple punctuation, and never reach a model.

## Order lifecycle

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, advanced by a simulator that stores the next transition time, so restarts lose nothing. Cancellation is allowed in the first two states. Both use a conditional update, so a cancelled order is never revived. The browser receives changes over SSE.

Delivery ETA is preparation time plus straight-line distance at 25 km/h.

## Evaluation

`npm run eval` starts a private server with an in-memory database and drives `/api/chat` with the real model. `evaluation/judge.ts` reads the raw dataset and the resulting carts and orders, not the guardrail code, so it can catch that code's mistakes. Results are in `evaluation/reports`.

## Deployment

One Render service (`render.yaml`) serves the web app, `/api` and `/mcp` from one origin, with MongoDB Atlas behind it.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| One service, not separate frontend, API and MCP hosts | One live link must serve `/mcp` and `/api/eval/token` | Parts cannot scale separately |
| MCP and REST share a module, not HTTP calls | One set of rules, one hop less | They deploy together |
| Model cannot place orders | Consent cannot be talked around | A yes phrased unusually is not recognised and goes back to the conversation |
| Restrictions read by pattern matching | Deterministic for common phrasings | Unusual wording relies on the model passing it on |
| `open_hours` not enforced by default | The dataset defines closed as `is_open: false`, and tests may run at night | Set `ENFORCE_OPEN_HOURS=true` to enforce |
| No delivery fee or tax | The dataset has none | Totals are the sum of dish prices |
| Rate limits held in memory | One instance | Would need a shared store to scale out |
| Token in `localStorage` | Same token works for MCP clients | Exposed to script injection; React escapes content and a CSP is set |
| Tokens revoked only by a password reset | Simple; the user is read on each request anyway | No logout-everywhere button |
| Emailed code through a free mail service | Nothing for the customer to save | Depends on the service; mail from a free sender address may land in spam |
| Free hosting and free Gemini tier | No cost | Cold starts if not pinged; per-minute and daily model limits |
