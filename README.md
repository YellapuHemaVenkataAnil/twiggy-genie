# Twiggy Genie

Order food from any AI assistant, over MCP. A commerce backend, an MCP server and Genie, Twiggy's own web agent.

## Status

| Feature | State |
|---|---|
| Dataset import (120 restaurants, 3,000 dishes) | Done |
| Sign up, log in, profile | Done |
| `POST /api/eval/token` | Done |
| Search, menus, carts, orders, simulator | Done |
| MCP server at `/mcp` | Done; checked with MCP Inspector, not yet with a desktop client or a deployed URL |
| Genie agent and web app | Done |
| Streaming replies with tool trace (G1), live order tracking (G3) | Done |
| Preference memory (G2), voice, group orders | Not built |
| Evals | Not started |
| Deployment | Configured for Render; not yet live |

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
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer <token>" } } } }
```

## API so far

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /health` | no | Liveness and database state |
| `POST /api/eval/token` | no | Fresh test user and token |
| `POST /api/auth/register` | no | `email`, `password`, `diet`, `city`, optional `allergens`, `budget`, `address` |
| `POST /api/auth/login` | no | `email`, `password` |
| `GET /api/profile`, `PATCH /api/profile` | bearer | Read or change your own profile |
| `GET /api/restaurants` | bearer | Search: `city`, `cuisine`, `dish_query`, `diet`, `max_price`, `min_spice`, `max_spice`, `min_rating`, `max_eta_minutes`, `exclude_allergens`, `sort_by`, `limit` |
| `GET /api/restaurants/:id/menu` | bearer | Menu, with each dish marked allowed or blocked |
| `GET /api/cart`, `DELETE /api/cart` | bearer | View or empty the cart |
| `PUT /api/cart/items` | bearer | Set a dish's quantity: `dish_id`, `quantity`, optional `diet`, `exclude_allergens`, `max_total`, `replace_cart` |
| `POST /api/orders/preview` | bearer | Returns a `confirmation_id`, valid 10 minutes |
| `POST /api/orders` | bearer | Place: `confirmation_id`, plus any flags listed in the preview's `requires` |
| `GET /api/orders`, `GET /api/orders/:id` | bearer | History and tracking |
| `POST /api/orders/:id/cancel` | bearer | Cancel while `PLACED` or `ACCEPTED` |
| `POST /api/chat` | bearer | Talk to Genie: `message`, optional `conversation_id`. Replies as Server-Sent Events |
| `GET /api/conversations`, `GET /api/conversations/:id` | bearer | Chat history |

## Genie

Needs `GEMINI_API_KEY` in `.env`. Genie uses the same `/mcp` tools as any other assistant, with the customer's token.

- The model is never given `place_order`. Genie's code places the order, and only when the very next message after a preview is a clear yes.
- Above ₹2,000, over budget or with an uncheckable allergy, it asks for a second yes.
- Allergies, diet and limits typed in chat are read by code and written into the tool calls, whether or not the model passes them.
- The free Gemini tier allows 15 requests a minute per model, which a few messages use up. Use a billed key for anything beyond light testing.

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
4. Free services sleep after 15 idle minutes and take about a minute to wake. Point an uptime monitor at `/health` every 5 minutes to keep it awake.

## Test logins

| Email | Password | Profile |
|---|---|---|
| demo@twiggy.example | genie-demo-2026 | Vegetarian, peanut allergy, Bengaluru, budget ₹500 |

This is a shared demo account. You can also create your own.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 24 Dec | Claude Code | Requirements and dataset analysis, [plan](docs/phase-1-plan.md), foundation, commerce, MCP and agent code, tests |
| 24 Dec | Gemini (runtime) | The model behind Genie |
