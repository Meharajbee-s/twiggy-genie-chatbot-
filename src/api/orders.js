const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const router = express.Router();
const dataDir = path.join(__dirname, "../../data");
const ordersFile = path.join(dataDir, "orders.json");
const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"));
const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"));

function readOrders() {
  try { return JSON.parse(fs.readFileSync(ordersFile, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}
function writeOrders(orders) {
  const temp = `${ordersFile}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(orders, null, 2), "utf8");
  fs.renameSync(temp, ordersFile);
}
function normalizeItem(item) {
  const dish = dishes.find(d => d.id === item.dishId || d.id === item.id || d.name.toLowerCase() === String(item.name || "").toLowerCase());
  if (!dish) throw new Error(`We couldn't verify "${item.name || "one item"}" in the menu. Please refresh your results.`);
  const quantity = Number(item.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw new Error("Each dish quantity must be between 1 and 50.");
  const restaurant = restaurants.find(r => r.id === dish.restaurant_id);
  if (!restaurant || restaurant.is_open === false) throw new Error(`${restaurant?.name || "This restaurant"} is currently closed and cannot accept orders.`);
  return { dishId: dish.id, restaurantId: restaurant.id, name: dish.name, price: Number(dish.price), quantity, lineTotal: Number((Number(dish.price) * quantity).toFixed(2)) };
}

router.post("/", (req, res) => {
  try {
    if (!Array.isArray(req.body.items) || req.body.items.length === 0) return res.status(400).json({ success: false, error: "Cart cannot be empty." });
    if (req.body.items.length > 30) return res.status(400).json({ success: false, error: "An order can contain at most 30 different dishes." });
    const items = req.body.items.map(normalizeItem);
    const restaurantIds = [...new Set(items.map(item => item.restaurantId))];
    if (restaurantIds.length > 1) return res.status(400).json({ success: false, error: "Please order from one restaurant at a time. Split your cart into separate orders." });
    const total = Number(items.reduce((sum, item) => sum + item.lineTotal, 0).toFixed(2));
    if (total > 2000 && req.body.confirmLargeOrder !== true) return res.status(409).json({ success: false, requiresConfirmation: true, error: `Your order total is ₹${total}. Please confirm this large order before placing it.` });
    const restaurant = restaurants.find(r => r.id === restaurantIds[0]);
    const order = {
      orderId: `TG-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
      items, restaurantId: restaurant.id, restaurantName: restaurant.name,
      customer: String(req.body.customer || "Guest").slice(0, 100),
      deliveryAddress: String(req.body.deliveryAddress || "").trim().slice(0, 500),
      total, status: "Confirmed", createdAt: new Date().toISOString()
    };
    const orders = readOrders();
    orders.unshift(order);
    writeOrders(orders);
    res.status(201).json({ success: true, message: "Order placed successfully.", order });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message || "Could not place order." });
  }
});

router.get("/", (req, res) => {
  try {
    const orders = readOrders();
    const id = String(req.query.orderId || "").trim();
    res.json({ success: true, orders: id ? orders.filter(order => order.orderId === id) : orders.slice(0, 100) });
  } catch (error) {
    res.status(500).json({ success: false, error: "Could not load order history." });
  }
});

router.get("/:orderId", (req, res) => {
  const order = readOrders().find(item => item.orderId === req.params.orderId);
  if (!order) return res.status(404).json({ success: false, error: "Order not found." });
  res.json({ success: true, order });
});

module.exports = router;
