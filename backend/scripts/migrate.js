import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is missing. Copy backend/.env.example to backend/.env and set your database connection.");
}

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const migrationDirectory = join(currentDirectory, "..", "migrations");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  await pool.query([
    "CREATE TABLE IF NOT EXISTS schema_migrations (",
    "migration_name TEXT PRIMARY KEY,",
    "applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()",
    ")",
  ].join(" "));

  const files = (await readdir(migrationDirectory))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const applied = await pool.query("SELECT migration_name FROM schema_migrations");
  const appliedNames = new Set(applied.rows.map((row) => row.migration_name));

  for (const file of files) {
    if (appliedNames.has(file)) continue;
    const sql = await readFile(join(migrationDirectory, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (migration_name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log("Applied " + file);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  console.log("Database migrations are up to date.");
} finally {
  await pool.end();
}
