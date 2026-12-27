const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

let client;
let transport;
let connecting;

async function getMcpClient() {
  if (client) return client;
  if (connecting) return connecting;

  connecting = (async () => {
    const newTransport = new StdioClientTransport({
      command: process.execPath,
      args: ["src/mcp/server.js"]
    });

    const newClient = new Client({
      name: "twiggy-genie-ai",
      version: "1.0.0"
    });

    try {
      await newClient.connect(newTransport);
      transport = newTransport;
      client = newClient;
      console.log("Twiggy Genie AI connected to MCP!");
      return client;
    } catch (error) {
      await newTransport.close().catch(() => {});
      throw error;
    } finally {
      connecting = null;
    }
  })();

  return connecting;
}

async function searchDishes(filters = {}) {
  const mcp = await getMcpClient();

  return mcp.callTool({
    name: "search_dishes",
    arguments: filters
  });
}

async function searchRestaurants(filters = {}) {
  const mcp = await getMcpClient();
  return mcp.callTool({ name: "search_restaurants", arguments: filters });
}

async function getMenu(filters = {}) {
  const mcp = await getMcpClient();
  return mcp.callTool({ name: "get_menu", arguments: filters });
}

async function closeMcpClient() {
  if (client) {
    await client.close();
    client = null;
    transport = null;
  }
}

module.exports = {
  searchDishes,
  searchRestaurants,
  getMenu,
  closeMcpClient
};