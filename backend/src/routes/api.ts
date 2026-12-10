import { Router, type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  changeAdminPin,
  isAdminTokenValid,
  isUsingDefaultPin,
  issueAdminSession,
  revokeAdminSession,
} from '../auth/pinAuth.js';
import { backupDatabase } from '../db/connection.js';
import {
  addStudentToFamily,
  createFamilyWithStudents,
  createOrder,
  createProductCategory,
  deleteFamily,
  deleteProductCategory,
  ensureMondayDispatchCycle,
  formatCents,
  formatWeeklyStatementWhatsApp,
  getAllSettings,
  getDailyReport,
  getFamilyBalanceById,
  getFamilyWithDetails,
  getLocalIsoDate,
  getOrderWithDetails,
  getProductByCode,
  getSetting,
  getWeeklyStatement,
  listAuditLogs,
  listFamiliesWithBalances,
  listOrders,
  listOverdueFamilies,
  listProductCategories,
  listProducts,
  listWeeklyStatements,
  markOrderReceiptPrinted,
  recordAuditLog,
  recordPayment,
  resetWeeklyDispatches,
  searchStudents,
  setWeeklyStatementDispatch,
  updateFamily,
  updateFulfillmentStatus,
  updateOrderPaymentStatus,
  updateProductById,
  updateSettings,
  updateStudent,
  upsertProduct,
} from '../db/repository.js';
import { openCashDrawer } from '../hardware/cashDrawer.js';
import { printOrderReceipt, printTestReceipt } from '../hardware/thermalPrinter.js';
import { getTunnelStatus, startTunnel, stopTunnel } from '../network/tunnelManager.js';
import {
  cancelWhatsAppBatch,
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppBatchStatus,
  getWhatsAppStatus,
  startWhatsAppBatch,
  stopWhatsAppClient,
} from '../network/whatsappManager.js';
import {
  generateFamilyContractPdf,
  generateWeeklyStatementPdf,
} from '../pdf/pdfGenerator.js';
import {
  commitFamiliesImport,
  commitProductsImport,
  previewFamiliesImport,
  previewProductsImport,
} from '../import/excelImporter.js';

const schoolLevelSchema = z.enum([
  'PARVULARIA',
  'PRIMER_CICLO',
  'CUARTO_A_BACHILLERATO',
  'PERSONAL',
]);

const productCategorySchema = z.string().trim().min(1, 'La categoría es obligatoria').max(60);

const paymentStatusSchema = z.enum(['/', 'P', 'C']);
const orderPaymentMethodSchema = z.enum(['EFECTIVO', 'TRANSFERENCIA']);
const orderTypeSchema = z.enum([
  'POS_DIRECTO',
  'RESERVA_PARVULARIA_1CICLO',
  'RESERVA_4_BACHILLERATO',
]);
const fulfillmentStatusSchema = z.enum(['PENDING', 'PREPARING', 'DELIVERED', 'CANCELLED']);

const SETTING_LABELS_ES: Record<string, string> = {
  business_name: 'Nombre del negocio',
  business_slogan: 'Lema',
  business_phone: 'Teléfono',
  business_owner: 'Propietaria',
  school_name: 'Colegio',
  city: 'Ciudad',
  parvularia_cutoff_time: 'Hora de corte',
  suspension_weeks_threshold: 'Semanas de mora',
  printer_model: 'Impresora',
  printer_width_mm: 'Ancho de ticket',
  drawer_mode: 'Modo de impresora/cajón',
  drawer_target: 'Destino de impresora',
  drawer_pin_channel: 'Canal RJ11',
  auto_open_drawer_on_cash: 'Apertura automática de cajón',
  auto_print_receipt: 'Impresión automática de ticket',
};

const FAMILY_STATUS_ES: Record<string, string> = {
  ACTIVE: 'Activa',
  SUSPENDED: 'Suspendida',
  INACTIVE: 'Inactiva',
};

const PAYMENT_STATUS_ES: Record<string, string> = {
  '/': 'Contado (/)',
  P: 'Pendiente (P)',
  C: 'Crédito (C)',
};

const PAYMENT_METHOD_ES: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  TRANSFERENCIA: 'Transferencia',
  OTRO: 'Otro',
};

function describeSettingsUpdate(entries: Record<string, string>): string {
  const labels = Object.keys(entries).map((k) => SETTING_LABELS_ES[k] || k);
  return labels.length > 0
    ? `Se actualizaron ajustes: ${labels.join(', ')}`
    : 'Se actualizaron los ajustes del sistema';
}

function parseId(raw: string | string[]): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw Object.assign(new Error('ID inválido.'), { statusCode: 400 });
  }
  return num;
}

function getAdminToken(req: Request): string | null {
  const header = req.headers['x-admin-token'];
  if (typeof header === 'string' && header.trim()) {
    return header.trim();
  }
  return null;
}

function maskDui(dui: string | null): string | null {
  if (!dui) return null;
  const trimmed = dui.trim();
  if (!trimmed) return null;
  const lastChar = trimmed.slice(-1);
  return `****-${lastChar}`;
}

function maskFamilyForCashier<T extends { dui: string | null }>(row: T, isAdmin: boolean): T {
  if (isAdmin) return row;
  return { ...row, dui: maskDui(row.dui) };
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = getAdminToken(req);
  if (!isAdminTokenValid(token)) {
    res.status(401).json({
      error: 'Esta acción requiere desbloquear el PIN de administrador.',
      code: 'ADMIN_PIN_REQUIRED',
    });
    return;
  }
  next();
}

