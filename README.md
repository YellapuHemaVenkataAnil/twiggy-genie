# Twiggy Genie

Order food from any AI assistant, over MCP. A commerce backend, an MCP server and Genie, Twiggy's own web agent.

## Status

| Feature | State |
|---|---|
| Dataset import (120 restaurants, 3,000 dishes) | Done |
| Sign up, log in, profile | Done (API) |
| `POST /api/eval/token` | Done |
| Search, menus, carts, orders, simulator | Not started |
| MCP server at `/mcp` | Not started |
| Genie agent and web app | Not started |
| Evals | Not started |
| Deployment | Not started |

## Setup

Needs Node 22 or newer. Docker and a local MongoDB install are not needed.

```sh
npm install
cp .env.example .env     # then set JWT_SECRET
npm run db               # terminal 1: local MongoDB (first run downloads it)
npm run dev              # terminal 2: API on http://localhost:3000, seeds an empty database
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

## API so far

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /health` | no | Liveness and database state |
| `POST /api/eval/token` | no | Fresh test user and token |
| `POST /api/auth/register` | no | `email`, `password`, `diet`, `city`, optional `allergens`, `budget`, `address` |
| `POST /api/auth/login` | no | `email`, `password` |
| `GET /api/profile`, `PATCH /api/profile` | bearer | Read or change your own profile |

## Test logins

To be added with the live deployment.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 24 Dec | Claude Code | Requirements and dataset analysis, [plan](docs/phase-1-plan.md), foundation code and tests |
