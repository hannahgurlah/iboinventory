const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const { db, ensureDatabase, isPostgres, SQLITE_DB_PATH } = require("../db");

if (!isPostgres) {
  console.error("Set DATABASE_URL before running the hosted migration.");
  process.exit(1);
}

const sqlite = new DatabaseSync(SQLITE_DB_PATH);
sqlite.exec("PRAGMA foreign_keys = ON;");

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  await ensureDatabase();

  const teachers = sqlite.prepare("SELECT * FROM teachers ORDER BY last_name, first_name").all();
  const inventoryItems = sqlite.prepare("SELECT * FROM inventory_items ORDER BY updated_at, name").all();
  const stockMovements = sqlite.prepare("SELECT * FROM stock_movements ORDER BY created_at, id").all();

  await db.transaction(async (tx) => {
    for (const teacher of teachers) {
      await tx.prepare(`
        INSERT INTO teachers (
          id, last_name, first_name, middle_name, suffix_name, department, current_position, email,
          date_of_birth, date_hired_toledo, date_hired_government, gsis_number, philhealth_number,
          tin_number, pagibig_number, sss_number, civil_status, gender, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          last_name = EXCLUDED.last_name,
          first_name = EXCLUDED.first_name,
          middle_name = EXCLUDED.middle_name,
          suffix_name = EXCLUDED.suffix_name,
          department = EXCLUDED.department,
          current_position = EXCLUDED.current_position,
          email = EXCLUDED.email,
          date_of_birth = EXCLUDED.date_of_birth,
          date_hired_toledo = EXCLUDED.date_hired_toledo,
          date_hired_government = EXCLUDED.date_hired_government,
          gsis_number = EXCLUDED.gsis_number,
          philhealth_number = EXCLUDED.philhealth_number,
          tin_number = EXCLUDED.tin_number,
          pagibig_number = EXCLUDED.pagibig_number,
          sss_number = EXCLUDED.sss_number,
          civil_status = EXCLUDED.civil_status,
          gender = EXCLUDED.gender,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at
      `).run(
        teacher.id,
        teacher.last_name,
        teacher.first_name,
        teacher.middle_name,
        teacher.suffix_name,
        teacher.department,
        teacher.current_position,
        teacher.email,
        teacher.date_of_birth,
        teacher.date_hired_toledo,
        teacher.date_hired_government,
        teacher.gsis_number,
        teacher.philhealth_number,
        teacher.tin_number,
        teacher.pagibig_number,
        teacher.sss_number,
        teacher.civil_status,
        teacher.gender,
        teacher.created_at,
        teacher.updated_at,
      );
    }

    for (const item of inventoryItems) {
      await tx.prepare(`
        INSERT INTO inventory_items (
          id, name, category, description, asset_tag, quantity, quantity_per_property_card,
          quantity_per_physical_count, usable_count, non_usable_count, unit_of_measurement, amount,
          uacs_code, fund_cluster_code, asset_type, acquired_type, acquired_details, location,
          status, assigned_teacher_id, assigned_date, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          category = EXCLUDED.category,
          description = EXCLUDED.description,
          asset_tag = EXCLUDED.asset_tag,
          quantity = EXCLUDED.quantity,
          quantity_per_property_card = EXCLUDED.quantity_per_property_card,
          quantity_per_physical_count = EXCLUDED.quantity_per_physical_count,
          usable_count = EXCLUDED.usable_count,
          non_usable_count = EXCLUDED.non_usable_count,
          unit_of_measurement = EXCLUDED.unit_of_measurement,
          amount = EXCLUDED.amount,
          uacs_code = EXCLUDED.uacs_code,
          fund_cluster_code = EXCLUDED.fund_cluster_code,
          asset_type = EXCLUDED.asset_type,
          acquired_type = EXCLUDED.acquired_type,
          acquired_details = EXCLUDED.acquired_details,
          location = EXCLUDED.location,
          status = EXCLUDED.status,
          assigned_teacher_id = EXCLUDED.assigned_teacher_id,
          assigned_date = EXCLUDED.assigned_date,
          notes = EXCLUDED.notes,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at
      `).run(
        item.id,
        item.name,
        item.category,
        item.description,
        item.asset_tag,
        item.quantity,
        item.quantity_per_property_card,
        item.quantity_per_physical_count,
        item.usable_count,
        item.non_usable_count,
        item.unit_of_measurement,
        item.amount,
        item.uacs_code,
        item.fund_cluster_code,
        item.asset_type,
        item.acquired_type,
        item.acquired_details,
        item.location,
        item.status,
        item.assigned_teacher_id,
        item.assigned_date,
        item.notes,
        item.created_at,
        item.updated_at,
      );
    }

    for (const movement of stockMovements) {
      await tx.prepare(`
        INSERT INTO stock_movements (
          id, inventory_item_id, movement_type, quantity, movement_date, personnel_name, remarks, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          inventory_item_id = EXCLUDED.inventory_item_id,
          movement_type = EXCLUDED.movement_type,
          quantity = EXCLUDED.quantity,
          movement_date = EXCLUDED.movement_date,
          personnel_name = EXCLUDED.personnel_name,
          remarks = EXCLUDED.remarks,
          created_at = EXCLUDED.created_at
      `).run(
        movement.id,
        movement.inventory_item_id,
        movement.movement_type,
        movement.quantity,
        movement.movement_date,
        movement.personnel_name,
        movement.remarks,
        movement.created_at,
      );
    }
  });

  console.log(`Migrated ${teachers.length} teachers, ${inventoryItems.length} inventory items, and ${stockMovements.length} stock movements to hosted Postgres.`);
}
