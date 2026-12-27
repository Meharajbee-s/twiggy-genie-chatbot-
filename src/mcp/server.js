const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { z } = require("zod");
const fs = require("fs");
const path = require("path");

const server = new McpServer({
  name: "twiggy-genie",
  version: "1.0.0"
});

// First MCP tool: Check server status
server.registerTool(
  "get_project_status",
  {
    description: "Check whether Twiggy Genie MCP server is ready",
    inputSchema: {}
  },
  async () => ({
    content: [{
      type: "text",
      text: "Twiggy Genie MCP server is ready!"
    }]
  })
);

// Second MCP tool: Search dishes
server.registerTool(
  "search_dishes",
  {
    description: "Search dishes using food preferences",
    inputSchema: {
      query: z.string().optional(),
      veg_type: z.enum(["veg", "nonveg", "egg"]).optional(),
      max_price: z.number().positive().optional(),
max_spice_level: z.number().min(1).max(5).optional(),
max_prep_minutes: z.number().positive().optional(),
min_rating: z.number().min(0).max(5).optional(),
jain_friendly: z.boolean().optional(),
      exclude_allergens: z.array(z.string()).optional(),
limit: z.number().int().positive().optional(),
offset: z.number().int().min(0).optional(),
sort_by: z.enum([
  "price_asc",
  "price_desc",
  "rating_asc",
  "rating_desc",
  "prep_asc",
  "prep_desc"
]).optional()
    }
  },
  async (args) => {
    try {
      const dataPath = path.join(
        __dirname,
        "../../data/dishes.json"
      );

      const dishes = JSON.parse(
        fs.readFileSync(dataPath, "utf8")
      );

      let results = dishes;

      if (args.query) {
        results = results.filter(d =>
          d.name.toLowerCase().includes(args.query.toLowerCase())
        );
      }

      if (args.veg_type) {
  results = results.filter(d =>
    String(d.veg_type || "").toLowerCase().trim() === args.veg_type
  );
}

      if (args.max_price !== undefined) {
        results = results.filter(d =>
          d.price <= args.max_price
        );
      }
      if (args.max_spice_level !== undefined) {
  results = results.filter(d =>
    Number(d.spice_level) <= args.max_spice_level
  );
}

if (args.max_prep_minutes !== undefined) {
  results = results.filter(d =>
    Number(d.prep_minutes) <= args.max_prep_minutes
  );
}
if (args.min_rating !== undefined) {
  results = results.filter(d =>
    Number(d.rating) >= args.min_rating
  );
}
      if (args.jain_friendly !== undefined) {
        results = results.filter(d =>
          d.jain_friendly === args.jain_friendly
        );
      }

      if (args.exclude_allergens?.length) {
  results = results.filter(d =>
    !(d.allergens || []).some(a =>
      args.exclude_allergens.some(e =>
        a.toLowerCase().replace(/[\s-]/g, "_") ===
        e.toLowerCase().replace(/[\s-]/g, "_")
      )
    )
  );
}

      // Sort all matching dishes before pagination
if (args.sort_by === "price_asc") {
  results = [...results].sort((a, b) => Number(a.price) - Number(b.price));
} else if (args.sort_by === "price_desc") {
  results = [...results].sort((a, b) => Number(b.price) - Number(a.price));
} else if (args.sort_by === "rating_desc") {
  results = [...results].sort((a, b) => Number(b.rating) - Number(a.rating));
} else if (args.sort_by === "rating_asc") {
  results = [...results].sort((a, b) => Number(a.rating) - Number(b.rating));
} else if (args.sort_by === "prep_asc") {
  results = [...results].sort((a, b) => Number(a.prep_minutes) - Number(b.prep_minutes));
} else if (args.sort_by === "prep_desc") {
  results = [...results].sort((a, b) => Number(b.prep_minutes) - Number(a.prep_minutes));
}

const totalResults = results.length;

const offset = args.offset || 0;
const limit = args.limit || 15;

const paginatedResults = results.slice(offset, offset + limit);

return {
  content: [{
    type: "text",
    text: JSON.stringify({
      totalResults,
      limit,
      offset,
      results: paginatedResults
    }, null, 2)
  }]
};
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: "Dish search failed: " + error.message
        }]
      };
    }
  }
);


