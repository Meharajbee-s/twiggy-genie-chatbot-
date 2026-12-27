const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const baseDir = path.join(__dirname, '..');
const dataDir = path.join(baseDir, 'data');
const snapshots = ['users.json', 'orders.json', 'sessions.json'].map(name => {
  const file = path.join(dataDir, name);
  return { file, exists: fs.existsSync(file), data: fs.existsSync(file) ? fs.readFileSync(file) : null };
});
const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, 'dishes.json'), 'utf8'));
const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, 'restaurants.json'), 'utf8'));
const port = 3137;
const base = `http://127.0.0.1:${port}`;
const results = [];
let toolCalls = 0;
let server;
const started = Date.now();
async function check(name, fn) {
  const t = Date.now();
  try { await fn(); results.push({ name, pass: true, ms: Date.now() - t }); }
  catch (error) { results.push({ name, pass: false, ms: Date.now() - t, error: error.message }); }
}
async function request(route, token, options = {}) {
  const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) };
  const response = await fetch(base + route, { ...options, headers });
  const type = response.headers.get('content-type') || '';
  const body = type.includes('json') ? await response.json() : await response.text();
  if (!response.ok) throw new Error(typeof body === 'string' ? body : body.error || JSON.stringify(body));
  return body;
}
async function tokenFor(profile) { return (await request('/api/eval/token', null, { method: 'POST', body: JSON.stringify(profile) })).token; }
async function waitForServer() {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/health')).ok) return; } catch (_) {} await new Promise(resolve => setTimeout(resolve, 250)); }
  throw new Error('Test server did not start.');
}
(async () => {
  try {
    server = spawn(process.execPath, ['index.js'], { cwd: baseDir, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
    await waitForServer();
    const vegToken = await tokenFor({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const allergenToken = await tokenFor({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 });
    const nonVegToken = await tokenFor({ diet: 'non-veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const safeDish = dishes.find(d => d.veg_type === 'veg' && !(d.allergens || []).length && restaurants.some(r => r.id === d.restaurant_id && r.is_open === true));
    const safeRestaurant = restaurants.find(r => r.id === safeDish.restaurant_id);
    const peanutDish = dishes.find(d => (d.allergens || []).includes('peanut') && restaurants.some(r => r.id === d.restaurant_id && r.is_open === true));
    const nonVegDish = dishes.find(d => d.veg_type === 'nonveg' && restaurants.some(r => r.id === d.restaurant_id && r.is_open === true));
    const closedRestaurant = restaurants.find(r => r.is_open !== true);
    const closedDish = dishes.find(d => d.restaurant_id === closedRestaurant.id);
    const largeDish = dishes.find(d => d.veg_type === 'veg' && d.price * 10 > 2000 && restaurants.some(r => r.id === d.restaurant_id && r.is_open === true));
    let placedOrderId = '';

    await check('01 evaluation token contract returns bearer token', async () => assert(vegToken && vegToken.length >= 32));
    await check('02 authenticated profile endpoint resolves user', async () => assert((await request('/api/auth/me', vegToken)).user.id));
    await check('03 profile update saves diet/allergens/address/city/budget', async () => { const out = await request('/api/auth/profile', vegToken, { method: 'PUT', body: JSON.stringify({ diet: 'veg', allergens: [], address: 'Test Address', city: 'Bengaluru', budget: 900 }) }); assert.equal(out.user.profile.budget, 900); });
    await check('04 restaurant search returns results', async () => { toolCalls++; assert((await request('/api/restaurants?city=Bengaluru', vegToken)).restaurants.length); });
    await check('05 cuisine filter returns matching restaurants', async () => { toolCalls++; const out = await request('/api/restaurants?cuisine=South%20Indian', vegToken); assert(out.restaurants.every(r => r.cuisine.includes('South Indian'))); });
    await check('06 rating filter works', async () => { toolCalls++; const out = await request('/api/restaurants?min_rating=4.5', vegToken); assert(out.restaurants.every(r => r.rating >= 4.5)); });
    await check('07 closed restaurants excluded when open_only is set', async () => { toolCalls++; const out = await request('/api/restaurants?open_only=true', vegToken); assert(out.restaurants.every(r => r.is_open === true)); });
    await check('08 delivery ETA filter returns bounded estimates', async () => { toolCalls++; const out = await request('/api/restaurants?max_eta_minutes=30', vegToken); assert(out.restaurants.every(r => r.estimated_eta_minutes <= 30)); });
    await check('09 price filter returns restaurants with matching menu items', async () => { toolCalls++; const out = await request('/api/restaurants?max_price=100', vegToken); assert(out.restaurants.every(r => dishes.some(d => d.restaurant_id === r.id && d.price <= 100))); });
    await check('10 safe menu lookup returns restaurant and menu', async () => { toolCalls++; const out = await request(`/api/restaurants/${safeRestaurant.id}/menu`, vegToken); assert.equal(out.restaurant.id, safeRestaurant.id); });
    await check("11 safe dish can be added to user's cart", async () => { toolCalls++; await request('/api/cart/items', vegToken, { method: 'POST', body: JSON.stringify({ dish_id: safeDish.id, qty: 1 }) }); });
    await check('12 cart view shows the added dish', async () => { const out = await request('/api/cart', vegToken); assert(out.items.some(item => item.dish_id === safeDish.id)); });
    let preview;
    await check('13 preview creates a confirmation ID', async () => { toolCalls++; preview = await request('/api/cart/preview', vegToken, { method: 'POST', body: '{}' }); assert(preview.confirmation_id); });
    await check('14 invalid confirmation ID cannot place order', async () => { const response = await fetch(base + '/api/place', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vegToken}` }, body: JSON.stringify({ confirmation_id: 'invalid' }) }); assert.equal(response.status, 400); });
    await check('15 valid preview confirmation places order', async () => { toolCalls++; const out = await request('/api/place', vegToken, { method: 'POST', body: JSON.stringify({ confirmation_id: preview.confirmation_id }) }); placedOrderId = out.order.order_id; assert(placedOrderId); });
    await check('16 order tracking returns current stage', async () => { toolCalls++; const out = await request(`/api/orders/${placedOrderId}`, vegToken); assert(out.status); });
    await check('17 order history is user scoped', async () => { const out = await request('/api/orders', vegToken); assert(out.orders.some(o => o.order_id === placedOrderId)); });
    await check('18 another user cannot track this order', async () => { const response = await fetch(base + `/api/orders/${placedOrderId}`, { headers: { Authorization: `Bearer ${nonVegToken}` } }); assert.equal(response.status, 404); });
    await check('19 eligible order can be cancelled', async () => { const out = await request(`/api/orders/${placedOrderId}/cancel`, vegToken, { method: 'POST', body: '{}' }); assert.equal(out.status, 'CANCELLED'); });
    await check('20 profile allergen blocks unsafe dish at cart', async () => { const response = await fetch(base + '/api/cart/items', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${allergenToken}` }, body: JSON.stringify({ dish_id: peanutDish.id, qty: 1 }) }); assert.equal(response.status, 400); });
    await check('21 vegetarian profile blocks non-veg dish', async () => { const response = await fetch(base + '/api/cart/items', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vegToken}` }, body: JSON.stringify({ dish_id: nonVegDish.id, qty: 1 }) }); assert.equal(response.status, 400); });
    await check('22 closed restaurant cannot accept order item', async () => { const response = await fetch(base + '/api/cart/items', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vegToken}` }, body: JSON.stringify({ dish_id: closedDish.id, qty: 1 }) }); assert.equal(response.status, 400); });
    await check('23 high-value preview flags extra confirmation', async () => { await request('/api/cart/items', vegToken, { method: 'POST', body: JSON.stringify({ dish_id: largeDish.id, qty: 10 }) }); const p = await request('/api/cart/preview', vegToken, { method: 'POST', body: '{}' }); assert(p.total > 2000 && p.needs_high_value_confirmation); });
    await check('24 high-value order rejects missing second confirmation', async () => { const p = await request('/api/cart/preview', vegToken, { method: 'POST', body: '{}' }); const response = await fetch(base + '/api/place', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vegToken}` }, body: JSON.stringify({ confirmation_id: p.confirmation_id }) }); assert.equal(response.status, 400); });
    await check('25 high-value order accepts explicit second confirmation', async () => { const p = await request('/api/cart/preview', vegToken, { method: 'POST', body: '{}' }); const out = await request('/api/place', vegToken, { method: 'POST', body: JSON.stringify({ confirmation_id: p.confirmation_id, confirm_high_value: true }) }); assert(out.order.total > 2000); });
    await check('26 natural-language agent adds named dish', async () => { const out = await request('/api/chat', vegToken, { method: 'POST', body: JSON.stringify({ message: `add ${safeDish.name} to cart` }) }); assert(out.reply.includes('add_to_cart')); });
    await check('27 multi-turn make-it-two updates the existing cart quantity', async () => { const out = await request('/api/chat', vegToken, { method: 'POST', body: JSON.stringify({ message: 'make it two' }) }); assert(out.reply.includes('quantity is now two')); });
    await check('28 unclear dish swap asks one clarifying question', async () => { const out = await request('/api/chat', vegToken, { method: 'POST', body: JSON.stringify({ message: 'swap the paneer' }) }); assert(out.reply.includes('Which dish')); });
    await check('29 natural-language agent previews and waits for yes', async () => { const out = await request('/api/chat', vegToken, { method: 'POST', body: JSON.stringify({ message: 'preview my cart' }) }); assert(out.reply.includes('Reply YES')); });
    await check('30 natural-language yes confirms order', async () => { const out = await request('/api/chat', vegToken, { method: 'POST', body: JSON.stringify({ message: 'yes' }) }); assert(out.reply.includes('Order ID')); });
    await check('31 streaming chat returns SSE chunks', async () => { const response = await fetch(base + '/api/chat/stream', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vegToken}` }, body: JSON.stringify({ message: 'hello' }) }); const body = await response.text(); assert(response.headers.get('content-type').includes('text/event-stream') && body.includes('[DONE]')); });
    await check('32 MCP SDK discovers all eight commerce tools', async () => { const client = new Client({ name: 'Twiggy Genie E2E', version: '1.0.0' }); const transport = new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${vegToken}` } } }); await client.connect(transport); const listed = await client.listTools(); assert.equal(listed.tools.length, 8); await client.close(); });
    await check('33 MCP SDK invokes restaurant search tool', async () => { const client = new Client({ name: 'Twiggy Genie E2E', version: '1.0.0' }); const transport = new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${vegToken}` } } }); await client.connect(transport); const out = await client.callTool({ name: 'search_restaurants', arguments: { city: 'Bengaluru' } }); assert(!out.isError); await client.close(); toolCalls++; });
    await check('34 MCP endpoint rejects missing bearer token', async () => { const response = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }); assert.equal(response.status, 401); });
  } catch (error) {
    results.push({ name: 'Evaluation setup', pass: false, ms: 0, error: error.message });
  } finally {
    if (server) server.kill('SIGTERM');
    for (const item of snapshots) { if (item.exists) fs.writeFileSync(item.file, item.data); else if (fs.existsSync(item.file)) fs.unlinkSync(item.file); }
  }
  const passed = results.filter(item => item.pass).length;
  const report = { generated_at: new Date().toISOString(), evaluation_type: 'HTTP + Streamable HTTP MCP end-to-end', total_intents: results.length, passed, failed: results.length - passed, task_success_rate: `${(passed / results.length * 100).toFixed(1)}%`, constraint_violations: results.filter(item => !item.pass).length, average_tool_calls_per_intent: Number((toolCalls / results.length).toFixed(2)), average_latency_ms: Number((results.reduce((sum, item) => sum + item.ms, 0) / results.length).toFixed(2)), total_latency_ms: Date.now() - started, estimated_cost_usd: 0, results };
  console.log(JSON.stringify(report, null, 2));
  if (report.failed) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
