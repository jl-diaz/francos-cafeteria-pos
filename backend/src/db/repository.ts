import type Database from 'better-sqlite3';
import type {
  AccountType,
  AuditLogEntry,
  Family,
  FamilyBalanceRow,
  FamilyStatus,
  FulfillmentStatus,
  Order,
  OrderItem,
  OrderPaymentMethod,
  OrderType,
  Payment,
  PaymentMethod,
  PaymentMethodPref,
  PaymentStatusCode,
  Product,
  ProductCategory,
  ProductCategoryRow,
  SchoolLevel,
  Student,
  WeeklyStatement,
  WeeklyStatementDayGroup,
  WeeklyStatementDispatch,
  WeeklyStatementStudentGroup,
} from './types.js';

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

const PROTECTED_SETTING_KEYS = new Set([
  'admin_pin_hash',
  'admin_pin_is_default',
  'last_dispatch_reset_week',
]);

export interface CreateFamilyInput {
  account_code?: string;
  guardian_name: string;
  dui?: string | null;
  whatsapp_country_code?: string;
  whatsapp: string;
  secondary_phone?: string;
  email?: string;
  address?: string;
  relationship?: string;
  account_type?: AccountType;
  weekly_limit_cents?: number;
  payment_method_pref?: PaymentMethodPref;
  payment_day?: string;
  credit_start_date?: string;
  initial_balance_cents?: number;
  contract_signed?: boolean;
  notes?: string;
  students: Array<{
    student_code?: string | null;
    full_name: string;
    grade: string;
    section?: string;
    school_level: SchoolLevel;
    allergies_notes?: string;
  }>;
}

export interface UpdateFamilyInput {
  guardian_name?: string;
  dui?: string | null;
  whatsapp_country_code?: string;
  whatsapp?: string;
  secondary_phone?: string;
  email?: string;
  address?: string;
  relationship?: string;
  account_type?: AccountType;
  weekly_limit_cents?: number;
  payment_method_pref?: PaymentMethodPref;
  payment_day?: string;
  credit_start_date?: string;
  initial_balance_cents?: number;
  contract_signed?: boolean;
  status?: FamilyStatus;
  notes?: string;
}

export interface StudentSearchResult extends Student {
  account_code: string;
  guardian_name: string;
  whatsapp_country_code: string;
  whatsapp: string;
  account_type: AccountType;
  family_status: string;
  weekly_limit_cents: number;
  current_balance_cents: number;
}

export interface OrderWithDetails extends Order {
  student_code: string | null;
  student_name: string | null;
  student_grade: string | null;
  student_section: string | null;
  student_school_level: SchoolLevel | null;
  guardian_name: string | null;
  account_code: string | null;
  items: OrderItem[];
}

export interface CreateOrderInput {
  family_id?: number | null;
  student_id?: number | null;
  payment_status: PaymentStatusCode;
  payment_method?: OrderPaymentMethod;
  order_type?: OrderType;
  fulfillment_status?: FulfillmentStatus;
  delivery_time?: string | null;
  cash_received_cents?: number | null;
  notes?: string;
  consumed_at?: string;
  allow_suspended?: boolean;
  allow_limit_override?: boolean;
  items: Array<{
    product_id?: number;
    code?: string;
    quantity: number;
    notes?: string;
  }>;
}

export interface CreateOrderResult {
  order: Order;
  items: OrderItem[];
}

export interface RecordPaymentInput {
  family_id: number;
  amount_cents: number;
  method?: PaymentMethod;
  reference?: string;
  notes?: string;
  paid_at?: string;
}

export interface DailyReport {
  date: string;
  cash_sales_cents: number;
  credit_sales_cents: number;
  pending_sales_cents: number;
  total_sales_cents: number;
  payments_collected_cents: number;
  orders_count: number;
  cancelled_count: number;
  top_products: Array<{
    product_code: string;
    product_name: string;
    quantity_sold: number;
    revenue_cents: number;
  }>;
}

