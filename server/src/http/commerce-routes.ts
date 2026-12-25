import { Router, type RequestHandler } from "express";
import { currentUser } from "../auth/tokens.js";
import { clearCart, setCartItem, viewCart } from "../commerce/cart.js";
import { getMenu, searchRestaurants } from "../commerce/catalog.js";
import type { Rules } from "../commerce/delivery.js";
import { addToCartInput, placeOrderInput, searchInput } from "../commerce/inputs.js";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "../commerce/orders.js";
import { usualOrder } from "../commerce/usual.js";

export function commerceRoutes(auth: RequestHandler, rules: Rules): Router {
  const router = Router();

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
    res.json(await previewOrder(currentUser(req), rules));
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
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const latest = await trackOrder(user, id).catch(() => undefined);
      if (!latest) break;
      if (latest.status !== order.status && !res.destroyed) {
        order = latest;
        send();
      }
    }
    res.end();
  });

  router.post("/orders/:id/cancel", auth, async (req, res) => {
    res.json(await cancelOrder(currentUser(req), String(req.params.id)));
  });

  return router;
}
