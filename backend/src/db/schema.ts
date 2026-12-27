import type Database from 'better-sqlite3';
import { ensureDefaultAdminPin } from '../auth/pinAuth.js';

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS families (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_code TEXT NOT NULL UNIQUE,
  guardian_name TEXT NOT NULL,
  dui TEXT,
  whatsapp_country_code TEXT NOT NULL DEFAULT '503',
  whatsapp TEXT NOT NULL,
  secondary_phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  relationship TEXT NOT NULL DEFAULT 'Padre/Madre',
  account_type TEXT NOT NULL DEFAULT 'FAMILY' CHECK (account_type IN ('FAMILY', 'INDIVIDUAL')),
  weekly_limit_cents INTEGER NOT NULL DEFAULT 0 CHECK (weekly_limit_cents >= 0),
  payment_method_pref TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (payment_method_pref IN ('EFECTIVO', 'TRANSFERENCIA', 'PREPAGO')),
  payment_day TEXT NOT NULL DEFAULT 'Sábado',
  credit_start_date TEXT NOT NULL DEFAULT (date('now', '-6 hours')),
  initial_balance_cents INTEGER NOT NULL DEFAULT 0,
  contract_signed INTEGER NOT NULL DEFAULT 0 CHECK (contract_signed IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'INACTIVE')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  student_code TEXT,
  full_name TEXT NOT NULL,
  grade TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '',
  school_level TEXT NOT NULL CHECK (school_level IN ('PARVULARIA', 'PRIMER_CICLO', 'CUARTO_A_BACHILLERATO', 'PERSONAL')),
  allergies_notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE TABLE IF NOT EXISTS product_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  is_quick_button INTEGER NOT NULL DEFAULT 1 CHECK (is_quick_button IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  family_id INTEGER REFERENCES families(id) ON DELETE RESTRICT,
  student_id INTEGER REFERENCES students(id) ON DELETE RESTRICT,
  payment_status TEXT NOT NULL CHECK (payment_status IN ('/', 'P', 'C')),
  payment_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (payment_method IN ('EFECTIVO', 'TRANSFERENCIA')),
  order_type TEXT NOT NULL DEFAULT 'POS_DIRECTO' CHECK (order_type IN ('POS_DIRECTO', 'RESERVA_PARVULARIA_1CICLO', 'RESERVA_4_BACHILLERATO')),
  fulfillment_status TEXT NOT NULL DEFAULT 'DELIVERED' CHECK (fulfillment_status IN ('PENDING', 'PREPARING', 'DELIVERED', 'CANCELLED')),
  delivery_time TEXT,
  is_late_order INTEGER NOT NULL DEFAULT 0 CHECK (is_late_order IN (0, 1)),
  cash_received_cents INTEGER CHECK (cash_received_cents IS NULL OR cash_received_cents >= 0),
  change_cents INTEGER CHECK (change_cents IS NULL OR change_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  notes TEXT NOT NULL DEFAULT '',
  printed_receipt INTEGER NOT NULL DEFAULT 0 CHECK (printed_receipt IN (0, 1)),
  printed_kitchen_ticket INTEGER NOT NULL DEFAULT 0 CHECK (printed_kitchen_ticket IN (0, 1)),
  consumed_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours')),
  CHECK (payment_status != 'C' OR family_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_code_snapshot TEXT NOT NULL,
  product_name_snapshot TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (method IN ('EFECTIVO', 'TRANSFERENCIA', 'OTRO')),
  reference TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE TABLE IF NOT EXISTS weekly_statement_dispatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  week_end TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
  sent_at TEXT,
  total_due_cents_snapshot INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE (family_id, week_start, week_end)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL DEFAULT 'ADMIN',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
);

CREATE INDEX IF NOT EXISTS idx_families_status ON families(status, account_code);
CREATE INDEX IF NOT EXISTS idx_students_family_id ON students(family_id);
CREATE INDEX IF NOT EXISTS idx_students_family_active ON students(family_id, active);
CREATE INDEX IF NOT EXISTS idx_students_name ON students(full_name);
CREATE INDEX IF NOT EXISTS idx_product_categories_sort ON product_categories(sort_order, name);
CREATE INDEX IF NOT EXISTS idx_products_category_active ON products(category, active, sort_order);
CREATE INDEX IF NOT EXISTS idx_orders_consumed_at ON orders(consumed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_orders_family_consumed ON orders(family_id, consumed_at);
CREATE INDEX IF NOT EXISTS idx_orders_student_consumed ON orders(student_id, consumed_at);
CREATE INDEX IF NOT EXISTS idx_orders_status_type ON orders(payment_status, fulfillment_status, order_type);
CREATE INDEX IF NOT EXISTS idx_orders_fulfillment_consumed ON orders(fulfillment_status, consumed_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_credit_consumed ON orders(payment_status, fulfillment_status, consumed_at);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_family_paid_at ON payments(family_id, paid_at);
CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments(paid_at, family_id);
CREATE INDEX IF NOT EXISTS idx_dispatches_week ON weekly_statement_dispatches(week_start, week_end, family_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

DROP VIEW IF EXISTS v_family_balances;
CREATE VIEW v_family_balances AS
SELECT
  f.*,
  COALESCE((SELECT COUNT(*) FROM students s WHERE s.family_id = f.id AND s.active = 1), 0) AS student_count,
  COALESCE((
    SELECT SUM(o.total_cents)
    FROM orders o
    WHERE o.family_id = f.id
      AND o.payment_status = 'C'
      AND o.fulfillment_status != 'CANCELLED'
  ), 0) AS credit_consumed_cents,
  COALESCE((
    SELECT SUM(p.amount_cents)
    FROM payments p
    WHERE p.family_id = f.id
  ), 0) AS total_payments_cents,
  (
    f.initial_balance_cents
    + COALESCE((
      SELECT SUM(o.total_cents)
      FROM orders o
      WHERE o.family_id = f.id
        AND o.payment_status = 'C'
        AND o.fulfillment_status != 'CANCELLED'
    ), 0)
    - COALESCE((
      SELECT SUM(p.amount_cents)
      FROM payments p
      WHERE p.family_id = f.id
    ), 0)
  ) AS current_balance_cents,
  (
    SELECT MAX(o.consumed_at)
    FROM orders o
    WHERE o.family_id = f.id
      AND o.payment_status = 'C'
      AND o.fulfillment_status != 'CANCELLED'
  ) AS last_credit_at,
  (
    SELECT MAX(p.paid_at)
    FROM payments p
    WHERE p.family_id = f.id
  ) AS last_payment_at
FROM families f;
`;

export const DEFAULT_SETTINGS: ReadonlyArray<[string, string]> = [
  ['business_name', "Franco's Cafetería and Catering"],
  ['business_slogan', 'La comida hecha con amor alimenta el corazón'],
  ['business_phone', '7942-4666'],
  ['business_owner', 'Maribel Hernandez Sosa'],
  ['school_name', 'Colegio García Flamenco'],
  ['city', 'San Salvador, El Salvador'],
  ['printer_model', 'SAT 22T UE'],
  ['printer_width_mm', '80'],
  ['parvularia_cutoff_time', '07:30'],
  ['suspension_weeks_threshold', '2'],
  ['statement_day', 'SATURDAY'],
  ['currency_symbol', '$'],
  ['drawer_mode', 'DISABLED'],
  ['drawer_target', ''],
  ['drawer_pin_channel', '2'],
  ['auto_open_drawer_on_cash', '1'],
  ['auto_print_receipt', '0'],
];

export const DEFAULT_PRODUCT_CATEGORIES: ReadonlyArray<[string, string, number]> = [
  ['DESAYUNOS', 'Desayunos', 1],
  ['ALMUERZOS', 'Almuerzos', 2],
  ['PUPUSAS_SNACKS', 'Pupusas y Snacks', 3],
  ['BEBIDAS', 'Bebidas', 4],
  ['COMBOS', 'Combos', 5],
  ['COMPLEMENTOS', 'Complementos', 6],
];

/**
 * Applies the SQLite schema and seeds default configuration keys and default admin PIN hash idempotently.
 */
export function initializeSchema(db: Database.Database): void {
  db.exec(SCHEMA_SQL);

  // Backfill new family registration fields on existing SQLite databases
  const familyCols = db.prepare("PRAGMA table_info('families')").all() as Array<{ name: string }>;
  const familyColNames = new Set(familyCols.map((c) => c.name));
  const familyBackfills: Array<[string, string]> = [
    ['secondary_phone', "ALTER TABLE families ADD COLUMN secondary_phone TEXT NOT NULL DEFAULT ''"],
    ['email', "ALTER TABLE families ADD COLUMN email TEXT NOT NULL DEFAULT ''"],
    ['address', "ALTER TABLE families ADD COLUMN address TEXT NOT NULL DEFAULT ''"],
    ['payment_day', "ALTER TABLE families ADD COLUMN payment_day TEXT NOT NULL DEFAULT 'Sábado'"],
    ['credit_start_date', "ALTER TABLE families ADD COLUMN credit_start_date TEXT NOT NULL DEFAULT ''"],
    ['whatsapp_country_code', "ALTER TABLE families ADD COLUMN whatsapp_country_code TEXT NOT NULL DEFAULT '503'"],
  ];
  let refreshedFamilyCols = false;
  for (const [colName, alterSql] of familyBackfills) {
    if (!familyColNames.has(colName)) {
      db.exec(alterSql);
      refreshedFamilyCols = true;
    }
  }
  if (refreshedFamilyCols) {
    db.exec("UPDATE families SET credit_start_date = substr(created_at, 1, 10) WHERE credit_start_date = ''");
    db.exec(`
      DROP VIEW IF EXISTS v_family_balances;
      CREATE VIEW v_family_balances AS
      SELECT
        f.*,
        COALESCE((SELECT COUNT(*) FROM students s WHERE s.family_id = f.id AND s.active = 1), 0) AS student_count,
        COALESCE((
          SELECT SUM(o.total_cents)
          FROM orders o
          WHERE o.family_id = f.id
            AND o.payment_status = 'C'
            AND o.fulfillment_status != 'CANCELLED'
        ), 0) AS credit_consumed_cents,
        COALESCE((
          SELECT SUM(p.amount_cents)
          FROM payments p
          WHERE p.family_id = f.id
        ), 0) AS total_payments_cents,
        (
          f.initial_balance_cents
          + COALESCE((
            SELECT SUM(o.total_cents)
            FROM orders o
            WHERE o.family_id = f.id
              AND o.payment_status = 'C'
              AND o.fulfillment_status != 'CANCELLED'
          ), 0)
          - COALESCE((
            SELECT SUM(p.amount_cents)
            FROM payments p
            WHERE p.family_id = f.id
          ), 0)
        ) AS current_balance_cents,
        (
          SELECT MAX(o.consumed_at)
          FROM orders o
          WHERE o.family_id = f.id
            AND o.payment_status = 'C'
            AND o.fulfillment_status != 'CANCELLED'
        ) AS last_credit_at,
        (
          SELECT MAX(p.paid_at)
          FROM payments p
          WHERE p.family_id = f.id
        ) AS last_payment_at
      FROM families f;
    `);
  }

  // Backfill payment_method column on existing SQLite databases created before v0.2
  const orderCols = db.prepare("PRAGMA table_info('orders')").all() as Array<{ name: string }>;
  if (!orderCols.some((c) => c.name === 'payment_method')) {
    db.exec(
      "ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'EFECTIVO' CHECK (payment_method IN ('EFECTIVO', 'TRANSFERENCIA'))"
    );
  }

  // Backfill student_code column + unique partial index on existing SQLite databases
  const studentCols = db.prepare("PRAGMA table_info('students')").all() as Array<{ name: string }>;
  if (!studentCols.some((c) => c.name === 'student_code')) {
    db.exec('ALTER TABLE students ADD COLUMN student_code TEXT');
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_students_code_unique ON students(student_code) WHERE student_code IS NOT NULL AND student_code != ''"
  );

  // Migrate legacy products table if it still enforces hardcoded category CHECK constraint
  const productsTableDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products'")
    .get() as { sql?: string } | undefined;
  if (productsTableDef?.sql && /CHECK\s*\(\s*category\s+IN\s*\(/i.test(productsTableDef.sql)) {
    db.pragma('foreign_keys = OFF');
    try {
      const migrateProductsTx = db.transaction(() => {
        db.exec(`
          CREATE TABLE products_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
            is_quick_button INTEGER NOT NULL DEFAULT 1 CHECK (is_quick_button IN (0, 1)),
            sort_order INTEGER NOT NULL DEFAULT 0,
            active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
            created_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now', '-6 hours'))
          );
          INSERT INTO products_migrated (id, code, name, category, price_cents, is_quick_button, sort_order, active, created_at, updated_at)
          SELECT id, code, name, category, price_cents, is_quick_button, sort_order, active, created_at, updated_at FROM products;
          DROP TABLE products;
          ALTER TABLE products_migrated RENAME TO products;
          CREATE INDEX IF NOT EXISTS idx_products_category_active ON products(category, active, sort_order);
        `);
      });
      migrateProductsTx();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value)
    VALUES (?, ?)
  `);
  const insertCategory = db.prepare(`
    INSERT OR IGNORE INTO product_categories (slug, name, sort_order)
    VALUES (?, ?, ?)
  `);

  const existingCategoriesCount = (
    db.prepare('SELECT COUNT(*) AS count FROM product_categories').get() as { count: number }
  ).count;

  const tx = db.transaction(() => {
    for (const [key, value] of DEFAULT_SETTINGS) {
      insertSetting.run(key, value);
    }
    if (existingCategoriesCount === 0) {
      for (const [slug, name, sortOrder] of DEFAULT_PRODUCT_CATEGORIES) {
        insertCategory.run(slug, name, sortOrder);
      }
    }
    ensureDefaultAdminPin(db);
  });
  tx();
}
