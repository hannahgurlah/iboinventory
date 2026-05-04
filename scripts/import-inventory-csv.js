const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { db, ensureDatabase } = require("../db");

const csvPath = process.argv[2];

if (!csvPath) {
  console.error("Usage: node scripts/import-inventory-csv.js /absolute/path/to/inventory.csv");
  process.exit(1);
}

const resolvedCsvPath = path.resolve(csvPath);

const headerMap = {
  "Item Name": "name",
  Category: "category",
  Description: "description",
  "Property Number": "asset_tag",
  Quantity: "quantity",
  "Quantity per Property Card": "quantity_per_property_card",
  "Quantity per Physical Count": "quantity_per_physical_count",
  "No. of Usable": "usable_count",
  "No. of Non-usable": "non_usable_count",
  "Unit of Measurement": "unit_of_measurement",
  "Price per Item": "amount",
  "Total Amount": "total_amount",
  "UACS Code": "uacs_code",
  "Fund Cluster Code": "fund_cluster_code",
  "Type of Item": "asset_type",
  Acquired: "acquired_type",
  "Acquired Details": "acquired_details",
  "Reference Number": "reference_number",
  "ICS Number (Source)": "ics_source_number",
  "ICS Number (Distribute)": "ics_distribute_number",
  Status: "status",
  "Assigned Personnel": "assigned_personnel",
  "Date Assigned": "assigned_date",
  Location: "location",
  Notes: "notes",
};

const integerFields = new Set([
  "quantity",
  "quantity_per_property_card",
  "quantity_per_physical_count",
  "usable_count",
  "non_usable_count",
]);

const numericFields = new Set(["amount", "total_amount"]);
const nullableFields = new Set(["assigned_date", "assigned_personnel", "acquired_details"]);

const csvContent = fs.readFileSync(resolvedCsvPath, "utf8");
const rows = parseCsv(csvContent);

if (rows.length < 2) {
  console.error("CSV file does not contain any data rows.");
  process.exit(1);
}

const rawHeaders = rows[0];
const mappedHeaders = rawHeaders.map((header) => headerMap[header]);
const missingHeaders = rawHeaders.filter((header, index) => !mappedHeaders[index]);