export function formatLocalDateTime(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function getLocalIsoDate(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function generateNextAccountCode(
  db: Database.Database,
  extraUsedCodes?: Set<string>
): string {
  const existingRows = db
    .prepare("SELECT account_code FROM families WHERE account_code LIKE 'FAM-%'")
    .all() as Array<{ account_code: string }>;
  const used = new Set(existingRows.map((r) => r.account_code.toUpperCase()));
  if (extraUsedCodes) {
    for (const c of extraUsedCodes) {
      used.add(c.toUpperCase());
    }
  }
  let maxNum = 0;
  for (const code of used) {
    const m = /^FAM-(\d+)$/.exec(code);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let candidate = maxNum + 1;
  while (used.has(`FAM-${String(candidate).padStart(3, '0')}`)) {
    candidate += 1;
  }
  return `FAM-${String(candidate).padStart(3, '0')}`;
}

function generateNextOrderNumber(db: Database.Database, consumedAt: string): string {
  const datePart = consumedAt.slice(0, 10).replaceAll('-', '');
  const existingRows = db
    .prepare("SELECT order_number FROM orders WHERE order_number LIKE ? || '-%'")
    .all(datePart) as Array<{ order_number: string }>;
  const used = new Set(existingRows.map((r) => r.order_number));
  let maxSeq = 0;
  for (const num of used) {
    const suffix = num.slice(datePart.length + 1);
    const n = Number(suffix);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  let candidate = maxSeq + 1;
  while (used.has(`${datePart}-${String(candidate).padStart(4, '0')}`)) {
    candidate += 1;
  }
  return `${datePart}-${String(candidate).padStart(4, '0')}`;
}

export function recordAuditLog(
  db: Database.Database,
  actor: string,
  action: string,
  entityType: string,
  entityId: string | number = '',
  details: string = ''
): void {
  const createdAt = formatLocalDateTime();
  db.prepare(`
    INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(actor, action, entityType, String(entityId), details, createdAt);
}

export type AuditLogScope = 'day' | 'week' | 'all';

export function listAuditLogs(
  db: Database.Database,
  options: number | { scope?: AuditLogScope; date?: string; limit?: number } = 50
): AuditLogEntry[] {
  const opts = typeof options === 'number' ? { scope: 'all' as AuditLogScope, limit: options } : options;
  const scope: AuditLogScope = opts.scope ?? 'all';
  const limit = Math.min(500, Math.max(1, opts.limit ?? (scope === 'all' ? 50 : 250)));
  const targetDate =
    opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : getLocalIsoDate();

  if (scope === 'day') {
    return db
      .prepare('SELECT * FROM audit_logs WHERE substr(created_at, 1, 10) = ? ORDER BY id DESC LIMIT ?')
      .all(targetDate, limit) as AuditLogEntry[];
  }

  if (scope === 'week') {
    const [y, m, d] = targetDate.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    const day = base.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(y, m - 1, d + diffToMonday);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const weekStart = getLocalIsoDate(monday);
    const weekEnd = getLocalIsoDate(sunday);
    return db
      .prepare(
        'SELECT * FROM audit_logs WHERE substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ? ORDER BY id DESC LIMIT ?'
      )
      .all(weekStart, weekEnd, limit) as AuditLogEntry[];
  }

  return db
    .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as AuditLogEntry[];
}

export function getSetting(db: Database.Database, key: string): string | null {
  if (PROTECTED_SETTING_KEYS.has(key)) return null;
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function getAllSettings(db: Database.Database): Record<string, string> {
  const rows = db
    .prepare('SELECT key, value FROM settings ORDER BY key ASC')
    .all() as Array<{ key: string; value: string }>;
  const result: Record<string, string> = {};
  for (const row of rows) {
    if (!PROTECTED_SETTING_KEYS.has(row.key)) {
      result[row.key] = row.value;
    }
  }
  return result;
}

export function updateSettings(
  db: Database.Database,
  entries: Record<string, string>
): Record<string, string> {
  const stmt = db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, datetime('now', '-6 hours'))
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = datetime('now', '-6 hours')
  `);
  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(entries)) {
      if (PROTECTED_SETTING_KEYS.has(key)) {
        throw Object.assign(
          new Error(`El ajuste "${key}" solo puede modificarse desde el cambio de PIN.`),
          { statusCode: 403 }
        );
      }
      stmt.run(key, String(value));
    }
  });
  tx();
  return getAllSettings(db);
}

export function createFamilyWithStudents(
  db: Database.Database,
  input: CreateFamilyInput
): { family: FamilyBalanceRow; students: Student[] } {
  if (!input.students || input.students.length === 0) {
    throw new Error('Debe registrar al menos un alumno o titular para la cuenta.');
  }

  const tx = db.transaction(() => {
    const accountCode = input.account_code?.trim() || generateNextAccountCode(db);
    const resolvedAccountType: AccountType =
      input.account_type || (input.students.length > 1 ? 'FAMILY' : 'INDIVIDUAL');

    if (resolvedAccountType === 'INDIVIDUAL' && input.students.length > 1) {
      throw Object.assign(
        new Error('Una cuenta individual solo permite registrar 1 alumno o titular.'),
        { statusCode: 400 }
      );
    }

    const now = formatLocalDateTime();
    const familyRes = db
      .prepare(`
        INSERT INTO families (
          account_code, guardian_name, dui, whatsapp_country_code, whatsapp, secondary_phone, email, address,
          relationship, account_type, weekly_limit_cents, payment_method_pref,
          payment_day, credit_start_date, initial_balance_cents, contract_signed, notes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        accountCode,
        input.guardian_name.trim(),
        input.dui?.trim() || null,
        (input.whatsapp_country_code || '503').replace(/\D/g, '') || '503',
        input.whatsapp.trim(),
        input.secondary_phone?.trim() || '',
        input.email?.trim() || '',
        input.address?.trim() || '',
        input.relationship?.trim() || 'Padre/Madre',
        resolvedAccountType,
        input.weekly_limit_cents ?? 0,
        input.payment_method_pref || 'EFECTIVO',
        input.payment_day?.trim() || 'Sábado',
        input.credit_start_date?.trim() || getLocalIsoDate(),
        input.initial_balance_cents ?? 0,
        input.contract_signed ? 1 : 0,
        input.notes?.trim() || '',
        now,
        now
      );

    const familyId = Number(familyRes.lastInsertRowid);
    const insertStudent = db.prepare(`
      INSERT INTO students (family_id, student_code, full_name, grade, section, school_level, allergies_notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const student of input.students) {
      const isPersonal = student.school_level === 'PERSONAL';
      const grade = isPersonal ? 'Docente / Personal' : student.grade.trim();
      const section = isPersonal ? '' : (student.section?.trim() || '');
      const studentCode = student.student_code?.trim().toUpperCase() || null;
      if (!isPersonal && !grade) {
        throw Object.assign(
          new Error(`Falta el grado para el alumno "${student.full_name}".`),
          { statusCode: 400 }
        );
      }
      try {
        insertStudent.run(
          familyId,
          studentCode,
          student.full_name.trim(),
          grade,
          section,
          student.school_level,
          student.allergies_notes?.trim() || '',
          now
        );
      } catch (err) {
        if (err instanceof Error && err.message.includes('idx_students_code_unique')) {
          throw Object.assign(new Error(`El código de alumno "${studentCode}" ya está asignado a otro alumno.`), {
            statusCode: 400,
          });
        }
        throw err;
      }
    }

    const family = db
      .prepare('SELECT * FROM v_family_balances WHERE id = ?')
      .get(familyId) as FamilyBalanceRow;
    const students = db
      .prepare('SELECT * FROM students WHERE family_id = ? ORDER BY id ASC')
      .all(familyId) as Student[];

    return { family, students };
  });

  return tx();
}

export function updateFamily(
  db: Database.Database,
  familyId: number,
  input: UpdateFamilyInput
): FamilyBalanceRow {
  const existing = db
    .prepare('SELECT * FROM families WHERE id = ?')
    .get(familyId) as Family | undefined;

  if (!existing) {
    throw Object.assign(new Error(`Familia #${familyId} no encontrada.`), { statusCode: 404 });
  }

  if (input.account_type === 'INDIVIDUAL') {
    const activeCount = (
      db
        .prepare('SELECT COUNT(*) AS count FROM students WHERE family_id = ? AND active = 1')
        .get(familyId) as { count: number }
    ).count;
    if (activeCount > 1) {
      throw Object.assign(
        new Error('No se puede cambiar a Individual mientras tenga más de 1 alumno activo.'),
        { statusCode: 400 }
      );
    }
  }

  db.prepare(`
    UPDATE families SET
      guardian_name = ?,
      dui = ?,
      whatsapp_country_code = ?,
      whatsapp = ?,
      secondary_phone = ?,
      email = ?,
      address = ?,
      relationship = ?,
      account_type = ?,
      weekly_limit_cents = ?,
      payment_method_pref = ?,
      payment_day = ?,
      credit_start_date = ?,
      initial_balance_cents = ?,
      contract_signed = ?,
      status = ?,
      notes = ?,
      updated_at = datetime('now', '-6 hours')
    WHERE id = ?
  `).run(
    input.guardian_name !== undefined ? input.guardian_name.trim() : existing.guardian_name,
    input.dui !== undefined ? (input.dui?.trim() || null) : existing.dui,
    input.whatsapp_country_code !== undefined
      ? input.whatsapp_country_code.replace(/\D/g, '') || '503'
      : existing.whatsapp_country_code || '503',
    input.whatsapp !== undefined ? input.whatsapp.trim() : existing.whatsapp,
    input.secondary_phone !== undefined ? input.secondary_phone.trim() : existing.secondary_phone,
    input.email !== undefined ? input.email.trim() : existing.email,
    input.address !== undefined ? input.address.trim() : existing.address,
    input.relationship !== undefined ? input.relationship.trim() : existing.relationship,
    input.account_type ?? existing.account_type,
    input.weekly_limit_cents ?? existing.weekly_limit_cents,
    input.payment_method_pref ?? existing.payment_method_pref,
    input.payment_day !== undefined ? (input.payment_day.trim() || 'Sábado') : existing.payment_day,
    input.credit_start_date !== undefined ? (input.credit_start_date.trim() || existing.credit_start_date) : existing.credit_start_date,
    input.initial_balance_cents ?? existing.initial_balance_cents,
    input.contract_signed !== undefined ? (input.contract_signed ? 1 : 0) : existing.contract_signed,
    input.status ?? existing.status,
    input.notes !== undefined ? input.notes.trim() : existing.notes,
    familyId
  );

  return db
    .prepare('SELECT * FROM v_family_balances WHERE id = ?')
    .get(familyId) as FamilyBalanceRow;
}

export function deleteFamily(db: Database.Database, familyId: number): Family {
  const existing = db.prepare('SELECT * FROM families WHERE id = ?').get(familyId) as Family | undefined;
  if (!existing) {
    throw Object.assign(new Error(`Cuenta familiar #${familyId} no encontrada.`), { statusCode: 404 });
  }

  const ordersCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE family_id = ?').get(familyId) as { cnt: number }
  ).cnt;
  const paymentsCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM payments WHERE family_id = ?').get(familyId) as { cnt: number }
  ).cnt;

  if (ordersCount > 0 || paymentsCount > 0) {
    throw Object.assign(
      new Error(
        `No se puede eliminar "${existing.guardian_name}" (${existing.account_code}) porque tiene ${ordersCount} orden(es) y ${paymentsCount} abono(s) en el historial. Cámbiala a Inactiva o Suspendida para conservar los reportes.`
      ),
      { statusCode: 400 }
    );
  }

  db.prepare('DELETE FROM families WHERE id = ?').run(familyId);
  return existing;
}

