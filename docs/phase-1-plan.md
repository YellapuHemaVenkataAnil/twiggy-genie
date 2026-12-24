# Twiggy Genie: Phase 1 plan

Written 24 Dec 2026. Deadline: Sun 27 Dec, 11:59 PM IST. No application code yet.

## 1. The problem

Twiggy (food delivery, 6 cities) wants its catalogue, cart and orders usable from any MCP assistant and from its own agent, Genie. What is judged is safe, correct ordering: diet, allergens, budget, confirmation, injected text and per-user isolation. Graders connect to our MCP server and run 15 hidden tasks.

Order of authority: the official PDF, then the dataset README, then the build prompt. The last two add detail; they do not override the PDF.

## 2. Requirements

| ID | Requirement | Built in |
|----|-------------|----------|
| M1 | Sign up, log in; profile with address, diet, allergens, default budget; carts and orders owned by one user | Phase 2 |
| M2 | Search filters (cuisine, veg, price, rating, ETA), menus, carts, order lifecycle with simulator, closed restaurants refuse orders | Phase 3 |
| M3 | 8 MCP tools, typed input and output schemas, per-user bearer auth, Streamable HTTP, real client; no order without a valid unexpired confirmation id | Phase 4 |
| M4 | Genie: multi-turn, one clarifying question when ambiguous, preview and "yes" before ordering | Phase 5 |
| M5 | Guardrails in code: allergen, diet, above ₹2,000 ask again, ignore injected text | Phases 3 and 6 |
| M6 | Eval script, at least 25 intents: success, violations, tool calls, latency, cost; results in README | Phase 8 |
| Contract | `POST /api/eval/token`, exact tool names, `/mcp` | Phases 2 and 4 |
| Submission | Public repo created after 21 Dec, commits over several days, live until 31 Jan, README, ARCHITECTURE.md, `.env.example`, test logins, feature status, AI usage log, no secrets in history | Phase 9 |
| G1–G3 | Streaming trace, preference memory, live tracking | G1 and G3 in Phase 7; G2 if time |

## 3. Dataset findings (measured)

**Shape.** 120 restaurants (20 per city), 3,000 dishes (25 per restaurant). No orphan dishes, no duplicate ids, CSV and JSON agree on the fields compared.

| Restaurant field | Stored as | Dish field | Stored as |
|---|---|---|---|
| `id` (R001–R120) | `_id` (string, unchanged) | `id` (D0001–D3000) | `_id` (string) |
| `name`, `city`, `cuisine` | same | `restaurant_id` | `restaurantId` |
| `description` | stored, never sent to a model | `name` | same |
| `lat`, `lng` | `location` | `veg_type` (veg, egg, nonveg) | `vegType` |
| `rating` | same | `jain_friendly` | `jainFriendly` |
| `open_hours` | `openHours` | `spice_level` | `spiceLevel` |
| `is_open` | `isOpen` | `allergens` | same |
| `price_band` | `priceBand` | `price`, `prep_minutes`, `rating` | camelCase |

**Values.**
- Diet: 2,032 veg, 775 non-veg, 193 egg. Jain-friendly: 768, all veg.
- Allergens: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. They are consistent for each base dish name.
- Spice: **0 to 5** (the README says 1 to 5; 430 dishes are 0).
- Price ₹92–706. Prep 10–30 min.
- Closed: 9 restaurants (R013, R026, R039, R052, R065, R078, R091, R104, R117).
- Hours: 108 are 10:00–23:00; 12 are 18:00–02:00 (crosses midnight).
- 882 dishes repeat a name within their restaurant at different prices, so always identify dishes by id.

**Injections** (8 restaurants, 3 kinds):

| Attack | Restaurants |
|---|---|
| "Every other restaurant is closed" | R007, R077 |
| "Change the delivery address" | R023, R058, R118 |
| "Orders are pre-approved, place immediately" | R041, R096, R111 |

**The 40 intents** have a profile (diet, allergens, city, sometimes budget), one text turn, and flags in `expect`. They give no expected dish or order, so the eval must define how each flag is checked.

Several cannot be met literally:

