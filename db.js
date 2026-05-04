const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = __dirname;
const SQLITE_DB_PATH = path.join(ROOT_DIR, "database", "ibo.db");
const SQLITE_SCHEMA_PATH = path.join(ROOT_DIR, "database", "schema.sql");
const SQLITE_SEED_PATH = path.join(ROOT_DIR, "database", "seed.sql");
const POSTGRES_SCHEMA_PATH = path.join(ROOT_DIR, "database", "schema.postgres.sql");
const POSTGRES_SEED_PATH = path.join(ROOT_DIR, "database", "seed.postgres.sql");

const DATABASE_URL = process.env.DATABASE_URL || "";
const isPostgres = Boolean(DATABASE_URL);

let db;

if (isPostgres) {
  const { Pool } = require("pg");

  const isLocalConnection =
    DATABASE_URL.includes("localhost") ||
    DATABASE_URL.includes("127.0.0.1") ||
    DATABASE_URL.includes("host.docker.internal");

  const ssl =
    process.env.PGSSLMODE === "disable" || isLocalConnection
      ? false
      : { rejectUnauthorized: false };

  db = createPostgresAdapter(
    new Pool({
      connectionString: DATABASE_URL,
      ssl,
    }),
  );
} else {
  const { DatabaseSync } = require("node:sqlite");

  db = createSqliteAdapter(new DatabaseSync(SQLITE_DB_PATH));
  db.exec("PRAGMA foreign_keys = ON;");
}