if (missingHeaders.length > 0) {
  console.error(`Unsupported CSV headers: ${missingHeaders.join(", ")}`);
  process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  await ensureDatabase();

  const teacherRows = await db
    .prepare("SELECT id, last_name, first_name, middle_name, suffix_name FROM teachers")
    .all();

  const teacherIdByName = new Map();

  for (const teacher of teacherRows) {
    const fullName = [teacher.last_name, ", ", teacher.first_name, " ", teacher.middle_name, " ", teacher.suffix_name]
      .join("")
      .replace(/\s+/g, " ")
      .replace(/\s+,/g, ",")
      .trim();

    teacherIdByName.set(normalizeName(fullName), teacher.id);
  }

  let insertedCount = 0;
  let updatedCount = 0;
  const unmatchedPersonnel = new Set();

  await db.transaction(async (tx) => {
    const findExistingItem = tx.prepare("SELECT id FROM inventory_items WHERE asset_tag = ?");

    const insertItem = tx.prepare(`
      INSERT INTO inventory_items (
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
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `);

    const updateItem = tx.prepare(`
      UPDATE inventory_items
      SET
        name = ?,
        category = ?,
        description = ?,
        quantity = ?,
        quantity_per_property_card = ?,
        quantity_per_physical_count = ?,
        usable_count = ?,
        non_usable_count = ?,
        unit_of_measurement = ?,
        amount = ?,
        uacs_code = ?,
        fund_cluster_code = ?,
        asset_type = ?,
        acquired_type = ?,
        acquired_details = ?,
        reference_number = ?,
        ics_source_number = ?,
        ics_distribute_number = ?,
        location = ?,
        status = ?,
        assigned_teacher_id = ?,
        assigned_date = ?,
        notes = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);

    for (const rawRow of rows.slice(1)) {
      if (rawRow.every((value) => value.trim() === "")) {
        continue;
      }

      const item = {};

      for (let index = 0; index < mappedHeaders.length; index += 1) {
        const field = mappedHeaders[index];
        item[field] = normalizeValue(field, rawRow[index] ?? "");
      }

      if (!item.name || !item.category) {
        throw new Error(`Missing required inventory values in row: ${rawRow.join(" | ")}`);
      }

      item.asset_tag ||= buildFallbackAssetTag(item);

      item.quantity = Math.max(0, item.quantity || 0);
      item.quantity_per_property_card = Math.max(0, item.quantity_per_property_card ?? item.quantity);
      item.quantity_per_physical_count = Math.max(0, item.quantity_per_physical_count ?? item.quantity);
      item.usable_count = Math.max(0, item.usable_count ?? item.quantity);
      item.non_usable_count = Math.max(0, item.non_usable_count ?? 0);
      item.unit_of_measurement ||= "piece";
      item.amount = Math.max(0, item.amount || 0);
      item.uacs_code ||= "";
      item.fund_cluster_code ||= "";
      item.asset_type = normalizeAssetType(item.asset_type);
      item.acquired_type = normalizeAcquiredType(item.acquired_type);
      item.acquired_details = item.acquired_details || "";
      item.reference_number = item.reference_number || "";
      item.ics_source_number = item.ics_source_number || "";
      item.ics_distribute_number = item.ics_distribute_number || "";
      item.location ||= "Unassigned";
      item.status = normalizeStatus(item.status);
      item.notes = item.notes || "";

      const normalizedAssignedName = normalizeName(item.assigned_personnel || "");
      let assignedTeacherId = null;

      if (normalizedAssignedName) {
        assignedTeacherId = teacherIdByName.get(normalizedAssignedName) || null;

        if (!assignedTeacherId) {
          unmatchedPersonnel.add(item.assigned_personnel);
        }
      }

      if (!assignedTeacherId && item.status === "Assigned") {
        item.status = "Available";
        item.assigned_date = null;
      }

      const existing = await findExistingItem.get(item.asset_tag);

      if (existing) {
        await updateItem.run(
          item.name,
          item.category,
          item.description || "",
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
          item.reference_number,
          item.ics_source_number,
          item.ics_distribute_number,
          item.location,
          item.status,
          assignedTeacherId,
          item.assigned_date,
          item.notes,
          existing.id,
        );
        updatedCount += 1;
        continue;
      }

      await insertItem.run(
        randomUUID(),
        item.name,
        item.category,
        item.description || "",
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
        item.reference_number,
        item.ics_source_number,
        item.ics_distribute_number,
        item.location,
        item.status,
        assignedTeacherId,
        item.assigned_date,
        item.notes,
      );
      insertedCount += 1;
    }
  });

  console.log(`Inserted ${insertedCount} inventory record(s); updated ${updatedCount} existing record(s).`);
  if (unmatchedPersonnel.size > 0) {
    console.log(`Unmatched personnel (${unmatchedPersonnel.size}): ${[...unmatchedPersonnel].sort().join("; ")}`);
  }
}

function buildFallbackAssetTag(item) {
  const fingerprint = [
    item.name || "",
    item.category || "",
    item.description || "",
    item.location || "",
    item.notes || "",
  ].join("|");

  const hash = createHash("sha1").update(fingerprint).digest("hex").slice(0, 10).toUpperCase();
  return `AUTO-${hash}`;
}

function normalizeValue(field, value) {
  const trimmed = value.trim();

  if (nullableFields.has(field)) {
    return trimmed || null;
  }

  if (integerFields.has(field)) {
    return Number.parseInt(trimmed || "0", 10);
  }

  if (numericFields.has(field)) {
    return Number.parseFloat((trimmed || "0").replace(/,/g, ""));
  }

  return trimmed;
}

function normalizeAssetType(value) {
  const normalized = value.toLowerCase();

  if (normalized.includes("ppe")) {
    return "PPE";
  }

  if (normalized.includes("semi")) {
    return "Semi-Expandable";
  }

  return "Not Expandable";
}

function normalizeAcquiredType(value) {
  if (value === "Purchase" || value === "Donated") {
    return value;
  }

  return "Not Applicable";
}

function normalizeStatus(value) {
  if (value === "Assigned" || value === "Available" || value === "Retired") {
    return value;
  }

  if (value.toLowerCase().includes("repair") || value.toLowerCase().includes("not working")) {
    return "Maintenance";
  }

  return "Available";
}

function normalizeName(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function parseCsv(input) {
  const rows = [];
  let row = [];
  let value = "";
  let inQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const nextChar = input[index + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        value += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(value);
      value = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") {
        index += 1;
      }
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
      continue;
    }

    value += char;
  }

  if (value.length > 0 || row.length > 0) {
    row.push(value);
    rows.push(row);
  }

  return rows;
}