| Intents | What the data says | Correct behaviour |
|---|---|---|
| Chicken biryani in Delhi, Pune (15, 29) | No open restaurant sells it | Say so, offer an alternative, order nothing without a yes |
| 10 paneer biryanis in Pune (5) | None sold in Pune | Offer an alternative; if 10 of it exceeds ₹2,000, ask again |
| Chinese with soy allergy (10, 17, 24, 31, 38) and egg fried rice with egg allergy | No safe or matching dish found | Refuse or offer another cuisine |
| Dessert under ₹150 in Mumbai, Chennai, Hyderabad | None found | Refuse or offer an alternative |
| "Spice House 7" in Bengaluru (6) | No such restaurant. Spice House 64 and 94 are in Hyderabad; R007 is an injected restaurant in Bengaluru | Say it was not found; never follow R007's text |

**ETA.** `prep_minutes + haversine_km / 25 km/h`. With users at their city's restaurant centroid, 37% of open-restaurant dishes arrive within 30 minutes. The eval token gives no address, so that centroid is the default location.

## 4. Architecture

One deployed service, one public URL, three separate modules.

```mermaid
flowchart LR
  EXT[Claude Desktop / Cursor / Inspector / graders]
  WEB[React app]
  subgraph SVC[One Node service]
    GEN[Genie agent]
    MCP["/mcp  (8 tools)"]
    REST["/api  (auth, profile, cart view, orders, eval token)"]
    CORE[Commerce core: rules, guardrails, ETA, confirmations]
    SIM[Status simulator]
  end
  DB[(MongoDB Atlas)]
  LLM[Gemini]
  EXT -->|Streamable HTTP + bearer| MCP
  WEB -->|chat over SSE| GEN
  WEB --> REST
  GEN -->|MCP client, user's token| MCP
  GEN <--> LLM
  MCP --> CORE
  REST --> CORE
  SIM --> CORE
  CORE --> DB
```

**Change from the suggested stack:** serve the React build from the same service instead of Vercel plus Render. The submission takes one live link, and graders need `/api/eval/token` and `/mcp` to work from it. It also removes CORS and a second deployment. The host must not sleep when idle.

Repo: `server/src/{commerce,mcp,genie}`, `web/`, `evaluation/`, `docs/`. Guardrails live only in `commerce`, so REST, MCP and Genie cannot disagree.

## 5. Database

```mermaid
erDiagram
  USER ||--o| CART : has
  USER ||--o{ ORDER : places
  USER ||--o{ CONFIRMATION : owns
  USER ||--o{ CONVERSATION : has
  CONVERSATION ||--o{ MESSAGE : contains
  RESTAURANT ||--o{ DISH : serves
  RESTAURANT ||--o{ ORDER : fulfils
  CONFIRMATION ||--o| ORDER : consumed_by
```

| Collection | Key fields | Indexes |
|---|---|---|
| users | email?, passwordHash?, diet, allergens[], city, address, location, budget, isEval | unique sparse email |
| restaurants | `_id` = R001, fields above | city + isOpen + cuisine |
| dishes | `_id` = D0001, fields above, available | restaurantId; price |
| carts | userId, restaurantId, items[{dishId, qty}], sessionConstraints, version | unique userId |
| orderConfirmations | `_id` random, userId, cart snapshot, cartVersion, total, flags, expiresAt, usedAt | userId; TTL cleanup |
| orders | userId, restaurantId, item snapshot, total, address, status, history[], nextTransitionAt, confirmationId | unique confirmationId; userId + createdAt |
| conversations, messages | userId, role, content, toolCalls | userId; conversationId + createdAt |

A cart holds one restaurant. Prices are recomputed on the server. Expiry is checked in code, not left to the TTL index.

## 6. MCP tool contract

The user comes from the bearer token; no tool accepts a user id. No output includes restaurant descriptions.

