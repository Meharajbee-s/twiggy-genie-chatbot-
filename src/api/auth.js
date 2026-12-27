const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const router = express.Router();
const usersFile = path.join(__dirname, "../../data/users.json");
const sessionsFile = path.join(__dirname, "../../data/sessions.json");
function readSessions() { try { return JSON.parse(fs.readFileSync(sessionsFile, "utf8")); } catch (error) { if (error.code === "ENOENT") return []; throw error; } }
function writeSessions(rows) { const temp = sessionsFile + ".tmp"; fs.writeFileSync(temp, JSON.stringify(rows, null, 2)); fs.renameSync(temp, sessionsFile); }

function readUsers() {
  try { return JSON.parse(fs.readFileSync(usersFile, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}
function writeUsers(users) {
  fs.writeFileSync(usersFile, JSON.stringify(users, null, 2), "utf8");
}
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}
function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, profile: user.profile || { diet: "", allergens: [], address: "", city: "", budget: null } };
}
function getSession(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const sessions = readSessions();
  const session = sessions.find(item => item.token === token && item.expiresAt > Date.now());
  if (!session) return null;
  return { token, userId: session.userId };
}

router.post("/register", (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (name.length < 2) return res.status(400).json({ success: false, error: "Name must contain at least 2 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, error: "Enter a valid email address." });
    if (password.length < 8) return res.status(400).json({ success: false, error: "Password must be at least 8 characters." });
    const users = readUsers();
    if (users.some(user => user.email === email)) return res.status(409).json({ success: false, error: "An account with this email already exists. Please log in." });
    const salt = crypto.randomBytes(16).toString("hex");
    const user = { id: crypto.randomUUID(), name, email, salt, passwordHash: hashPassword(password, salt), profile: { diet: "", allergens: [] }, createdAt: new Date().toISOString() };
    users.push(user);
    writeUsers(users);
    const token = createSession(user.id);
    res.status(201).json({ success: true, token, user: publicUser(user) });
  } catch (error) {
    console.error("Registration error:", error.message);
    res.status(500).json({ success: false, error: "Could not create account." });
  }
});

router.post("/login", (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const user = readUsers().find(item => item.email === email);
    if (!user || hashPassword(password, user.salt) !== user.passwordHash) {
      return res.status(401).json({ success: false, error: "Incorrect email or password." });
    }
    const token = createSession(user.id);
    res.json({ success: true, token, user: publicUser(user) });
  } catch (error) {
    console.error("Login error:", error.message);
    res.status(500).json({ success: false, error: "Could not log in." });
  }
});

router.get("/me", (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ success: false, error: "Please log in." });
  const user = readUsers().find(item => item.id === session.userId);
  if (!user) return res.status(401).json({ success: false, error: "Account not found." });
  res.json({ success: true, user: publicUser(user) });
});

router.put("/profile", (req, res) => {
  try {
    const session = getSession(req);
    if (!session) return res.status(401).json({ success: false, error: "Please log in to save your profile." });
    const diet = String(req.body.diet || "");
    const allowedDiets = ["", "veg", "nonveg", "jain", "eggetarian"];
    const allowedAllergens = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
    const allergens = Array.isArray(req.body.allergens) ? [...new Set(req.body.allergens.map(value => String(value).toLowerCase().replace(/[\s-]/g, "_")))] : [];
    if (!allowedDiets.includes(diet) || allergens.some(item => !allowedAllergens.includes(item))) {
      return res.status(400).json({ success: false, error: "Invalid food preference." });
    }
    const users = readUsers();
    const user = users.find(item => item.id === session.userId);
    if (!user) return res.status(404).json({ success: false, error: "Account not found." });
    const address = String(req.body.address ?? user.profile?.address ?? "").trim().slice(0, 500);
    const city = String(req.body.city ?? user.profile?.city ?? "").trim().slice(0, 100);
    const budgetValue = req.body.budget ?? user.profile?.budget ?? null;
    const budget = budgetValue === "" || budgetValue == null ? null : Number(budgetValue);
    if (budget !== null && (!Number.isFinite(budget) || budget <= 0)) return res.status(400).json({ success: false, error: "Budget must be a positive amount." });
    user.profile = { diet, allergens, address, city, budget, ...(user.profile?.coordinates ? { coordinates: user.profile.coordinates } : {}) };
    writeUsers(users);
    res.json({ success: true, user: publicUser(user), message: "Profile saved." });
  } catch (error) {
    console.error("Profile update error:", error.message);
    res.status(500).json({ success: false, error: "Could not save profile." });
  }
});

router.post("/logout", (req, res) => {
  const session = getSession(req);
  if (session) writeSessions(readSessions().filter(item => item.token !== session.token));
  res.json({ success: true, message: "Logged out." });
});

function createSession(userId) { const token = crypto.randomBytes(32).toString("hex"); const rows = readSessions().filter(item => item.expiresAt > Date.now()); rows.push({ token, userId, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 }); writeSessions(rows); return token; }
function authenticatedUser(req) {
  const session = getSession(req);
  if (!session) return null;
  return readUsers().find(item => item.id === session.userId) || null;
}
module.exports = router;
module.exports.authenticatedUser = authenticatedUser;
module.exports.readUsers = readUsers;
module.exports.writeUsers = writeUsers;
module.exports.createSession = createSession;

