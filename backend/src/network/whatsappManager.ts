import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import type Database from 'better-sqlite3';
import {
  formatWeeklyStatementWhatsApp,
  getAllSettings,
  getWeeklyStatement,
  setWeeklyStatementDispatch,
} from '../db/repository.js';
import { generateWeeklyStatementPdf } from '../pdf/pdfGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_AUTH_DIR = path.resolve(__dirname, '../../data/whatsapp-auth');
const DEFAULT_DELAY_MIN_MS = 6000;
const DEFAULT_DELAY_MAX_MS = 12000;
const MAX_SEND_ATTEMPTS = 3;
const RECONNECT_WAIT_TIMEOUT_MS = 25000;
const MAX_CAPTION_CHARS = 3500;

export type WhatsAppConnState = 'DISCONNECTED' | 'CONNECTING' | 'QR_READY' | 'CONNECTED';

export interface WhatsAppStatus {
  state: WhatsAppConnState;
  connected: boolean;
  phone: string | null;
  name: string | null;
  qrDataUrl: string | null;
  lastError: string | null;
  hasSavedSession: boolean;
}

export type WhatsAppBatchItemStatus = 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export interface WhatsAppBatchItem {
  familyId: number;
  accountCode: string;
  guardianName: string;
  phoneDisplay: string;
  status: WhatsAppBatchItemStatus;
  attempts: number;
  error: string | null;
  sentAt: string | null;
}

export interface WhatsAppBatchStatus {
  batchId: string | null;
  status: 'IDLE' | 'RUNNING' | 'COMPLETED' | 'CANCELLED';
  weekStart: string | null;
  weekEnd: string | null;
  sendText: boolean;
  sendPdf: boolean;
  total: number;
  processedCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  currentFamilyId: number | null;
  currentFamilyName: string | null;
  estimatedRemainingSec: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  items: WhatsAppBatchItem[];
}

export interface StartWhatsAppBatchInput {
  weekStart: string;
  weekEnd: string;
  familyIds: number[];
  sendText: boolean;
  sendPdf: boolean;
  delayMinMs?: number;
  delayMaxMs?: number;
}

export interface WhatsAppTransport {
  isConnected: () => boolean;
  waitUntilConnected: (timeoutMs: number) => Promise<boolean>;
  resolveRecipientJid: (digits: string) => Promise<{ exists: boolean; jid: string | null }>;
  sendTextMessage: (jid: string, text: string) => Promise<void>;
  sendPdfMessage: (
    jid: string,
    pdfBuffer: Buffer,
    fileName: string,
    caption?: string
  ) => Promise<void>;
}

let authDir = process.env.WHATSAPP_AUTH_DIR?.trim() || DEFAULT_AUTH_DIR;
let activeSocket: WASocket | null = null;
let connState: WhatsAppConnState = 'DISCONNECTED';
let connectedPhone: string | null = null;
let connectedName: string | null = null;
let latestQrDataUrl: string | null = null;
let lastConnError: string | null = null;
let manualDisconnect = false;
let reconnectTimer: NodeJS.Timeout | null = null;
let connectPromise: Promise<WhatsAppStatus> | null = null;
let shutdownHookRegistered = false;
let testingTransport: WhatsAppTransport | null = null;

let batchState: WhatsAppBatchStatus = createEmptyBatchStatus();
let batchCancelRequested = false;

function createEmptyBatchStatus(): WhatsAppBatchStatus {
  return {
    batchId: null,
    status: 'IDLE',
    weekStart: null,
    weekEnd: null,
    sendText: true,
    sendPdf: true,
    total: 0,
    processedCount: 0,
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    currentFamilyId: null,
    currentFamilyName: null,
    estimatedRemainingSec: 0,
    startedAt: null,
    finishedAt: null,
    lastError: null,
    items: [],
  };
}

export function setWhatsAppAuthDirForTesting(dir: string | null): void {
  authDir = dir || DEFAULT_AUTH_DIR;
}

export function setWhatsAppTransportForTesting(transport: WhatsAppTransport | null): void {
  testingTransport = transport;
}

export function resetWhatsAppBatchForTesting(): void {
  batchCancelRequested = false;
  batchState = createEmptyBatchStatus();
}

/**
 * Normalizes a phone number and country dial code into pure international digits for WhatsApp JID lookup.
 */
export function normalizeWhatsAppDigits(
  rawPhone: string,
  countryCode: string = '503'
): string | null {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7) return null;

  if (trimmed.startsWith('+')) {
    return digits.length <= 15 ? digits : null;
  }

  const cleanCode = countryCode.replace(/\D/g, '') || '503';
  if (digits.startsWith(cleanCode) && digits.length >= cleanCode.length + 7) {
    return digits.length <= 15 ? digits : null;
  }

  const combined = `${cleanCode}${digits}`;
  return combined.length >= 8 && combined.length <= 15 ? combined : null;
}