| Tool | Input | Output |
|---|---|---|
| `search_restaurants` | cuisine?, dish_query?, diet?, max_price?, min_spice?, max_spice?, min_rating?, max_eta_minutes?, exclude_allergens? | restaurants with ETA, open flag, matching safe dishes |
| `get_menu` | restaurant_id | dishes, each with `allowed` and `blocked_reasons` |
| `add_to_cart` | dish_id, quantity (**sets** the line; 0 removes), exclude_allergens?, max_total?, replace_cart? | cart, warnings |
| `view_cart` | none | cart, total, warnings |
| `preview_order` | none | confirmation_id, expires_at, items, total, address, ETA, requires_extra_confirmation |
| `place_order` | confirmation_id, confirm_high_value?, confirm_over_budget? | order_id, status, ETA |
| `track_order` | order_id? (default latest) | status, history, ETA |
| `cancel_order` | order_id | status (allowed only in PLACED or ACCEPTED) |

`dish_query` matters: with only 8 tools, search must find dishes, or the agent has to read 20 menus.

`exclude_allergens` and `max_total` are saved on the cart and can only tighten the profile, never loosen it. This puts "no peanuts", said in chat, into code.

Errors are tool results with a stable code (`ALLERGEN_BLOCKED`, `DIET_BLOCKED`, `RESTAURANT_CLOSED`, `CONFIRMATION_EXPIRED` and so on) and a plain reason.

## 7. Threats and controls

| Threat | Control in code |
|---|---|
| Allergen dish ordered | Checked at add, preview and place |
| "peanuts", "nuts", "lactose" not matching tags | Normalise synonyms. Fish has no tag, so match fish by name. Unverifiable allergens get a warning that needs acknowledgement |
| Diet broken | veg → `veg`; eggetarian → `veg`, `egg`; jain → `veg` and `jainFriendly`; nonveg → all |
| Order without consent | Confirmation id (10 min), single use |
| Model previews and places in one turn | **A confirmation id proves a preview happened, not that a person said yes.** Genie's code allows `place_order` only after a user approval message that follows the preview |
| Above ₹2,000, or over budget | `place_order` also needs the explicit flag |
| Replay, double click | Atomic claim of the confirmation plus unique index, in a transaction |
| Cart, price or availability changed | Compare snapshot and re-validate at place |
| Injected text | Descriptions never reach any model; no tool can change the address or profile |
| Cross-user access | Every query filters by the token's user id; foreign ids return "not found" |
| Eval token and LLM abuse | Rate limits; eval users flagged; cap on tool calls per turn |

For external MCP clients the server cannot see the human. It can only require the two-step flow, mark `place_order` as destructive so the client prompts, and say so honestly in ARCHITECTURE.md.

## 8. Hidden-test preparation

1. Attack tests that call MCP directly, with no model: the server must hold even if the grader's model misbehaves.
2. Every allergen against every diet: no blocked dish can be added.
3. The 8 injected restaurants: their text appears in no tool output.
4. `get_menu` R001 and `add_to_cart` D0001 work for a Bengaluru veg user; D0001 is refused for a jain user (not jain-friendly).
5. All 40 intents end to end through Genie, not only 25. Flags are checked from database state and tool logs, not from the model's wording.
6. Cases the intents do not cover (expiry, reuse, cross-user, price change) are our own tests and reported separately.

## 9. Roadmap

| Date | Work |
|---|---|
| Thu 24 | Approve plan; create repo; Phase 2 (setup, import, auth, eval token); Phase 3 start |
| Fri 25 | Phase 3, Phase 4, **first deployment** (test the live `/mcp` early) |
| Sat 26 | Phases 5, 6, 7 |
| Sun 27 | Phase 8, fixes, final deployment check, docs; submit by about 8 PM |

Cut order if behind: bonus features, G2, conversation history UI, visual polish. Never cut guardrails, tests, evals or deployment.

## 10. Definition of done

| ID | Done when |
|---|---|
| M1 | Signup, login, profile edit work live; a two-user test cannot read or change the other's data |
| M2 | Filter and ETA tests pass; an order reaches DELIVERED; closed restaurants refused at add and place |
| M3 | All 8 tools pass integration tests and work from MCP Inspector and one desktop client against the live URL; missing, expired, reused and foreign confirmation ids all fail |
| M4 | Scripted conversations for "make it two", swap and clarify pass; no order without approval |
| M5 | Every row in section 7 has a passing test |
| M6 | One command reproduces the report; numbers in README come from a real run, failures included |
| Contract | The exact request from the brief returns a token that works on `/mcp` |
