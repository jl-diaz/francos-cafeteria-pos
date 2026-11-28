import http from 'node:http';
import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { resetAuthRateLimitForTests } from '../src/auth/pinAuth.js';
import { openDatabase } from '../src/db/connection.js';
import {
  createFamilyWithStudents,
  createOrder,
  ensureMondayDispatchCycle,
  listFamiliesWithBalances,
  listProducts,
  listWeeklyStatements,
  searchStudents,
  setWeeklyStatementDispatch,
} from '../src/db/repository.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp } from '../src/index.js';

const cleanups: Array<() => Promise<void>> = [];

async function startTestServer() {
  resetAuthRateLimitForTests();
  const db: Database.Database = openDatabase(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      })
  );

  return { baseUrl, db };
}

async function unlockAdmin(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  expect(res.status).toBe(200);
  return (await res.json()).token;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('Excel/CSV Importer, Monday Reset & Scalability', () => {
  it('previews CSV products without writing to DB and imports only after confirmation', async () => {
    const { baseUrl, db } = await startTestServer();
    const token = await unlockAdmin(baseUrl);

    // Spanish Excel CSV separated by semicolons + UTF-8 BOM + one invalid row + one update ('01')
    const csv =
      '\uFEFFcodigo;nombre;categoria;precio;boton_rapido;activo\n' +
      '01;Pupusa FQ Especial;Pupusas;0.80;SI;SI\n' +
      '99;Licuado de Mango;Bebidas;1.25;SI;SI\n' +
      ';Sin Codigo;Bebidas;1.00;SI;SI\n';

    // Unauthenticated preview must be rejected
    const unauth = await fetch(`${baseUrl}/api/import/products/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'menu.csv',
        contentBase64: Buffer.from(csv, 'utf8').toString('base64'),
      }),
    });
    expect(unauth.status).toBe(401);

    const previewRes = await fetch(`${baseUrl}/api/import/products/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        fileName: 'menu.csv',
        contentBase64: Buffer.from(csv, 'utf8').toString('base64'),
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();
    expect(preview.validCount).toBe(2);
    expect(preview.errorCount).toBe(1);
    expect(preview.rows[0].action).toBe('UPDATE');
    expect(preview.rows[1].action).toBe('CREATE');

    // Verify DB was NOT modified during preview
    expect(listProducts(db).find((p) => p.code === '99')).toBeUndefined();

    // Confirm import
    const confirmRes = await fetch(`${baseUrl}/api/import/products/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ rows: preview.rows }),
    });
    expect(confirmRes.status).toBe(201);
    const summary = await confirmRes.json();
    expect(summary).toEqual({ created: 1, updated: 1 });

    const updated01 = listProducts(db).find((p) => p.code === '01');
    const created99 = listProducts(db).find((p) => p.code === '99');
    expect(updated01?.price_cents).toBe(80);
    expect(created99?.name).toBe('Licuado de Mango');
  });

  it('previews and imports real .xlsx families grouping siblings under one family account', async () => {
    const { baseUrl, db } = await startTestServer();
    const token = await unlockAdmin(baseUrl);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Familias');
    sheet.addRow([
      'codigo_cuenta',
      'responsable',
      'whatsapp',
      'limite_semanal',
      'saldo_inicial',
      'alumno',
      'grado',
      'seccion',
      'nivel',
    ]);
    sheet.addRow([
      'FAM-050',
      'Familia Meléndez',
      '7555-1122',
      30,
      2.5,
      'Mateo Meléndez',
      'Kínder 5',
      'A',
      'Parvularia',
    ]);
    sheet.addRow([
      'FAM-050',
      'Familia Meléndez',
      '7555-1122',
      30,
      2.5,
      'Elena Meléndez',
      '5° Grado',
      'B',
      '4° a Bachillerato',
    ]);
    sheet.addRow([
      'FAM-051',
      'Rosa Pineda',
      '7444-3322',
      15,
      0,
      'Luis Pineda',
      '2° Grado',
      'A',
      '1° Ciclo',
    ]);

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

    const previewRes = await fetch(`${baseUrl}/api/import/families/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        fileName: 'familias.xlsx',
        contentBase64: buffer.toString('base64'),
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();
    expect(preview.familiesCount).toBe(2);
    expect(preview.studentsCount).toBe(3);
    expect(preview.errorCount).toBe(0);

    // Still 3 seeded families before confirm
    expect(listFamiliesWithBalances(db)).toHaveLength(3);

    const confirmRes = await fetch(`${baseUrl}/api/import/families/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ families: preview.families }),
    });
    expect(confirmRes.status).toBe(201);
    const result = await confirmRes.json();
    expect(result).toEqual({
      familiesCreated: 2,
      familiesUpdated: 0,
      studentsAdded: 3,
    });

    const melendez = listFamiliesWithBalances(db, 'Familia Meléndez')[0];
    expect(melendez.student_count).toBe(2);
    expect(melendez.initial_balance_cents).toBe(250);
  });

  it('resets weekly dispatches automatically on Monday while keeping past weeks intact', async () => {
    const { baseUrl, db } = await startTestServer();
    const token = await unlockAdmin(baseUrl);

    const esquivel = listFamiliesWithBalances(db, 'Familia Esquivel')[0];
    // Week 1: Nov 16 - Nov 21, 2026
    setWeeklyStatementDispatch(db, esquivel.id, '2026-11-16', '2026-11-21', true);

    // Simulate entering Monday Nov 23, 2026
    const resetResult = ensureMondayDispatchCycle(db, new Date(2026, 10, 23, 8, 0, 0));
    expect(resetResult.weekStart).toBe('2026-11-23');
    expect(resetResult.weekEnd).toBe('2026-11-28');
    expect(resetResult.wasReset).toBe(true);

    // Past week remains sent, new Monday week is pending
    const pastStmts = listWeeklyStatements(db, '2026-11-16', '2026-11-21');
    const newStmts = listWeeklyStatements(db, '2026-11-23', '2026-11-28');
    expect(pastStmts.find((s) => s.family.id === esquivel.id)?.dispatched).toBe(true);
    expect(newStmts.find((s) => s.family.id === esquivel.id)?.dispatched).toBe(false);

    // Mark current week sent, then verify Admin reset endpoint clears it back to false
    setWeeklyStatementDispatch(db, esquivel.id, '2026-11-23', '2026-11-28', true);
    const unauthReset = await fetch(`${baseUrl}/api/statements/weekly/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week_start: '2026-11-23', week_end: '2026-11-28' }),
    });
    expect(unauthReset.status).toBe(401);

    const authReset = await fetch(`${baseUrl}/api/statements/weekly/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ week_start: '2026-11-23', week_end: '2026-11-28' }),
    });
    expect(authReset.status).toBe(200);
    const afterReset = listWeeklyStatements(db, '2026-11-23', '2026-11-28');
    expect(afterReset.find((s) => s.family.id === esquivel.id)?.dispatched).toBe(false);
  });

  it('handles 200 families and 1000 orders quickly in bulk weekly statement generation', () => {
    const db = openDatabase(':memory:');
    seedDatabase(db);

    const insertTx = db.transaction(() => {
      for (let i = 1; i <= 200; i++) {
        const { students } = createFamilyWithStudents(db, {
          account_code: `SCALE-${String(i).padStart(3, '0')}`,
          guardian_name: `Familia Escala ${i}`,
          whatsapp: `7000-${String(i).padStart(4, '0')}`,
          students: [
            {
              full_name: `Estudiante ${i}A`,
              grade: '3° Grado',
              section: 'A',
              school_level: 'PRIMER_CICLO',
            },
            {
              full_name: `Estudiante ${i}B`,
              grade: '7° Grado',
              section: 'B',
              school_level: 'CUARTO_A_BACHILLERATO',
            },
          ],
        });

        for (let k = 0; k < 5; k++) {
          createOrder(db, {
            student_id: students[k % 2].id,
            payment_status: 'C',
            consumed_at: `2026-11-25 09:${String(k).padStart(2, '0')}:00`,
            items: [
              { code: '01', quantity: 1 },
              { code: '13', quantity: 1 },
            ],
          });
        }
      }
    });

    insertTx();

    const start = performance.now();
    const statements = listWeeklyStatements(db, '2026-11-23', '2026-11-28');
    const searchRes = searchStudents(db, 'Estudiante 150');
    const elapsedMs = performance.now() - start;

    expect(statements.length).toBeGreaterThanOrEqual(200);
    expect(searchRes.length).toBe(2);
    expect(elapsedMs).toBeLessThan(500);

    db.close();
  });
});
