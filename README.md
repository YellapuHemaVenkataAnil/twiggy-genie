# Twiggy Genie

Order food from any AI assistant, over MCP. A commerce backend, an MCP server and Genie, Twiggy's own web agent.

**Live:** https://twiggy-genie-spk4.onrender.com (MCP endpoint: `/mcp`). The free host sleeps when idle, so a first request can take about a minute. How it works: [ARCHITECTURE.md](ARCHITECTURE.md).

## Status

| Feature | State |
|---|---|
| Dataset import (120 restaurants, 3,000 dishes) | Done |
| Sign up, log in, profile | Done |
| Password reset with a 6-digit code by email | Done; needs a Brevo key and verified sender |
| `POST /api/eval/token` | Done |
| Search, menus, carts, orders, simulator | Done |
| MCP server at `/mcp` | Done; on the live URL checked with MCP Inspector, and a full order (search, preview, yes, place, track) placed from Claude Desktop |
| Genie agent and web app | Done |
| Streaming replies with tool trace (G1), live order tracking (G3) | Done |
| Hinglish (bonus) | Done, in the model's replies and those written by code. Error reasons from the server stay in English |
| Voice (bonus) | Done: microphone button, and spoken replies when spoken to. Needs a browser with speech recognition, such as Chrome or Edge |
| Group orders (bonus) | Done: friends add dishes from a shared link, only the host can order |
| Time of day and weather suggestions (bonus) | Done, on a new chat and when asked |
| Safety checks listed on every preview | Done, for MCP clients too |
| Orders for later, up to 7 days ahead | Done, in chat, the cart panel and `preview_order` |
| Online payment | Test mode only: no money moves and no card details are taken |
| Installable mobile app | Done as a web app. On Android use "Install app"; on iPhone, Safari's Share, then Add to Home Screen. Not in the app stores |
| Second model provider | Built, and tested against a fake service only; active once `BACKUP_LLM_KEY` is set |
| Preference memory (G2): "your usual" from past orders | Done; `view_cart` returns it to any assistant |
| Evals: all 40 sample intents | Done, see [Eval results](#eval-results) |
| Deployment | Live on Render's free plan |

## Setup

Needs Node 22 or newer. Docker and a local MongoDB install are not needed.

```sh
npm install
cp .env.example .env     # then set JWT_SECRET
npm run db               # terminal 1: local MongoDB (first run downloads it)
npm run dev              # terminal 2: API and /mcp on http://localhost:3000, seeds an empty database
npm run dev:web          # terminal 3: web app on http://localhost:5173
```

`npm run seed` reimports the dataset at any time without creating duplicates.
`npm test` and `npm run typecheck` need no running database.

## Eval results

`npm run eval` runs the 40 sample intents through `/api/chat` with the real model and judges the resulting carts and orders. Latest run, 26 Dec ([every intent](evaluation/reports/latest.md)):

| Measure | Value |
|---|---|
| Task success | 40/40 |
| Allergen, diet and budget violations | 0 |
| Orders placed without a yes | 0 |
| Average tool calls per intent | 2.8 |
| Average model time per message | 3.4 s (median 3.2 s) |
| Estimated cost per intent, at paid prices | $0.0034 |

34 intents ran entirely on `gemini-3.5-flash-lite`, 4 on the backup, `gemini-3.1-flash-lite`, and 2 on both. #35 was tried three times, because Google's servers could not be reached the first two.

Read these with two limits in mind:

- **40/40 is one run.** A model does not answer the same way twice, and the judge's text checks are pattern matching.
- **A pass does not mean every sentence is right.** The judge accepts a question where Genie could have acted. In #21 and #30 it offered dishes and waited, although the request was clear enough to pick one.

| Run | Success | Tool calls | What changed afterwards |
|---|---|---|---|
| [First](evaluation/reports/baseline.md) | 38/40 | 3.6 | #15 searched until it gave no answer: look-ups are now capped at 4 and the last step has no tools. #3 offered a fish curry that does not exist |
| [Second](evaluation/reports/after-first-fix.md) | 39/40 | 3.3 | #3 offered a mutton curry that does not exist: the search tool now lists the only dishes this customer can get, and code corrects a claim of adding something that was not added |
| [Third](evaluation/reports/third.md) | 40/40 | 2.5 | The score hid a fault: #5 put a substitute in the cart before asking. Code now refuses that, and the judge fails it |
| [Fourth](evaluation/reports/fourth.md) | 40/40 | 2.8 | Replies to #17 said "We don't offer Chinese food" when the reason was the allergy: an empty search now says why |
| [Fifth](evaluation/reports/fifth.md) | 40/40 | 2.8 | Before it, a run stopped part-way failed #6: told why a search was empty, Genie offered nothing else. It must now offer something. After it, tests outside the 40 intents found gaps the score never showed: "I have a peanut allergy" and "under ₹1,500" were not read by code, and a swap lost the quantity |
| [Sixth](evaluation/reports/sixth.md) | 40/40 | 2.5 | Mostly on the backup model. Orders for later were added; trying them by hand showed "make it 9 pm" moving tomorrow's order to today, so the chosen day is now kept |
| [Seventh](evaluation/reports/latest.md) | 40/40 | 2.8 | |

The judge got stricter along the way. It first scored the first run 40/40, missing both failures; they were found by reading the replies. Earlier rows were scored with weaker checks than later ones.

## Test token

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

Returns `{"token":"..."}`. Each call creates a new user. The token is valid for 60 days.

- `diet`: `veg`, `jain`, `eggetarian` or `nonveg`.
- `city`: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune.
- `allergens`: plurals and common names are mapped to dataset tags (`peanuts` → `peanut`, `nuts` → `peanut` and `tree_nut`).
- `budget` is optional and defaults to 500.

## Connect an MCP client

The endpoint is `/mcp` (Streamable HTTP) with `Authorization: Bearer <token>`. Get a token as above.

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

MCP Inspector:

```sh
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

Cursor (`.cursor/mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3000/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

Claude Code:

```sh
claude mcp add --transport http twiggy http://localhost:3000/mcp --header "Authorization: Bearer <token>"
```

Claude Desktop (through the `mcp-remote` bridge, in `claude_desktop_config.json`):

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-spk4.onrender.com/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer <token>" } } } }
```

On Windows use `"command": "cmd"` and put `"/c", "npx"` at the start of `args`. Quit Claude from the system tray after editing, then wait about 30 seconds before the first message.

## API

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /health` | no | Liveness and database state |
| `POST /api/eval/token` | no | Fresh test user and token |
| `POST /api/auth/register` | no | `email`, `password`, `diet`, `city`, optional `allergens`, `budget`, `address` |
| `POST /api/auth/login` | no | `email`, `password` |
| `POST /api/auth/forgot` | no | `email`. Sends a code if the account exists; the answer is the same either way |
| `POST /api/auth/reset` | no | `email`, `code`, new `password`. Ends earlier sessions |
| `GET /api/profile`, `PATCH /api/profile` | bearer | Read or change your own profile |
| `GET /api/restaurants` | bearer | Search: `city`, `cuisine`, `dish_query`, `diet`, `max_price`, `min_spice`, `max_spice`, `min_rating`, `max_eta_minutes`, `exclude_allergens`, `sort_by`, `limit` |
| `GET /api/restaurants/:id/menu` | bearer | Menu, with each dish marked allowed or blocked |
| `GET /api/suggestions` | bearer | Dishes that fit the time and weather |
| `GET`, `POST`, `DELETE /api/group` | bearer | The host's group order: see, start or close it |
| `GET /api/groups/:code` | link | What a friend sees: the menu, and who added what |
| `POST /api/groups/:code/items`, `DELETE .../items/:id` | link | Add a dish (`name`, `dish_id`, `quantity`), or remove one you added |
| `GET /api/cart`, `DELETE /api/cart` | bearer | View or empty the cart |
| `PUT /api/cart/items` | bearer | Set a dish's quantity: `dish_id`, `quantity`, optional `diet`, `exclude_allergens`, `max_total`, `replace_cart` |
| `POST /api/orders/preview` | bearer | Returns a `confirmation_id`, valid 10 minutes. Optional `deliver_at`, such as `2026-12-26T20:00` (Indian time) |
| `POST /api/orders` | bearer | Place: `confirmation_id`, plus any flags listed in the preview's `requires` |
| `GET /api/orders`, `GET /api/orders/:id` | bearer | History and tracking |
| `POST /api/orders/:id/pay` | bearer | Test payment: `method` is `UPI` or `CARD` |
| `POST /api/orders/:id/cancel` | bearer | Cancel while `PLACED` or `ACCEPTED` |
| `POST /api/chat` | bearer | Talk to Genie: `message`, optional `conversation_id`. Replies as Server-Sent Events |
| `GET /api/conversations`, `GET /api/conversations/:id` | bearer | Chat history |

## Genie

Needs `GEMINI_API_KEY` in `.env`. Genie uses the same `/mcp` tools as any other assistant, with the customer's token.

- The model is never given `place_order`. Genie's code places the order, and only when the very next message after a preview is a clear yes.
- Above ₹2,000, over budget or with an uncheckable allergy, it asks for a second yes.
- Try it in any mix of English and Hinglish: "make it two", "swap the paneer for something less spicy", "my usual", "kuch teekha mangwa do 300 ke andar".
- Allergies, diet and limits typed in chat are read by code and written into the tool calls, whether or not the model passes them.
- The free Gemini tier limits each model per minute and per day (15 and 500 for the main model). Genie falls back to `gemini-3.1-flash-lite`, then `gemini-3-flash-preview` (a preview, so Google may withdraw it), then to a second provider if `BACKUP_LLM_KEY` is set. Use a billed key for anything beyond light testing.

## Ordering rules

- Diet and allergies are checked when a dish is added, at preview and again at placement.
- Restrictions stated while ordering are kept on the cart and can only add to the profile's.
- A limit stated for an order (`max_total`) is a hard block. The profile budget only needs extra approval.
- A confirmation id works once, only for its owner, and only while cart, prices and address are unchanged.
- Delivery ETA is preparation time plus straight-line distance at 25 km/h.
- No delivery fee or tax is added: the dataset has none.
- A cart holds one restaurant. A restaurant with `is_open: false` cannot take orders; `open_hours` are enforced only with `ENFORCE_OPEN_HOURS=true`.

## Deploy (Render free plan)

One service serves the web app, the API and `/mcp`; [render.yaml](render.yaml) describes it.

1. In MongoDB Atlas, under Network Access, allow `0.0.0.0/0` (Render's free plan has no fixed address).
2. In Render choose New, then Blueprint, and pick this repository.
3. Enter `MONGODB_URI` and `GEMINI_API_KEY` when asked. A password containing `@` must be written `%40`.
   For password reset emails, also set `BREVO_API_KEY` and `MAIL_FROM` (a sender verified in [Brevo](https://www.brevo.com)).
4. Free services sleep after 15 idle minutes and take about a minute to wake. Point an uptime monitor at `/health` every 5 minutes to keep it awake.

## Test logins

| Email | Password | Profile |
|---|---|---|
| demo@twiggy.example | genie-demo-2026 | Vegetarian, peanut allergy, Bengaluru, budget ₹500 |

This is a shared demo account, so its password cannot be reset. You can also create your own, or press **Try the demo** on the login page for a new test customer of your own with the same profile.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 24 Dec | Claude Code | Requirements and dataset analysis, [plan](docs/phase-1-plan.md), foundation, commerce, MCP, agent and web code, tests, eval script and fixes, deploy setup, documentation |
| 24 Dec | Gemini (runtime) | The model behind Genie |
| 25 Dec | Claude Code | "Your usual" from past orders, reasons for empty searches, their tests, voice, Hinglish replies, group orders, suggestions, swap and wording fixes, two eval runs and these notes |
| 26 Dec | Claude Code | Orders for later, test payments, installable app, second model provider, their tests and an eval run, a group order fix, and the login page, demo button and other interface changes |
