const fs = require("fs");
const path = require("path");
const { searchDishes } = require("./mcpClient");

const dataPath = path.join(__dirname, "../../data");

function loadData(file) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(dataPath, file), "utf8")
    );
  } catch (error) {
    console.error(`Could not load ${file}:`, error.message);
    return [];
  }
}

const restaurants = loadData("restaurants.json");
const dishes = loadData("dishes.json");
// Calculate distance between two GPS locations
function calculateDistance(lat1, lon1, lat2, lon2) {
  const toRadians = degrees => degrees * Math.PI / 180;

  const R = 6371;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
    Math.cos(toRadians(lat2)) *
    Math.sin(dLon / 2) ** 2;

  return  2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  
}

async function generateAIResponse(message, location, profile= {}) {
  if (!message || !message.trim()) {
    throw new Error("Message is required");
  }

  const query = message.toLowerCase().trim();
 // Combined food filters using MCP
  const allergenNames = [
    "gluten",
    "tree_nut",
    "peanut",
    "soy",
    "dairy",
    "egg",
    "shellfish"
  ];

  const hasAvoidanceRequest = /\b(without|no|avoid)\b/i.test(query);

  const avoidedAllergens = hasAvoidanceRequest
    ? allergenNames.filter(name => {
        const normalizedName = name.replace(/_/g, " ");
        return new RegExp(
          "\\b" + normalizedName + "(?:s)?\\b",
          "i"
        ).test(query);
      })
    : [];

  const isNonVeg =
    /\b(nonveg|non-veg|non vegetarian|non-vegetarian)\b/i.test(query);

  const isEgg =
    /\begg\b/i.test(query) && !hasAvoidanceRequest;

  const isVeg =
    !isNonVeg &&
    !isEgg &&
    /\b(veg|vegetarian)\b/i.test(query);

  const dietaryType = isNonVeg
    ? "nonveg"
    : isEgg
      ? "egg"
      : isVeg
        ? "veg"
        : undefined;

  let filters = {};

// Apply diet preferences
if (profile?.diet === "veg") {
  filters.veg_type = "veg";
}else if (profile?.diet === "nonveg") {
  filters.veg_type = "nonveg";
} else if (profile?.diet === "eggetarian") {
  filters.veg_type = "egg";
} else if (profile?.diet === "jain") {
  filters.jain_friendly = true;
} else if (dietaryType) {
  filters.veg_type = dietaryType;
}

  const budgetMatch = query.match(
    /(?:under|below|within|less than)\s*₹?\s*(\d+)\b(?!\s*(?:minutes|min|mins)\b)/
  );

  if (budgetMatch) {
    filters.max_price = Number(budgetMatch[1]);
  }

  const timeMatch = query.match(
    /(?:under|below|within|in)\s*(\d+)\s*(?:minutes|min|mins)\b/
  );

  if (timeMatch) {
    filters.max_prep_minutes = Number(timeMatch[1]);
  }

  if (/\b(low spice|mild|less spicy)\b/i.test(query)) {
    filters.max_spice_level = 1;
  } else if (/\b(medium spice|moderate spice)\b/i.test(query)) {
    filters.max_spice_level = 3;
  } else if (/\b(high spice|very spicy|extra spicy)\b/i.test(query)) {
    filters.max_spice_level = 5;
  }

  if (/\bjain\b/i.test(query)) {
    filters.jain_friendly = true;
  }

  // Combine message-based and profile-based allergen exclusions
const profileAllergens = Array.isArray(profile?.allergens)
  ? profile.allergens
  : [];

const combinedAllergens = [
  ...new Set([...avoidedAllergens, ...profileAllergens])
];

if (combinedAllergens.length > 0) {
  filters.exclude_allergens = combinedAllergens;
}

  const ratingMatch = query.match(
  /(?:rating\s*(?:above|over|of|at least)?|above|over|at least|minimum(?: rating)?|min(?:imum)? rating(?: of)?)\s*(\d(?:\.\d)?)\s*(?:stars?)?/i
);

if (ratingMatch) {
  filters.min_rating = Number(ratingMatch[1]);
} else if (
  /\b(highly rated|highest rated|top[- ]rated|top rated|best[- ]rated|best rated)\b/i.test(query)
) {
  filters.min_rating = 4.0;
}
// Dish sorting options
const wantsPriceAscending =
  /\b(cheapest|lowest price|price low to high|ascending order|lowest to highest|sort by price ascending|price ascending)\b/i.test(query);

const wantsPriceDescending =
  /\b(most expensive|highest price|price high to low|descending order|highest to lowest|sort by price descending|price descending)\b/i.test(query);

if (wantsPriceAscending) {
  filters.sort_by = "price_asc";
} else if (wantsPriceDescending) {
  filters.sort_by = "price_desc";
} else if (/\b(lowest rated|worst rated|rating low to high)\b/i.test(query)) {
  filters.sort_by = "rating_asc";
} else if (/\b(highest rated|top rated|best rated|rating high to low)\b/i.test(query)) {
  filters.sort_by = "rating_desc";
} else if (/\b(fastest|quickest|least preparation time|shortest prep time)\b/i.test(query)) {
  filters.sort_by = "prep_asc";
} else if (/\b(slowest|longest preparation time|longest prep time)\b/i.test(query)) {
  filters.sort_by = "prep_desc";
}


 if (Object.keys(filters).length > 0 && !/\brestaurants?\b/i.test(query)) {
    try {
      console.log("ACTIVE DISH FILTERS:", JSON.stringify(filters));
      const pageMatch = query.match(/\bpage\s*(\d+)\b/i);
const page = pageMatch ? Math.max(1, Number(pageMatch[1])) : 1;

const response = await searchDishes({
  ...filters,
  limit: 15,
  offset: (page - 1) * 15
});

      const pageData = JSON.parse(
  response.content.find(item => item.type === "text").text
);

const results = pageData.results;

      if (!results.length) {
        return "No dishes found matching all your selected preferences.";
      }
console.log("PAGINATION DATA:", {
  page,
  totalResults: pageData.totalResults,
  offset: pageData.offset,
  resultsCount: results.length
});
      const totalPages = Math.ceil(pageData.totalResults / 15);

return `Here are dishes matching your preferences (Page ${page} of ${totalPages}):\n` +
  results.map(d =>
    `${d.name} - ₹${d.price} - Spice: ${d.spice_level}/5 - Prep: ${d.prep_minutes} min - Rating: ${d.rating}`
  ).join("\n") +
  `\n\nShowing ${pageData.offset + 1}-${pageData.offset + results.length} of ${pageData.totalResults} dishes.` +
  (page < totalPages ? `\nType "Show veg dishes page ${page + 1}" for the next page.` : "\nYou have reached the last page.");

    } catch (error) {
      console.error("MCP combined food search failed:", error.message);
      return "Sorry, I couldn't search dishes right now.";
    }
  }


  if (/^(hi|hello|hey)\b/.test(query)) {
    return "Hello! Welcome to Twiggy Genie. I can help you discover restaurants, explore dishes, and find food according to your preferences. What would you like to eat?";
  }
if (/^(something nice|anything good|surprise me|i am hungry|im hungry|what should i eat|suggest something)$/i.test(query)) {
    return "I'd love to help! 😊 What are you in the mood for: a quick snack, a full meal, or something sweet? You can also tell me your budget or preferred cuisine.";
  }
  if (/^(make it two|make it 2|two of those|add two)$/i.test(query)) {
    return "Sure — which dish would you like two of? Tell me the dish name and restaurant, and I'll help you add it to your order.";
  }
  // Advanced restaurant search
  const city = restaurants
    .map(r => r.city)
    .find(c => query.includes(c.toLowerCase()));

  const cuisines = [...new Set(
    restaurants.map(r => r.cuisine)
  )];

  const cuisine = cuisines.find(c =>
    query.includes(c.toLowerCase())
  );

  const normalizedQuery = query.toLowerCase().trim();

const restaurantName = restaurants.find(r =>
  normalizedQuery.includes(r.name.toLowerCase()) ||
  r.name.toLowerCase().includes(normalizedQuery.replace(/^(find|search|show)\s+/, ""))
);

  const restaurantRating = query.match(
    /(?:rating\s*(?:above|over|at least|of)?|above|over|at least)\s*(\d(?:\.\d)?)/
  );

  const minRestaurantRating = restaurantRating
    ? Number(restaurantRating[1])
    : /\b(best rated|top rated|highest rated|highly rated)\b/i.test(query)
      ? 4
      : 0;

// Restaurant Details and Menu View
  const wantsRestaurantDetails =
    /\b(menu|details?|information|about)\b/i.test(query);

  if (restaurantName && wantsRestaurantDetails) {
    const restaurantMenu = dishes.filter(
      d => d.restaurant_id === restaurantName.id
    );

    let reply =
      `Restaurant Details:\n` +
      `Name: ${restaurantName.name}\n` +
      `City: ${restaurantName.city}\n` +
      `Cuisine: ${restaurantName.cuisine}\n` +
      `Description: ${restaurantName.description}\n` +
      `Rating: ${restaurantName.rating}\n` +
      `Opening Hours: ${restaurantName.open_hours}\n` +
      `Currently Open: ${restaurantName.is_open ? "Yes" : "No"}\n\n` +
      `Restaurant Menu:\n`;

    if (!restaurantMenu.length) {
      reply += "No menu items available.";
    } else {
      reply += restaurantMenu.map(d =>
        `${d.name} - ₹${d.price} - ${d.veg_type} - Rating: ${d.rating}`
      ).join("\n");
    }

    return reply;
  }
      const wantsRestaurants =
    /\brestaurants?\b/i.test(query);
    const wantsRecommendations =
  /\b(recommend|recommendations?|suggest|suggestions?)\b/i.test(query);
    const wantsNearbyRestaurants =
  /\b(nearby|near me|nearest|closest)\b/i.test(query);

if (
  wantsNearbyRestaurants &&
  (
    !location ||
    !Number.isFinite(Number(location.latitude)) ||
    !Number.isFinite(Number(location.longitude))
  )
) {
  return "Please allow location access so I can find nearby restaurants.";
}
if (wantsNearbyRestaurants) {
  const userLat = Number(location.latitude);
  const userLng = Number(location.longitude);

  const nearbyRestaurants = restaurants
    .filter(r =>
      Number.isFinite(Number(r.lat)) &&
      Number.isFinite(Number(r.lng))
    )
    .map(r => ({
      ...r,
      distance: calculateDistance(
        userLat,
        userLng,
        Number(r.lat),
        Number(r.lng)
      )
    }))
    .filter(r => r.distance <= 15)
    .sort((a, b) => a.distance - b.distance);

  if (!nearbyRestaurants.length) {
    return "No restaurants found within 15 km of your location.";
  }

  return "Here are restaurants near you:\n" +
    nearbyRestaurants.slice(0, 10).map(r =>
      `${r.name} - ${r.city} - ${r.cuisine} - Rating: ${r.rating} - Distance: ${r.distance.toFixed(2)} km`
    ).join("\n");
}
 if (wantsRestaurants || restaurantName || wantsRecommendations) {

  const requestedDiet =
  profile?.diet === "eggetarian"
    ? "egg"
    : profile?.diet || dietaryType;

  let results = restaurants.filter(r => {

    const restaurantDishes = dishes.filter(
      d => d.restaurant_id === r.id
    );

    const matchesDiet =
      !requestedDiet ||
      (
        requestedDiet === "veg" &&
        restaurantDishes.some(d => d.veg_type === "veg")
      ) ||
      (
        requestedDiet === "nonveg" &&
        restaurantDishes.some(d => d.veg_type === "nonveg")
      ) ||
      (
        requestedDiet === "egg" &&
        restaurantDishes.some(d => d.veg_type === "egg")
      ) ||
      (
        requestedDiet === "jain" &&
        restaurantDishes.some(d => d.jain_friendly === true)
      );

    return (
      (!city || r.city.toLowerCase() === city.toLowerCase()) &&
      (!cuisine || r.cuisine.toLowerCase() === cuisine.toLowerCase()) &&
      Number(r.rating) >= minRestaurantRating &&
      (!restaurantName || r.id === restaurantName.id) &&
      matchesDiet
    );
  });

  // Sort recommendations by highest rating
  if (
    wantsRecommendations ||
    /\b(top rated|best rated|highest rated)\b/i.test(query)
  ) {
    results.sort((a, b) => Number(b.rating) - Number(a.rating));
  }

  if (!results.length) {
    return "No restaurants found matching your preferences.";
  }

  const displayLimit = wantsRecommendations ? 5 : 10;

  return (
    wantsRecommendations
      ? "Here are my top 5 restaurant recommendations:\n"
      : "Here are your matching restaurants:\n"
  ) +
    results.slice(0, displayLimit).map(r => {

      const reasons = [];

      if (city) reasons.push(`Matches your city: ${r.city}`);
      if (cuisine) reasons.push(`Matches your cuisine: ${r.cuisine}`);
      if (requestedDiet) reasons.push(`Matches your ${requestedDiet} preference`);

      reasons.push("Recommended based on rating");

      return (
        `${r.name} - ${r.city} - ${r.cuisine}` +
        ` - Rating: ${r.rating}/5` +
        ` - Price Category: ${r.price_band ?? "Not available"}` +
        `\nReason: ${reasons.join(", ")}`
      );

    }).join("\n\n");
}
  if (
    query.includes("menu") ||
    query.includes("dish") ||
    query.includes("food") ||
    query.includes("eat")
  ) {
    const results = dishes.filter(d =>
      query.split(/\s+/).some(word =>
        word.length > 2 &&
        String(d.name).toLowerCase().includes(word)
      )
    );

    const selected = (results.length ? results : dishes).slice(0, 10);

    if (!selected.length) return "No dishes available.";

    return "Here are some dishes for you:\n" +
      selected.map(d =>
        `${d.name} - ₹${d.price} - Rating: ${d.rating}`
      ).join("\n");
  }

  

  const matchingDishes = dishes.filter(d =>
  query.includes(String(d.name).toLowerCase())
);

if (matchingDishes.length) {
  try {
    const mcpResult = await searchDishes({
      query: message.trim()
    });

    const mcpDishes = JSON.parse(
      mcpResult.content?.[0]?.text || "[]"
    );

    if (mcpDishes.length) {
      return mcpDishes.map(d =>
        `${d.name} - ₹${d.price} - Rating: ${d.rating}`
      ).join("\n");
    }
  } catch (error) {
    console.error("MCP dish search failed:", error.message);
  }

  return matchingDishes.map(d =>
    `${d.name} - ₹${d.price} - Rating: ${d.rating}`
  ).join("\n");
}

  return "Welcome to Twiggy Genie! I can help you find restaurants, vegetarian food, dishes, cuisines and food options in different cities. Try asking me: Show restaurants in Pune or Find dishes.";
}

module.exports = { generateAIResponse };


