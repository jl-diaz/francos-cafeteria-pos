import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { resetAuthRateLimitForTests } from '../src/auth/pinAuth.js';
import { openDatabase } from '../src/db/connection.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildDrawerKickBytes, openCashDrawer } from '../src/hardware/cashDrawer.js';
import {
  buildOrderReceiptBytes,
  buildTestReceiptBytes,
} from '../src/hardware/thermalPrinter.js';
import { extractTunnelUrl } from '../src/network/tunnelManager.js';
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

async function unlockAdmin(baseUrl: string, pin: string = '1234'): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.token;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('POS REST API & Security', () => {
  it('blocks sensitive credit/balance mutations without Admin PIN', async () => {
    const { baseUrl } = await startTestServer();

    // Unauthenticated attempt to create a family with fake negative balance must fail (401)
    const fakeFamRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guardian_name: 'Hacker',
        whatsapp: '7000-0000',
        initial_balance_cents: -50000,
        students: [{ full_name: 'Fake', grade: '1°', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(fakeFamRes.status).toBe(401);

    // Unauthenticated attempt to record fake payment must fail (401)
    const fakePayRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ family_id: 1, amount_cents: 50000 }),
    });
    expect(fakePayRes.status).toBe(401);

    // Unauthenticated attempt to update product price must fail (401)
    const fakeProdRes = await fetch(`${baseUrl}/api/products/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ price_cents: 1 }),
    });
    expect(fakeProdRes.status).toBe(401);

    // Unauthenticated attempt to manually open cash drawer must fail (401)
    const drawerRes = await fetch(`${baseUrl}/api/hardware/open-drawer`, {
      method: 'POST',
    });
    expect(drawerRes.status).toBe(401);

    // Never leaks admin_pin_hash in settings
    const settings = await fetch(`${baseUrl}/api/settings`).then((r) => r.json());
    expect(settings.admin_pin_hash).toBeUndefined();
  });

  it('supports Admin PIN unlock, PIN change verifying old PIN, and rate-limiting', async () => {
    const { baseUrl } = await startTestServer();

    // Changing PIN with wrong currentPin fails
    const wrongChange = await fetch(`${baseUrl}/api/auth/pin`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPin: '9999', newPin: '4321' }),
    });
    expect(wrongChange.status).toBe(401);

    // Changing PIN with correct currentPin ('1234') succeeds
    const okChange = await fetch(`${baseUrl}/api/auth/pin`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPin: '1234', newPin: '4321' }),
    });
    expect(okChange.status).toBe(200);

    // Old PIN no longer unlocks
    const oldUnlock = await fetch(`${baseUrl}/api/auth/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(oldUnlock.status).toBe(401);

    // New PIN unlocks
    const token = await unlockAdmin(baseUrl, '4321');
    const status = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { 'x-admin-token': token },
    }).then((r) => r.json());
    expect(status.unlocked).toBe(true);
    expect(status.isDefaultPin).toBe(false);

    // Lockout after 5 failed attempts
    for (let i = 0; i < 5; i++) {
      await fetch(`${baseUrl}/api/auth/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '0000' }),
      });
    }
    const lockedRes = await fetch(`${baseUrl}/api/auth/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '4321' }),
    });
    expect(lockedRes.status).toBe(429);
  });

  it('enforces weekly limit on credit orders unless authorized by Admin PIN, and protects cancellations', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    const famRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Familia Limite',
        whatsapp: '7222-3333',
        weekly_limit_cents: 200, // $2.00
        students: [{ full_name: 'Ana Limite', grade: '4° Grado', school_level: 'CUARTO_A_BACHILLERATO' }],
      }),
    });
    expect(famRes.status).toBe(201);
    const { students } = await famRes.json();

    // Order of $3.00 (code '08') exceeds $2.00 limit -> rejected for non-admin
    const blockedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        student_id: students[0].id,
        payment_status: 'C',
        items: [{ code: '08', quantity: 1 }],
      }),
    });
    expect(blockedRes.status).toBe(403);

    // With Admin token + allow_limit_override, succeeds
    const overrideRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        student_id: students[0].id,
        payment_status: 'C',
        allow_limit_override: true,
        items: [{ code: '08', quantity: 1 }],
      }),
    });
    expect(overrideRes.status).toBe(201);
    const createdOrder = await overrideRes.json();

    // Cancelling an order without Admin PIN fails (401)
    const unauthCancel = await fetch(`${baseUrl}/api/orders/${createdOrder.id}/fulfillment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fulfillment_status: 'CANCELLED' }),
    });
    expect(unauthCancel.status).toBe(401);

    // Cancelling with Admin PIN succeeds
    const authCancel = await fetch(`${baseUrl}/api/orders/${createdOrder.id}/fulfillment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ fulfillment_status: 'CANCELLED' }),
    });
    expect(authCancel.status).toBe(200);
  });

  it('edits families and students, records payments, and tracks Saturday WhatsApp dispatches', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    const famRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Familia Rivera',
        whatsapp: '7777-8888',
        dui: '01234567-9',
        weekly_limit_cents: 3000,
        students: [
          {
            full_name: 'Lucía Rivera',
            grade: '1° Grado',
            section: 'A',
            school_level: 'PRIMER_CICLO',
          },
        ],
      }),
    });
    expect(famRes.status).toBe(201);
    const { family, students } = await famRes.json();

    // Edit family and student
    const editFam = await fetch(`${baseUrl}/api/families/${family.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ whatsapp: '7999-0000', weekly_limit_cents: 4000 }),
    });
    expect(editFam.status).toBe(200);
    expect((await editFam.json()).whatsapp).toBe('7999-0000');

    const editStudent = await fetch(`${baseUrl}/api/students/${students[0].id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ grade: '2° Grado', section: 'B' }),
    });
    expect(editStudent.status).toBe(200);
    expect((await editStudent.json()).grade).toBe('2° Grado');

    // Create order & payment (server stamps today's local date)
    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        student_id: students[0].id,
        payment_status: 'C',
        items: [{ code: '08', quantity: 1 }], // $3.00
      }),
    });
    expect(orderRes.status).toBe(201);
    const createdOrder = await orderRes.json();
    const orderDate = createdOrder.consumed_at.slice(0, 10);

    const payRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        family_id: family.id,
        amount_cents: 100,
        method: 'EFECTIVO',
      }),
    });
    expect(payRes.status).toBe(201);

    // Mark WhatsApp dispatch sent
    const dispatchRes = await fetch(`${baseUrl}/api/statements/weekly/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        family_id: family.id,
        week_start: orderDate,
        week_end: orderDate,
        sent: true,
      }),
    });
    expect(dispatchRes.status).toBe(200);

    const stmt = await fetch(
      `${baseUrl}/api/statements/weekly?familyId=${family.id}&weekStart=${orderDate}&weekEnd=${orderDate}`
    ).then((r) => r.json());
    expect(stmt.total_due_cents).toBe(200);
    expect(stmt.dispatched).toBe(true);
    expect(stmt.dispatched_at).toBeTruthy();
  });

  it('generates valid ESC/POS drawer kick bytes and degrades gracefully when unconfigured', async () => {
    const { baseUrl, db } = await startTestServer();
    expect(Array.from(buildDrawerKickBytes('2'))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
    expect(Array.from(buildDrawerKickBytes('5'))).toEqual([0x1b, 0x70, 0x01, 0x19, 0xfa]);

    const directResult = await openCashDrawer(db);
    expect(directResult.triggered).toBe(false);

    const token = await unlockAdmin(baseUrl, '1234');
    const res = await fetch(`${baseUrl}/api/hardware/open-drawer`, {
      method: 'POST',
      headers: { 'x-admin-token': token },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe('DISABLED');

    // Test NETWORK_TCP mode (SAT 22T UE Ethernet port 9100)
    const receivedChunks: Buffer[] = [];
    const tcpServer = net.createServer((socket) => {
      socket.on('data', (chunk) => receivedChunks.push(chunk));
    });
    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', () => resolve()));
    const tcpPort = (tcpServer.address() as AddressInfo).port;

    try {
      await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
        body: JSON.stringify({
          drawer_mode: 'NETWORK_TCP',
          drawer_target: `127.0.0.1:${tcpPort}`,
          drawer_pin_channel: '2',
        }),
      });

      const tcpRes = await fetch(`${baseUrl}/api/hardware/open-drawer`, {
        method: 'POST',
        headers: { 'x-admin-token': token },
      });
      expect(tcpRes.status).toBe(200);
      const tcpBody = await tcpRes.json();
      expect(tcpBody.triggered).toBe(true);
      expect(tcpBody.mode).toBe('NETWORK_TCP');

      await new Promise((r) => setTimeout(r, 40));
      const allBytes = Buffer.concat(receivedChunks);
      expect(Array.from(allBytes)).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
    } finally {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }
  });

  it('enforces single-person rule for INDIVIDUAL accounts and allows PERSONAL without grade', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    // Individual account with 2 students must be rejected
    const multiIndividual = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Cuenta Indiv Inválida',
        whatsapp: '7111-0000',
        account_type: 'INDIVIDUAL',
        students: [
          { full_name: 'Uno', grade: '1° Grado', school_level: 'PRIMER_CICLO' },
          { full_name: 'Dos', grade: '2° Grado', school_level: 'PRIMER_CICLO' },
        ],
      }),
    });
    expect(multiIndividual.status).toBe(400);

    // Docente / Personal account without grade succeeds
    const teacherRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Prof. Mario Díaz',
        whatsapp: '7490-6245',
        relationship: 'Cuenta Propia (Docente / Personal)',
        account_type: 'INDIVIDUAL',
        students: [
          { full_name: 'Mario Díaz', grade: '', section: 'A', school_level: 'PERSONAL' },
        ],
      }),
    });
    expect(teacherRes.status).toBe(201);
    const teacherBody = await teacherRes.json();
    expect(teacherBody.students[0].grade).toBe('Docente / Personal');
    expect(teacherBody.students[0].section).toBe('');

    // Adding a second student to that Individual account must be rejected
    const secondStudentRes = await fetch(
      `${baseUrl}/api/families/${teacherBody.family.id}/students`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
        body: JSON.stringify({
          full_name: 'Otro Alumno',
          grade: '3° Grado',
          school_level: 'PRIMER_CICLO',
        }),
      }
    );
    expect(secondStudentRes.status).toBe(400);
  });

  it('builds minimalist ESC/POS receipts and prints to SAT 22T UE over TCP without opening drawer on transfer', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    // Minimalist receipt content verification (cafeteria data, items+price, total, payment method + auto-cut)
    const testBytes = buildTestReceiptBytes({
      business_name: "Franco's Cafetería y Catering",
      school_name: 'Colegio García Flamenco',
      city: 'San Salvador, El Salvador',
      printer_width_mm: '80',
    });
    expect(testBytes.subarray(testBytes.length - 4)).toEqual(Buffer.from([0x1d, 0x56, 0x42, 0x00]));

    const tcpChunks: Buffer[] = [];
    const tcpServer = net.createServer((socket) => {
      socket.on('data', (chunk) => tcpChunks.push(chunk));
    });
    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', () => resolve()));
    const tcpPort = (tcpServer.address() as AddressInfo).port;

    try {
      // Unauthenticated print-test must fail (401)
      const unauthTestPrint = await fetch(`${baseUrl}/api/hardware/print-test`, { method: 'POST' });
      expect(unauthTestPrint.status).toBe(401);

      await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
        body: JSON.stringify({
          drawer_mode: 'NETWORK_TCP',
          drawer_target: `127.0.0.1:${tcpPort}`,
          drawer_pin_channel: '2',
          printer_width_mm: '80',
          auto_open_drawer_on_cash: '1',
          auto_print_receipt: '1',
        }),
      });

      const printTestRes = await fetch(`${baseUrl}/api/hardware/print-test`, {
        method: 'POST',
        headers: { 'x-admin-token': token },
      });
      expect(printTestRes.status).toBe(200);
      const printTestBody = await printTestRes.json();
      expect(printTestBody.printed).toBe(true);

      tcpChunks.length = 0;

      // Transfer order ('/' + TRANSFERENCIA): auto-prints receipt but must NOT open cash drawer
      const transferRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_status: '/',
          payment_method: 'TRANSFERENCIA',
          items: [{ code: '01', quantity: 2 }],
        }),
      });
      expect(transferRes.status).toBe(201);
      const transferOrder = await transferRes.json();
      expect(transferOrder.drawer).toBeNull();
      expect(transferOrder.printer.printed).toBe(true);
      expect(transferOrder.printed_receipt).toBe(1);

      await new Promise((r) => setTimeout(r, 40));
      const transferBuf = Buffer.concat(tcpChunks);
      // Must NOT contain drawer kick sequence ESC p 0 25 250
      expect(transferBuf.includes(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]))).toBe(false);
      // Contains payment method & partial cut
      expect(transferBuf.toString('latin1')).toContain('Contado (Transferencia)');
      expect(transferBuf.subarray(transferBuf.length - 4)).toEqual(
        Buffer.from([0x1d, 0x56, 0x42, 0x00])
      );

      // Verify buildOrderReceiptBytes directly handles minimal fields cleanly without extra clutter
      const customReceipt = buildOrderReceiptBytes(transferOrder, {
        business_name: "Franco's Cafetería y Catering",
        school_name: 'Colegio García Flamenco',
        city: 'San Salvador',
        printer_width_mm: '58',
      });
      const latin = customReceipt.toString('latin1');
      expect(latin).toContain('TOTAL');
      expect(latin).toContain('$1.20');
      expect(latin).not.toContain('RESERVA');

      // Manual cashier re-print endpoint without Admin PIN succeeds and sets printed_receipt = 1
      tcpChunks.length = 0;
      const pendingRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_status: 'P',
          items: [{ code: '01', quantity: 1 }],
        }),
      });
      expect(pendingRes.status).toBe(201);
      const pendingOrder = await pendingRes.json();

      tcpChunks.length = 0;
      const manualPrint = await fetch(`${baseUrl}/api/hardware/print-order/${pendingOrder.id}`, {
        method: 'POST',
      });
      expect(manualPrint.status).toBe(200);
      const manualBody = await manualPrint.json();
      expect(manualBody.printed).toBe(true);
      expect(manualBody.order.printed_receipt).toBe(1);
    } finally {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }
  });

  it('masks DUI for cashier, requires Admin PIN for full contract PDF, and generates weekly statement PDFs', async () => {
    const { baseUrl } = await startTestServer();
    const cashierFamilies = await fetch(`${baseUrl}/api/families`).then((r) => r.json());
    const esquivel = cashierFamilies.find((f: { account_code: string }) => f.account_code === 'FAM-001');
    expect(esquivel).toBeDefined();
    expect(esquivel.dui).toBe('****-2');

    // Unauthenticated contract PDF must fail (401)
    const unauthContract = await fetch(`${baseUrl}/api/families/${esquivel.id}/contract.pdf`);
    expect(unauthContract.status).toBe(401);

    // Authenticated Admin sees full DUI and downloads contract PDF
    const token = await unlockAdmin(baseUrl, '1234');
    const adminDetails = await fetch(`${baseUrl}/api/families/${esquivel.id}`, {
      headers: { 'x-admin-token': token },
    }).then((r) => r.json());
    expect(adminDetails.family.dui).toBe('04128945-2');

    const contractRes = await fetch(`${baseUrl}/api/families/${esquivel.id}/contract.pdf`, {
      headers: { 'x-admin-token': token },
    });
    expect(contractRes.status).toBe(200);
    expect(contractRes.headers.get('content-type')).toContain('application/pdf');
    expect(contractRes.headers.get('content-disposition')).toContain('Contrato-FAM-001.pdf');
    const contractBuf = Buffer.from(await contractRes.arrayBuffer());
    expect(contractBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(contractBuf.length).toBeGreaterThan(2000);

    // Weekly WhatsApp Statement PDF remains downloadable in Turno Caja
    const stmtPdfRes = await fetch(
      `${baseUrl}/api/statements/weekly/${esquivel.id}.pdf?weekStart=2026-11-23&weekEnd=2026-11-28`
    );
    expect(stmtPdfRes.status).toBe(200);
    expect(stmtPdfRes.headers.get('content-type')).toContain('application/pdf');
    expect(stmtPdfRes.headers.get('content-disposition')).toContain(
      'Estado-Cuenta-FAM-001-2026-11-23.pdf'
    );
    const stmtBuf = Buffer.from(await stmtPdfRes.arrayBuffer());
    expect(stmtBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(stmtBuf.length).toBeGreaterThan(2000);
  });

  it('revokes Admin tokens on PIN change, blocks order un-cancellation, validates settings, and enforces INDIVIDUAL reactivation rule', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    // Change PIN -> previous token must immediately become invalid
    const changeRes = await fetch(`${baseUrl}/api/auth/pin`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPin: '1234', newPin: '5678' }),
    });
    expect(changeRes.status).toBe(200);

    const staleAuthCheck = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { 'x-admin-token': token },
    }).then((r) => r.json());
    expect(staleAuthCheck.unlocked).toBe(false);

    const newToken = await unlockAdmin(baseUrl, '5678');

    // Create & cancel order -> cannot be reactivated even by Admin
    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payment_status: '/', items: [{ code: '01', quantity: 1 }] }),
    });
    const order = await orderRes.json();
    await fetch(`${baseUrl}/api/orders/${order.id}/fulfillment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': newToken },
      body: JSON.stringify({ fulfillment_status: 'CANCELLED' }),
    });

    const unauthReactivate = await fetch(`${baseUrl}/api/orders/${order.id}/fulfillment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fulfillment_status: 'DELIVERED' }),
    });
    expect(unauthReactivate.status).toBe(401);

    const adminReactivate = await fetch(`${baseUrl}/api/orders/${order.id}/fulfillment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': newToken },
      body: JSON.stringify({ fulfillment_status: 'DELIVERED' }),
    });
    expect(adminReactivate.status).toBe(400);

    // Invalid settings rejected
    const badSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': newToken },
      body: JSON.stringify({ suspension_weeks_threshold: '-2' }),
    });
    expect(badSettings.status).toBe(400);

    const badShare = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': newToken },
      body: JSON.stringify({
        drawer_mode: 'PRINTER_SHARE',
        drawer_target: '\\\\localhost\\SAT22T&calc',
      }),
    });
    expect(badShare.status).toBe(400);

    // External CORS origin blocked
    const badCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-site.example' },
    });
    expect(badCors.status).toBe(403);

    // Non-colliding FAM code generation after importing out-of-sequence FAM-004
    const fam4 = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': newToken },
      body: JSON.stringify({
        account_code: 'FAM-004',
        guardian_name: 'Cuenta Salto',
        whatsapp: '7111-1111',
        students: [{ full_name: 'Salto Uno', grade: '1° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(fam4.status).toBe(201);

    const famAuto = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': newToken },
      body: JSON.stringify({
        guardian_name: 'Cuenta Auto',
        whatsapp: '7222-2222',
        students: [{ full_name: 'Auto Uno', grade: '2° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(famAuto.status).toBe(201);
    const famAutoBody = await famAuto.json();
    expect(famAutoBody.family.account_code).toBe('FAM-005');
  });

  it('protects settled cash orders and backups with Admin PIN and imports PERSONAL accounts without grade', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    // Unauthenticated backup rejected (401)
    const unauthBackup = await fetch(`${baseUrl}/api/backup`, { method: 'POST' });
    expect(unauthBackup.status).toBe(401);

    // Settled cash order '/' cannot be flipped to 'P' without Admin PIN
    const cashOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payment_status: '/',
        items: [{ code: '01', quantity: 1 }],
      }),
    });
    expect(cashOrderRes.status).toBe(201);
    const cashOrder = await cashOrderRes.json();

    const unauthFlip = await fetch(`${baseUrl}/api/orders/${cashOrder.id}/payment-status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payment_status: 'P' }),
    });
    expect(unauthFlip.status).toBe(401);

    // CSV Import of PERSONAL / Docente row without grade succeeds on preview & confirm
    const csv =
      'codigo_cuenta,responsable,whatsapp,tipo_cuenta,limite_semanal,alumno,grado,nivel\n' +
      'FAM-090,Prof. Elena Cruz,7012-3456,INDIVIDUAL,20.00,Elena Cruz,,PERSONAL\n';
    const previewRes = await fetch(`${baseUrl}/api/import/families/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        fileName: 'docentes.csv',
        contentBase64: Buffer.from(csv, 'utf8').toString('base64'),
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();
    expect(preview.errorCount).toBe(0);
    expect(preview.familiesCount).toBe(1);
    expect(preview.families[0].students[0].school_level).toBe('PERSONAL');

    const confirmRes = await fetch(`${baseUrl}/api/import/families/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ families: preview.families }),
    });
    expect(confirmRes.status).toBe(201);

    // Non-existent existingFamilyId on import confirm returns 404 cleanly
    const missingUpdateRes = await fetch(`${baseUrl}/api/import/families/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        families: [
          {
            ...preview.families[0],
            action: 'UPDATE',
            existingFamilyId: 999999,
          },
        ],
      }),
    });
    expect(missingUpdateRes.status).toBe(404);

    // Backup returns only filename (no absolute OS path exposure)
    const backupRes = await fetch(`${baseUrl}/api/backup`, {
      method: 'POST',
      headers: { 'x-admin-token': token },
    });
    expect(backupRes.status).toBe(201);
    const backupBody = await backupRes.json();
    expect(backupBody.file).toMatch(/^francos-pos-\d{4}-\d{2}-\d{2}_.*\.sqlite$/);
    expect(backupBody.file).not.toMatch(/[\\/]/);
    const createdBackup = path.resolve(process.cwd(), 'backups', backupBody.file);
    if (fs.existsSync(createdBackup)) {
      fs.rmSync(createdBackup, { force: true });
    }
  });

  it('manages custom food categories, filters orders by fulfillment status, and gates mobile tunnel routes with Admin PIN', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    // Unauthenticated category mutation & tunnel inspection blocked
    const unauthCat = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Postres' }),
    });
    expect(unauthCat.status).toBe(401);

    const unauthTunnel = await fetch(`${baseUrl}/api/tunnel/status`);
    expect(unauthTunnel.status).toBe(401);

    // Create custom category, assign product to it, verify deletion protection, then reassign & delete
    const createCatRes = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ name: 'Panadería Artesanal' }),
    });
    expect(createCatRes.status).toBe(201);
    const createdCat = await createCatRes.json();
    expect(createdCat.slug).toBe('PANADERIA_ARTESANAL');

    const createProdRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        code: 'P01',
        name: 'Quesadilla Salvadoreña',
        category: createdCat.slug,
        price_cents: 125,
      }),
    });
    expect(createProdRes.status).toBe(201);
    const createdProd = await createProdRes.json();

    const blockedDeleteRes = await fetch(`${baseUrl}/api/categories/${createdCat.id}`, {
      method: 'DELETE',
      headers: { 'x-admin-token': token },
    });
    expect(blockedDeleteRes.status).toBe(400);

    await fetch(`${baseUrl}/api/products/${createdProd.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ category: 'DESAYUNOS' }),
    });

    const deleteCatRes = await fetch(`${baseUrl}/api/categories/${createdCat.id}`, {
      method: 'DELETE',
      headers: { 'x-admin-token': token },
    });
    expect(deleteCatRes.status).toBe(200);

    // Filter orders by fulfillment status (PENDING, PREPARING, DELIVERED)
    const pendingRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payment_status: '/',
        fulfillment_status: 'PENDING',
        items: [{ code: '01', quantity: 1 }],
      }),
    });
    expect(pendingRes.status).toBe(201);
    const pendingOrder = await pendingRes.json();

    await fetch(`${baseUrl}/api/orders/${pendingOrder.id}/fulfillment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fulfillment_status: 'PREPARING' }),
    });

    const preparingList = await fetch(`${baseUrl}/api/orders?fulfillment_status=PREPARING`).then(
      (r) => r.json()
    );
    expect(preparingList.some((o: { id: number }) => o.id === pendingOrder.id)).toBe(true);

    const deliveredList = await fetch(`${baseUrl}/api/orders?fulfillment_status=DELIVERED`).then(
      (r) => r.json()
    );
    expect(deliveredList.some((o: { id: number }) => o.id === pendingOrder.id)).toBe(false);

    // Tunnel status with Admin PIN returns localUrls & data URL QR cleanly
    const tunnelStatusRes = await fetch(`${baseUrl}/api/tunnel/status`, {
      headers: { 'x-admin-token': token },
    });
    expect(tunnelStatusRes.status).toBe(200);
    const tunnelStatus = await tunnelStatusRes.json();
    expect(typeof tunnelStatus.cloudflaredAvailable).toBe('boolean');
    expect(Array.isArray(tunnelStatus.localUrls)).toBe(true);
    if (tunnelStatus.localUrls.length > 0) {
      expect(tunnelStatus.localUrls[0].qrDataUrl).toMatch(/^data:image\/png;base64,/);
    }
  });

  it('validates dates, DUI/WhatsApp formats, masks SQLite unique errors, and audits failed PIN changes', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl, '1234');

    // 1. Invalid date on /api/orders
    const badOrderDate = await fetch(`${baseUrl}/api/orders?date=not-a-date`);
    expect(badOrderDate.status).toBe(400);

    // 2. Inverted week range on /api/statements/weekly
    const badWeekRange = await fetch(
      `${baseUrl}/api/statements/weekly?weekStart=2026-03-10&weekEnd=2026-03-01`
    );
    expect(badWeekRange.status).toBe(400);

    // 3. Invalid DUI & short WhatsApp rejected by backend
    const badDuiRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Prueba Validación',
        dui: '12345',
        whatsapp: '7888-9999',
        students: [{ full_name: 'Alumno Uno', grade: '1° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(badDuiRes.status).toBe(400);

    const badWhatsappRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Prueba Validación',
        whatsapp: '1234',
        students: [{ full_name: 'Alumno Uno', grade: '1° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(badWhatsappRes.status).toBe(400);

    // 4. Duplicate account_code does not leak raw SQLite error
    const dupCodeRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        account_code: 'FAM-001',
        guardian_name: 'Duplicado',
        whatsapp: '7888-9999',
        students: [{ full_name: 'Alumno Dos', grade: '2° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(dupCodeRes.status).toBe(400);
    const dupBody = await dupCodeRes.json();
    expect(dupBody.error).not.toContain('UNIQUE constraint');

    // 5. Failed PUT /api/auth/pin records CHANGE_PIN_FAILED in audit_logs
    const failedPinRes = await fetch(`${baseUrl}/api/auth/pin`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPin: '9999', newPin: '4321' }),
    });
    expect(failedPinRes.status).toBe(401);

    const logsRes = await fetch(`${baseUrl}/api/audit-logs?limit=10`, {
      headers: { 'x-admin-token': token },
    });
    const logs = await logsRes.json();
    expect(logs.some((l: { action: string }) => l.action === 'CHANGE_PIN_FAILED')).toBe(true);

    // 6. Student code creation, search by code, and duplicate rejection
    const stuCodeFamRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Familia Código',
        whatsapp: '7555-1234',
        students: [
          {
            student_code: 'est-101',
            full_name: 'Carlos Homónimo',
            grade: '3° Grado',
            school_level: 'PRIMER_CICLO',
          },
        ],
      }),
    });
    expect(stuCodeFamRes.status).toBe(201);
    const stuCodeFam = await stuCodeFamRes.json();
    expect(stuCodeFam.students[0].student_code).toBe('EST-101');

    const searchByCode = await fetch(`${baseUrl}/api/students/search?q=EST-101`).then((r) => r.json());
    expect(searchByCode.length).toBe(1);
    expect(searchByCode[0].full_name).toBe('Carlos Homónimo');

    const dupStuCodeRes = await fetch(`${baseUrl}/api/families/${stuCodeFam.family.id}/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        student_code: 'EST-101',
        full_name: 'Otro Alumno',
        grade: '4° Grado',
        school_level: 'CUARTO_A_BACHILLERATO',
      }),
    });
    expect(dupStuCodeRes.status).toBe(400);
  });

  it('extractTunnelUrl ignora URLs reservadas de cloudflared (como api.trycloudflare.com) cuando no hay internet', () => {
    const offlineLog =
      'ERR failed to request quick tunnel: Post "https://api.trycloudflare.com/tunnel": dial tcp: lookup api.trycloudflare.com: no such host';
    expect(extractTunnelUrl(offlineLog)).toBeNull();
    expect(extractTunnelUrl('https://www.trycloudflare.com')).toBeNull();
    expect(extractTunnelUrl('https://update.trycloudflare.com')).toBeNull();
    expect(extractTunnelUrl('https://argotunnel.trycloudflare.com')).toBeNull();

    const validLog =
      'INF |  https://sunshine-coffee-shop.trycloudflare.com                               |';
    expect(extractTunnelUrl(validLog)).toBe('https://sunshine-coffee-shop.trycloudflare.com');
  });

  it('serves blank printable contract PDF and persists extended family registration fields', async () => {
    const { baseUrl } = await startTestServer();
    const blankRes = await fetch(`${baseUrl}/api/families/blank-contract.pdf`);
    expect(blankRes.status).toBe(200);
    expect(blankRes.headers.get('content-type')).toContain('application/pdf');
    const blankBuf = Buffer.from(await blankRes.arrayBuffer());
    expect(blankBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const token = await unlockAdmin(baseUrl, '1234');
    const createRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Sofía Martínez',
        dui: '04567891-2',
        whatsapp: '7888-9999',
        secondary_phone: '2200-1122',
        email: 'sofia@correo.com',
        address: 'Residencial Las Palmas #12',
        payment_day: 'Sábado',
        credit_start_date: '2026-11-23',
        students: [
          {
            full_name: 'Lucía Martínez',
            grade: 'Kínder 5',
            section: 'A',
            school_level: 'PARVULARIA',
          },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.family.email).toBe('sofia@correo.com');
    expect(created.family.secondary_phone).toBe('2200-1122');
    expect(created.family.address).toBe('Residencial Las Palmas #12');
    expect(created.family.payment_day).toBe('Sábado');
    expect(created.family.credit_start_date).toBe('2026-11-23');
  });

  it('filters audit logs by day and week using local timestamps', async () => {
    const db = openDatabase(':memory:');
    seedDatabase(db);
    const app = createApp(db);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    cleanups.push(
      () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        }),
      async () => db.close()
    );

    const token = await unlockAdmin(baseUrl, '1234');
    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, created_at)
       VALUES ('ADMIN', 'TEST_SUNDAY_NIGHT', 'test', '1', 'Cambio nocturno', '2026-12-06 21:15:00')`
    ).run();
    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, created_at)
       VALUES ('ADMIN', 'TEST_PREV_DAY', 'test', '2', 'Otro día de semana', '2026-12-03 10:00:00')`
    ).run();

    const dayRes = await fetch(
      `${baseUrl}/api/audit-logs?scope=day&date=2026-12-06`,
      { headers: { 'x-admin-token': token } }
    ).then((r) => r.json());
    expect(dayRes.some((l: { action: string }) => l.action === 'TEST_SUNDAY_NIGHT')).toBe(true);
    expect(dayRes.some((l: { action: string }) => l.action === 'TEST_PREV_DAY')).toBe(false);

    const weekRes = await fetch(
      `${baseUrl}/api/audit-logs?scope=week&date=2026-12-06`,
      { headers: { 'x-admin-token': token } }
    ).then((r) => r.json());
    expect(weekRes.some((l: { action: string }) => l.action === 'TEST_SUNDAY_NIGHT')).toBe(true);
    expect(weekRes.some((l: { action: string }) => l.action === 'TEST_PREV_DAY')).toBe(true);
  });

  it('requires Admin PIN to delete a family and blocks deletion when family has order/payment history', async () => {
    const { baseUrl } = await startTestServer();
    const families = await fetch(`${baseUrl}/api/families`).then((r) => r.json());
    const familyWithHistory = families.find((f: { account_code: string }) => f.account_code === 'FAM-001');

    // 1. Blocked without Admin PIN
    const unauthRes = await fetch(`${baseUrl}/api/families/${familyWithHistory.id}`, {
      method: 'DELETE',
    });
    expect(unauthRes.status).toBe(401);

    const token = await unlockAdmin(baseUrl, '1234');

    // 2. Blocked when family has orders/payments in history
    const hasHistoryRes = await fetch(`${baseUrl}/api/families/${familyWithHistory.id}`, {
      method: 'DELETE',
      headers: { 'x-admin-token': token },
    });
    expect(hasHistoryRes.status).toBe(400);

    // 3. Allowed when family has no orders or payments
    const createdRes = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Familia Temporal',
        whatsapp: '7999-8888',
        students: [
          {
            full_name: 'Alumno Temporal',
            grade: '2° Grado',
            section: 'A',
            school_level: 'PRIMER_CICLO',
          },
        ],
      }),
    });
    expect(createdRes.status).toBe(201);
    const created = await createdRes.json();

    const delRes = await fetch(`${baseUrl}/api/families/${created.family.id}`, {
      method: 'DELETE',
      headers: { 'x-admin-token': token },
    });
    expect(delRes.status).toBe(200);

    const afterGet = await fetch(`${baseUrl}/api/families/${created.family.id}`);
    expect(afterGet.status).toBe(404);
  });
});