export function createApiRouter(db: Database.Database): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const counts = db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM families) AS families,
          (SELECT COUNT(*) FROM students) AS students,
          (SELECT COUNT(*) FROM products WHERE active = 1) AS products,
          (SELECT COUNT(*) FROM orders) AS orders
      `)
      .get();

    res.json({
      ok: true,
      service: "Franco's Cafetería POS API",
      counts,
    });
  });

  // --- Admin PIN Auth ---
  router.get('/auth/status', (req, res) => {
    const token = getAdminToken(req);
    res.json({
      unlocked: isAdminTokenValid(token),
      isDefaultPin: isUsingDefaultPin(db),
    });
  });

  router.post('/auth/unlock', (req, res) => {
    const schema = z.object({
      pin: z.string().trim().min(1, 'Ingresa el PIN.'),
    });
    const { pin } = schema.parse(req.body);
    try {
      const session = issueAdminSession(db, pin);
      recordAuditLog(db, 'ADMIN', 'UNLOCK_ADMIN', 'auth', '', 'Sesión administrativa desbloqueada');
      res.json(session);
    } catch (err) {
      recordAuditLog(db, 'CAJA', 'UNLOCK_FAILED', 'auth', '', 'Intento fallido de PIN');
      throw err;
    }
  });

  router.post('/auth/lock', (req, res) => {
    const token = getAdminToken(req);
    if (isAdminTokenValid(token)) {
      revokeAdminSession(token);
      recordAuditLog(db, 'ADMIN', 'LOCK_ADMIN', 'auth', '', 'Sesión administrativa bloqueada');
    }
    res.json({ ok: true, unlocked: false });
  });

  router.put('/auth/pin', (req, res) => {
    const schema = z.object({
      currentPin: z.string().trim().min(4, 'Ingresa el PIN actual.'),
      newPin: z
        .string()
        .trim()
        .regex(/^\d{4,8}$/, 'El nuevo PIN debe ser numérico de 4 a 8 dígitos.'),
    });
    const { currentPin, newPin } = schema.parse(req.body);
    try {
      changeAdminPin(db, currentPin, newPin);
      recordAuditLog(db, 'ADMIN', 'CHANGE_PIN', 'auth', '', 'PIN de administrador actualizado');
      res.json({ ok: true, isDefaultPin: false });
    } catch (err) {
      recordAuditLog(db, 'CAJA', 'CHANGE_PIN_FAILED', 'auth', '', 'Intento fallido al cambiar PIN');
      throw err;
    }
  });

  // --- Hardware: Cash Drawer SAT 119X & Thermal Printer SAT 22T UE ---
  router.post('/hardware/open-drawer', requireAdmin, async (_req, res) => {
    const result = await openCashDrawer(db);
    recordAuditLog(
      db,
      'ADMIN',
      'OPEN_DRAWER_MANUAL',
      'hardware',
      result.target || 'SAT-119X',
      result.message
    );
    res.json(result);
  });

  router.post('/hardware/print-test', requireAdmin, async (_req, res) => {
    const result = await printTestReceipt(db);
    recordAuditLog(
      db,
      'ADMIN',
      'PRINT_TEST_RECEIPT',
      'hardware',
      result.target || 'SAT-22T-UE',
      result.message
    );
    res.json(result);
  });

  router.post('/hardware/print-order/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const existing = getOrderWithDetails(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }

    const result = await printOrderReceipt(db, existing);
    const updated = markOrderReceiptPrinted(db, id) || existing;
    res.json({ ...result, order: updated });
  });

  // --- Settings ---
  router.get('/settings', (_req, res) => {
    res.json(getAllSettings(db));
  });

  router.put('/settings', requireAdmin, (req, res) => {
    const schema = z
      .object({
        business_name: z.string().trim().min(2).max(120).optional(),
        business_slogan: z.string().trim().min(2).max(160).optional(),
        business_phone: z.string().trim().min(4).max(40).optional(),
        business_owner: z.string().trim().min(2).max(120).optional(),
        school_name: z.string().trim().min(2).max(120).optional(),
        city: z.string().trim().min(2).max(120).optional(),
        printer_model: z.string().trim().min(2).max(60).optional(),
        parvularia_cutoff_time: z
          .string()
          .regex(/^\d{2}:\d{2}$/, 'Formato de hora inválido (usa HH:MM).')
          .optional(),
        suspension_weeks_threshold: z
          .string()
          .regex(/^([1-9]|1[0-2])$/, 'El umbral de mora debe estar entre 1 y 12 semanas.')
          .optional(),
        printer_width_mm: z.enum(['58', '80']).optional(),
        drawer_mode: z.enum(['DISABLED', 'PRINTER_SHARE', 'NETWORK_TCP', 'SERIAL_PORT']).optional(),
        drawer_target: z.string().trim().max(120).optional(),
        drawer_pin_channel: z.enum(['2', '5']).optional(),
        auto_open_drawer_on_cash: z.enum(['0', '1']).optional(),
        auto_print_receipt: z.enum(['0', '1']).optional(),
      })
      .strict()
      .superRefine((val, ctx) => {
        if (val.drawer_mode && val.drawer_mode !== 'DISABLED') {
          const target = (val.drawer_target ?? getSetting(db, 'drawer_target') ?? '').trim();
          if (!target) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Ingresa la IP, cola compartida o puerto COM del hardware.',
              path: ['drawer_target'],
            });
          } else if (
            val.drawer_mode === 'NETWORK_TCP' &&
            !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(target)
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'IP inválida. Usa 192.168.1.100 o 192.168.1.100:9100.',
              path: ['drawer_target'],
            });
          } else if (
            val.drawer_mode === 'PRINTER_SHARE' &&
            !/^\\\\[a-zA-Z0-9._-]+\\[a-zA-Z0-9._$ -]+$/.test(target)
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Cola compartida inválida. Usa \\\\localhost\\SAT22T.',
              path: ['drawer_target'],
            });
          } else if (val.drawer_mode === 'SERIAL_PORT' && !/^COM\d{1,2}$/i.test(target)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Puerto serial inválido. Usa COM3.',
              path: ['drawer_target'],
            });
          }
        }
      });

    const parsed = schema.parse(req.body);
    const entries: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined) entries[k] = v;
    }
    const updated = updateSettings(db, entries);
    recordAuditLog(db, 'ADMIN', 'UPDATE_SETTINGS', 'settings', '', describeSettingsUpdate(entries));
    res.json(updated);
  });

  // --- Product Categories ---
  router.get('/categories', (_req, res) => {
    res.json(listProductCategories(db));
  });

  router.post('/categories', requireAdmin, (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(50, 'Máximo 50 caracteres.'),
      slug: z.string().trim().max(40).optional(),
    });
    const payload = schema.parse(req.body);
    const created = createProductCategory(db, payload.name, payload.slug);
    recordAuditLog(
      db,
      'ADMIN',
      'CREATE_CATEGORY',
      'category',
      created.id,
      `Se agregó la categoría "${created.name}"`
    );
    res.status(201).json(created);
  });

  router.delete('/categories/:id', requireAdmin, (req, res) => {
    const id = parseId(req.params.id);
    const deleted = deleteProductCategory(db, id);
    recordAuditLog(
      db,
      'ADMIN',
      'DELETE_CATEGORY',
      'category',
      id,
      `Se eliminó la categoría "${deleted.name}"`
    );
    res.json({ ok: true, deleted });
  });

  // --- Products ---
  router.get('/products', (req, res) => {
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const category =
      typeof req.query.category === 'string' && req.query.category !== 'ALL'
        ? productCategorySchema.parse(req.query.category)
        : undefined;
    const activeOnly = req.query.includeInactive === 'true' ? false : true;
    res.json(listProducts(db, { search, category, activeOnly }));
  });

  router.get('/products/code/:code', (req, res) => {
    const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
    const product = getProductByCode(db, code);
    if (!product) {
      res.status(404).json({ error: `Código "${code}" no encontrado.` });
      return;
    }
    res.json(product);
  });

  router.post('/products', requireAdmin, (req, res) => {
    const schema = z.object({
      code: z.string().trim().min(1, 'El código es obligatorio'),
      name: z.string().trim().min(1, 'El nombre es obligatorio'),
      category: productCategorySchema,
      price_cents: z.number().int().min(0),
      is_quick_button: z.boolean().optional(),
      sort_order: z.number().int().optional(),
      active: z.boolean().optional(),
    });
    const payload = schema.parse(req.body);
    const created = upsertProduct(db, payload);
    recordAuditLog(
      db,
      'ADMIN',
      'UPSERT_PRODUCT',
      'product',
      created.id,
      `Producto "${created.name}" (código ${created.code}) guardado a ${formatCents(created.price_cents)}`
    );
    res.status(201).json(created);
  });

  router.put('/products/:id', requireAdmin, (req, res) => {
    const id = parseId(req.params.id);
    const schema = z.object({
      code: z.string().trim().min(1).optional(),
      name: z.string().trim().min(1).optional(),
      category: productCategorySchema.optional(),
      price_cents: z.number().int().min(0).optional(),
      is_quick_button: z.boolean().optional(),
      sort_order: z.number().int().optional(),
      active: z.boolean().optional(),
    });
    const payload = schema.parse(req.body);
    const updated = updateProductById(db, id, payload);
    recordAuditLog(
      db,
      'ADMIN',
      'UPDATE_PRODUCT',
      'product',
      id,
      `Producto "${updated.name}" (código ${updated.code}) actualizado a ${formatCents(updated.price_cents)}`
    );
    res.json(updated);
  });

  // --- Students & Families ---
  router.get('/students/search', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(searchStudents(db, query));
  });

  router.get('/families', (req, res) => {
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const isAdmin = isAdminTokenValid(getAdminToken(req));
    res.json(listFamiliesWithBalances(db, search).map((f) => maskFamilyForCashier(f, isAdmin)));
  });

  router.get('/families/overdue', (req, res) => {
    const weeks = req.query.weeks ? Number(req.query.weeks) : 2;
    const isAdmin = isAdminTokenValid(getAdminToken(req));
    res.json(
      listOverdueFamilies(db, Number.isFinite(weeks) && weeks > 0 ? weeks : 2).map((f) =>
        maskFamilyForCashier(f, isAdmin)
      )
    );
  });

  router.get('/families/blank-contract.pdf', async (req, res) => {
    const settings = getAllSettings(db);
    const pdfBuffer = await generateFamilyContractPdf(null, [], settings);
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="Formato-Registro-Credito-En-Blanco.pdf"`);
    res.send(pdfBuffer);
  });

  router.get('/families/:id', (req, res) => {
    const id = parseId(req.params.id);
    const details = getFamilyWithDetails(db, id);
    if (!details) {
      res.status(404).json({ error: 'Cuenta familiar no encontrada.' });
      return;
    }
    const isAdmin = isAdminTokenValid(getAdminToken(req));
    res.json({
      ...details,
      family: maskFamilyForCashier(details.family, isAdmin),
    });
  });

  router.get('/families/:id/contract.pdf', requireAdmin, async (req, res) => {
    const id = parseId(req.params.id);
    const details = getFamilyWithDetails(db, id);
    if (!details) {
      res.status(404).json({ error: 'Cuenta familiar no encontrada.' });
      return;
    }
    const settings = getAllSettings(db);
    const pdfBuffer = await generateFamilyContractPdf(details.family, details.students, settings);
    const safeCode = details.family.account_code.replace(/[^a-zA-Z0-9_-]/g, '');
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="Contrato-${safeCode}.pdf"`);
    res.send(pdfBuffer);
  });

  const optionalDuiSchema = z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{8}-\d$/.test(v), 'El DUI debe tener el formato 00000000-0.')
    .nullable()
    .optional();

  const whatsappCountryCodeSchema = z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length >= 1 && v.length <= 4, 'Código de país inválido (1 a 4 dígitos).');

  const whatsappSchema = z
    .string()
    .trim()
    .min(7, 'WhatsApp obligatorio (mínimo 7 dígitos)')
    .max(30)
    .refine((v) => v.replace(/\D/g, '').length >= 7, 'Ingresa un número de WhatsApp válido (mínimo 7 dígitos).');

  const optionalEmailSchema = z
    .string()
    .trim()
    .max(120)
    .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Ingresa un correo electrónico válido.')
    .optional();

  const optionalStartDateSchema = z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Formato de fecha inválido (usa YYYY-MM-DD).')
    .optional();

  router.post('/families', requireAdmin, (req, res) => {
    const schema = z.object({
      account_code: z.string().trim().max(32).optional(),
      guardian_name: z.string().trim().min(2, 'Nombre del responsable obligatorio').max(150),
      dui: optionalDuiSchema,
      whatsapp_country_code: whatsappCountryCodeSchema.optional(),
      whatsapp: whatsappSchema,
      secondary_phone: z.string().trim().max(30).optional(),
      email: optionalEmailSchema,
      address: z.string().trim().max(250).optional(),
      relationship: z.string().trim().max(60).optional(),
      account_type: z.enum(['FAMILY', 'INDIVIDUAL']).optional(),
      weekly_limit_cents: z.number().int().min(0).optional(),
      payment_method_pref: z.enum(['EFECTIVO', 'TRANSFERENCIA', 'PREPAGO']).optional(),
      payment_day: z.string().trim().max(40).optional(),
      credit_start_date: optionalStartDateSchema,
      initial_balance_cents: z.number().int().optional(),
      contract_signed: z.boolean().optional(),
      notes: z.string().max(500).optional(),
      students: z
        .array(
          z
            .object({
              student_code: z.string().trim().max(32).nullable().optional(),
              full_name: z.string().trim().min(2),
              grade: z.string().trim().default(''),
              section: z.string().trim().optional(),
              school_level: schoolLevelSchema,
              allergies_notes: z.string().optional(),
            })
            .superRefine((s, ctx) => {
              if (s.school_level !== 'PERSONAL' && !s.grade.trim()) {
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  message: 'El grado es obligatorio para alumnos.',
                  path: ['grade'],
                });
              }
            })
        )
        .min(1, 'Agrega al menos un alumno o titular'),
    });

    const payload = schema.parse(req.body);
    const created = createFamilyWithStudents(db, payload);
    recordAuditLog(
      db,
      'ADMIN',
      'CREATE_FAMILY',
      'family',
      created.family.id,
      `Nueva cuenta ${created.family.account_code} (${created.family.guardian_name})`
    );
    res.status(201).json(created);
  });

  router.put('/families/:id', requireAdmin, (req, res) => {
    const id = parseId(req.params.id);
    const schema = z.object({
      guardian_name: z.string().trim().min(2).max(150).optional(),
      dui: optionalDuiSchema,
      whatsapp_country_code: whatsappCountryCodeSchema.optional(),
      whatsapp: whatsappSchema.optional(),
      secondary_phone: z.string().trim().max(30).optional(),
      email: optionalEmailSchema,
      address: z.string().trim().max(250).optional(),
      relationship: z.string().trim().max(60).optional(),
      account_type: z.enum(['FAMILY', 'INDIVIDUAL']).optional(),
      weekly_limit_cents: z.number().int().min(0).optional(),
      payment_method_pref: z.enum(['EFECTIVO', 'TRANSFERENCIA', 'PREPAGO']).optional(),
      payment_day: z.string().trim().max(40).optional(),
      credit_start_date: optionalStartDateSchema,
      initial_balance_cents: z.number().int().optional(),
      contract_signed: z.boolean().optional(),
      status: z.enum(['ACTIVE', 'SUSPENDED', 'INACTIVE']).optional(),
      notes: z.string().max(500).optional(),
    });
    const payload = schema.parse(req.body);
    const updated = updateFamily(db, id, payload);
    recordAuditLog(
      db,
      'ADMIN',
      'UPDATE_FAMILY',
      'family',
      id,
      `${updated.account_code} (${updated.guardian_name}): estado ${FAMILY_STATUS_ES[updated.status] || updated.status}, límite ${formatCents(updated.weekly_limit_cents)}`
    );
    res.json(updated);
  });

  router.delete('/families/:id', requireAdmin, (req, res) => {
    const id = parseId(req.params.id);
    const deleted = deleteFamily(db, id);
    recordAuditLog(
      db,
      'ADMIN',
      'DELETE_FAMILY',
      'family',
      id,
      `Se eliminó la cuenta ${deleted.account_code} (${deleted.guardian_name})`
    );
    res.json({ ok: true, deleted });
  });

  router.post('/families/:id/students', requireAdmin, (req, res) => {
    const familyId = parseId(req.params.id);
    const schema = z
      .object({
        student_code: z.string().trim().max(32).nullable().optional(),
        full_name: z.string().trim().min(2),
        grade: z.string().trim().default(''),
        section: z.string().trim().optional(),
        school_level: schoolLevelSchema,
        allergies_notes: z.string().optional(),
      })
      .superRefine((s, ctx) => {
        if (s.school_level !== 'PERSONAL' && !s.grade.trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'El grado es obligatorio para alumnos.',
            path: ['grade'],
          });
        }
      });
    const payload = schema.parse(req.body);
    const student = addStudentToFamily(db, familyId, payload);
    const fam = getFamilyBalanceById(db, familyId);
    recordAuditLog(
      db,
      'ADMIN',
      'ADD_STUDENT',
      'student',
      student.id,
      `Se agregó a ${student.full_name} a la cuenta ${fam?.account_code || `#${familyId}`}`
    );
    res.status(201).json(student);
  });

  router.put('/students/:id', requireAdmin, (req, res) => {
    const id = parseId(req.params.id);
    const schema = z.object({
      student_code: z.string().trim().max(32).nullable().optional(),
      full_name: z.string().trim().min(2).optional(),
      grade: z.string().trim().optional(),
      section: z.string().trim().optional(),
      school_level: schoolLevelSchema.optional(),
      allergies_notes: z.string().optional(),
      active: z.boolean().optional(),
    });
    const payload = schema.parse(req.body);
    const updated = updateStudent(db, id, payload);
    recordAuditLog(
      db,
      'ADMIN',
      'UPDATE_STUDENT',
      'student',
      id,
      `${updated.full_name} (${updated.grade}${updated.section ? ` ${updated.section}` : ''}) — ${updated.active ? 'Activo' : 'Inactivo'}`
    );
    res.json(updated);
  });

  // --- Orders ---
  router.get('/orders', (req, res) => {
    let date: string | undefined;
    if (typeof req.query.date === 'string' && req.query.date.trim()) {
      const rawDate = req.query.date.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        res.status(400).json({ error: 'Formato de fecha inválido (usa YYYY-MM-DD).' });
        return;
      }
      date = rawDate;
    }
    const payment_status =
      typeof req.query.payment_status === 'string' && req.query.payment_status
        ? paymentStatusSchema.parse(req.query.payment_status)
        : undefined;
    const fulfillment_status =
      typeof req.query.fulfillment_status === 'string' && req.query.fulfillment_status
        ? fulfillmentStatusSchema.parse(req.query.fulfillment_status)
        : undefined;
    const order_type =
      typeof req.query.order_type === 'string' && req.query.order_type
        ? orderTypeSchema.parse(req.query.order_type)
        : undefined;
    const family_id = req.query.family_id ? parseId(String(req.query.family_id)) : undefined;

    res.json(
      listOrders(db, {
        date,
        payment_status,
        fulfillment_status,
        order_type,
        family_id,
      })
    );
  });

  router.get('/orders/:id', (req, res) => {
    const id = parseId(req.params.id);
    const order = getOrderWithDetails(db, id);
    if (!order) {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }
    res.json(order);
  });

  router.post('/orders', async (req, res) => {
    const schema = z.object({
      family_id: z.number().int().positive().nullable().optional(),
      student_id: z.number().int().positive().nullable().optional(),
      payment_status: paymentStatusSchema,
      payment_method: orderPaymentMethodSchema.optional(),
      order_type: orderTypeSchema.optional(),
      fulfillment_status: fulfillmentStatusSchema.optional(),
      delivery_time: z.string().nullable().optional(),
      cash_received_cents: z.number().int().min(0).nullable().optional(),
      notes: z.string().optional(),
      allow_suspended: z.boolean().optional(),
      allow_limit_override: z.boolean().optional(),
      items: z
        .array(
          z.object({
            product_id: z.number().int().positive().optional(),
            code: z.string().trim().min(1).optional(),
            quantity: z.number().int().positive(),
            notes: z.string().optional(),
          })
        )
        .min(1, 'Agrega al menos un producto'),
    });

    const payload = schema.parse(req.body);
    const isAdmin = isAdminTokenValid(getAdminToken(req));

    if ((payload.allow_suspended || payload.allow_limit_override) && !isAdmin) {
      res.status(401).json({
        error: 'Se requiere PIN de administrador para autorizar límite excedido o cuenta suspendida.',
        code: 'ADMIN_PIN_REQUIRED',
      });
      return;
    }

    const created = createOrder(db, {
      ...payload,
      allow_suspended: isAdmin && payload.allow_suspended,
      allow_limit_override: isAdmin && payload.allow_limit_override,
    });

    if (isAdmin && (payload.allow_suspended || payload.allow_limit_override)) {
      recordAuditLog(
        db,
        'ADMIN',
        'ORDER_LIMIT_OVERRIDE',
        'order',
        created.order.id,
        `Orden #${created.order.order_number} autorizada con PIN`
      );
    }

    let drawer = null;
    if (
      created.order.payment_status === '/' &&
      created.order.payment_method !== 'TRANSFERENCIA' &&
      getSetting(db, 'auto_open_drawer_on_cash') !== '0'
    ) {
      try {
        drawer = await openCashDrawer(db);
      } catch (err) {
        drawer = {
          triggered: false,
          mode: 'DISABLED',
          target: '',
          message: err instanceof Error ? err.message : 'Error al abrir cajón.',
        };
      }
    }

    let detailed = getOrderWithDetails(db, created.order.id);
    let printer = null;
    if (detailed && getSetting(db, 'auto_print_receipt') === '1') {
      try {
        printer = await printOrderReceipt(db, detailed);
        if (printer.printed) {
          detailed = markOrderReceiptPrinted(db, created.order.id) || detailed;
        }
      } catch (err) {
        printer = {
          printed: false,
          fallbackBrowser: false,
          mode: 'DISABLED',
          target: '',
          message: err instanceof Error ? err.message : 'Error al imprimir ticket.',
        };
      }
    }

    res.status(201).json({ ...detailed, drawer, printer });
  });

  router.patch('/orders/:id/payment-status', async (req, res) => {
    const id = parseId(req.params.id);
    const schema = z.object({
      payment_status: paymentStatusSchema,
      payment_method: orderPaymentMethodSchema.optional(),
      cash_received_cents: z.number().int().min(0).optional(),
      allow_limit_override: z.boolean().optional(),
    });
    const payload = schema.parse(req.body);
    const existing = getOrderWithDetails(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }

    const isAdmin = isAdminTokenValid(getAdminToken(req));
    // Reversing or modifying an already-settled (/) or credited (C) order requires Admin PIN
    if (
      (existing.payment_status === 'C' || existing.payment_status === '/') &&
      payload.payment_status !== existing.payment_status &&
      !isAdmin
    ) {
      res.status(401).json({
        error: 'Modificar una orden ya pagada (/) o al crédito (C) requiere PIN de administrador.',
        code: 'ADMIN_PIN_REQUIRED',
      });
      return;
    }

    if (payload.allow_limit_override && !isAdmin) {
      res.status(401).json({
        error: 'Autorizar exceso de límite requiere PIN de administrador.',
        code: 'ADMIN_PIN_REQUIRED',
      });
      return;
    }

    const updatedOrder = updateOrderPaymentStatus(
      db,
      id,
      payload.payment_status,
      payload.cash_received_cents,
      {
        allowLimitOverride: isAdmin && payload.allow_limit_override,
        paymentMethod: payload.payment_method,
      }
    );

    if (isAdmin) {
      recordAuditLog(
        db,
        'ADMIN',
        'UPDATE_ORDER_PAYMENT',
        'order',
        id,
        `Orden #${existing.order_number} pasó de ${PAYMENT_STATUS_ES[existing.payment_status] || existing.payment_status} a ${PAYMENT_STATUS_ES[payload.payment_status] || payload.payment_status}`
      );
    }

    let drawer = null;
    if (
      payload.payment_status === '/' &&
      updatedOrder.payment_method !== 'TRANSFERENCIA' &&
      getSetting(db, 'auto_open_drawer_on_cash') !== '0'
    ) {
      try {
        drawer = await openCashDrawer(db);
      } catch (err) {
        drawer = {
          triggered: false,
          mode: 'DISABLED',
          target: '',
          message: err instanceof Error ? err.message : 'Error al abrir cajón.',
        };
      }
    }

    res.json({ ...getOrderWithDetails(db, id), drawer });
  });

  router.patch('/orders/:id/fulfillment', (req, res) => {
    const id = parseId(req.params.id);
    const schema = z.object({
      fulfillment_status: fulfillmentStatusSchema,
    });
    const payload = schema.parse(req.body);
    const existing = getOrderWithDetails(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Orden no encontrada.' });
      return;
    }

    const isAdmin = isAdminTokenValid(getAdminToken(req));
    // Cancelling or modifying a cancelled order requires Admin PIN
    if (
      (payload.fulfillment_status === 'CANCELLED' || existing.fulfillment_status === 'CANCELLED') &&
      !isAdmin
    ) {
      res.status(401).json({
        error: 'Cancelar o modificar una orden cancelada requiere PIN de administrador.',
        code: 'ADMIN_PIN_REQUIRED',
      });
      return;
    }

    updateFulfillmentStatus(db, id, payload.fulfillment_status);
    if (payload.fulfillment_status === 'CANCELLED') {
      recordAuditLog(
        db,
        'ADMIN',
        'CANCEL_ORDER',
        'order',
        id,
        `Orden #${existing.order_number} cancelada (${formatCents(existing.total_cents)})`
      );
    }
    res.json(getOrderWithDetails(db, id));
  });

  // --- Payments & Weekly Statements ---
  router.post('/payments', requireAdmin, async (req, res) => {
    const schema = z.object({
      family_id: z.number().int().positive(),
      amount_cents: z.number().int().positive(),
      method: z.enum(['EFECTIVO', 'TRANSFERENCIA', 'OTRO']).optional(),
      reference: z.string().optional(),
      notes: z.string().optional(),
    });
    const payload = schema.parse(req.body);
    const payment = recordPayment(db, payload);
    const family = getFamilyBalanceById(db, payload.family_id);

    recordAuditLog(
      db,
      'ADMIN',
      'RECORD_PAYMENT',
      'payment',
      payment.id,
      `${family?.account_code || `Cuenta #${payload.family_id}`}${family?.guardian_name ? ` (${family.guardian_name})` : ''}: abono de ${formatCents(payment.amount_cents)} (${PAYMENT_METHOD_ES[payment.method] || payment.method})`
    );

    let drawer = null;
    if (payment.method === 'EFECTIVO' && getSetting(db, 'auto_open_drawer_on_cash') !== '0') {
      try {
        drawer = await openCashDrawer(db);
      } catch (err) {
        drawer = {
          triggered: false,
          mode: 'DISABLED',
          target: '',
          message: err instanceof Error ? err.message : 'Error al abrir cajón.',
        };
      }
    }

    res.status(201).json({ payment, family, drawer });
  });

  router.get('/statements/weekly', (req, res) => {
    const weekStart = String(req.query.weekStart || '');
    const weekEnd = String(req.query.weekEnd || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || !/^\d{4}-\d{2}-\d{2}$/.test(weekEnd)) {
      res.status(400).json({ error: 'Parámetros weekStart y weekEnd requeridos (YYYY-MM-DD).' });
      return;
    }
    if (weekStart > weekEnd) {
      res.status(400).json({ error: 'La fecha inicial no puede ser mayor a la fecha final.' });
      return;
    }
    if (weekStart > weekEnd) {
      res.status(400).json({ error: 'La fecha inicial no puede ser mayor a la fecha final.' });
      return;
    }

    ensureMondayDispatchCycle(db);

    const isAdmin = isAdminTokenValid(getAdminToken(req));

    if (req.query.familyId) {
      const familyId = parseId(String(req.query.familyId));
      const statement = getWeeklyStatement(db, familyId, weekStart, weekEnd);
      res.json({
        ...statement,
        family: maskFamilyForCashier(statement.family, isAdmin),
        whatsapp_text: formatWeeklyStatementWhatsApp(statement),
      });
      return;
    }

    res.json(
      listWeeklyStatements(db, weekStart, weekEnd).map((s) => ({
        ...s,
        family: maskFamilyForCashier(s.family, isAdmin),
      }))
    );
  });

  router.get('/statements/weekly/:familyId.pdf', async (req, res) => {
    const familyId = parseId(req.params.familyId);
    const weekStart = String(req.query.weekStart || '');
    const weekEnd = String(req.query.weekEnd || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || !/^\d{4}-\d{2}-\d{2}$/.test(weekEnd)) {
      res.status(400).json({ error: 'Parámetros weekStart y weekEnd requeridos (YYYY-MM-DD).' });
      return;
    }
    if (weekStart > weekEnd) {
      res.status(400).json({ error: 'La fecha inicial no puede ser mayor a la fecha final.' });
      return;
    }

    const statement = getWeeklyStatement(db, familyId, weekStart, weekEnd);
    const settings = getAllSettings(db);
    const pdfBuffer = await generateWeeklyStatementPdf(statement, settings);
    const safeCode = statement.family.account_code.replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Estado-Cuenta-${safeCode}-${weekStart}.pdf"`
    );
    res.send(pdfBuffer);
  });

  router.post('/statements/weekly/dispatch', (req, res) => {
    const schema = z.object({
      family_id: z.number().int().positive(),
      week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      week_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      sent: z.boolean(),
      notes: z.string().optional(),
    });
    const payload = schema.parse(req.body);
    const dispatch = setWeeklyStatementDispatch(
      db,
      payload.family_id,
      payload.week_start,
      payload.week_end,
      payload.sent,
      payload.notes
    );
    res.json(dispatch);
  });

  router.post('/statements/weekly/reset', requireAdmin, (req, res) => {
    const schema = z.object({
      week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      week_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });
    const { week_start, week_end } = schema.parse(req.body);
    const resetCount = resetWeeklyDispatches(db, week_start, week_end);
    recordAuditLog(
      db,
      'ADMIN',
      'RESET_WEEKLY_DISPATCHES',
      'dispatch',
      week_start,
      `Reiniciados ${resetCount} envíos (${week_start} al ${week_end})`
    );
    res.json({ ok: true, resetCount });
  });

  // --- Excel / CSV Importers (2-step Preview + Confirm) ---
  router.post('/import/products/preview', requireAdmin, async (req, res) => {
    const schema = z.object({
      fileName: z.string().trim().min(1),
      contentBase64: z.string().min(1),
    });
    const { fileName, contentBase64 } = schema.parse(req.body);
    const buffer = Buffer.from(contentBase64, 'base64');
    const preview = await previewProductsImport(db, fileName, buffer);
    res.json(preview);
  });

  router.post('/import/products/confirm', requireAdmin, (req, res) => {
    const schema = z.object({
      rows: z
        .array(
          z.object({
            rowNumber: z.number().int(),
            code: z.string().trim().min(1).max(32),
            name: z.string().trim().min(1).max(150),
            category: productCategorySchema,
            price_cents: z.number().int().min(0),
            is_quick_button: z.boolean(),
            active: z.boolean(),
            action: z.enum(['CREATE', 'UPDATE']),
          })
        )
        .min(1, 'No hay filas válidas para importar.')
        .max(5000, 'Máximo 5,000 filas por importación.'),
    });
    const { rows } = schema.parse(req.body);
    const result = commitProductsImport(db, rows);
    res.status(201).json(result);
  });

  router.post('/import/families/preview', requireAdmin, async (req, res) => {
    const schema = z.object({
      fileName: z.string().trim().min(1).max(200),
      contentBase64: z.string().min(1),
    });
    const { fileName, contentBase64 } = schema.parse(req.body);
    const buffer = Buffer.from(contentBase64, 'base64');
    const preview = await previewFamiliesImport(db, fileName, buffer);
    res.json(preview);
  });

  router.post('/import/families/confirm', requireAdmin, (req, res) => {
    const schema = z.object({
      families: z
        .array(
          z.object({
            account_code: z.string().trim().min(1).max(32),
            guardian_name: z.string().trim().min(2).max(150),
            dui: z.string().max(20).nullable(),
            whatsapp_country_code: whatsappCountryCodeSchema.default('503'),
            whatsapp: z.string().trim().min(4).max(30),
            secondary_phone: z.string().trim().max(30).optional(),
            email: z.string().trim().max(120).optional(),
            address: z.string().trim().max(250).optional(),
            relationship: z.string().trim().max(60),
            account_type: z.enum(['FAMILY', 'INDIVIDUAL']),
            weekly_limit_cents: z.number().int().min(0),
            payment_method_pref: z.enum(['EFECTIVO', 'TRANSFERENCIA', 'PREPAGO']),
            payment_day: z.string().trim().max(40).optional(),
            credit_start_date: z.string().trim().max(20).optional(),
            initial_balance_cents: z.number().int(),
            contract_signed: z.boolean(),
            action: z.enum(['CREATE', 'UPDATE']),
            existingFamilyId: z.number().int().positive().optional(),
            students: z
              .array(
                z
                  .object({
                    rowNumber: z.number().int(),
                    student_code: z.string().trim().max(32).nullable().optional(),
                    full_name: z.string().trim().min(2).max(150),
                    grade: z.string().trim().max(60),
                    section: z.string().max(10),
                    school_level: schoolLevelSchema,
                    allergies_notes: z.string().max(200),
                  })
                  .superRefine((st, ctx) => {
                    if (st.school_level !== 'PERSONAL' && !st.grade.trim()) {
                      ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: 'El grado es obligatorio para alumnos.',
                        path: ['grade'],
                      });
                    }
                  })
              )
              .min(1)
              .max(30, 'Máximo 30 alumnos por cuenta.'),
          })
        )
        .min(1, 'No hay familias válidas para importar.')
        .max(5000, 'Máximo 5,000 familias por importación.'),
    });
    const { families } = schema.parse(req.body);
    const result = commitFamiliesImport(db, families);
    res.status(201).json(result);
  });

  // --- Daily Reports, Audit Logs & Backup ---
  router.get('/reports/daily', (req, res) => {
    const date =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getLocalIsoDate();
    res.json(getDailyReport(db, date));
  });

  router.get('/audit-logs', requireAdmin, (req, res) => {
    const rawScope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
    const scope = rawScope === 'day' || rawScope === 'week' ? rawScope : 'all';
    const date =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getLocalIsoDate();
    const limit = req.query.limit
      ? Math.min(500, Math.max(1, Number(req.query.limit)))
      : scope === 'all'
      ? 50
      : 250;
    res.json(listAuditLogs(db, { scope, date, limit }));
  });

  router.post('/backup', requireAdmin, async (_req, res) => {
    const file = await backupDatabase(db);
    const fileName = path.basename(file);
    recordAuditLog(db, 'ADMIN', 'CREATE_BACKUP', 'backup', '', `Copia de respaldo guardada (${fileName})`);
    res.status(201).json({ ok: true, file: fileName });
  });

  // --- Mobile Remote Access (HTTPS Tunnel & LAN Wi-Fi QR) ---
  router.get('/tunnel/status', requireAdmin, async (_req, res) => {
    res.json(await getTunnelStatus());
  });

  router.post('/tunnel/start', requireAdmin, async (_req, res) => {
    const status = await startTunnel();
    if (!status.running || !status.url) {
      throw Object.assign(
        new Error(
          status.lastError ||
            'No se pudo obtener la URL del túnel HTTPS. Verifica tu conexión a internet.'
        ),
        { statusCode: 503 }
      );
    }
    recordAuditLog(db, 'ADMIN', 'START_MOBILE_TUNNEL', 'tunnel', '', `Túnel móvil activado (${status.url})`);
    res.json(status);
  });

  router.post('/tunnel/stop', requireAdmin, async (_req, res) => {
    const status = await stopTunnel();
    recordAuditLog(db, 'ADMIN', 'STOP_MOBILE_TUNNEL', 'tunnel', '', 'Túnel móvil apagado');
    res.json(status);
  });

  // --- WhatsApp Auto Dispatch (Baileys) ---
  router.get('/whatsapp/status', requireAdmin, (_req, res) => {
    res.json(getWhatsAppStatus());
  });

  router.post('/whatsapp/connect', requireAdmin, async (_req, res) => {
    const status = await connectWhatsApp();
    recordAuditLog(
      db,
      'ADMIN',
      'WHATSAPP_CONNECT',
      'whatsapp',
      '',
      status.connected
        ? `WhatsApp conectado (${status.phone || 'sesión activa'})`
        : 'Solicitud de conexión WhatsApp (QR)'
    );
    res.json(status);
  });

  router.post('/whatsapp/disconnect', requireAdmin, async (req, res) => {
    const logout = req.body?.logout !== false;
    const status = await disconnectWhatsApp(logout);
    recordAuditLog(db, 'ADMIN', 'WHATSAPP_DISCONNECT', 'whatsapp', '', 'Sesión WhatsApp desconectada');
    res.json(status);
  });

  router.get('/whatsapp/batch/status', requireAdmin, (_req, res) => {
    res.json(getWhatsAppBatchStatus());
  });

  router.post('/whatsapp/batch/send', requireAdmin, (req, res) => {
    const schema = z
      .object({
        week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inicial inválida.'),
        week_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha final inválida.'),
        family_ids: z
          .array(z.number().int().positive())
          .min(1, 'Selecciona al menos una familia.'),
        send_text: z.boolean().default(true),
        send_pdf: z.boolean().default(true),
      })
      .refine((v) => v.week_start <= v.week_end, {
        message: 'La fecha inicial no puede ser mayor a la fecha final.',
        path: ['week_end'],
      })
      .refine((v) => v.send_text || v.send_pdf, {
        message: 'Debes seleccionar enviar texto, PDF o ambos.',
        path: ['send_text'],
      });

    const payload = schema.parse(req.body);
    const isTestEnv = process.env.NODE_ENV === 'test';
    const batch = startWhatsAppBatch(db, {
      weekStart: payload.week_start,
      weekEnd: payload.week_end,
      familyIds: payload.family_ids,
      sendText: payload.send_text,
      sendPdf: payload.send_pdf,
      delayMinMs: isTestEnv ? 0 : 6000,
      delayMaxMs: isTestEnv ? 0 : 12000,
    });

    const modes = [payload.send_text ? 'Texto' : null, payload.send_pdf ? 'PDF' : null]
      .filter(Boolean)
      .join(' + ');
    recordAuditLog(
      db,
      'ADMIN',
      'WHATSAPP_BATCH_STARTED',
      'whatsapp',
      payload.week_start,
      `Envío masivo iniciado (${batch.total} familias, ${modes})`
    );
    res.status(202).json(batch);
  });

  router.post('/whatsapp/batch/cancel', requireAdmin, (_req, res) => {
    const batch = cancelWhatsAppBatch();
    recordAuditLog(
      db,
      'ADMIN',
      'WHATSAPP_BATCH_CANCELLED',
      'whatsapp',
      batch.weekStart || '',
      'Envío masivo de WhatsApp detenido por el administrador'
    );
    res.json(batch);
  });

  router.post('/system/shutdown', (req, res) => {
    const remote = req.socket.remoteAddress || '';
    const isLocal =
      remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!isLocal) {
      res.status(403).json({ error: 'Solo disponible desde el equipo local de caja.' });
      return;
    }
    res.json({ ok: true });
    if (process.env.NODE_ENV !== 'test') {
      setTimeout(async () => {
        try {
          await Promise.race([
            Promise.all([stopTunnel(), stopWhatsAppClient()]),
            new Promise<void>((resolve) => setTimeout(resolve, 400)),
          ]);
        } catch {
          // Ignore tunnel stop errors on shutdown
        }
        try {
          db.close();
        } catch {
          // Ignore db close errors on shutdown
        }
        process.exit(0);
      }, 100);
    }
  });

  return router;
}
