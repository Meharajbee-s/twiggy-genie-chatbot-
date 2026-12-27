const express = require("express");
const cors = require("cors");
const path =require("path");
require("dotenv").config();

const { generateAIResponse } = require("./src/services/ai");
const authRouter = require("./src/api/auth");
const commerceRouter = require("./src/api/commerce");
const mcpHttpRouter = require("./src/mcp/http");
const commerce = require("./src/services/commerce");
const auth = require("./src/api/auth");
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static("public"));
app.use("/mcp", mcpHttpRouter);
app.use("/api", commerceRouter);
app.use("/api/auth", authRouter);

// Welcome route
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname,"public","index.html"));
});

// Health check
app.get("/health", (req, res) => {
  res.json({
    status: "OK",
    message: "Twiggy Genie server is running"
  });
});

// Local conversational agent: ordering uses the same commerce functions exposed as MCP tools.
function persistChatUser(user) {
  const users = auth.readUsers(); const index = users.findIndex(item => item.id === user.id);
  if (index >= 0) { users[index] = user; auth.writeUsers(users); }
}
async function chatReply(req) {
  const message = String(req.body.message || "").trim();
  if (!message) throw new Error("Message is required");
  const user = auth.authenticatedUser(req);
  if (user && req.body.location && Number.isFinite(Number(req.body.location.latitude)) && Number.isFinite(Number(req.body.location.longitude))) {
    user.profile = user.profile || {};
    user.profile.coordinates = { latitude: Number(req.body.location.latitude), longitude: Number(req.body.location.longitude) };
    persistChatUser(user);
  }
  const q = message.toLowerCase();
  if (user && /^(yes|yes place it|confirm|confirm order|yes confirm high value)$/i.test(q)) {
    if (!user.pending?.id) return "There is no pending order preview. Ask me to preview your cart first.";
    if (user.pending.total > 2000 && !user.pending.highValueApproved) { user.pending.highValueApproved = true; persistChatUser(user); return "Your total is above ₹2,000. Please confirm once more by replying: YES CONFIRM HIGH VALUE."; }
    const order = commerce.place(user, { confirmation_id: user.pending.id, confirm_high_value: user.pending.total > 2000 });
    persistChatUser(user);
    return `🛠️ Tool: place_order\nYour order is confirmed! Order ID: ${order.order_id}. Total: ₹${order.total}. Status: ${order.status}.`;
  }
  if (user && /\b(preview|checkout|show my cart|view cart)\b/.test(q)) {
    const result = /\b(preview|checkout)\b/.test(q) ? commerce.preview(user) : commerce.cart(user);
    if (result.confirmation_id) persistChatUser(user);
    return `🛠️ Tool: ${result.confirmation_id ? "preview_order" : "view_cart"}\n${result.items.map(item => `${item.name} × ${item.qty} — ₹${item.line_total}`).join("\n") || "Your cart is empty."}\nTotal: ₹${result.total}${result.confirmation_id ? `\nConfirmation ID: ${result.confirmation_id}\nReply YES to place this order.${result.needs_high_value_confirmation ? " This order exceeds ₹2,000 and needs an additional confirmation." : ""}` : ""}`;
  }
  if (user && /\b(make it two|make it 2|change it to two|set quantity to 2)\b/.test(q)) {
    const result = commerce.setLastQuantity(user, 2); persistChatUser(user);
    return `🛠️ Tool: update_cart\nDone. Your recent dish quantity is now two. Cart total: ₹${result.total}.`;
  }
  if (user && /\b(swap|replace)\b/.test(q)) {
    const replacement = commerce.dishes.find(item => q.includes(item.name.toLowerCase()));
    const target = (user.cart || []).find(row => { const d = commerce.dishes.find(item => item.id === row.dish_id); return d && q.includes(d.name.toLowerCase()); });
    if (replacement && target) {
      const oldDish = commerce.dishes.find(item => item.id === target.dish_id);
      const restaurant = commerce.restaurants.find(item => item.id === replacement.restaurant_id);
      if (!oldDish || replacement.restaurant_id !== oldDish.restaurant_id) return "Please choose a replacement from the same restaurant so the cart can stay in one order.";
      if (!restaurant || !restaurant.is_open) return "That replacement dish is not currently orderable.";
      commerce.addToCart(user, { dish_id: replacement.id, qty: target.qty });
      user.cart = user.cart.filter(row => row.dish_id !== target.dish_id);
      persistChatUser(user);
      return `🛠️ Tool: update_cart\nReplaced the selected dish with ${replacement.name}. Ask me to preview your cart.`;
    }
    return "Which dish in your cart should I replace, and what dish would you like instead?";
  }
  if (user && /\b(add|order|get me|i want)\b/.test(q)) {
    const dish = commerce.dishes.find(item => q.includes(item.name.toLowerCase()));
    if (!dish) return "Which exact dish would you like? You can first ask me to show a restaurant menu.";
    const quantityMatch = q.match(/\b(\d+)\s*(?:x|of)?\s*/);
    const qty = quantityMatch ? Math.min(50, Number(quantityMatch[1])) : 1;
    const result = commerce.addToCart(user, { dish_id: dish.id, qty }); persistChatUser(user);
    return `🛠️ Tool: add_to_cart\nAdded ${dish.name} × ${qty}. Dish ID: ${dish.id}. Cart total: ₹${result.total}. Ask me to preview your cart before ordering.`;
  }
  if (/\b(something nice|anything good|surprise me|i am hungry|im hungry|what should i eat)\b/.test(q)) return "What kind of meal would you like: a snack, a full meal, or something sweet? You can also tell me your budget.";
  if (/\b(order|add to cart|checkout|place order)\b/.test(q) && !user) return "Please create an account or log in before I can manage your personal cart or place an order.";
  return null;
}
app.post("/api/chat", async (req, res) => {
  try {
    const agentReply = await chatReply(req);
    if (agentReply) return res.json({ success: true, reply: agentReply, tool_calls_visible: true });
    const { message, location, profile } = req.body;
    const reply = await generateAIResponse(message, location, profile || {});
    res.json({ success: true, reply });
  } catch (error) {
    console.error("AI Error:", error.message);
    res.status(400).json({ success: false, error: error.message });
  }
});
// Server-sent events endpoint for clients that want incremental chat output.
app.post("/api/chat/stream", async (req, res) => {
  try {
    const agentReply = await chatReply(req);
    const reply = agentReply || await generateAIResponse(req.body.message, req.body.location, req.body.profile || {});
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    for (let i = 0; i < reply.length; i += 48) res.write(`data: ${JSON.stringify({ chunk: reply.slice(i, i + 48) })}\n\n`);
    res.write("data: [DONE]\n\n"); res.end();
  } catch (error) { res.status(400).json({ error: error.message }); }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Twiggy Genie server running on port ${PORT}`);
});