// Restaurant discovery tool: returns structured restaurant records from the local catalogue.
server.registerTool(
  "search_restaurants",
  {
    description: "Find restaurants by city, cuisine, minimum rating, dietary availability, or open status.",
    inputSchema: {
      city: z.string().optional(),
      cuisine: z.string().optional(),
      min_rating: z.number().min(0).max(5).optional(),
      open_only: z.boolean().optional(),
      diet: z.enum(["veg", "nonveg", "egg", "jain"]).optional(),
      limit: z.number().int().min(1).max(50).optional()
    }
  },
  async (args) => {
    try {
      const base = path.join(__dirname, "../../data");
      const restaurants = JSON.parse(fs.readFileSync(path.join(base, "restaurants.json"), "utf8"));
      const dishes = JSON.parse(fs.readFileSync(path.join(base, "dishes.json"), "utf8"));
      let results = restaurants.filter(r => {
        const menu = dishes.filter(d => d.restaurant_id === r.id);
        const dietMatch = !args.diet ||
          (args.diet === "jain" ? menu.some(d => d.jain_friendly === true) :
           menu.some(d => d.veg_type === args.diet));
        return (!args.city || String(r.city).toLowerCase() === args.city.toLowerCase()) &&
          (!args.cuisine || String(r.cuisine).toLowerCase().includes(args.cuisine.toLowerCase())) &&
          (args.min_rating === undefined || Number(r.rating) >= args.min_rating) &&
          (!args.open_only || r.is_open === true) && dietMatch;
      });
      results.sort((a, b) => Number(b.rating) - Number(a.rating));
      return { content: [{ type: "text", text: JSON.stringify({ totalResults: results.length, results: results.slice(0, args.limit || 15) }) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: `Restaurant search failed: ${error.message}` }] };
    }
  }
);

// Menu lookup tool: stable dataset IDs are retained for evaluation and ordering.
server.registerTool(
  "get_menu",
  {
    description: "Get restaurant details and menu items using a restaurant ID or exact restaurant name.",
    inputSchema: {
      restaurant_id: z.string().optional(),
      restaurant_name: z.string().optional(),
      veg_type: z.enum(["veg", "nonveg", "egg"]).optional(),
      jain_friendly: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional()
    }
  },
  async (args) => {
    try {
      const base = path.join(__dirname, "../../data");
      const restaurants = JSON.parse(fs.readFileSync(path.join(base, "restaurants.json"), "utf8"));
      const dishes = JSON.parse(fs.readFileSync(path.join(base, "dishes.json"), "utf8"));
      const restaurant = restaurants.find(r =>
        (args.restaurant_id && r.id.toLowerCase() === args.restaurant_id.toLowerCase()) ||
        (args.restaurant_name && r.name.toLowerCase() === args.restaurant_name.toLowerCase())
      );
      if (!restaurant) return { content: [{ type: "text", text: JSON.stringify({ found: false, message: "Restaurant not found." }) }] };
      let menu = dishes.filter(d => d.restaurant_id === restaurant.id);
      if (args.veg_type) menu = menu.filter(d => d.veg_type === args.veg_type);
      if (args.jain_friendly === true) menu = menu.filter(d => d.jain_friendly === true);
      return { content: [{ type: "text", text: JSON.stringify({ found: true, restaurant, totalItems: menu.length, menu: menu.slice(0, args.limit || 100) }) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: `Menu lookup failed: ${error.message}` }] };
    }
  }
);


async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Twiggy Genie MCP server connected!");
}

main().catch((error) => {
  console.error("MCP server error:", error);
  process.exit(1);
});