import { Router, type RequestHandler } from "express";
import { currentUser } from "../auth/tokens.js";
import { clearCart, setCartItem, viewCart } from "../commerce/cart.js";
import { getMenu, searchRestaurants } from "../commerce/catalog.js";
import type { Rules } from "../commerce/delivery.js";
import { addToCartInput, placeOrderInput, previewInput, searchInput } from "../commerce/inputs.js";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "../commerce/orders.js";
import { addToGroup, closeGroup, groupItemInput, hostGroup, removeFromGroup, startGroup, viewGroup } from "../commerce/groups.js";
import type { WeatherSource } from "../commerce/moment.js";
import { suggestions } from "../commerce/suggest.js";
import { payInput, payOrder } from "../commerce/payments.js";
import { usualOrder } from "../commerce/usual.js";

export interface CommerceDeps {
  weather?: WeatherSource;
  /** Limits for the group link, which works without signing in. */
  limits: { read: RequestHandler; write: RequestHandler };
}

export function commerceRoutes(auth: RequestHandler, rules: Rules, { weather, limits }: CommerceDeps): Router {
  const router = Router();

  router.get("/suggestions", auth, async (req, res) => {
    res.json(await suggestions(currentUser(req), rules, weather));
  });

  // The host's side needs an account.
  router.get("/group", auth, async (req, res) => {
    res.json(await hostGroup(currentUser(req)));
  });
  router.post("/group", auth, async (req, res) => {
    res.status(201).json(await startGroup(currentUser(req)));
  });
  router.delete("/group", auth, async (req, res) => {
    await closeGroup(currentUser(req));
    res.status(204).end();
  });
  // The friends' side needs only the link.
  router.get("/groups/:code", limits.read, async (req, res) => {
    res.json(await viewGroup(String(req.params.code), rules));
  });
  router.post("/groups/:code/items", limits.write, async (req, res) => {
    res.status(201).json(await addToGroup(String(req.params.code), rules, groupItemInput.parse(req.body)));
  });
  router.delete("/groups/:code/items/:item", limits.write, async (req, res) => {
    await removeFromGroup(String(req.params.code), rules, String(req.params.item));
    res.status(204).end();
  });

  router.get("/restaurants", auth, async (req, res) => {
    // A query string gives "a,b" where JSON would give ["a","b"].
    const { exclude_allergens: excluded } = req.query;
    const query = searchInput.parse({
      ...req.query,
      ...(typeof excluded === "string" && { exclude_allergens: excluded.split(",") }),
    });
    res.json(await searchRestaurants(currentUser(req), rules, query));
  });
  router.get("/restaurants/:id/menu", auth, async (req, res) => {
    res.json(await getMenu(currentUser(req), rules, String(req.params.id)));
  });

  router.get("/cart", auth, async (req, res) => {
    const user = currentUser(req);
    res.json({ ...(await viewCart(user, rules)), usual: await usualOrder(user, rules) });
  });
  router.put("/cart/items", auth, async (req, res) => {
    res.json(await setCartItem(currentUser(req), rules, addToCartInput.parse(req.body)));
  });
  router.delete("/cart", auth, async (req, res) => {
    await clearCart(currentUser(req));
    res.status(204).end();
  });

  router.post("/orders/preview", auth, async (req, res) => {
    res.json(await previewOrder(currentUser(req), rules, previewInput.parse(req.body ?? {}).deliver_at));
  });
  router.post("/orders", auth, async (req, res) => {
    const input = placeOrderInput.parse(req.body);
    res.status(201).json(await placeOrder(currentUser(req), rules, input));
  });
  router.get("/orders", auth, async (req, res) => {
    res.json(await listOrders(currentUser(req)));
  });
  router.get("/orders/:id", auth, async (req, res) => {
    res.json(await trackOrder(currentUser(req), String(req.params.id)));
  });
  // Sends the order now and again at every status change, then closes.
  router.get("/orders/:id/events", auth, async (req, res) => {
    const user = currentUser(req);
    const id = String(req.params.id);
    let order = await trackOrder(user, id);
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    });
    const send = () => res.write(`data: ${JSON.stringify(order)}\n\n`);
    send();

    const finished = () => order.status === "DELIVERED" || order.status === "CANCELLED";
    while (!finished() && !res.destroyed) {
      // An order for later does nothing for hours, so it is not checked every two seconds.
      const waiting = order.status === "PLACED" && order.scheduled_for;
      const soon = !waiting || new Date(waiting).getTime() - Date.now() < 5 * 60_000;
      await new Promise((resolve) => setTimeout(resolve, soon ? 2000 : 20_000));
      const latest = await trackOrder(user, id).catch(() => undefined);
      if (!latest) break;
      if (latest.status !== order.status && !res.destroyed) {
        order = latest;
        send();
      }
    }
    res.end();
  });

  router.post("/orders/:id/pay", auth, async (req, res) => {
    res.json(await payOrder(currentUser(req), String(req.params.id), payInput.parse(req.body)));
  });
  router.post("/orders/:id/cancel", auth, async (req, res) => {
    res.json(await cancelOrder(currentUser(req), String(req.params.id)));
  });

  return router;
}
