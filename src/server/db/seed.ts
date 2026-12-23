import fs from "fs";
import path from "path";
import { config } from "../config";
import { CITY_COORDS } from "../../shared/constants";
import type { Dish, Restaurant } from "../../shared/types";
import { hashPassword } from "../auth";
import { getDb } from "./database";

export function seedDatabase(options?: { force?: boolean }): {
  restaurants: number;
  dishes: number;
  seeded: boolean;
} {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) as c FROM restaurants").get() as { c: number };
  if (countRow.c > 0 && !options?.force) {
    const dishRow = db.prepare("SELECT COUNT(*) as c FROM dishes").get() as { c: number };
    ensureDemoUsers(db);
    return { restaurants: countRow.c, dishes: dishRow.c, seeded: false };
  }

  const restaurantsPath = path.join(config.dataDir, "restaurants.json");
  const dishesPath = path.join(config.dataDir, "dishes.json");

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(
      `Dataset files not found in ${config.dataDir}. Expected restaurants.json and dishes.json.`
    );
  }

  const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, "utf8")) as Restaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishesPath, "utf8")) as Dish[];

  db.exec("BEGIN TRANSACTION;");
  try {
    const upsertRestaurant = db.prepare(`
      INSERT OR REPLACE INTO restaurants
        (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of restaurants) {
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    const upsertDish = db.prepare(`
      INSERT OR REPLACE INTO dishes
        (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }
    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  ensureDemoUsers(db);
  return { restaurants: restaurants.length, dishes: dishes.length, seeded: true };
}

function ensureDemoUsers(db: ReturnType<typeof getDb>): void {
  const demoUsers = [
    {
      id: "user_demo_veg",
      email: "demo@twiggy.app",
      password: "twiggy-demo-password",
      name: "Aarav (Veg · No Peanut)",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
    },
    {
      id: "user_demo_jain",
      email: "jain@twiggy.app",
      password: "twiggy-demo-password",
      name: "Diya (Jain · No Gluten)",
      city: "Mumbai",
      diet: "jain",
      allergens: ["gluten"],
      budget: 600,
    },
    {
      id: "user_demo_nonveg",
      email: "nonveg@twiggy.app",
      password: "twiggy-demo-password",
      name: "Kabir (Non-Veg · No Shellfish)",
      city: "Chennai",
      diet: "nonveg",
      allergens: ["shellfish"],
      budget: 800,
    },
  ];

  const insert = db.prepare(`
    INSERT OR IGNORE INTO users
      (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  const now = new Date().toISOString();
  for (const u of demoUsers) {
    const coords = CITY_COORDS[u.city] ?? CITY_COORDS.Bengaluru;
    insert.run(
      u.id,
      u.email,
      hashPassword(u.password),
      u.name,
      u.city,
      coords.defaultAddress,
      coords.lat,
      coords.lng,
      u.diet,
      JSON.stringify(u.allergens),
      u.budget,
      now
    );
  }
}

// Allow running directly: npm run seed (guard against esbuild bundling where require.main === module)
if (require.main === module && process.argv[1]?.toLowerCase().includes("seed")) {
  const result = seedDatabase({ force: true });
  console.log(
    `[seed] Seeded ${result.restaurants} restaurants and ${result.dishes} dishes into ${config.dbPath}`
  );
}
