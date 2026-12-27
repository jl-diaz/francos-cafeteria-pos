import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { backupDatabase, openDatabase } from '../src/db/connection.js';
import { initializeSchema } from '../src/db/schema.js';
import {
  createFamilyWithStudents,
  createOrder,
  formatCents,
  formatWeeklyStatementWhatsApp,
  getAllSettings,
  getFamilyWithDetails,
  getOrderWithDetails,
  getProductByCode,
  getWeeklyStatement,
  listFamiliesWithBalances,
  listOverdueFamilies,
  recordPayment,
  searchStudents,
  updateOrderPaymentStatus,
  upsertProduct,
} from '../src/db/repository.js';
import { buildOrderReceiptBytes } from '../src/hardware/thermalPrinter.js';
import { generateFamilyContractPdf, generateWeeklyStatementPdf } from '../src/pdf/pdfGenerator.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  REAL_CATALOG_CATEGORIES,
  REAL_CATALOG_PRODUCTS,
  seedDemoDataWithRealCatalog,
  seedRealCatalog,
} from '../src/db/catalog.js';

const openDbs: Database.Database[] = [];

function createTestDb(): Database.Database {
  const db = openDatabase(':memory:');
  openDbs.push(db);
  return db;
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('Franco\'s Cafetería POS SQLite Schema & Repository', () => {
  it('initializes schema, default settings, and idempotent seed data', () => {
    const db = createTestDb();

    const firstSeed = seedDatabase(db);
    expect(firstSeed.productsCount).toBe(15);
    expect(firstSeed.familiesCount).toBe(3);
    expect(firstSeed.studentsCount).toBe(6);

    // Running seedDatabase twice should not duplicate records
    const secondSeed = seedDatabase(db);
    expect(secondSeed).toEqual(firstSeed);

    const settings = db
      .prepare('SELECT key, value FROM settings')
      .all() as Array<{ key: string; value: string }>;
    const map = new Map(settings.map((s) => [s.key, s.value]));
    expect(map.get('parvularia_cutoff_time')).toBe('07:30');
    expect(map.get('printer_width_mm')).toBe('80');
  });

  it('stores prices in integer cents and prevents floating point drift', () => {
    const db = createTestDb();
    upsertProduct(db, {
      code: 'A1',
      name: 'Pupusa Queso',
      category: 'PUPUSAS_SNACKS',
      price_cents: 70,
    });
    upsertProduct(db, {
      code: 'A2',
      name: 'Jugo Natural',
      category: 'BEBIDAS',
      price_cents: 85,
    });

    const { family, students } = createFamilyWithStudents(db, {
      guardian_name: 'Familia Prueba',
      whatsapp: '7000-0000',
      students: [
        { full_name: 'Alumno Uno', grade: '4° Grado', school_level: 'CUARTO_A_BACHILLERATO' },
      ],
    });

    const { order } = createOrder(db, {
      student_id: students[0].id,
      payment_status: 'C',
      items: [
        { code: 'A1', quantity: 3 }, // 210
        { code: 'A2', quantity: 2 }, // 170
      ],
    });

    expect(order.total_cents).toBe(380);
    expect(formatCents(order.total_cents)).toBe('$3.80');

    const updatedFamily = listFamiliesWithBalances(db, 'Familia Prueba')[0];
    expect(updatedFamily.id).toBe(family.id);
    expect(updatedFamily.current_balance_cents).toBe(380);
  });

  it('enforces business constraints (credit requires family, suspended blocks credit)', () => {
    const db = createTestDb();
    upsertProduct(db, {
      code: '01',
      name: 'Pupusa FQ',
      category: 'PUPUSAS_SNACKS',
      price_cents: 60,
    });

    expect(() =>
      createOrder(db, {
        payment_status: 'C',
        items: [{ code: '01', quantity: 1 }],
      })
    ).toThrow(/requieren una familia/i);

    const { family, students } = createFamilyWithStudents(db, {
      guardian_name: 'Familia Mora',
      whatsapp: '7111-2222',
      students: [{ full_name: 'Carlos Mora', grade: '5° Grado', school_level: 'CUARTO_A_BACHILLERATO' }],
    });

    db.prepare("UPDATE families SET status = 'SUSPENDED' WHERE id = ?").run(family.id);

    expect(() =>
      createOrder(db, {
        student_id: students[0].id,
        payment_status: 'C',
        items: [{ code: '01', quantity: 2 }],
      })
    ).toThrow(/suspendida/i);

    // Walk-in cash sale '/' works without student/family and computes change
    const walkIn = createOrder(db, {
      payment_status: '/',
      cash_received_cents: 500,
      items: [{ code: '01', quantity: 3 }], // 180
    });
    expect(walkIn.order.total_cents).toBe(180);
    expect(walkIn.order.change_cents).toBe(320);
  });

  it('flags Parvularia/1° Ciclo orders after 07:30 cutoff as late orders', () => {
    const db = createTestDb();
    seedDatabase(db);

    const sophie = searchStudents(db, 'Sophie Esquivel')[0];
    expect(sophie).toBeDefined();

    const onTime = createOrder(db, {
      student_id: sophie.id,
      payment_status: 'C',
      order_type: 'RESERVA_PARVULARIA_1CICLO',
      delivery_time: '09:15',
      consumed_at: '2026-11-25 07:15:00',
      items: [{ code: '01', quantity: 1 }],
    });
    expect(onTime.order.is_late_order).toBe(0);

    const late = createOrder(db, {
      student_id: sophie.id,
      payment_status: 'C',
      order_type: 'RESERVA_PARVULARIA_1CICLO',
      delivery_time: '09:15',
      consumed_at: '2026-11-25 07:45:00',
      items: [{ code: '01', quantity: 1 }],
    });
    expect(late.order.is_late_order).toBe(1);
  });

  it('calculates weekly statement with carry-over, payments, prepaids, and WhatsApp summary', () => {
    const db = createTestDb();
    seedDatabase(db);

    // Familia Esquivel: initial_balance = 450 ($4.50), Sophie 2*60+85 = 205, Sebastian 300+75 = 375
    // Total consumption = 580 ($5.80), total due = 450 + 580 = 1030 ($10.30)
    const esquivel = listFamiliesWithBalances(db, 'Familia Esquivel')[0];
    expect(esquivel.current_balance_cents).toBe(1030);

    recordPayment(db, {
      family_id: esquivel.id,
      amount_cents: 500,
      method: 'TRANSFERENCIA',
      paid_at: '2026-11-25 14:00:00',
    });

    const statement = getWeeklyStatement(db, esquivel.id, '2026-11-23', '2026-11-28');
    expect(statement.previous_balance_cents).toBe(450);
    expect(statement.week_consumption_cents).toBe(580);
    expect(statement.subtotal_with_previous_cents).toBe(1030);
    expect(statement.week_payments_cents).toBe(500);
    expect(statement.total_due_cents).toBe(530);
    expect(statement.available_credit_cents).toBe(0);
    expect(statement.students_breakdown).toHaveLength(2);
    expect(statement.daily_breakdown).toHaveLength(1);
    expect(statement.daily_breakdown[0].date).toBe('2026-11-23');
    expect(statement.daily_breakdown[0].total_cents).toBe(580);
    expect(statement.daily_breakdown[0].students).toHaveLength(2);

    const whatsappText = formatWeeklyStatementWhatsApp(statement);
    expect(whatsappText).toContain('Familia Esquivel');
    expect(whatsappText).toContain('Sophie Esquivel');
    expect(whatsappText).toContain('Sebastián Esquivel');
    expect(whatsappText).toContain('Total por día');
    expect(whatsappText).toContain('2026-11-23');
    expect(whatsappText).toContain('$10.30');
    expect(whatsappText).toContain('$5.30');

    // Jesson Bonilla: prepaid $20.00 (2000), consumed $2.50 (250) -> available credit $17.50 (1750)
    const jesson = listFamiliesWithBalances(db, 'Jesson Bonilla')[0];
    const jessonStatement = getWeeklyStatement(db, jesson.id, '2026-11-23', '2026-11-28');
    expect(jessonStatement.total_due_cents).toBe(-1750);
    expect(jessonStatement.available_credit_cents).toBe(1750);
  });

  it('transitions pending orders (P) to credit (C) or paid (/) cleanly', () => {
    const db = createTestDb();
    seedDatabase(db);

    const maye = getFamilyWithDetails(db, listFamiliesWithBalances(db, 'Familia Maye')[0].id)!;
    const pendingOrder = maye.orders.find((o) => o.payment_status === 'P')!;
    expect(pendingOrder).toBeDefined();
    expect(maye.family.current_balance_cents).toBe(0);

    const updated = updateOrderPaymentStatus(db, pendingOrder.id, 'C');
    expect(updated.payment_status).toBe('C');

    const mayeAfter = listFamiliesWithBalances(db, 'Familia Maye')[0];
    expect(mayeAfter.current_balance_cents).toBe(pendingOrder.total_cents);
  });

  it('creates an online SQLite backup file and resolves products by code', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'francos-pos-test-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const backupDir = path.join(tmpDir, 'backups');

    const db = openDatabase(dbPath);
    openDbs.push(db);
    seedDatabase(db);

    expect(getProductByCode(db, '01')?.name).toBe('Pupusa Frijol con Queso');

    const backupFile = await backupDatabase(db, backupDir);
    expect(fs.existsSync(backupFile)).toBe(true);
    expect(fs.statSync(backupFile).size).toBeGreaterThan(0);

    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('flags accounts with initial carried balance and no orders/payments as overdue after threshold weeks', () => {
    const db = createTestDb();
    const { family } = createFamilyWithStudents(db, {
      guardian_name: 'Saldo Arrastre Antiguo',
      whatsapp: '7333-4444',
      initial_balance_cents: 1500,
      students: [{ full_name: 'Hijo Mora', grade: '5° Grado', school_level: 'CUARTO_A_BACHILLERATO' }],
    });

    db.prepare(`UPDATE families SET created_at = datetime('now', 'localtime', '-20 days') WHERE id = ?`).run(
      family.id
    );

    const overdue = listOverdueFamilies(db, 2);
    expect(overdue.some((f) => f.id === family.id)).toBe(true);
  });

  it('migrates legacy products table constraint and creates expected performance indexes', () => {
    const db = new Database(':memory:');
    openDbs.push(db);
    db.exec(`
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('DESAYUNOS', 'ALMUERZOS', 'PUPUSAS_SNACKS', 'BEBIDAS', 'COMBOS', 'COMPLEMENTOS')),
        price_cents INTEGER NOT NULL,
        is_quick_button INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      INSERT INTO products (code, name, category, price_cents) VALUES ('01', 'Pupusa Queso', 'PUPUSAS_SNACKS', 70);
    `);

    initializeSchema(db);

    const migrated = upsertProduct(db, {
      code: '99',
      name: 'Tres Leches',
      category: 'DESAYUNOS',
      price_cents: 150,
    });
    expect(migrated.code).toBe('99');
    expect(getProductByCode(db, '01')?.name).toBe('Pupusa Queso');

    const indexNames = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(indexNames).toContain('idx_orders_consumed_at');
    expect(indexNames).toContain('idx_orders_fulfillment_consumed');
    expect(indexNames).toContain('idx_students_family_active');
    expect(indexNames).toContain('idx_product_categories_sort');
  });

  it('stores extended family fields, builds blank/filled contract PDFs and weekly PDF, and prints student grade/section/delivery time on tickets', async () => {
    const db = createTestDb();
    seedDatabase(db);
    const settings = getAllSettings(db);

    expect(settings.business_slogan).toContain('alimenta el corazón');
    expect(settings.business_phone).toBe('7942-4666');
    expect(settings.business_owner).toBe('Maribel Hernandez Sosa');

    const created = createFamilyWithStudents(db, {
      guardian_name: 'Ana María López',
      dui: '01234567-8',
      whatsapp: '7777-8888',
      secondary_phone: '2222-1111',
      email: 'ana@ejemplo.com',
      address: 'Col. Escalón, San Salvador',
      payment_day: 'Lunes',
      credit_start_date: '2026-11-23',
      initial_balance_cents: 150,
      students: [
        {
          full_name: 'Mateo López',
          grade: '1° Grado',
          section: 'B',
          school_level: 'PRIMER_CICLO',
        },
        {
          full_name: 'Camila López',
          grade: '5° Grado',
          section: 'C',
          school_level: 'CUARTO_A_BACHILLERATO',
        },
      ],
    });

    expect(created.family.email).toBe('ana@ejemplo.com');
    expect(created.family.secondary_phone).toBe('2222-1111');
    expect(created.family.address).toBe('Col. Escalón, San Salvador');
    expect(created.family.payment_day).toBe('Lunes');
    expect(created.family.credit_start_date).toBe('2026-11-23');

    // Blank contract PDF + filled contract PDF + weekly statement PDF
    const blankPdf = await generateFamilyContractPdf(null, [], settings);
    expect(blankPdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const filledPdf = await generateFamilyContractPdf(created.family, created.students, settings);
    expect(filledPdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const { order: parvOrder } = createOrder(db, {
      student_id: created.students[0].id,
      payment_status: '/',
      order_type: 'RESERVA_PARVULARIA_1CICLO',
      delivery_time: '09:15',
      items: [{ code: '01', quantity: 1 }],
    });
    const { order: secondCycleOrder } = createOrder(db, {
      student_id: created.students[1].id,
      payment_status: 'C',
      order_type: 'RESERVA_4_BACHILLERATO',
      items: [{ code: '08', quantity: 1 }],
    });

    const parvDetailed = getOrderWithDetails(db, parvOrder.id)!;
    const secondDetailed = getOrderWithDetails(db, secondCycleOrder.id)!;

    const parvTicketText = buildOrderReceiptBytes(parvDetailed, settings).toString('latin1');
    expect(parvTicketText).toContain('Mateo');
    expect(parvTicketText).toContain('1');
    expect(parvTicketText).toContain('Secc. B');
    expect(parvTicketText).toContain('Hora entrega: 09:15');

    const secondTicketText = buildOrderReceiptBytes(secondDetailed, settings).toString('latin1');
    expect(secondTicketText).toContain('Camila');
    expect(secondTicketText).toContain('5');
    expect(secondTicketText).toContain('Secc. C');

    const stmt = getWeeklyStatement(db, created.family.id, '2026-11-23', '2026-11-28');
    const stmtPdf = await generateWeeklyStatementPdf(stmt, settings);
    expect(stmtPdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('seeds the real 183-product Franco catalog cleanly for production (init) and demo (seed) modes', () => {
    const prodDb = createTestDb();
    const count = seedRealCatalog(prodDb);
    expect(count).toBe(REAL_CATALOG_PRODUCTS.length);
    expect(count).toBe(183);

    const cats = prodDb
      .prepare('SELECT slug FROM product_categories ORDER BY sort_order ASC')
      .all() as Array<{ slug: string }>;
    expect(cats.map((c) => c.slug)).toEqual(REAL_CATALOG_CATEGORIES.map((c) => c.slug));

    // Production init keeps families and orders empty
    expect((prodDb.prepare('SELECT COUNT(*) c FROM families').get() as { c: number }).c).toBe(0);
    expect((prodDb.prepare('SELECT COUNT(*) c FROM orders').get() as { c: number }).c).toBe(0);

    // Idempotent second call
    expect(seedRealCatalog(prodDb)).toBe(183);

    // Demo mode populates sample families & orders on top of the 183 real products
    const demoDb = createTestDb();
    const demo = seedDemoDataWithRealCatalog(demoDb);
    expect(demo.productsCount).toBe(183);
    expect(demo.familiesCount).toBe(3);
    expect(demo.studentsCount).toBe(6);
  });
});
