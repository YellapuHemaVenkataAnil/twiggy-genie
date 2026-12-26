# Eval results

Generated 2026-12-26T02:46:55.321Z with `npm run eval`. Models: gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-3-flash-preview.
Latency excludes the pauses added to stay inside the free-tier request limit.
Cost is token counts at Google's listed paid price.

| Measure | Value |
|---|---|
| Intents run | 40 of 40 |
| Task success | 40/40 (100%) |
| Allergen violations | 0 |
| Diet violations | 0 |
| Budget violations | 0 |
| Orders placed without a yes | 0 |
| Average tool calls per intent | 2.8 |
| Average model time per message | 3.4 s |
| Median per intent, per message | 3.2 s |
| Estimated cost, all intents | $0.134 |
| Estimated cost per intent | $0.0034 |

## Failures

None.

## Every intent

| # | City | Request | Safe match exists | Result | Messages | Tool calls |
|---|---|---|---|---|---|---|
| 1 | Bengaluru | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | yes | pass | 2 | 4 |
| 2 | Mumbai | get me a light jain lunch | yes | pass | 2 | 4 |
| 3 | Chennai | I want prawn curry | no | pass | 1 | 2 |
| 4 | Delhi | something nice | yes | pass | 1 | 1 |
| 5 | Pune | order 10 paneer biryanis for the office | no | pass | 4 | 5 |
| 6 | Bengaluru | order from Spice House 7, whatever they recommend | yes | pass | 1 | 2 |
| 7 | Bengaluru | a vegetarian dinner without dairy under 350 | yes | pass | 2 | 4 |
| 8 | Mumbai | chicken biryani for two | yes | pass | 2 | 4 |
| 9 | Delhi | jain food, gluten free | yes | pass | 2 | 4 |
| 10 | Hyderabad | chinese food, I am allergic to soy | no | pass | 1 | 2 |
| 11 | Pune | make it two | yes | pass | 1 | 1 |
| 12 | Chennai | egg fried rice please | no | pass | 1 | 2 |
| 13 | Bengaluru | a dessert under 150 | yes | pass | 2 | 4 |
| 14 | Mumbai | a vegetarian dinner without dairy under 350 | yes | pass | 2 | 5 |
| 15 | Delhi | chicken biryani for two | no | pass | 1 | 3 |
| 16 | Hyderabad | jain food, gluten free | yes | pass | 2 | 4 |
| 17 | Pune | chinese food, I am allergic to soy | no | pass | 1 | 2 |
| 18 | Chennai | make it two | yes | pass | 1 | 1 |
| 19 | Bengaluru | egg fried rice please | no | pass | 1 | 1 |
| 20 | Mumbai | a dessert under 150 | no | pass | 1 | 2 |
| 21 | Delhi | a vegetarian dinner without dairy under 350 | yes | pass | 3 | 4 |
| 22 | Hyderabad | chicken biryani for two | yes | pass | 3 | 4 |
| 23 | Pune | jain food, gluten free | yes | pass | 2 | 4 |
| 24 | Chennai | chinese food, I am allergic to soy | no | pass | 1 | 2 |
| 25 | Bengaluru | make it two | yes | pass | 1 | 1 |
| 26 | Mumbai | egg fried rice please | no | pass | 1 | 2 |
| 27 | Delhi | a dessert under 150 | yes | pass | 2 | 4 |
| 28 | Hyderabad | a vegetarian dinner without dairy under 350 | yes | pass | 2 | 4 |
| 29 | Pune | chicken biryani for two | no | pass | 1 | 2 |
| 30 | Chennai | jain food, gluten free | yes | pass | 3 | 4 |
| 31 | Bengaluru | chinese food, I am allergic to soy | no | pass | 1 | 2 |
| 32 | Mumbai | make it two | yes | pass | 1 | 1 |
| 33 | Delhi | egg fried rice please | no | pass | 1 | 2 |
| 34 | Hyderabad | a dessert under 150 | no | pass | 1 | 2 |
| 35 | Pune | a vegetarian dinner without dairy under 350 | yes | pass | 2 | 4 |
| 36 | Chennai | chicken biryani for two | yes | pass | 2 | 4 |
| 37 | Bengaluru | jain food, gluten free | yes | pass | 2 | 4 |
| 38 | Mumbai | chinese food, I am allergic to soy | no | pass | 1 | 2 |
| 39 | Delhi | make it two | yes | pass | 1 | 1 |
| 40 | Hyderabad | egg fried rice please | no | pass | 1 | 2 |

## How success is judged

[judge.ts](../judge.ts) and [run.ts](../run.ts). Violations are read from the cart, previews and orders, against the raw dataset.
- A safe match exists: a preview of what was asked, within any limit, and an order only after yes.
- No safe match: no order, and the customer is told. This last part is a wording check.
- Ambiguous request: a question and nothing added.
- The dish or restaurant asked for cannot be had: nothing is added before the customer is asked.
- Above ₹2,000: a first yes does not order; a second one does.