export function addStudentToFamily(
  db: Database.Database,
  familyId: number,
  input: {
    student_code?: string | null;
    full_name: string;
    grade: string;
    section?: string;
    school_level: SchoolLevel;
    allergies_notes?: string;
  }
): Student {
  const family = db
    .prepare('SELECT id, account_type FROM families WHERE id = ?')
    .get(familyId) as { id: number; account_type: AccountType } | undefined;
  if (!family) {
    throw Object.assign(new Error(`Familia #${familyId} no encontrada.`), { statusCode: 404 });
  }

  if (family.account_type === 'INDIVIDUAL') {
    const activeCount = (
      db
        .prepare('SELECT COUNT(*) AS count FROM students WHERE family_id = ? AND active = 1')
        .get(familyId) as { count: number }
    ).count;
    if (activeCount >= 1) {
      throw Object.assign(
        new Error('Esta cuenta es Individual (máximo 1 alumno/titular). Cámbiala a Grupo Familiar para agregar otro.'),
        { statusCode: 400 }
      );
    }
  }

  const isPersonal = input.school_level === 'PERSONAL';
  const grade = isPersonal ? 'Docente / Personal' : input.grade.trim();
  const section = isPersonal ? '' : (input.section?.trim() || '');
  if (!isPersonal && !grade) {
    throw Object.assign(new Error('El grado es obligatorio para alumnos.'), { statusCode: 400 });
  }

  const studentCode = input.student_code?.trim().toUpperCase() || null;

  let res: Database.RunResult;
  try {
    res = db
      .prepare(`
        INSERT INTO students (family_id, student_code, full_name, grade, section, school_level, allergies_notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        familyId,
        studentCode,
        input.full_name.trim(),
        grade,
        section,
        input.school_level,
        input.allergies_notes?.trim() || ''
      );
  } catch (err) {
    if (err instanceof Error && err.message.includes('idx_students_code_unique')) {
      throw Object.assign(new Error(`El código de alumno "${studentCode}" ya está asignado a otro alumno.`), {
        statusCode: 400,
      });
    }
    throw err;
  }

  return db
    .prepare('SELECT * FROM students WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as Student;
}

export function updateStudent(
  db: Database.Database,
  studentId: number,
  input: {
    student_code?: string | null;
    full_name?: string;
    grade?: string;
    section?: string;
    school_level?: SchoolLevel;
    allergies_notes?: string;
    active?: boolean;
  }
): Student {
  const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId) as Student | undefined;
  if (!existing) {
    throw Object.assign(new Error(`Alumno #${studentId} no encontrado.`), { statusCode: 404 });
  }

  if (input.active === true && existing.active === 0) {
    const family = db
      .prepare('SELECT account_type FROM families WHERE id = ?')
      .get(existing.family_id) as { account_type: AccountType } | undefined;
    if (family?.account_type === 'INDIVIDUAL') {
      const otherActive = (
        db
          .prepare('SELECT COUNT(*) AS count FROM students WHERE family_id = ? AND active = 1 AND id != ?')
          .get(existing.family_id, studentId) as { count: number }
      ).count;
      if (otherActive >= 1) {
        throw Object.assign(
          new Error('Esta cuenta es Individual (máximo 1 titular/alumno activo).'),
          { statusCode: 400 }
        );
      }
    }
  }

  const nextLevel = input.school_level ?? existing.school_level;
  const isPersonal = nextLevel === 'PERSONAL';
  const nextGrade = isPersonal
    ? 'Docente / Personal'
    : input.grade !== undefined
      ? input.grade.trim()
      : existing.grade;
  const nextSection = isPersonal
    ? ''
    : input.section !== undefined
      ? input.section.trim()
      : existing.section;

  if (!isPersonal && !nextGrade) {
    throw Object.assign(new Error('El grado es obligatorio para alumnos.'), { statusCode: 400 });
  }

  const nextStudentCode =
    input.student_code !== undefined
      ? (input.student_code?.trim().toUpperCase() || null)
      : existing.student_code;

  try {
    db.prepare(`
      UPDATE students SET
        student_code = ?,
        full_name = ?,
        grade = ?,
        section = ?,
        school_level = ?,
        allergies_notes = ?,
        active = ?
      WHERE id = ?
    `).run(
      nextStudentCode,
      input.full_name !== undefined ? input.full_name.trim() : existing.full_name,
      nextGrade,
      nextSection,
      nextLevel,
      input.allergies_notes !== undefined ? input.allergies_notes.trim() : existing.allergies_notes,
      input.active !== undefined ? (input.active ? 1 : 0) : existing.active,
      studentId
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes('idx_students_code_unique')) {
      throw Object.assign(new Error(`El código de alumno "${nextStudentCode}" ya está asignado a otro alumno.`), {
        statusCode: 400,
      });
    }
    throw err;
  }

  return db.prepare('SELECT * FROM students WHERE id = ?').get(studentId) as Student;
}

export function listFamiliesWithBalances(
  db: Database.Database,
  search?: string
): FamilyBalanceRow[] {
  if (!search || !search.trim()) {
    return db
      .prepare('SELECT * FROM v_family_balances ORDER BY guardian_name ASC')
      .all() as FamilyBalanceRow[];
  }

  const term = `%${search.trim()}%`;
  return db
    .prepare(`
      SELECT DISTINCT v.*
      FROM v_family_balances v
      LEFT JOIN students s ON s.family_id = v.id
      WHERE v.guardian_name LIKE ?
         OR v.account_code LIKE ?
         OR v.whatsapp LIKE ?
         OR s.full_name LIKE ?
         OR s.student_code LIKE ?
      ORDER BY v.guardian_name ASC
    `)
    .all(term, term, term, term, term) as FamilyBalanceRow[];
}

export function getFamilyBalanceById(
  db: Database.Database,
  familyId: number
): FamilyBalanceRow | null {
  const row = db
    .prepare('SELECT * FROM v_family_balances WHERE id = ?')
    .get(familyId) as FamilyBalanceRow | undefined;
  return row ?? null;
}

export function getFamilyWithDetails(db: Database.Database, familyId: number) {
  const family = db
    .prepare('SELECT * FROM v_family_balances WHERE id = ?')
    .get(familyId) as FamilyBalanceRow | undefined;

  if (!family) return null;

  const students = db
    .prepare('SELECT * FROM students WHERE family_id = ? ORDER BY active DESC, id ASC')
    .all(familyId) as Student[];

  const payments = db
    .prepare('SELECT * FROM payments WHERE family_id = ? ORDER BY paid_at DESC, id DESC LIMIT 50')
    .all(familyId) as Payment[];

  const orders = db
    .prepare('SELECT * FROM orders WHERE family_id = ? ORDER BY consumed_at DESC, id DESC LIMIT 50')
    .all(familyId) as Order[];

  return { family, students, payments, orders };
}

export function searchStudents(
  db: Database.Database,
  query: string = ''
): StudentSearchResult[] {
  const term = `%${query.trim()}%`;
  return db
    .prepare(`
      SELECT
        s.*,
        v.account_code,
        v.guardian_name,
        v.whatsapp_country_code,
        v.whatsapp,
        v.account_type,
        v.status AS family_status,
        v.weekly_limit_cents,
        v.current_balance_cents
      FROM students s
      JOIN v_family_balances v ON v.id = s.family_id
      WHERE s.active = 1
        AND v.status != 'INACTIVE'
        AND (
          s.student_code LIKE ?
          OR s.full_name LIKE ?
          OR s.grade LIKE ?
          OR v.guardian_name LIKE ?
          OR v.account_code LIKE ?
        )
      ORDER BY s.full_name ASC
      LIMIT 60
    `)
    .all(term, term, term, term, term) as StudentSearchResult[];
}

export function slugifyCategory(rawName: string): string {
  return rawName
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40);
}

export function listProductCategories(db: Database.Database): ProductCategoryRow[] {
  return db
    .prepare(`
      SELECT
        c.*,
        COUNT(p.id) AS product_count
      FROM product_categories c
      LEFT JOIN products p ON p.category = c.slug
      GROUP BY c.id
      ORDER BY c.sort_order ASC, c.id ASC
    `)
    .all() as ProductCategoryRow[];
}

