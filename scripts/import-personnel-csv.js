const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { db, ensureDatabase } = require("../db");

const csvPath = process.argv[2];

if (!csvPath) {
  console.error("Usage: node scripts/import-personnel-csv.js /absolute/path/to/personnel.csv");
  process.exit(1);
}

const resolvedCsvPath = path.resolve(csvPath);

const headerMap = {
  "Last Name": "last_name",
  "First Name": "first_name",
  "Middle Name": "middle_name",
  "Suffix Name": "suffix_name",
  Department: "department",
  "Current Position": "current_position",
  Email: "email",
  "Date of Birth": "date_of_birth",
  "Date Hired in Toledo City Division": "date_hired_toledo",
  "Date Hired in Government": "date_hired_government",
  "GSIS Number": "gsis_number",
  "PhilHealth Number": "philhealth_number",
  "TIN Number": "tin_number",
  "Pag-IBIG Number": "pagibig_number",
  "SSS Number": "sss_number",
  "Civil Status": "civil_status",
  Gender: "gender",
};

const textFields = new Set([
  "middle_name",
  "suffix_name",
  "email",
  "gsis_number",
  "philhealth_number",
  "tin_number",
  "pagibig_number",
  "sss_number",
]);

const nullableDateFields = new Set([
  "date_of_birth",
  "date_hired_toledo",
  "date_hired_government",
]);

const requiredFields = ["last_name", "first_name"];

const defaultValues = {
  department: "Unassigned",
  current_position: "Personnel",
  civil_status: "Single",
  gender: "Prefer not to say",
};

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

  let insertedCount = 0;
  let skippedCount = 0;

  await db.transaction(async (tx) => {
    const findExistingTeacher = tx.prepare(`
      SELECT id
      FROM teachers
      WHERE lower(last_name) = lower(?)
        AND lower(first_name) = lower(?)
        AND lower(department) = lower(?)
        AND lower(current_position) = lower(?)
    `);

    const insertTeacher = tx.prepare(`
      INSERT INTO teachers (
        id,
        last_name,
        first_name,
        middle_name,
        suffix_name,
        department,
        current_position,
        email,
        date_of_birth,
        date_hired_toledo,
        date_hired_government,
        gsis_number,
        philhealth_number,
        tin_number,
        pagibig_number,
        sss_number,
        civil_status,
        gender,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `);

    for (const rawRow of rows.slice(1)) {
      if (rawRow.every((value) => value.trim() === "")) {
        continue;
      }

      const teacher = {};

      for (let index = 0; index < mappedHeaders.length; index += 1) {
        const field = mappedHeaders[index];
        teacher[field] = normalizeValue(field, rawRow[index] ?? "");
      }

      const missingRequired = requiredFields.filter((field) => !teacher[field]);

      if (missingRequired.length > 0) {
        throw new Error(`Missing required values for ${missingRequired.join(", ")} in row: ${rawRow.join(" | ")}`);
      }

      teacher.department ||= defaultValues.department;
      teacher.current_position ||= defaultValues.current_position;
      teacher.civil_status ||= defaultValues.civil_status;
      teacher.gender ||= defaultValues.gender;

      const existing = await findExistingTeacher.get(
        teacher.last_name,
        teacher.first_name,
        teacher.department,
        teacher.current_position,
      );

      if (existing) {
        skippedCount += 1;
        continue;
      }

      await insertTeacher.run(
        randomUUID(),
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
      );

      insertedCount += 1;
    }
  });

  console.log(`Inserted ${insertedCount} personnel record(s); skipped ${skippedCount} duplicate(s).`);
}

function normalizeValue(field, value) {
  const trimmed = value.trim();

  if (nullableDateFields.has(field)) {
    return normalizeDate(trimmed);
  }

  if (textFields.has(field)) {
    return trimmed;
  }

  return trimmed;
}

function normalizeDate(value) {
  if (!value) {
    return null;
  }

  const isoLike = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoLike) {
    return value;
  }

  const slashDate = value.match(/^(\d{2})\/\s*(\d{2})\/\s*(\d{4})$/);
  if (slashDate) {
    const [, month, day, year] = slashDate;
    return `${year}-${month}-${day}`;
  }

  return value;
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
