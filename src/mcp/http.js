const express = require("express");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = require("zod");
const auth = require("../api/auth");
const commerce = require("../services/commerce");

const router = express.Router();
const textResult = value => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });
function persistUser(user) {
  const users = auth.readUsers();
  const index = users.findIndex(item => item.id === user.id);
  if (index >= 0) { users[index] = user; auth.writeUsers(users); }
}
function makeServer(user) {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
  server.registerTool("search_restaurants", {
    description: "Search restaurants using city, cuisine, rating, diet-safe menu, price and ETA filters.",
    inputSchema: { city: z.string().optional(), cuisine: z.string().optional(), min_rating: z.number().min(0).max(5).optional(), veg_only: z.boolean().optional(), max_price: z.number().positive().optional(), max_eta_minutes: z.number().positive().optional(), open_only: z.boolean().optional() },
    outputSchema: { restaurants: z.array(z.object({ id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), rating: z.number(), estimated_eta_minutes: z.number() }).passthrough()) }
  }, async args => textResult({ restaurants: commerce.searchRestaurants(user, args) }));
  server.registerTool("get_menu", {
    description: "Get a restaurant's details and safe menu; unsafe menu items are separately identified.",
    inputSchema: { restaurant_id: z.string(), veg_type: z.enum(["veg", "nonveg", "egg"]).optional(), max_price: z.number().positive().optional() },
    outputSchema: { restaurant: z.object({}).passthrough(), safe: z.array(z.object({}).passthrough()), blocked: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string() })) }
  }, async args => textResult(commerce.getMenu(user, args.restaurant_id, args)));
  server.registerTool("add_to_cart", {
    description: "Add a dish to this user's cart after enforcing diet, allergen and restaurant-open guardrails.",
    inputSchema: { dish_id: z.string(), qty: z.number().int().min(1).max(50).default(1) },
    outputSchema: { items: z.array(z.object({ dish_id: z.string(), name: z.string(), price: z.number(), qty: z.number(), line_total: z.number() })), total: z.number() }
  }, async args => { const result = commerce.addToCart(user, args); persistUser(user); return textResult(result); });
  server.registerTool("view_cart", { description: "View the authenticated user's cart.", inputSchema: {}, outputSchema: { items: z.array(z.object({ dish_id: z.string(), name: z.string(), price: z.number(), qty: z.number(), line_total: z.number() })), total: z.number() } }, async () => textResult(commerce.cart(user)));
  server.registerTool("preview_order", { description: "Preview cart and create a five-minute confirmation ID. Does not place the order.", inputSchema: {}, outputSchema: { items: z.array(z.object({ dish_id: z.string(), name: z.string(), price: z.number(), qty: z.number(), line_total: z.number() })), total: z.number(), confirmation_id: z.string(), expires_at: z.string(), over_budget: z.boolean(), needs_high_value_confirmation: z.boolean() } }, async () => { const result = commerce.preview(user); persistUser(user); return textResult(result); });
  server.registerTool("place_order", {
    description: "Place only an unchanged cart with a valid unexpired preview confirmation ID. Orders above INR 2,000 require second confirmation.",
    inputSchema: { confirmation_id: z.string(), confirm_high_value: z.boolean().optional() },
    outputSchema: { order_id: z.string(), user_id: z.string(), items: z.array(z.object({}).passthrough()), restaurant_id: z.string(), restaurant_name: z.string(), total: z.number(), status: z.string(), created_at: z.string(), delivery_address: z.string() }
  }, async args => { const result = commerce.place(user, args); persistUser(user); return textResult(result); });
  server.registerTool("track_order", { description: "Track an order belonging to the authenticated user.", inputSchema: { order_id: z.string() }, outputSchema: z.object({ order_id: z.string(), user_id: z.string(), status: z.string() }).passthrough() }, async args => textResult(commerce.track(user, args.order_id)));
  server.registerTool("cancel_order", { description: "Cancel an eligible order belonging to the authenticated user.", inputSchema: { order_id: z.string() }, outputSchema: z.object({ order_id: z.string(), user_id: z.string(), status: z.string() }).passthrough() }, async args => textResult(commerce.cancel(user, args.order_id)));
  return server;
}

// Stateless Streamable HTTP: every request is authenticated with the user's bearer token.
router.all("/", async (req, res) => {
  const user = auth.authenticatedUser(req);
  if (!user) return res.status(401).json({ error: "A valid bearer token is required." });
  const server = makeServer(user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP HTTP error:", error);
    if (!res.headersSent) res.status(500).json({ error: "MCP request failed." });
  } finally {
    if (res.writableEnded) { await transport.close().catch(() => {}); await server.close().catch(() => {}); }
  }
});
module.exports = router;