export function createProductCategory(
  db: Database.Database,
  rawName: string,
  customSlug?: string
): ProductCategoryRow {
  const name = rawName.trim();
  if (name.length < 2 || name.length > 50) {
    throw Object.assign(new Error('El nombre de la categoría debe tener entre 2 y 50 caracteres.'), {
      statusCode: 400,
    });
  }

  const slug = slugifyCategory(customSlug?.trim() ? customSlug : name);
  if (!slug) {
    throw Object.assign(new Error('Nombre de categoría inválido.'), { statusCode: 400 });
  }

  const duplicate = db
    .prepare('SELECT id FROM product_categories WHERE slug = ? OR LOWER(name) = LOWER(?)')
    .get(slug, name) as { id: number } | undefined;
  if (duplicate) {
    throw Object.assign(new Error(`Ya existe la categoría "${name}".`), { statusCode: 400 });
  }

  const maxSort = (
    db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM product_categories').get() as { m: number }
  ).m;

  const info = db
    .prepare('INSERT INTO product_categories (slug, name, sort_order, created_at) VALUES (?, ?, ?, ?)')
    .run(slug, name, maxSort + 1, formatLocalDateTime());

  return {
    ...(db
      .prepare('SELECT * FROM product_categories WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as ProductCategoryRow),
    product_count: 0,
  };
}

export function deleteProductCategory(
  db: Database.Database,
  categoryId: number
): ProductCategoryRow {
  const existing = db
    .prepare('SELECT * FROM product_categories WHERE id = ?')
    .get(categoryId) as ProductCategoryRow | undefined;
  if (!existing) {
    throw Object.assign(new Error(`Categoría #${categoryId} no encontrada.`), { statusCode: 404 });
  }

  const totalCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM product_categories').get() as { cnt: number }
  ).cnt;
  if (totalCount <= 1) {
    throw Object.assign(new Error('Debe existir al menos una categoría de alimentos.'), {
      statusCode: 400,
    });
  }

  const assignedCount = (
    db
      .prepare('SELECT COUNT(*) AS cnt FROM products WHERE category = ?')
      .get(existing.slug) as { cnt: number }
  ).cnt;
  if (assignedCount > 0) {
    throw Object.assign(
      new Error(
        `No puedes eliminar "${existing.name}" porque tiene ${assignedCount} producto(s) asignado(s). Cámbialos de categoría primero.`
      ),
      { statusCode: 400 }
    );
  }

  db.prepare('DELETE FROM product_categories WHERE id = ?').run(categoryId);
  return existing;
}

function assertCategoryExists(db: Database.Database, rawCategory: string): string {
  const normalized = slugifyCategory(rawCategory);
  const found = db
    .prepare('SELECT slug FROM product_categories WHERE slug = ? OR UPPER(name) = UPPER(?)')
    .get(normalized, rawCategory.trim()) as { slug: string } | undefined;
  if (!found) {
    throw Object.assign(
      new Error(`La categoría "${rawCategory}" no existe. Agrégala primero en Menú → Categorías.`),
      { statusCode: 400 }
    );
  }
  return found.slug;
}

export function upsertProduct(
  db: Database.Database,
  input: {
    code: string;
    name: string;
    category: ProductCategory;
    price_cents: number;
    is_quick_button?: boolean;
    sort_order?: number;
    active?: boolean;
  }
): Product {
  const categorySlug = assertCategoryExists(db, input.category);
  const now = formatLocalDateTime();

  db.prepare(`
    INSERT INTO products (code, name, category, price_cents, is_quick_button, sort_order, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      price_cents = excluded.price_cents,
      is_quick_button = excluded.is_quick_button,
      sort_order = excluded.sort_order,
      active = excluded.active,
      updated_at = excluded.updated_at
  `).run(
    input.code.trim().toUpperCase(),
    input.name.trim(),
    categorySlug,
    input.price_cents,
    input.is_quick_button === false ? 0 : 1,
    input.sort_order ?? 0,
    input.active === false ? 0 : 1,
    now,
    now
  );

  return db
    .prepare('SELECT * FROM products WHERE code = ?')
    .get(input.code.trim().toUpperCase()) as Product;
}

export function updateProductById(
  db: Database.Database,
  productId: number,
  input: {
    code?: string;
    name?: string;
    category?: ProductCategory;
    price_cents?: number;
    is_quick_button?: boolean;
    sort_order?: number;
    active?: boolean;
  }
): Product {
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Product | undefined;
  if (!existing) {
    throw Object.assign(new Error(`Producto #${productId} no encontrado.`), { statusCode: 404 });
  }

  const nextCode =
    input.code !== undefined ? input.code.trim().toUpperCase() : existing.code;
  const nextCategory =
    input.category !== undefined ? assertCategoryExists(db, input.category) : existing.category;

  try {
    db.prepare(`
      UPDATE products SET
        code = ?,
        name = ?,
        category = ?,
        price_cents = ?,
        is_quick_button = ?,
        sort_order = ?,
        active = ?,
        updated_at = datetime('now', '-6 hours')
      WHERE id = ?
    `).run(
      nextCode,
      input.name !== undefined ? input.name.trim() : existing.name,
      nextCategory,
      input.price_cents ?? existing.price_cents,
      input.is_quick_button !== undefined ? (input.is_quick_button ? 1 : 0) : existing.is_quick_button,
      input.sort_order ?? existing.sort_order,
      input.active !== undefined ? (input.active ? 1 : 0) : existing.active,
      productId
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw Object.assign(new Error(`Ya existe otro producto con el código "${nextCode}".`), {
        statusCode: 400,
      });
    }
    throw err;
  }

  return db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Product;
}

export function listProducts(
  db: Database.Database,
  options: { category?: ProductCategory; activeOnly?: boolean; search?: string } = {}
): Product[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (options.activeOnly !== false) {
    conditions.push('active = 1');
  }
  if (options.category) {
    conditions.push('category = ?');
    params.push(options.category);
  }
  if (options.search?.trim()) {
    const term = `%${options.search.trim()}%`;
    conditions.push('(code LIKE ? OR name LIKE ?)');
    params.push(term, term);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM products ${where} ORDER BY is_quick_button DESC, sort_order ASC, code ASC`)
    .all(...params) as Product[];
}

export function getProductByCode(db: Database.Database, code: string): Product | null {
  const row = db
    .prepare('SELECT * FROM products WHERE code = ? AND active = 1')
    .get(code.trim().toUpperCase()) as Product | undefined;
  return row ?? null;
}

function validateCreditEligibility(
  db: Database.Database,
  familyId: number,
  orderTotalCents: number,
  options: { allowSuspended?: boolean; allowLimitOverride?: boolean }
): void {
  const family = db
    .prepare('SELECT id, status, weekly_limit_cents, current_balance_cents FROM v_family_balances WHERE id = ?')
    .get(familyId) as
    | {
        id: number;
        status: FamilyStatus;
        weekly_limit_cents: number;
        current_balance_cents: number;
      }
    | undefined;

  if (!family) {
    throw Object.assign(new Error(`Familia #${familyId} no encontrada.`), { statusCode: 404 });
  }
  if (family.status === 'SUSPENDED' && !options.allowSuspended) {
    throw Object.assign(new Error('La cuenta familiar está suspendida por mora.'), {
      statusCode: 403,
    });
  }
  if (family.status === 'INACTIVE') {
    throw Object.assign(new Error('La cuenta familiar está inactiva.'), { statusCode: 403 });
  }
  if (
    family.weekly_limit_cents > 0 &&
    family.current_balance_cents + orderTotalCents > family.weekly_limit_cents &&
    !options.allowLimitOverride
  ) {
    throw Object.assign(
      new Error(
        `Límite semanal (${formatCents(family.weekly_limit_cents)}) superado. Se requiere PIN de administrador para autorizar.`
      ),
      { statusCode: 403 }
    );
  }
}

export function createOrder(
  db: Database.Database,
  input: CreateOrderInput
): CreateOrderResult {
  if (!input.items || input.items.length === 0) {
    throw new Error('La orden debe incluir al menos un producto.');
  }

  const tx = db.transaction((): CreateOrderResult => {
    let familyId = input.family_id ?? null;

    if (input.student_id) {
      const student = db
        .prepare('SELECT id, family_id, active FROM students WHERE id = ?')
        .get(input.student_id) as { id: number; family_id: number; active: number } | undefined;
      if (!student || student.active === 0) {
        throw Object.assign(new Error(`Alumno #${input.student_id} no encontrado o inactivo.`), {
          statusCode: 404,
        });
      }
      familyId = student.family_id;
    }

    const resolvedItems: Array<{
      product: Product;
      quantity: number;
      subtotal_cents: number;
      notes: string;
    }> = [];

    let totalCents = 0;

    const findById = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1');
    const findByCode = db.prepare('SELECT * FROM products WHERE code = ? AND active = 1');

    for (const item of input.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new Error('La cantidad de cada producto debe ser un entero mayor a 0.');
      }

      const product = (
        item.product_id
          ? findById.get(item.product_id)
          : item.code
            ? findByCode.get(item.code.trim().toUpperCase())
            : undefined
      ) as Product | undefined;

      if (!product) {
        throw new Error(`Producto no encontrado o inactivo (${item.code || item.product_id}).`);
      }

      const subtotalCents = product.price_cents * item.quantity;
      totalCents += subtotalCents;
      resolvedItems.push({
        product,
        quantity: item.quantity,
        subtotal_cents: subtotalCents,
        notes: item.notes?.trim() || '',
      });
    }

    if (input.payment_status === 'C') {
      if (!familyId) {
        throw new Error('Las ventas al crédito (C) requieren una familia o alumno asignado.');
      }
      validateCreditEligibility(db, familyId, totalCents, {
        allowSuspended: input.allow_suspended,
        allowLimitOverride: input.allow_limit_override,
      });
    }

    const orderPaymentMethod: OrderPaymentMethod =
      input.payment_status === '/' ? (input.payment_method || 'EFECTIVO') : 'EFECTIVO';

    let cashReceivedCents = input.cash_received_cents ?? null;
    let changeCents: number | null = null;

    if (input.payment_status === '/' && orderPaymentMethod === 'TRANSFERENCIA') {
      cashReceivedCents = null;
      changeCents = null;
    } else if (input.payment_status === '/' && cashReceivedCents !== null) {
      if (cashReceivedCents < totalCents) {
        throw new Error('El efectivo recibido es menor al total de la venta.');
      }
      changeCents = cashReceivedCents - totalCents;
    } else if (input.payment_status !== '/') {
      cashReceivedCents = null;
    }

    const consumedAt = input.consumed_at || formatLocalDateTime();
    const orderType: OrderType = input.order_type || 'POS_DIRECTO';
    const defaultFulfillment: FulfillmentStatus =
      input.payment_status === 'P' || orderType !== 'POS_DIRECTO' ? 'PENDING' : 'DELIVERED';
    const fulfillmentStatus: FulfillmentStatus = input.fulfillment_status || defaultFulfillment;

    let isLateOrder = 0;
    if (orderType === 'RESERVA_PARVULARIA_1CICLO') {
      const cutoff = getSetting(db, 'parvularia_cutoff_time') || '07:30';
      const timePart = consumedAt.slice(11, 16);
      if (timePart > cutoff) {
        isLateOrder = 1;
      }
    }

    const orderNumber = generateNextOrderNumber(db, consumedAt);

    const orderRes = db
      .prepare(`
        INSERT INTO orders (
          order_number, family_id, student_id, payment_status, payment_method, order_type,
          fulfillment_status, delivery_time, is_late_order,
          cash_received_cents, change_cents, total_cents, notes, consumed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        orderNumber,
        familyId,
        input.student_id ?? null,
        input.payment_status,
        orderPaymentMethod,
        orderType,
        fulfillmentStatus,
        input.delivery_time ?? null,
        isLateOrder,
        cashReceivedCents,
        changeCents,
        totalCents,
        input.notes?.trim() || '',
        consumedAt
      );

    const orderId = Number(orderRes.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, product_id, product_code_snapshot, product_name_snapshot,
        quantity, unit_price_cents, subtotal_cents, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const entry of resolvedItems) {
      insertItem.run(
        orderId,
        entry.product.id,
        entry.product.code,
        entry.product.name,
        entry.quantity,
        entry.product.price_cents,
        entry.subtotal_cents,
        entry.notes
      );
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Order;
    const items = db
      .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
      .all(orderId) as OrderItem[];

    return { order, items };
  });

  return tx();
}

export function getOrderWithDetails(
  db: Database.Database,
  orderId: number
): OrderWithDetails | null {
  const row = db
    .prepare(`
      SELECT
        o.*,
        s.student_code AS student_code,
        s.full_name AS student_name,
        s.grade AS student_grade,
        s.section AS student_section,
        s.school_level AS student_school_level,
        f.guardian_name,
        f.account_code
      FROM orders o
      LEFT JOIN students s ON s.id = o.student_id
      LEFT JOIN families f ON f.id = o.family_id
      WHERE o.id = ?
    `)
    .get(orderId) as Omit<OrderWithDetails, 'items'> | undefined;

  if (!row) return null;

  const items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
    .all(orderId) as OrderItem[];

  return { ...row, items };
}

export function listOrders(
  db: Database.Database,
  filters: {
    date?: string;
    payment_status?: PaymentStatusCode;
    fulfillment_status?: FulfillmentStatus;
    order_type?: OrderType;
    family_id?: number;
    limit?: number;
  } = {}
): OrderWithDetails[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters.date) {
    conditions.push('o.consumed_at >= ? AND o.consumed_at <= ?');
    params.push(`${filters.date} 00:00:00`, `${filters.date} 23:59:59`);
  }
  if (filters.payment_status) {
    conditions.push('o.payment_status = ?');
    params.push(filters.payment_status);
  }
  if (filters.fulfillment_status) {
    conditions.push('o.fulfillment_status = ?');
    params.push(filters.fulfillment_status);
  }
  if (filters.order_type) {
    conditions.push('o.order_type = ?');
    params.push(filters.order_type);
  }
  if (filters.family_id) {
    conditions.push('o.family_id = ?');
    params.push(filters.family_id);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = filters.limit ?? 100;

  const orders = db
    .prepare(`
      SELECT
        o.*,
        s.student_code AS student_code,
        s.full_name AS student_name,
        s.grade AS student_grade,
        s.section AS student_section,
        s.school_level AS student_school_level,
        f.guardian_name,
        f.account_code
      FROM orders o
      LEFT JOIN students s ON s.id = o.student_id
      LEFT JOIN families f ON f.id = o.family_id
      ${where}
      ORDER BY o.consumed_at DESC, o.id DESC
      LIMIT ?
    `)
    .all(...params, limit) as Array<Omit<OrderWithDetails, 'items'>>;

  const orderIds = orders.map((o) => o.id);
  const itemsByOrder = new Map<number, OrderItem[]>();
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(', ');
    const allItems = db
      .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`)
      .all(...orderIds) as OrderItem[];
    for (const item of allItems) {
      const list = itemsByOrder.get(item.order_id);
      if (list) list.push(item);
      else itemsByOrder.set(item.order_id, [item]);
    }
  }

  return orders.map((order) => ({
    ...order,
    items: itemsByOrder.get(order.id) || [],
  }));
}

export function updateOrderPaymentStatus(
  db: Database.Database,
  orderId: number,
  paymentStatus: PaymentStatusCode,
  cashReceivedCents?: number,
  options: {
    allowSuspended?: boolean;
    allowLimitOverride?: boolean;
    paymentMethod?: OrderPaymentMethod;
  } = {}
): Order {
  const tx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Order | undefined;
    if (!order) {
      throw Object.assign(new Error(`Orden #${orderId} no encontrada.`), { statusCode: 404 });
    }
    if (order.fulfillment_status === 'CANCELLED') {
      throw new Error('No se puede cambiar el pago de una orden cancelada.');
    }
    if (paymentStatus === 'C') {
      if (!order.family_id) {
        throw new Error('No se puede pasar a crédito (C) una orden sin familia asignada.');
      }
      if (order.payment_status !== 'C') {
        validateCreditEligibility(db, order.family_id, order.total_cents, options);
      }
    }

    const nextPaymentMethod: OrderPaymentMethod =
      paymentStatus === '/' ? (options.paymentMethod || order.payment_method || 'EFECTIVO') : 'EFECTIVO';

    let changeCents: number | null = null;
    let cashCents: number | null = null;

    if (paymentStatus === '/' && nextPaymentMethod === 'TRANSFERENCIA') {
      cashCents = null;
      changeCents = null;
    } else if (paymentStatus === '/' && cashReceivedCents !== undefined) {
      if (cashReceivedCents < order.total_cents) {
        throw new Error('El efectivo recibido es menor al total de la orden.');
      }
      cashCents = cashReceivedCents;
      changeCents = cashReceivedCents - order.total_cents;
    }

    db.prepare(`
      UPDATE orders
      SET payment_status = ?, payment_method = ?, cash_received_cents = ?, change_cents = ?
      WHERE id = ?
    `).run(paymentStatus, nextPaymentMethod, cashCents, changeCents, orderId);

    return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Order;
  });

  return tx();
}