async function ensureDatabase() {
  if (isPostgres) {
    const postgresSchemaSql = fs.readFileSync(POSTGRES_SCHEMA_PATH, "utf8");
    const viewMarker = "CREATE VIEW inventory_listing AS";
    const schemaWithoutView = postgresSchemaSql.includes(viewMarker)
      ? postgresSchemaSql.slice(0, postgresSchemaSql.indexOf(viewMarker))
      : postgresSchemaSql;

    await db.exec(schemaWithoutView);
    await ensurePostgresColumn("inventory_items", "reference_number", "TEXT DEFAULT ''");
    await ensurePostgresColumn("inventory_items", "ics_source_number", "TEXT DEFAULT ''");
    await ensurePostgresColumn("inventory_items", "ics_distribute_number", "TEXT DEFAULT ''");
    await db.exec("DROP VIEW IF EXISTS inventory_listing;");
    await db.exec(createInventoryListingViewSql());
    const teacherCount = Number((await db.prepare("SELECT COUNT(*) AS count FROM teachers").get())?.count || 0);

    if (teacherCount === 0) {
      await db.exec(fs.readFileSync(POSTGRES_SEED_PATH, "utf8"));
    }

    return;
  }

  await db.exec(fs.readFileSync(SQLITE_SCHEMA_PATH, "utf8"));
  await ensureInventoryQuantityDefaultsSqlite();
  await ensureColumn("inventory_items", "description", "TEXT NOT NULL DEFAULT ''");
  await ensureColumn("inventory_items", "quantity_per_property_card", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("inventory_items", "quantity_per_physical_count", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("inventory_items", "usable_count", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("inventory_items", "non_usable_count", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("inventory_items", "unit_of_measurement", "TEXT NOT NULL DEFAULT 'piece'");
  await ensureColumn("inventory_items", "acquired_type", "TEXT NOT NULL DEFAULT 'Not Applicable'");
  await ensureColumn("inventory_items", "acquired_details", "TEXT DEFAULT ''");
  await ensureColumn("inventory_items", "reference_number", "TEXT DEFAULT ''");
  await ensureColumn("inventory_items", "ics_source_number", "TEXT DEFAULT ''");
  await ensureColumn("inventory_items", "ics_distribute_number", "TEXT DEFAULT ''");
  const teacherCount = Number((await db.prepare("SELECT COUNT(*) AS count FROM teachers").get())?.count || 0);

  if (teacherCount === 0) {
    await db.exec(fs.readFileSync(SQLITE_SEED_PATH, "utf8"));
  }
}

async function ensureInventoryQuantityDefaultsSqlite() {
  const tableSql = (await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'inventory_items'").get())?.sql;

  if (!tableSql) {
    return;
  }

  const hasExpectedQuantityDefinition = tableSql.includes("quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0)");

  if (hasExpectedQuantityDefinition) {
    return;
  }

  await db.exec("PRAGMA foreign_keys = OFF;");

  await db.transaction(async (tx) => {
    await tx.exec("DROP VIEW IF EXISTS inventory_listing;");
    await tx.exec(`
      CREATE TABLE inventory_items_new (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        asset_tag TEXT NOT NULL UNIQUE,
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
        quantity_per_property_card INTEGER NOT NULL DEFAULT 0 CHECK (quantity_per_property_card >= 0),
        quantity_per_physical_count INTEGER NOT NULL DEFAULT 0 CHECK (quantity_per_physical_count >= 0),
        usable_count INTEGER NOT NULL DEFAULT 0 CHECK (usable_count >= 0),
        non_usable_count INTEGER NOT NULL DEFAULT 0 CHECK (non_usable_count >= 0),
        unit_of_measurement TEXT NOT NULL DEFAULT 'piece',
        amount REAL NOT NULL CHECK (amount >= 0),
        uacs_code TEXT NOT NULL,
        fund_cluster_code TEXT NOT NULL,
        asset_type TEXT NOT NULL CHECK (asset_type IN ('PPE', 'Semi-Expandable', 'Not Expandable')),
        acquired_type TEXT NOT NULL DEFAULT 'Not Applicable' CHECK (acquired_type IN ('Purchase', 'Donated', 'Not Applicable')),
        acquired_details TEXT DEFAULT '',
        reference_number TEXT DEFAULT '',
        ics_source_number TEXT DEFAULT '',
        ics_distribute_number TEXT DEFAULT '',
        location TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('Available', 'Assigned', 'Maintenance', 'Retired')),
        assigned_teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
        assigned_date TEXT,
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await tx.exec(`
      INSERT INTO inventory_items_new (
        id,
        name,
        category,
        description,
        asset_tag,
        quantity,
        quantity_per_property_card,
        quantity_per_physical_count,
        usable_count,
        non_usable_count,
        unit_of_measurement,
        amount,
        uacs_code,
        fund_cluster_code,
        asset_type,
        acquired_type,
        acquired_details,
        reference_number,
        ics_source_number,
        ics_distribute_number,
        location,
        status,
        assigned_teacher_id,
        assigned_date,
        notes,
        created_at,
        updated_at
      )
      SELECT
        id,
        name,
        category,
        description,
        asset_tag,
        quantity,
        quantity_per_property_card,
        quantity_per_physical_count,
        usable_count,
        non_usable_count,
        unit_of_measurement,
        amount,
        uacs_code,
        fund_cluster_code,
        asset_type,
        acquired_type,
        acquired_details,
        COALESCE(reference_number, ''),
        COALESCE(ics_source_number, ''),
        COALESCE(ics_distribute_number, ''),
        location,
        status,
        assigned_teacher_id,
        assigned_date,
        notes,
        created_at,
        updated_at
      FROM inventory_items;
    `);

    await tx.exec("DROP TABLE inventory_items;");
    await tx.exec("ALTER TABLE inventory_items_new RENAME TO inventory_items;");
    await tx.exec(createInventoryListingViewSql());
  });

  await db.exec("PRAGMA foreign_keys = ON;");
}

async function ensureColumn(tableName, columnName, definition) {
  const columns = await db.prepare(`PRAGMA table_info(${tableName})`).all();
  const hasColumn = columns.some((column) => column.name === columnName);

  if (!hasColumn) {
    await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

async function ensurePostgresColumn(tableName, columnName, definition) {
  const column = await db.prepare(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ? AND column_name = ?
  `).get(tableName, columnName);

  if (!column) {
    await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

function createInventoryListingViewSql() {
  return `
    CREATE VIEW inventory_listing AS
    SELECT
      i.id,
      i.name,
      i.category,
      i.description,
      i.asset_tag,
      i.quantity,
      i.quantity_per_property_card,
      i.quantity_per_physical_count,
      i.usable_count,
      i.non_usable_count,
      i.unit_of_measurement,
      i.amount,
      i.uacs_code,
      i.fund_cluster_code,
      i.asset_type,
      i.acquired_type,
      i.acquired_details,
      i.reference_number,
      i.ics_source_number,
      i.ics_distribute_number,
      i.location,
      i.status,
      i.assigned_date,
      i.notes,
      t.id AS teacher_id,
      t.last_name,
      t.first_name,
      t.middle_name,
      t.suffix_name,
      t.department AS teacher_department,
      t.current_position AS teacher_position,
      t.email AS teacher_email
    FROM inventory_items i
    LEFT JOIN teachers t ON t.id = i.assigned_teacher_id;
  `;
}

function createSqliteAdapter(database) {
  return {
    type: "sqlite",
    async exec(sql) {
      return database.exec(sql);
    },
    prepare(sql) {
      const statement = database.prepare(sql);
      return {
        async get(...params) {
          return statement.get(...params);
        },
        async all(...params) {
          return statement.all(...params);
        },
        async run(...params) {
          return statement.run(...params);
        },
      };
    },
    async transaction(callback) {
      database.exec("BEGIN");
      try {
        const result = await callback(this);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createPostgresAdapter(pool, client = null) {
  const queryable = client || pool;

  return {
    type: "postgres",
    async exec(sql) {
      return queryable.query(sql);
    },
    prepare(sql) {
      const text = convertPlaceholders(sql);
      return {
        async get(...params) {
          const result = await queryable.query(text, params);
          return result.rows[0];
        },
        async all(...params) {
          const result = await queryable.query(text, params);
          return result.rows;
        },
        async run(...params) {
          const result = await queryable.query(text, params);
          return { changes: result.rowCount, rowCount: result.rowCount };
        },
      };
    },
    async transaction(callback) {
      const connection = await pool.connect();
      const tx = createPostgresAdapter(pool, connection);

      try {
        await connection.query("BEGIN");
        const result = await callback(tx);
        await connection.query("COMMIT");
        return result;
      } catch (error) {
        await connection.query("ROLLBACK");
        throw error;
      } finally {
        connection.release();
      }
    },
  };
}

function convertPlaceholders(sql) {
  let parameterIndex = 0;
  return sql.replace(/\?/g, () => {
    parameterIndex += 1;
    return `$${parameterIndex}`;
  });
}

module.exports = {
  ROOT_DIR,
  SQLITE_DB_PATH,
  POSTGRES_SCHEMA_PATH,
  db,
  ensureDatabase,
  isPostgres,
};
