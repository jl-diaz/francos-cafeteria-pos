import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { resetAuthRateLimitForTests } from '../src/auth/pinAuth.js';
import { openDatabase } from '../src/db/connection.js';
import { getWeeklyStatement } from '../src/db/repository.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  normalizeWhatsAppDigits,
  resetWhatsAppBatchForTesting,
  setWhatsAppTransportForTesting,
  type WhatsAppTransport,
} from '../src/network/whatsappManager.js';
import { createApp } from '../src/index.js';

const cleanups: Array<() => Promise<void>> = [];

async function startTestServer() {
  resetAuthRateLimitForTests();
  resetWhatsAppBatchForTesting();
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
        setWhatsAppTransportForTesting(null);
        resetWhatsAppBatchForTesting();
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

async function waitForBatchDone(baseUrl: string, token: string) {
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(`${baseUrl}/api/whatsapp/batch/status`, {
      headers: { 'x-admin-token': token },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    if (body.status !== 'RUNNING') {
      return body;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for WhatsApp batch to finish');
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

describe('WhatsApp phone normalization & country codes', () => {
  it('normalizes local 8-digit Salvadoran and international numbers cleanly', () => {
    expect(normalizeWhatsAppDigits('7890-1234', '503')).toBe('50378901234');
    expect(normalizeWhatsAppDigits('5555-1234', '502')).toBe('50255551234');
    expect(normalizeWhatsAppDigits('305-555-0199', '1')).toBe('13055550199');
    expect(normalizeWhatsAppDigits('+52 55 1234 5678', '503')).toBe('525512345678');
    expect(normalizeWhatsAppDigits('50378901234', '503')).toBe('50378901234');
    expect(normalizeWhatsAppDigits('12345', '503')).toBeNull();
  });

  it('stores whatsapp_country_code defaulting to 503 and supports foreign country codes', async () => {
    const { baseUrl } = await startTestServer();
    const token = await unlockAdmin(baseUrl);

    const createLocal = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Familia Local',
        whatsapp: '7123-4567',
        students: [{ full_name: 'Alumno Local', grade: '1° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(createLocal.status).toBe(201);
    const localBody = await createLocal.json();
    expect(localBody.family.whatsapp_country_code).toBe('503');

    const createForeign = await fetch(`${baseUrl}/api/families`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        guardian_name: 'Familia Extranjera',
        whatsapp_country_code: '502',
        whatsapp: '5511-2233',
        students: [{ full_name: 'Alumno GT', grade: '2° Grado', school_level: 'PRIMER_CICLO' }],
      }),
    });
    expect(createForeign.status).toBe(201);
    const foreignBody = await createForeign.json();
    expect(foreignBody.family.whatsapp_country_code).toBe('502');

    const updateForeign = await fetch(`${baseUrl}/api/families/${foreignBody.family.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        whatsapp_country_code: '1',
        whatsapp: '3055550101',
      }),
    });
    expect(updateForeign.status).toBe(200);
    const updated = await updateForeign.json();
    expect(updated.whatsapp_country_code).toBe('1');
    expect(updated.whatsapp).toBe('3055550101');
  });
});

describe('WhatsApp selective batch dispatch', () => {
  it('validates admin auth, connection, and sendText/sendPdf selection', async () => {
    const { baseUrl } = await startTestServer();
    const unauth = await fetch(`${baseUrl}/api/whatsapp/status`);
    expect(unauth.status).toBe(401);

    const token = await unlockAdmin(baseUrl);

    // Disconnected transport returns 409 when starting batch
    const disconnectedTransport: WhatsAppTransport = {
      isConnected: () => false,
      waitUntilConnected: async () => false,
      resolveRecipientJid: async () => ({ exists: true, jid: '50378901234@s.whatsapp.net' }),
      sendTextMessage: async () => {},
      sendPdfMessage: async () => {},
    };
    setWhatsAppTransportForTesting(disconnectedTransport);

    const noConnRes = await fetch(`${baseUrl}/api/whatsapp/batch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        week_start: '2026-12-07',
        week_end: '2026-12-12',
        family_ids: [1],
        send_text: true,
        send_pdf: true,
      }),
    });
    expect(noConnRes.status).toBe(409);

    // Both send_text and send_pdf false -> 400 validation error
    const neitherRes = await fetch(`${baseUrl}/api/whatsapp/batch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        week_start: '2026-12-07',
        week_end: '2026-12-12',
        family_ids: [1],
        send_text: false,
        send_pdf: false,
      }),
    });
    expect(neitherRes.status).toBe(400);
  });

  it('sends selected families, retries transient errors, marks sent=1 on success and leaves failed pending', async () => {
    const { baseUrl, db } = await startTestServer();
    const token = await unlockAdmin(baseUrl);

    const families = db
      .prepare("SELECT id, whatsapp FROM families WHERE status != 'INACTIVE' ORDER BY id ASC")
      .all() as Array<{
      id: number;
      whatsapp: string;
    }>;
    expect(families.length).toBeGreaterThanOrEqual(3);
    const famSuccess = families[0];
    const famRetrySuccess = families[1];
    const famNotOnWhatsApp = families[2];

    const sentTexts: string[] = [];
    const sentPdfs: Array<{ jid: string; fileName: string; hasCaption: boolean }> = [];
    let transientAttempt = 0;

    setWhatsAppTransportForTesting({
      isConnected: () => true,
      waitUntilConnected: async () => true,
      resolveRecipientJid: async (digits) => {
        if (digits.endsWith(famNotOnWhatsApp.whatsapp.replace(/\D/g, ''))) {
          return { exists: false, jid: null };
        }
        return { exists: true, jid: `${digits}@s.whatsapp.net` };
      },
      sendTextMessage: async (jid) => {
        sentTexts.push(jid);
      },
      sendPdfMessage: async (jid, pdfBuffer, fileName, caption) => {
        expect(pdfBuffer.byteLength).toBeGreaterThan(100);
        if (jid.includes(famRetrySuccess.whatsapp.replace(/\D/g, '')) && transientAttempt === 0) {
          transientAttempt += 1;
          throw new Error('Timed Out');
        }
        sentPdfs.push({ jid, fileName, hasCaption: Boolean(caption) });
      },
    });

    // 1) Send Text + PDF to famSuccess, famRetrySuccess, and famNotOnWhatsApp
    const startRes = await fetch(`${baseUrl}/api/whatsapp/batch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        week_start: '2026-12-07',
        week_end: '2026-12-12',
        family_ids: [famSuccess.id, famRetrySuccess.id, famNotOnWhatsApp.id],
        send_text: true,
        send_pdf: true,
      }),
    });
    expect(startRes.status).toBe(202);

    const finalBatch = await waitForBatchDone(baseUrl, token);
    expect(finalBatch.status).toBe('COMPLETED');
    expect(finalBatch.sentCount).toBe(2);
    expect(finalBatch.failedCount).toBe(1);
    expect(sentPdfs.length).toBe(2);
    expect(sentPdfs.every((p) => p.hasCaption)).toBe(true);
    expect(transientAttempt).toBe(1);

    const st1 = getWeeklyStatement(db, famSuccess.id, '2026-12-07', '2026-12-12');
    const st2 = getWeeklyStatement(db, famRetrySuccess.id, '2026-12-07', '2026-12-12');
    const st3 = getWeeklyStatement(db, famNotOnWhatsApp.id, '2026-12-07', '2026-12-12');

    expect(st1.dispatched).toBe(true);
    expect(st2.dispatched).toBe(true);
    expect(st3.dispatched).toBe(false);

    // 2) Test text-only mode on famSuccess
    const textOnlyRes = await fetch(`${baseUrl}/api/whatsapp/batch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        week_start: '2026-12-07',
        week_end: '2026-12-12',
        family_ids: [famSuccess.id],
        send_text: true,
        send_pdf: false,
      }),
    });
    expect(textOnlyRes.status).toBe(202);
    const textBatch = await waitForBatchDone(baseUrl, token);
    expect(textBatch.sentCount).toBe(1);
    expect(sentTexts.length).toBe(1);

    // 3) Test pdf-only mode on famSuccess
    const pdfOnlyRes = await fetch(`${baseUrl}/api/whatsapp/batch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({
        week_start: '2026-12-07',
        week_end: '2026-12-12',
        family_ids: [famSuccess.id],
        send_text: false,
        send_pdf: true,
      }),
    });
    expect(pdfOnlyRes.status).toBe(202);
    const pdfOnlyBatch = await waitForBatchDone(baseUrl, token);
    expect(pdfOnlyBatch.sentCount).toBe(1);
    expect(sentPdfs.length).toBe(3);
    expect(sentPdfs[2].hasCaption).toBe(false);
  });
});