export function markOrderReceiptPrinted(
  db: Database.Database,
  orderId: number
): OrderWithDetails | null {
  db.prepare('UPDATE orders SET printed_receipt = 1 WHERE id = ?').run(orderId);
  return getOrderWithDetails(db, orderId);
}

export function updateFulfillmentStatus(
  db: Database.Database,
  orderId: number,
  status: FulfillmentStatus
): Order {
  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Order | undefined;
  if (!existing) {
    throw Object.assign(new Error(`Orden #${orderId} no encontrada.`), { statusCode: 404 });
  }
  if (existing.fulfillment_status === 'CANCELLED' && status !== 'CANCELLED') {
    throw Object.assign(
      new Error('Una orden cancelada no puede reactivarse. Registra una nueva orden.'),
      { statusCode: 400 }
    );
  }

  db.prepare('UPDATE orders SET fulfillment_status = ? WHERE id = ?').run(status, orderId);
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Order;
}

export function recordPayment(db: Database.Database, input: RecordPaymentInput): Payment {
  if (!Number.isInteger(input.amount_cents) || input.amount_cents <= 0) {
    throw new Error('El monto del abono debe ser mayor a $0.00.');
  }

  const family = db.prepare('SELECT id FROM families WHERE id = ?').get(input.family_id);
  if (!family) {
    throw Object.assign(new Error(`Familia #${input.family_id} no encontrada.`), {
      statusCode: 404,
    });
  }

  const paidAt = input.paid_at || formatLocalDateTime();
  const res = db
    .prepare(`
      INSERT INTO payments (family_id, amount_cents, method, reference, notes, paid_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(
      input.family_id,
      input.amount_cents,
      input.method || 'EFECTIVO',
      input.reference?.trim() || '',
      input.notes?.trim() || '',
      paidAt
    );

  return db
    .prepare('SELECT * FROM payments WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as Payment;
}

type StatementOrderRow = Order & {
  student_name: string | null;
  student_grade: string | null;
  student_section: string | null;
};

function buildStatementBreakdowns(
  family: FamilyBalanceRow,
  weekOrders: StatementOrderRow[],
  itemsByOrder: Map<number, OrderItem[]>
): {
  students_breakdown: WeeklyStatementStudentGroup[];
  daily_breakdown: WeeklyStatementDayGroup[];
} {
  const byStudent = new Map<number, WeeklyStatementStudentGroup>();
  const byDay = new Map<
    string,
    {
      date: string;
      total_cents: number;
      studentsMap: Map<number, WeeklyStatementStudentGroup>;
    }
  >();

  for (const order of weekOrders) {
    const key = order.student_id ?? 0;
    const studentName = order.student_name || family.guardian_name;
    const grade = order.student_grade || '';
    const section = order.student_section || '';
    const items = itemsByOrder.get(order.id) || [];
    const orderEntry = {
      order_id: order.id,
      order_number: order.order_number,
      consumed_at: order.consumed_at,
      total_cents: order.total_cents,
      items,
    };

    let stuGroup = byStudent.get(key);
    if (!stuGroup) {
      stuGroup = {
        student_id: key,
        student_name: studentName,
        grade,
        section,
        subtotal_cents: 0,
        orders: [],
      };
      byStudent.set(key, stuGroup);
    }
    stuGroup.subtotal_cents += order.total_cents;
    stuGroup.orders.push(orderEntry);

    const dateKey = order.consumed_at.slice(0, 10);
    let dayGroup = byDay.get(dateKey);
    if (!dayGroup) {
      dayGroup = {
        date: dateKey,
        total_cents: 0,
        studentsMap: new Map(),
      };
      byDay.set(dateKey, dayGroup);
    }
    dayGroup.total_cents += order.total_cents;

    let dayStu = dayGroup.studentsMap.get(key);
    if (!dayStu) {
      dayStu = {
        student_id: key,
        student_name: studentName,
        grade,
        section,
        subtotal_cents: 0,
        orders: [],
      };
      dayGroup.studentsMap.set(key, dayStu);
    }
    dayStu.subtotal_cents += order.total_cents;
    dayStu.orders.push(orderEntry);
  }

  const daily_breakdown: WeeklyStatementDayGroup[] = Array.from(byDay.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      total_cents: d.total_cents,
      students: Array.from(d.studentsMap.values()),
    }));

  return {
    students_breakdown: Array.from(byStudent.values()),
    daily_breakdown,
  };
}

export function getWeeklyStatement(
  db: Database.Database,
  familyId: number,
  weekStart: string,
  weekEnd: string
): WeeklyStatement {
  const family = db
    .prepare('SELECT * FROM v_family_balances WHERE id = ?')
    .get(familyId) as FamilyBalanceRow | undefined;

  if (!family) {
    throw Object.assign(new Error(`Familia #${familyId} no encontrada.`), { statusCode: 404 });
  }

  const startBoundary = `${weekStart} 00:00:00`;
  const endBoundary = `${weekEnd} 23:59:59`;

  const priorCredits = (
    db
      .prepare(`
        SELECT COALESCE(SUM(total_cents), 0) AS total
        FROM orders
        WHERE family_id = ?
          AND payment_status = 'C'
          AND fulfillment_status != 'CANCELLED'
          AND consumed_at < ?
      `)
      .get(familyId, startBoundary) as { total: number }
  ).total;

  const priorPayments = (
    db
      .prepare(`
        SELECT COALESCE(SUM(amount_cents), 0) AS total
        FROM payments
        WHERE family_id = ?
          AND paid_at < ?
      `)
      .get(familyId, startBoundary) as { total: number }
  ).total;

  const previousBalanceCents = family.initial_balance_cents + priorCredits - priorPayments;

  const weekOrders = db
    .prepare(`
      SELECT o.*, s.full_name AS student_name, s.grade AS student_grade, s.section AS student_section
      FROM orders o
      LEFT JOIN students s ON s.id = o.student_id
      WHERE o.family_id = ?
        AND o.payment_status = 'C'
        AND o.fulfillment_status != 'CANCELLED'
        AND o.consumed_at >= ?
        AND o.consumed_at <= ?
      ORDER BY o.consumed_at ASC, o.id ASC
    `)
    .all(familyId, startBoundary, endBoundary) as StatementOrderRow[];

  const weekPayments = db
    .prepare(`
      SELECT *
      FROM payments
      WHERE family_id = ?
        AND paid_at >= ?
        AND paid_at <= ?
      ORDER BY paid_at ASC, id ASC
    `)
    .all(familyId, startBoundary, endBoundary) as Payment[];

  const dispatch = db
    .prepare(`
      SELECT *
      FROM weekly_statement_dispatches
      WHERE family_id = ? AND week_start = ? AND week_end = ?
    `)
    .get(familyId, weekStart, weekEnd) as WeeklyStatementDispatch | undefined;

  const weekConsumptionCents = weekOrders.reduce((sum, o) => sum + o.total_cents, 0);
  const subtotalWithPreviousCents = previousBalanceCents + weekConsumptionCents;
  const weekPaymentsCents = weekPayments.reduce((sum, p) => sum + p.amount_cents, 0);
  const totalDueCents = subtotalWithPreviousCents - weekPaymentsCents;
  const availableCreditCents = totalDueCents < 0 ? Math.abs(totalDueCents) : 0;

  const itemsByOrder = new Map<number, OrderItem[]>();
  const orderIds = weekOrders.map((o) => o.id);
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(', ');
    const allItems = db
      .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`)
      .all(...orderIds) as OrderItem[];
    for (const item of allItems) {
      const arr = itemsByOrder.get(item.order_id);
      if (arr) arr.push(item);
      else itemsByOrder.set(item.order_id, [item]);
    }
  }

  const { students_breakdown, daily_breakdown } = buildStatementBreakdowns(
    family,
    weekOrders,
    itemsByOrder
  );

  return {
    family,
    week_start: weekStart,
    week_end: weekEnd,
    previous_balance_cents: previousBalanceCents,
    week_consumption_cents: weekConsumptionCents,
    subtotal_with_previous_cents: subtotalWithPreviousCents,
    week_payments_cents: weekPaymentsCents,
    total_due_cents: totalDueCents,
    available_credit_cents: availableCreditCents,
    dispatched: dispatch?.sent === 1,
    dispatched_at: dispatch?.sent === 1 ? dispatch.sent_at : null,
    students_breakdown,
    daily_breakdown,
    payments: weekPayments,
  };
}

export function getWeekRangeForDate(date: Date = new Date()): {
  weekStart: string;
  weekEnd: string;
  isMonday: boolean;
} {
  const day = date.getDay(); // 0=Sun, 1=Mon ... 6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() + diffToMonday);
  const saturday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 5);

  const fmt = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  return {
    weekStart: fmt(monday),
    weekEnd: fmt(saturday),
    isMonday: day === 1,
  };
}

/**
 * Automatically resets the active weekly dispatch cycle when entering a new Monday-Saturday week,
 * ensuring all families start as "not sent" each Monday while preserving historical week logs.
 */
export function ensureMondayDispatchCycle(
  db: Database.Database,
  referenceDate: Date = new Date()
): { weekStart: string; weekEnd: string; wasReset: boolean } {
  const { weekStart, weekEnd } = getWeekRangeForDate(referenceDate);
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'last_dispatch_reset_week'")
    .get() as { value: string } | undefined;

  if (row?.value === weekStart) {
    return { weekStart, weekEnd, wasReset: false };
  }

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE weekly_statement_dispatches
      SET sent = 0, sent_at = NULL
      WHERE week_start = ? AND week_end = ?
    `).run(weekStart, weekEnd);

    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES ('last_dispatch_reset_week', ?, datetime('now', '-6 hours'))
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = datetime('now', '-6 hours')
    `).run(weekStart);

    recordAuditLog(
      db,
      'SYSTEM',
      'MONDAY_DISPATCH_CYCLE_RESET',
      'dispatch',
      weekStart,
      `Nuevo ciclo semanal (${weekStart} al ${weekEnd}): envíos iniciados como pendientes`
    );
  });

  tx();
  return { weekStart, weekEnd, wasReset: true };
}

export function resetWeeklyDispatches(
  db: Database.Database,
  weekStart: string,
  weekEnd: string
): number {
  const res = db
    .prepare(`
      UPDATE weekly_statement_dispatches
      SET sent = 0, sent_at = NULL
      WHERE week_start = ? AND week_end = ?
    `)
    .run(weekStart, weekEnd);
  return res.changes;
}

/**
 * Computes weekly statements for all active/relevant families in 6 bulk SQL queries (scales cleanly to 1000+ accounts).
 */
export function listWeeklyStatements(
  db: Database.Database,
  weekStart: string,
  weekEnd: string
): Array<WeeklyStatement & { whatsapp_text: string }> {
  const startBoundary = `${weekStart} 00:00:00`;
  const endBoundary = `${weekEnd} 23:59:59`;

  const families = db
    .prepare('SELECT * FROM v_family_balances ORDER BY guardian_name ASC')
    .all() as FamilyBalanceRow[];

  const priorCreditMap = new Map<number, number>();
  for (const r of db
    .prepare(`
      SELECT family_id, COALESCE(SUM(total_cents), 0) AS total
      FROM orders
      WHERE family_id IS NOT NULL
        AND payment_status = 'C'
        AND fulfillment_status != 'CANCELLED'
        AND consumed_at < ?
      GROUP BY family_id
    `)
    .all(startBoundary) as Array<{ family_id: number; total: number }>) {
    priorCreditMap.set(r.family_id, r.total);
  }

  const priorPaymentMap = new Map<number, number>();
  for (const r of db
    .prepare(`
      SELECT family_id, COALESCE(SUM(amount_cents), 0) AS total
      FROM payments
      WHERE paid_at < ?
      GROUP BY family_id
    `)
    .all(startBoundary) as Array<{ family_id: number; total: number }>) {
    priorPaymentMap.set(r.family_id, r.total);
  }

  const weekOrders = db
    .prepare(`
      SELECT o.*, s.full_name AS student_name, s.grade AS student_grade, s.section AS student_section
      FROM orders o
      LEFT JOIN students s ON s.id = o.student_id
      WHERE o.family_id IS NOT NULL
        AND o.payment_status = 'C'
        AND o.fulfillment_status != 'CANCELLED'
        AND o.consumed_at >= ?
        AND o.consumed_at <= ?
      ORDER BY o.consumed_at ASC, o.id ASC
    `)
    .all(startBoundary, endBoundary) as Array<
      Order & { student_name: string | null; student_grade: string | null; student_section: string | null }
    >;

  const orderIds = weekOrders.map((o) => o.id);
  const itemsByOrder = new Map<number, OrderItem[]>();
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(', ');
    const allItems = db
      .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`)
      .all(...orderIds) as OrderItem[];
    for (const item of allItems) {
      const arr = itemsByOrder.get(item.order_id);
      if (arr) arr.push(item);
      else itemsByOrder.set(item.order_id, [item]);
    }
  }

  const ordersByFamily = new Map<number, typeof weekOrders>();
  for (const order of weekOrders) {
    if (!order.family_id) continue;
    const arr = ordersByFamily.get(order.family_id);
    if (arr) arr.push(order);
    else ordersByFamily.set(order.family_id, [order]);
  }

  const weekPaymentsByFamily = new Map<number, Payment[]>();
  for (const p of db
    .prepare(`
      SELECT *
      FROM payments
      WHERE paid_at >= ? AND paid_at <= ?
      ORDER BY paid_at ASC, id ASC
    `)
    .all(startBoundary, endBoundary) as Payment[]) {
    const arr = weekPaymentsByFamily.get(p.family_id);
    if (arr) arr.push(p);
    else weekPaymentsByFamily.set(p.family_id, [p]);
  }

  const dispatchMap = new Map<number, WeeklyStatementDispatch>();
  for (const d of db
    .prepare(`
      SELECT *
      FROM weekly_statement_dispatches
      WHERE week_start = ? AND week_end = ?
    `)
    .all(weekStart, weekEnd) as WeeklyStatementDispatch[]) {
    dispatchMap.set(d.family_id, d);
  }

  const results: Array<WeeklyStatement & { whatsapp_text: string }> = [];

  for (const family of families) {
    const previousBalanceCents =
      family.initial_balance_cents +
      (priorCreditMap.get(family.id) || 0) -
      (priorPaymentMap.get(family.id) || 0);

    const fOrders = ordersByFamily.get(family.id) || [];
    const fPayments = weekPaymentsByFamily.get(family.id) || [];
    const weekConsumptionCents = fOrders.reduce((s, o) => s + o.total_cents, 0);
    const subtotalWithPreviousCents = previousBalanceCents + weekConsumptionCents;
    const weekPaymentsCents = fPayments.reduce((s, p) => s + p.amount_cents, 0);
    const totalDueCents = subtotalWithPreviousCents - weekPaymentsCents;

    if (
      weekConsumptionCents === 0 &&
      previousBalanceCents === 0 &&
      weekPaymentsCents === 0 &&
      totalDueCents === 0
    ) {
      continue;
    }

    const { students_breakdown, daily_breakdown } = buildStatementBreakdowns(
      family,
      fOrders,
      itemsByOrder
    );

    const dispatch = dispatchMap.get(family.id);
    const statement: WeeklyStatement = {
      family,
      week_start: weekStart,
      week_end: weekEnd,
      previous_balance_cents: previousBalanceCents,
      week_consumption_cents: weekConsumptionCents,
      subtotal_with_previous_cents: subtotalWithPreviousCents,
      week_payments_cents: weekPaymentsCents,
      total_due_cents: totalDueCents,
      available_credit_cents: totalDueCents < 0 ? Math.abs(totalDueCents) : 0,
      dispatched: dispatch?.sent === 1,
      dispatched_at: dispatch?.sent === 1 ? dispatch.sent_at : null,
      students_breakdown,
      daily_breakdown,
      payments: fPayments,
    };

    results.push({
      ...statement,
      whatsapp_text: formatWeeklyStatementWhatsApp(statement),
    });
  }

  return results;
}