export function formatWhatsAppDisplay(rawPhone: string, countryCode: string = '503'): string {
  const trimmed = rawPhone.trim();
  if (trimmed.startsWith('+')) return trimmed;
  const cleanCode = countryCode.replace(/\D/g, '') || '503';
  return `+${cleanCode} ${trimmed}`;
}

function hasSavedSessionFiles(): boolean {
  try {
    if (!fs.existsSync(authDir)) return false;
    return fs.existsSync(path.join(authDir, 'creds.json'));
  } catch {
    return false;
  }
}

function clearSavedSessionFiles(): void {
  try {
    if (fs.existsSync(authDir)) {
      fs.rmSync(authDir, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors
  }
}

function extractPhoneFromJid(jid: string | undefined): string | null {
  if (!jid) return null;
  const raw = jid.split('@')[0]?.split(':')[0]?.replace(/\D/g, '');
  return raw ? `+${raw}` : null;
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function registerShutdownHook(): void {
  if (shutdownHookRegistered) return;
  shutdownHookRegistered = true;
  const cleanup = () => {
    void stopWhatsAppClient();
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
}

export function getWhatsAppStatus(): WhatsAppStatus {
  if (testingTransport) {
    const isConn = testingTransport.isConnected();
    return {
      state: isConn ? 'CONNECTED' : 'DISCONNECTED',
      connected: isConn,
      phone: isConn ? '+50370000000' : null,
      name: isConn ? 'Test WhatsApp' : null,
      qrDataUrl: null,
      lastError: null,
      hasSavedSession: false,
    };
  }

  return {
    state: connState,
    connected: connState === 'CONNECTED',
    phone: connectedPhone,
    name: connectedName,
    qrDataUrl: latestQrDataUrl,
    lastError: lastConnError,
    hasSavedSession: hasSavedSessionFiles(),
  };
}

function createBaileysTransport(): WhatsAppTransport {
  return {
    isConnected: () => Boolean(activeSocket && connState === 'CONNECTED'),
    waitUntilConnected: async (timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (batchCancelRequested) return false;
        if (activeSocket && connState === 'CONNECTED') return true;
        if (connState === 'DISCONNECTED' && !reconnectTimer) return false;
        await sleep(500);
      }
      return Boolean(activeSocket && connState === 'CONNECTED');
    },
    resolveRecipientJid: async (digits: string) => {
      if (!activeSocket || connState !== 'CONNECTED') {
        throw new Error('WhatsApp no está conectado.');
      }
      const lookupJid = `${digits}@s.whatsapp.net`;
      const results = await activeSocket.onWhatsApp(lookupJid);
      const match = results?.[0];
      if (!match || !match.exists) {
        return { exists: false, jid: null };
      }
      return { exists: true, jid: match.jid || lookupJid };
    },
    sendTextMessage: async (jid: string, text: string) => {
      if (!activeSocket || connState !== 'CONNECTED') {
        throw new Error('WhatsApp no está conectado.');
      }
      await activeSocket.sendPresenceUpdate('composing', jid).catch(() => undefined);
      await sleep(350);
      await activeSocket.sendMessage(jid, { text });
      await activeSocket.sendPresenceUpdate('paused', jid).catch(() => undefined);
    },
    sendPdfMessage: async (
      jid: string,
      pdfBuffer: Buffer,
      fileName: string,
      caption?: string
    ) => {
      if (!activeSocket || connState !== 'CONNECTED') {
        throw new Error('WhatsApp no está conectado.');
      }
      await activeSocket.sendPresenceUpdate('composing', jid).catch(() => undefined);
      await sleep(350);
      await activeSocket.sendMessage(jid, {
        document: pdfBuffer,
        mimetype: 'application/pdf',
        fileName,
        ...(caption ? { caption } : {}),
      });
      await activeSocket.sendPresenceUpdate('paused', jid).catch(() => undefined);
    },
  };
}

export async function connectWhatsApp(): Promise<WhatsAppStatus> {
  if (testingTransport) {
    return getWhatsAppStatus();
  }
  if (activeSocket && connState === 'CONNECTED') {
    return getWhatsAppStatus();
  }
  if (connectPromise) {
    return connectPromise;
  }

  manualDisconnect = false;
  clearReconnectTimer();
  lastConnError = null;
  connState = 'CONNECTING';

  connectPromise = (async () => {
    try {
      registerShutdownHook();
      fs.mkdirSync(authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const { version } = await fetchLatestBaileysVersion().catch(() => ({
        version: [2, 3000, 1025190524] as [number, number, number],
      }));

      if (activeSocket) {
        try {
          await activeSocket.end(undefined);
        } catch {
          // Ignore close error
        }
        activeSocket = null;
      }

      const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        browser: Browsers.windows('Desktop'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 30000,
        defaultQueryTimeoutMs: 30000,
      });

      activeSocket = sock;
      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          connState = 'QR_READY';
          lastConnError = null;
          void QRCode.toDataURL(qr, { margin: 1, width: 280 })
            .then((dataUrl) => {
              if (activeSocket === sock) {
                latestQrDataUrl = dataUrl;
              }
            })
            .catch(() => {
              // Ignore QR encode error
            });
        }

        if (connection === 'open') {
          connState = 'CONNECTED';
          latestQrDataUrl = null;
          lastConnError = null;
          connectedPhone = extractPhoneFromJid(sock.user?.id);
          connectedName = sock.user?.name || null;
        }

        if (connection === 'close') {
          if (activeSocket === sock) {
            activeSocket = null;
          }
          const boom = lastDisconnect?.error as { output?: { statusCode?: number }; message?: string } | undefined;
          const statusCode = boom?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;

          if (manualDisconnect || isLoggedOut) {
            connState = 'DISCONNECTED';
            connectedPhone = null;
            connectedName = null;
            latestQrDataUrl = null;
            if (isLoggedOut) {
              clearSavedSessionFiles();
              lastConnError = 'La sesión de WhatsApp se cerró desde el teléfono. Escanea el QR nuevamente.';
            }
            return;
          }

          connState = 'CONNECTING';
          lastConnError = boom?.message || 'Conexión interrumpida. Reconectando...';
          clearReconnectTimer();
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!manualDisconnect) {
              void connectWhatsApp();
            }
          }, 3000);
        }
      });

      // Wait briefly so initial QR or open event settles for the first HTTP response
      const waitDeadline = Date.now() + 2500;
      while (Date.now() < waitDeadline) {
        const current = connState as WhatsAppConnState;
        if (current === 'CONNECTED' || (current === 'QR_READY' && latestQrDataUrl)) {
          break;
        }
        await sleep(150);
      }

      return getWhatsAppStatus();
    } catch (err) {
      connState = 'DISCONNECTED';
      lastConnError = err instanceof Error ? err.message : 'No se pudo iniciar WhatsApp.';
      return getWhatsAppStatus();
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

export async function disconnectWhatsApp(logout: boolean = true): Promise<WhatsAppStatus> {
  manualDisconnect = true;
  clearReconnectTimer();

  if (batchState.status === 'RUNNING') {
    batchCancelRequested = true;
  }

  const sock = activeSocket;
  activeSocket = null;
  connState = 'DISCONNECTED';
  connectedPhone = null;
  connectedName = null;
  latestQrDataUrl = null;
  lastConnError = null;

  if (sock) {
    try {
      if (logout) {
        await sock.logout();
      } else {
        await sock.end(undefined);
      }
    } catch {
      // Ignore disconnect errors
    }
  }

  if (logout) {
    clearSavedSessionFiles();
  }

  return getWhatsAppStatus();
}

export async function stopWhatsAppClient(): Promise<void> {
  await disconnectWhatsApp(false);
}

/**
 * Restores a previously saved WhatsApp session automatically on server startup if credentials exist.
 */
export function resumeWhatsAppIfSaved(): void {
  if (testingTransport || !hasSavedSessionFiles()) return;
  void connectWhatsApp();
}

export function getWhatsAppBatchStatus(): WhatsAppBatchStatus {
  return {
    ...batchState,
    items: batchState.items.map((item) => ({ ...item })),
  };
}

export function cancelWhatsAppBatch(): WhatsAppBatchStatus {
  if (batchState.status === 'RUNNING') {
    batchCancelRequested = true;
  }
  return getWhatsAppBatchStatus();
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sleepAbortable(ms: number): Promise<void> {
  if (ms <= 0) return;
  const step = 250;
  let elapsed = 0;
  while (elapsed < ms && !batchCancelRequested) {
    const chunk = Math.min(step, ms - elapsed);
    await sleep(chunk);
    elapsed += chunk;
  }
}

function isPermanentSendError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('no está registrado en whatsapp') ||
    lower.includes('número de whatsapp inválido') ||
    lower.includes('no encontrada')
  );
}

