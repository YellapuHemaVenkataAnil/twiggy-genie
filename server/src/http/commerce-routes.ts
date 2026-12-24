import { Router, type RequestHandler } from "express";
import { currentUser } from "../auth/tokens.js";
import { clearCart, setCartItem, viewCart } from "../commerce/cart.js";
import { getMenu, searchRestaurants } from "../commerce/catalog.js";
import type { Rules } from "../commerce/delivery.js";
import { addToCartInput, placeOrderInput, searchInput } from "../commerce/inputs.js";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "../commerce/orders.js";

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
    res.json(await viewCart(currentUser(req), rules));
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
  router.post("/orders/:id/cancel", auth, async (req, res) => {
    res.json(await cancelOrder(currentUser(req), String(req.params.id)));
  });

  return router;
}