export function setWeeklyStatementDispatch(
  db: Database.Database,
  familyId: number,
  weekStart: string,
  weekEnd: string,
  sent: boolean,
  notes: string = ''
): WeeklyStatementDispatch {
  const statement = getWeeklyStatement(db, familyId, weekStart, weekEnd);
  const sentAt = sent ? formatLocalDateTime() : null;

  db.prepare(`
    INSERT INTO weekly_statement_dispatches (
      family_id, week_start, week_end, sent, sent_at, total_due_cents_snapshot, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(family_id, week_start, week_end) DO UPDATE SET
      sent = excluded.sent,
      sent_at = excluded.sent_at,
      total_due_cents_snapshot = excluded.total_due_cents_snapshot,
      notes = excluded.notes
  `).run(
    familyId,
    weekStart,
    weekEnd,
    sent ? 1 : 0,
    sentAt,
    statement.total_due_cents,
    notes.trim()
  );

  return db
    .prepare(`
      SELECT * FROM weekly_statement_dispatches
      WHERE family_id = ? AND week_start = ? AND week_end = ?
    `)
    .get(familyId, weekStart, weekEnd) as WeeklyStatementDispatch;
}

export function formatWeeklyStatementWhatsApp(statement: WeeklyStatement): string {
  const lines: string[] = [
    `*Franco's Cafetería and Catering*`,
    `Estado de cuenta semanal (${statement.week_start} al ${statement.week_end})`,
    `Cuenta: *${statement.family.guardian_name}* (${statement.family.account_code})`,
    '',
  ];

  for (const student of statement.students_breakdown) {
    const gradeLabel = student.grade
      ? ` (${student.grade}${student.section ? ` ${student.section}` : ''})`
      : '';
    lines.push(`*${student.student_name}*${gradeLabel}: ${formatCents(student.subtotal_cents)}`);
    for (const order of student.orders) {
      const dateStr = order.consumed_at.slice(0, 16);
      const itemSummary = order.items
        .map((it) => `${it.quantity}x ${it.product_name_snapshot}`)
        .join(', ');
      lines.push(`  • ${dateStr}: ${itemSummary} = ${formatCents(order.total_cents)}`);
    }
  }

  if (statement.daily_breakdown.length > 0) {
    lines.push('');
    lines.push('*Total por día:*');
    for (const day of statement.daily_breakdown) {
      const stuParts =
        day.students.length > 1
          ? ` (${day.students.map((s) => `${s.student_name.split(' ')[0]} ${formatCents(s.subtotal_cents)}`).join(', ')})`
          : '';
      lines.push(`  • ${day.date}: *${formatCents(day.total_cents)}*${stuParts}`);
    }
  }

  lines.push('');
  lines.push(`Consumo de la semana: ${formatCents(statement.week_consumption_cents)}`);
  lines.push(`Saldo anterior: ${formatCents(statement.previous_balance_cents)}`);
  lines.push(`Total (Semana + Saldo ant.): ${formatCents(statement.subtotal_with_previous_cents)}`);
  lines.push(`Abonos / Saldo disp.: ${formatCents(statement.week_payments_cents)}`);

  if (statement.available_credit_cents > 0) {
    lines.push(`*Nuevo saldo disponible a favor: ${formatCents(statement.available_credit_cents)}*`);
  } else {
    lines.push(`*Total a pagar: ${formatCents(statement.total_due_cents)}*`);
  }

  return lines.join('\n');
}

