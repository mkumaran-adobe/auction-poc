const fs = require("fs/promises");
const path = require("path");
const { Pool } = require("pg");

function createDbPool(databaseUrl) {
  return new Pool({ connectionString: databaseUrl });
}

async function runMigration(pool) {
  const sqlPath = path.join(__dirname, "../../migrations/001-init.sql");
  const migration = await fs.readFile(sqlPath, "utf8");
  await pool.query(migration);
}

async function seedCars(pool) {
  const existing = await pool.query("SELECT COUNT(*)::int AS count FROM cars");
  if (existing.rows[0].count > 0) {
    return;
  }

  const cars = [
    ["1", "2020 Brezza", 2020, "Petrol", "Automatic", "2nd Owner", 40000, "Pratham Motors, Bangalore", 200000, "https://images.unsplash.com/photo-1619767886558-efdc259cde1a?auto=format&fit=crop&w=1200&q=80"],
    ["2", "2019 Hyundai Venue", 2019, "Diesel", "Manual", "1st Owner", 32000, "JP Nagar, Bangalore", 350000, "https://images.unsplash.com/photo-1549921296-3a6b0b9695b8?auto=format&fit=crop&w=1200&q=80"],
    ["3", "2021 Tata Nexon", 2021, "Petrol", "Manual", "1st Owner", 18000, "Whitefield, Bangalore", 480000, "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1200&q=80"],
    ["4", "2018 Honda City", 2018, "Petrol", "Automatic", "2nd Owner", 56000, "Koramangala, Bangalore", 420000, "https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1200&q=80"],
    ["5", "2022 Kia Sonet", 2022, "Petrol", "Automatic", "1st Owner", 11000, "Indiranagar, Bangalore", 650000, "https://images.unsplash.com/photo-1520050206274-a1ae44613e6d?auto=format&fit=crop&w=1200&q=80"]
  ];

  for (const car of cars) {
    await pool.query(
      `INSERT INTO cars
        (id, title, year, fuel, transmission, owners, kms_driven, location, starting_price, image_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      car
    );
  }
}

module.exports = {
  createDbPool,
  runMigration,
  seedCars
};