function updateEstimatedRemaining(avgDelayMs: number): void {
  const pendingCount = batchState.items.filter((i) => i.status === 'PENDING' || i.status === 'SENDING').length;
  const perItemSec = (avgDelayMs + 1500) / 1000;
  batchState.estimatedRemainingSec = Math.max(0, Math.round(pendingCount * perItemSec));
}

function recountBatchMetrics(): void {
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let processed = 0;
  for (const item of batchState.items) {
    if (item.status === 'SENT') {
      sent += 1;
      processed += 1;
    } else if (item.status === 'FAILED') {
      failed += 1;
      processed += 1;
    } else if (item.status === 'SKIPPED') {
      skipped += 1;
      processed += 1;
    }
  }
  batchState.sentCount = sent;
  batchState.failedCount = failed;
  batchState.skippedCount = skipped;
  batchState.processedCount = processed;
}

export function startWhatsAppBatch(
  db: Database.Database,
  input: StartWhatsAppBatchInput
): WhatsAppBatchStatus {
  if (!input.sendText && !input.sendPdf) {
    throw Object.assign(
      new Error('Debes seleccionar al menos una opción: enviar texto, PDF o ambos.'),
      { statusCode: 400 }
    );
  }

  const uniqueIds = Array.from(new Set(input.familyIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (uniqueIds.length === 0) {
    throw Object.assign(new Error('Selecciona al menos una familia para enviar.'), {
      statusCode: 400,
    });
  }

  if (batchState.status === 'RUNNING') {
    throw Object.assign(
      new Error('Ya hay un envío masivo de WhatsApp en ejecución. Espera a que termine o detén el actual.'),
      { statusCode: 409 }
    );
  }

  const transport = testingTransport ?? createBaileysTransport();
  if (!transport.isConnected()) {
    throw Object.assign(
      new Error('WhatsApp no está conectado. Escanea el código QR primero.'),
      { statusCode: 409 }
    );
  }

  const delayMinMs = Math.max(0, input.delayMinMs ?? DEFAULT_DELAY_MIN_MS);
  const delayMaxMs = Math.max(delayMinMs, input.delayMaxMs ?? DEFAULT_DELAY_MAX_MS);
  const avgDelayMs = (delayMinMs + delayMaxMs) / 2;

  const items: WhatsAppBatchItem[] = uniqueIds.map((familyId) => {
    try {
      const st = getWeeklyStatement(db, familyId, input.weekStart, input.weekEnd);
      return {
        familyId,
        accountCode: st.family.account_code,
        guardianName: st.family.guardian_name,
        phoneDisplay: formatWhatsAppDisplay(st.family.whatsapp, st.family.whatsapp_country_code),
        status: 'PENDING',
        attempts: 0,
        error: null,
        sentAt: null,
      };
    } catch {
      return {
        familyId,
        accountCode: `ID-${familyId}`,
        guardianName: 'Cuenta no encontrada',
        phoneDisplay: '-',
        status: 'PENDING',
        attempts: 0,
        error: null,
        sentAt: null,
      };
    }
  });

  batchCancelRequested = false;
  batchState = {
    batchId: crypto.randomUUID(),
    status: 'RUNNING',
    weekStart: input.weekStart,
    weekEnd: input.weekEnd,
    sendText: input.sendText,
    sendPdf: input.sendPdf,
    total: items.length,
    processedCount: 0,
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    currentFamilyId: null,
    currentFamilyName: null,
    estimatedRemainingSec: Math.round((items.length * (avgDelayMs + 1500)) / 1000),
    startedAt: new Date().toISOString(),
    finishedAt: null,
    lastError: null,
    items,
  };

  void runBatchQueue(db, transport, input, delayMinMs, delayMaxMs, avgDelayMs);
  return getWhatsAppBatchStatus();
}

async function sendSingleFamilyStatement(
  db: Database.Database,
  transport: WhatsAppTransport,
  item: WhatsAppBatchItem,
  input: StartWhatsAppBatchInput,
  settings: Record<string, string>,
  retryWaitMs: number
): Promise<void> {
  const statement = getWeeklyStatement(db, item.familyId, input.weekStart, input.weekEnd);
  const digits = normalizeWhatsAppDigits(
    statement.family.whatsapp,
    statement.family.whatsapp_country_code
  );
  if (!digits) {
    throw new Error(
      `Número de WhatsApp inválido (${formatWhatsAppDisplay(statement.family.whatsapp, statement.family.whatsapp_country_code)}).`
    );
  }

  const textBody = input.sendText ? formatWeeklyStatementWhatsApp(statement) : '';
  const pdfBuffer = input.sendPdf
    ? await generateWeeklyStatementPdf(statement, settings)
    : null;
  const safeCode = statement.family.account_code.replace(/[^a-zA-Z0-9_-]/g, '');
  const pdfFileName = `Estado-Cuenta-${safeCode}-${input.weekStart}.pdf`;

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt += 1) {
    if (batchCancelRequested) {
      throw new Error('Envío detenido por el usuario.');
    }

    item.attempts = attempt;
    try {
      if (!transport.isConnected()) {
        const reconnected = await transport.waitUntilConnected(RECONNECT_WAIT_TIMEOUT_MS);
        if (!reconnected) {
          throw new Error('Se perdió la conexión con WhatsApp y no se pudo reconectar a tiempo.');
        }
      }

      const check = await transport.resolveRecipientJid(digits);
      if (!check.exists || !check.jid) {
        throw new Error(
          `El número ${formatWhatsAppDisplay(statement.family.whatsapp, statement.family.whatsapp_country_code)} no está registrado en WhatsApp.`
        );
      }

      if (input.sendPdf && pdfBuffer) {
        if (input.sendText && textBody) {
          if (textBody.length <= MAX_CAPTION_CHARS) {
            await transport.sendPdfMessage(check.jid, pdfBuffer, pdfFileName, textBody);
          } else {
            await transport.sendTextMessage(check.jid, textBody);
            await sleep(500);
            await transport.sendPdfMessage(check.jid, pdfBuffer, pdfFileName);
          }
        } else {
          await transport.sendPdfMessage(check.jid, pdfBuffer, pdfFileName);
        }
      } else if (input.sendText && textBody) {
        await transport.sendTextMessage(check.jid, textBody);
      }

      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error desconocido enviando por WhatsApp.';
      lastError = new Error(msg);
      if (isPermanentSendError(msg) || attempt === MAX_SEND_ATTEMPTS || batchCancelRequested) {
        throw lastError;
      }
      await sleepAbortable(retryWaitMs * attempt);
    }
  }

  throw lastError ?? new Error('No se pudo completar el envío por WhatsApp.');
}

async function runBatchQueue(
  db: Database.Database,
  transport: WhatsAppTransport,
  input: StartWhatsAppBatchInput,
  delayMinMs: number,
  delayMaxMs: number,
  avgDelayMs: number
): Promise<void> {
  const settings = getAllSettings(db);
  const retryWaitMs = delayMinMs > 0 ? 3500 : 10;

  try {
    for (let idx = 0; idx < batchState.items.length; idx += 1) {
      const item = batchState.items[idx];

      if (batchCancelRequested) {
        for (let j = idx; j < batchState.items.length; j += 1) {
          if (batchState.items[j].status === 'PENDING') {
            batchState.items[j].status = 'SKIPPED';
            batchState.items[j].error = 'Detenido por el usuario (permanece pendiente).';
          }
        }
        break;
      }

      item.status = 'SENDING';
      batchState.currentFamilyId = item.familyId;
      batchState.currentFamilyName = item.guardianName;
      updateEstimatedRemaining(avgDelayMs);

      try {
        await sendSingleFamilyStatement(db, transport, item, input, settings, retryWaitMs);
        const dispatch = setWeeklyStatementDispatch(
          db,
          item.familyId,
          input.weekStart,
          input.weekEnd,
          true,
          'Enviado vía WhatsApp automático'
        );
        item.status = 'SENT';
        item.error = null;
        item.sentAt = dispatch.sent_at || new Date().toISOString();
      } catch (err) {
        if (batchCancelRequested && item.status === 'SENDING') {
          item.status = 'SKIPPED';
          item.error = 'Detenido por el usuario (permanece pendiente).';
        } else {
          item.status = 'FAILED';
          item.error = err instanceof Error ? err.message : 'Error al enviar mensaje.';
        }
      }

      recountBatchMetrics();
      updateEstimatedRemaining(avgDelayMs);

      const hasMore = idx < batchState.items.length - 1;
      if (hasMore && !batchCancelRequested && delayMaxMs > 0) {
        const waitMs =
          delayMinMs + Math.floor(Math.random() * Math.max(1, delayMaxMs - delayMinMs + 1));
        await sleepAbortable(waitMs);
      }
    }
  } catch (err) {
    batchState.lastError =
      err instanceof Error ? err.message : 'Error inesperado en la cola de WhatsApp.';
  } finally {
    batchState.currentFamilyId = null;
    batchState.currentFamilyName = null;
    batchState.estimatedRemainingSec = 0;
    batchState.finishedAt = new Date().toISOString();
    batchState.status = batchCancelRequested ? 'CANCELLED' : 'COMPLETED';
    recountBatchMetrics();
  }
}