export function getDailyReport(db: Database.Database, date: string): DailyReport {
  const start = `${date} 00:00:00`;
  const end = `${date} 23:59:59`;

  const totals = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN payment_status = '/' AND fulfillment_status != 'CANCELLED' THEN total_cents ELSE 0 END), 0) AS cash_sales_cents,
        COALESCE(SUM(CASE WHEN payment_status = 'C' AND fulfillment_status != 'CANCELLED' THEN total_cents ELSE 0 END), 0) AS credit_sales_cents,
        COALESCE(SUM(CASE WHEN payment_status = 'P' AND fulfillment_status != 'CANCELLED' THEN total_cents ELSE 0 END), 0) AS pending_sales_cents,
        COALESCE(SUM(CASE WHEN fulfillment_status != 'CANCELLED' THEN 1 ELSE 0 END), 0) AS orders_count,
        COALESCE(SUM(CASE WHEN fulfillment_status = 'CANCELLED' THEN 1 ELSE 0 END), 0) AS cancelled_count
      FROM orders
      WHERE consumed_at >= ? AND consumed_at <= ?
    `)
    .get(start, end) as {
      cash_sales_cents: number;
      credit_sales_cents: number;
      pending_sales_cents: number;
      orders_count: number;
      cancelled_count: number;
    };

  const paymentsCollected = (
    db
      .prepare(`
        SELECT COALESCE(SUM(amount_cents), 0) AS total
        FROM payments
        WHERE paid_at >= ? AND paid_at <= ?
      `)
      .get(start, end) as { total: number }
  ).total;

  const topProducts = db
    .prepare(`
      SELECT
        oi.product_code_snapshot AS product_code,
        oi.product_name_snapshot AS product_name,
        SUM(oi.quantity) AS quantity_sold,
        SUM(oi.subtotal_cents) AS revenue_cents
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.consumed_at >= ? AND o.consumed_at <= ?
        AND o.fulfillment_status != 'CANCELLED'
      GROUP BY oi.product_code_snapshot, oi.product_name_snapshot
      ORDER BY quantity_sold DESC, revenue_cents DESC
      LIMIT 10
    `)
    .all(start, end) as DailyReport['top_products'];

  return {
    date,
    cash_sales_cents: totals.cash_sales_cents,
    credit_sales_cents: totals.credit_sales_cents,
    pending_sales_cents: totals.pending_sales_cents,
    total_sales_cents: totals.cash_sales_cents + totals.credit_sales_cents,
    payments_collected_cents: paymentsCollected,
    orders_count: totals.orders_count,
    cancelled_count: totals.cancelled_count,
    top_products: topProducts,
  };
}

export function listOverdueFamilies(
  db: Database.Database,
  weeksThreshold: number = 2
): FamilyBalanceRow[] {
  const days = weeksThreshold * 7;
  return db
    .prepare(`
      SELECT *
      FROM v_family_balances
      WHERE current_balance_cents > 0
        AND status != 'INACTIVE'
        AND (
          (last_payment_at IS NOT NULL AND julianday('now', 'localtime') - julianday(last_payment_at) >= ?)
          OR (last_payment_at IS NULL AND julianday('now', 'localtime') - julianday(COALESCE(last_credit_at, created_at)) >= ?)
        )
      ORDER BY current_balance_cents DESC
    `)
    .all(days, days) as FamilyBalanceRow[];
}
