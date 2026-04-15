const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT_DIR = path.join(__dirname, "..");
const DB_PATH = path.join(ROOT_DIR, "database", "ibo.db");
const SCHEMA_PATH = path.join(ROOT_DIR, "database", "schema.sql");
const SEED_PATH = path.join(ROOT_DIR, "database", "seed.sql");

fs.rmSync(DB_PATH, { force: true });

const db = new DatabaseSync(DB_PATH);

try {
  db.exec(fs.readFileSync(SCHEMA_PATH, "utf8"));
  db.exec(fs.readFileSync(SEED_PATH, "utf8"));
  console.log(`Created fresh database at ${DB_PATH}`);
} finally {
  db.close();
}
