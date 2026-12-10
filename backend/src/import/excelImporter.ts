import ExcelJS from 'exceljs';
import type Database from 'better-sqlite3';
import {
  addStudentToFamily,
  createFamilyWithStudents,
  generateNextAccountCode,
  listProductCategories,
  recordAuditLog,
  updateFamily,
  upsertProduct,
} from '../db/repository.js';
import type {
  AccountType,
  PaymentMethodPref,
  ProductCategory,
  ProductCategoryRow,
  SchoolLevel,
} from '../db/types.js';

export interface ImportRowIssue {
  rowNumber: number;
  message: string;
}

export interface ProductImportRow {
  rowNumber: number;
  code: string;
  name: string;
  category: ProductCategory;
  price_cents: number;
  is_quick_button: boolean;
  active: boolean;
  action: 'CREATE' | 'UPDATE';
}

export interface ProductsImportPreview {
  fileName: string;
  totalRows: number;
  validCount: number;
  errorCount: number;
  errors: ImportRowIssue[];
  rows: ProductImportRow[];
}

export interface FamilyStudentImportItem {
  rowNumber: number;
  student_code?: string | null;
  full_name: string;
  grade: string;
  section: string;
  school_level: SchoolLevel;
  allergies_notes: string;
}

export interface FamilyImportGroup {
  account_code: string;
  guardian_name: string;
  dui: string | null;
  whatsapp_country_code: string;
  whatsapp: string;
  secondary_phone?: string;
  email?: string;
  address?: string;
  relationship: string;
  account_type: AccountType;
  weekly_limit_cents: number;
  payment_method_pref: PaymentMethodPref;
  payment_day?: string;
  credit_start_date?: string;
  initial_balance_cents: number;
  contract_signed: boolean;
  action: 'CREATE' | 'UPDATE';
  existingFamilyId?: number;
  students: FamilyStudentImportItem[];
}

export interface FamiliesImportPreview {
  fileName: string;
  totalRows: number;
  familiesCount: number;
  studentsCount: number;
  errorCount: number;
  errors: ImportRowIssue[];
  families: FamilyImportGroup[];
}

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function parseMoneyToCents(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return 0;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return Math.round(raw * 100);
  }
  const cleaned = String(raw).replace(/[$\s,]/g, '').trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100);
}

function parseBooleanCell(raw: unknown, defaultValue: boolean): boolean {
  if (raw === null || raw === undefined || String(raw).trim() === '') return defaultValue;
  const s = normalizeHeader(String(raw));
  if (['1', 'si', 's', 'true', 'yes', 'y', 'activo', 'firmado'].includes(s)) return true;
  if (['0', 'no', 'n', 'false', 'inactivo', 'pendiente'].includes(s)) return false;
  return defaultValue;
}

function parseCategory(
  raw: string,
  dbCategories: ProductCategoryRow[]
): ProductCategory | null {
  const norm = normalizeHeader(raw);
  if (!norm) {
    const defaultFallback = dbCategories.find((c) => c.slug === 'PUPUSAS_SNACKS') || dbCategories[0];
    return defaultFallback ? defaultFallback.slug : 'PUPUSAS_SNACKS';
  }

  // Exact match against DB categories (by slug or name)
  for (const cat of dbCategories) {
    if (normalizeHeader(cat.slug) === norm || normalizeHeader(cat.name) === norm) {
      return cat.slug;
    }
  }

  // Friendly synonym fallbacks
  const matchBuiltIn = (slug: string) => dbCategories.some((c) => c.slug === slug);
  if (norm.includes('desayuno') && matchBuiltIn('DESAYUNOS')) return 'DESAYUNOS';
  if (norm.includes('almuerzo') && matchBuiltIn('ALMUERZOS')) return 'ALMUERZOS';
  if ((norm.includes('pupusa') || norm.includes('snack') || norm.includes('antoj')) && matchBuiltIn('PUPUSAS_SNACKS')) {
    return 'PUPUSAS_SNACKS';
  }
  if ((norm.includes('bebida') || norm.includes('refresco') || norm.includes('jugo')) && matchBuiltIn('BEBIDAS')) {
    return 'BEBIDAS';
  }
  if (norm.includes('combo') && matchBuiltIn('COMBOS')) return 'COMBOS';
  if ((norm.includes('complement') || norm.includes('extra')) && matchBuiltIn('COMPLEMENTOS')) {
    return 'COMPLEMENTOS';
  }
  return null;
}

function inferSchoolLevel(levelRaw: string, gradeRaw: string): SchoolLevel {
  const combined = normalizeHeader(`${levelRaw} ${gradeRaw}`);
  if (
    combined.includes('primera_infancia') ||
    combined.includes('parvularia') ||
    combined.includes('kinder') ||
    combined.includes('prepa')
  ) {
    return 'PARVULARIA';
  }
  if (
    combined.includes('primer_ciclo') ||
    combined.includes('1_ciclo') ||
    combined.includes('1_grado') ||
    combined.includes('2_grado') ||
    combined.includes('3_grado') ||
    /^([123])(\b|_)/.test(normalizeHeader(gradeRaw))
  ) {
    return 'PRIMER_CICLO';
  }
  if (combined.includes('personal') || combined.includes('docente') || combined.includes('profe')) {
    return 'PERSONAL';
  }
  return 'CUARTO_A_BACHILLERATO';
}

function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
  }
  return String(val).trim();
}

async function parseSpreadsheetToObjects(
  fileName: string,
  buffer: Buffer
): Promise<Array<{ rowNumber: number; data: Record<string, string> }>> {
  const ext = fileName.toLowerCase().split('.').pop() || '';
  let matrix: string[][] = [];

  if (ext === 'csv' || ext === 'txt') {
    matrix = parseCsvMatrix(buffer.toString('utf8'));
  } else if (ext === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new Error('El archivo Excel no contiene hojas.');
    }
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        vals[colNumber - 1] = cellValueToString(cell.value);
      });
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] === undefined) vals[i] = '';
      }
      if (vals.some((v) => v !== '')) {
        matrix.push(vals);
      }
    });
  } else {
    throw new Error('Formato no soportado. Sube un archivo .xlsx o .csv');
  }

  if (matrix.length < 2) {
    throw new Error('El archivo debe tener una fila de encabezados y al menos una fila de datos.');
  }
  if (matrix.length - 1 > 5000) {
    throw new Error('El archivo supera el límite máximo permitido de 5,000 filas por importación.');
  }

  const headers = matrix[0].map(normalizeHeader);
  const result: Array<{ rowNumber: number; data: Record<string, string> }> = [];

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (key) {
        record[key] = (row[c] ?? '').trim();
      }
    }
    result.push({ rowNumber: i + 1, data: record });
  }

  return result;
}

function pickField(data: Record<string, string>, candidates: string[]): string {
  for (const key of candidates) {
    if (data[key] !== undefined && data[key] !== '') {
      return data[key];
    }
  }
  return '';
}

export async function previewProductsImport(
  db: Database.Database,
  fileName: string,
  buffer: Buffer
): Promise<ProductsImportPreview> {
  const rawRows = await parseSpreadsheetToObjects(fileName, buffer);
  const dbCategories = listProductCategories(db);
  const categoryListHint = dbCategories.map((c) => c.name).join(', ');
  const existingCodes = new Set(
    (db.prepare('SELECT code FROM products').all() as Array<{ code: string }>).map((r) =>
      r.code.toUpperCase()
    )
  );

  const seenInFile = new Set<string>();
  const rows: ProductImportRow[] = [];
  const errors: ImportRowIssue[] = [];

  for (const { rowNumber, data } of rawRows) {
    const code = pickField(data, ['codigo', 'code', 'cod', 'sku']).toUpperCase();
    const name = pickField(data, ['nombre', 'producto', 'alimento', 'descripcion', 'name']);
    const categoryRaw = pickField(data, ['categoria', 'category', 'grupo']);
    const priceRaw = pickField(data, ['precio', 'price', 'valor', 'precio_usd']);
    const quickRaw = pickField(data, ['boton_rapido', 'rapido', 'quick', 'is_quick_button']);
    const activeRaw = pickField(data, ['activo', 'active', 'estado']);

    if (!code) {
      errors.push({ rowNumber, message: 'Falta el código del producto.' });
      continue;
    }
    if (!name) {
      errors.push({ rowNumber, message: `Código "${code}": falta el nombre del producto.` });
      continue;
    }
    if (seenInFile.has(code)) {
      errors.push({ rowNumber, message: `Código duplicado en el archivo: "${code}".` });
      continue;
    }
    seenInFile.add(code);

    const category = parseCategory(categoryRaw, dbCategories);
    if (!category) {
      errors.push({
        rowNumber,
        message: `Categoría inválida "${categoryRaw}". Usa: ${categoryListHint}.`,
      });
      continue;
    }

    const priceCents = parseMoneyToCents(priceRaw);
    if (priceCents === null || priceCents < 0) {
      errors.push({ rowNumber, message: `Precio inválido "${priceRaw}".` });
      continue;
    }

    rows.push({
      rowNumber,
      code,
      name,
      category,
      price_cents: priceCents,
      is_quick_button: parseBooleanCell(quickRaw, true),
      active: parseBooleanCell(activeRaw, true),
      action: existingCodes.has(code) ? 'UPDATE' : 'CREATE',
    });
  }

  return {
    fileName,
    totalRows: rawRows.length,
    validCount: rows.length,
    errorCount: errors.length,
    errors,
    rows,
  };
}

export function commitProductsImport(
  db: Database.Database,
  rows: ProductImportRow[]
): { created: number; updated: number } {
  let created = 0;
  let updated = 0;

  const existingCodes = new Set(
    (db.prepare('SELECT code FROM products').all() as Array<{ code: string }>).map((r) =>
      r.code.toUpperCase()
    )
  );

  const tx = db.transaction(() => {
    rows.forEach((row, index) => {
      const exists = existingCodes.has(row.code.toUpperCase());
      upsertProduct(db, {
        code: row.code,
        name: row.name,
        category: row.category,
        price_cents: row.price_cents,
        is_quick_button: row.is_quick_button,
        sort_order: index + 1,
        active: row.active,
      });
      if (exists) updated += 1;
      else created += 1;
    });

    recordAuditLog(
      db,
      'ADMIN',
      'IMPORT_PRODUCTS',
      'product',
      '',
      `Se importaron ${rows.length} productos (${created} nuevos, ${updated} actualizados)`
    );
  });

  tx();
  return { created, updated };
}

export async function previewFamiliesImport(
  db: Database.Database,
  fileName: string,
  buffer: Buffer
): Promise<FamiliesImportPreview> {
  const rawRows = await parseSpreadsheetToObjects(fileName, buffer);

  const existingByCode = new Map<string, number>();
  const existingByNameWhatsapp = new Map<string, number>();
  const existingFamilies = db
    .prepare('SELECT id, account_code, guardian_name, whatsapp FROM families')
    .all() as Array<{ id: number; account_code: string; guardian_name: string; whatsapp: string }>;

  const assignedPreviewCodes = new Set<string>();

  for (const fam of existingFamilies) {
    existingByCode.set(fam.account_code.toUpperCase(), fam.id);
    existingByNameWhatsapp.set(
      `${normalizeHeader(fam.guardian_name)}|${fam.whatsapp.replace(/\D/g, '')}`,
      fam.id
    );
  }

  const groups = new Map<string, FamilyImportGroup>();
  const errors: ImportRowIssue[] = [];

  for (const { rowNumber, data } of rawRows) {
    const accountCodeRaw = pickField(data, ['codigo_cuenta', 'cuenta', 'codigo', 'account_code']).toUpperCase();
    const guardianName = pickField(data, [
      'responsable',
      'padre',
      'familia',
      'encargado',
      'guardian_name',
      'nombre_responsable',
    ]);
    const whatsappCountryCodeRaw = pickField(data, ['codigo_pais', 'pais_whatsapp', 'whatsapp_country_code', 'country_code']);
    const whatsapp = pickField(data, ['whatsapp', 'telefono', 'celular', 'tel']);
    const whatsappCountryCode = whatsappCountryCodeRaw.replace(/\D/g, '') || '503';
    const secondaryPhone = pickField(data, ['otro_telefono', 'telefono_2', 'telefono_secundario', 'secondary_phone']);
    const email = pickField(data, ['correo', 'correo_electronico', 'email', 'e_mail']);
    const address = pickField(data, ['direccion', 'address', 'domicilio']);
    const dui = pickField(data, ['dui', 'documento']) || null;
    const relationship = pickField(data, ['parentesco', 'relacion', 'relationship']) || 'Padre/Madre';
    const typeRaw = normalizeHeader(pickField(data, ['tipo_cuenta', 'tipo', 'account_type']));
    const limitRaw = pickField(data, ['limite_semanal', 'limite', 'weekly_limit']);
    const prefRaw = normalizeHeader(pickField(data, ['forma_pago', 'pago_preferido', 'payment_method_pref']));
    const paymentDay = pickField(data, ['dia_pago', 'dia_de_pago', 'payment_day']) || 'Sábado';
    const creditStartDate = pickField(data, ['fecha_inicio', 'fecha_inicio_credito', 'credit_start_date']);
    const initialRaw = pickField(data, ['saldo_inicial', 'saldo_anterior', 'initial_balance']);
    const contractRaw = pickField(data, ['contrato_firmado', 'contrato', 'contract_signed']);

    const studentCode =
      pickField(data, ['codigo_alumno', 'carnet', 'codigo_estudiante', 'student_code']).toUpperCase() ||
      null;
    const studentName = pickField(data, ['alumno', 'estudiante', 'hijo', 'nombre_alumno', 'student']);
    const grade = pickField(data, ['grado', 'grade']);
    const section = pickField(data, ['seccion', 'section']);
    const levelRaw = pickField(data, ['nivel', 'nivel_escolar', 'school_level']);
    const allergies = pickField(data, ['alergias', 'notas_alergias', 'allergies']);

    const inferredLevel = inferSchoolLevel(levelRaw, grade);
    const resolvedGrade =
      inferredLevel === 'PERSONAL' && !grade ? 'Docente / Personal' : grade;
    const resolvedSection = inferredLevel === 'PERSONAL' ? '' : section;

    if (!guardianName) {
      errors.push({ rowNumber, message: 'Falta el nombre del padre/responsable.' });
      continue;
    }
    if (!whatsapp) {
      errors.push({ rowNumber, message: `Responsable "${guardianName}": falta el número de WhatsApp.` });
      continue;
    }
    if (!studentName) {
      errors.push({ rowNumber, message: `Responsable "${guardianName}": falta el nombre del alumno.` });
      continue;
    }
    if (inferredLevel !== 'PERSONAL' && !resolvedGrade) {
      errors.push({ rowNumber, message: `Alumno "${studentName}": falta el grado.` });
      continue;
    }

    const limitCents = parseMoneyToCents(limitRaw);
    if (limitCents === null || limitCents < 0) {
      errors.push({ rowNumber, message: `Límite semanal inválido "${limitRaw}".` });
      continue;
    }

    const initialCents = parseMoneyToCents(initialRaw);
    if (initialCents === null) {
      errors.push({ rowNumber, message: `Saldo inicial inválido "${initialRaw}".` });
      continue;
    }

    const groupKey = accountCodeRaw
      ? `CODE:${accountCodeRaw}`
      : `NAME:${normalizeHeader(guardianName)}|${whatsapp.replace(/\D/g, '')}`;

    let group = groups.get(groupKey);
    if (!group) {
      const existingId =
        (accountCodeRaw ? existingByCode.get(accountCodeRaw) : undefined) ??
        existingByNameWhatsapp.get(
          `${normalizeHeader(guardianName)}|${whatsapp.replace(/\D/g, '')}`
        );

      const resolvedCode =
        accountCodeRaw || generateNextAccountCode(db, assignedPreviewCodes);
      assignedPreviewCodes.add(resolvedCode.toUpperCase());

      const paymentPref: PaymentMethodPref = prefRaw.includes('transf')
        ? 'TRANSFERENCIA'
        : prefRaw.includes('prepag')
          ? 'PREPAGO'
          : 'EFECTIVO';

      const accountType: AccountType = typeRaw.includes('indiv') ? 'INDIVIDUAL' : 'FAMILY';

      group = {
        account_code: resolvedCode,
        guardian_name: guardianName,
        dui,
        whatsapp_country_code: whatsappCountryCode,
        whatsapp,
        secondary_phone: secondaryPhone,
        email,
        address,
        relationship,
        account_type: accountType,
        weekly_limit_cents: limitCents,
        payment_method_pref: paymentPref,
        payment_day: paymentDay,
        credit_start_date: /^\d{4}-\d{2}-\d{2}$/.test(creditStartDate) ? creditStartDate : undefined,
        initial_balance_cents: initialCents,
        contract_signed: parseBooleanCell(contractRaw, false),
        action: existingId ? 'UPDATE' : 'CREATE',
        existingFamilyId: existingId,
        students: [],
      };
      groups.set(groupKey, group);
    }

    group.students.push({
      rowNumber,
      student_code: studentCode,
      full_name: studentName,
      grade: resolvedGrade,
      section: resolvedSection,
      school_level: inferredLevel,
      allergies_notes: allergies,
    });
  }

  const families = Array.from(groups.values()).map((fam) => ({
    ...fam,
    account_type: fam.students.length > 1 ? ('FAMILY' as const) : fam.account_type,
  }));

  return {
    fileName,
    totalRows: rawRows.length,
    familiesCount: families.length,
    studentsCount: families.reduce((sum, f) => sum + f.students.length, 0),
    errorCount: errors.length,
    errors,
    families,
  };
}

export function commitFamiliesImport(
  db: Database.Database,
  families: FamilyImportGroup[]
): { familiesCreated: number; familiesUpdated: number; studentsAdded: number } {
  let familiesCreated = 0;
  let familiesUpdated = 0;
  let studentsAdded = 0;

  const tx = db.transaction(() => {
    for (const fam of families) {
      if (fam.action === 'UPDATE' && fam.existingFamilyId) {
        const existingFamily = db
          .prepare('SELECT id FROM families WHERE id = ?')
          .get(fam.existingFamilyId) as { id: number } | undefined;
        if (!existingFamily) {
          throw Object.assign(
            new Error(`La cuenta familiar ID ${fam.existingFamilyId} ya no existe.`),
            { statusCode: 404, code: 'FAMILY_NOT_FOUND' }
          );
        }

        updateFamily(db, fam.existingFamilyId, {
          guardian_name: fam.guardian_name,
          dui: fam.dui,
          whatsapp_country_code: fam.whatsapp_country_code,
          whatsapp: fam.whatsapp,
          secondary_phone: fam.secondary_phone,
          email: fam.email,
          address: fam.address,
          relationship: fam.relationship,
          account_type: fam.account_type,
          weekly_limit_cents: fam.weekly_limit_cents,
          payment_method_pref: fam.payment_method_pref,
          payment_day: fam.payment_day,
          credit_start_date: fam.credit_start_date,
          initial_balance_cents: fam.initial_balance_cents,
          contract_signed: fam.contract_signed,
        });

        const existingStudents = new Set(
          (
            db
              .prepare('SELECT full_name FROM students WHERE family_id = ?')
              .all(fam.existingFamilyId) as Array<{ full_name: string }>
          ).map((s) => normalizeHeader(s.full_name))
        );

        for (const st of fam.students) {
          if (!existingStudents.has(normalizeHeader(st.full_name))) {
            addStudentToFamily(db, fam.existingFamilyId, {
              student_code: st.student_code,
              full_name: st.full_name,
              grade: st.grade,
              section: st.section,
              school_level: st.school_level,
              allergies_notes: st.allergies_notes,
            });
            studentsAdded += 1;
          }
        }
        familiesUpdated += 1;
      } else {
        createFamilyWithStudents(db, {
          account_code: fam.account_code,
          guardian_name: fam.guardian_name,
          dui: fam.dui,
          whatsapp_country_code: fam.whatsapp_country_code,
          whatsapp: fam.whatsapp,
          secondary_phone: fam.secondary_phone,
          email: fam.email,
          address: fam.address,
          relationship: fam.relationship,
          account_type: fam.account_type,
          weekly_limit_cents: fam.weekly_limit_cents,
          payment_method_pref: fam.payment_method_pref,
          payment_day: fam.payment_day,
          credit_start_date: fam.credit_start_date,
          initial_balance_cents: fam.initial_balance_cents,
          contract_signed: fam.contract_signed,
          students: fam.students.map((st) => ({
            student_code: st.student_code,
            full_name: st.full_name,
            grade: st.grade,
            section: st.section,
            school_level: st.school_level,
            allergies_notes: st.allergies_notes,
          })),
        });
        familiesCreated += 1;
        studentsAdded += fam.students.length;
      }
    }

    recordAuditLog(
      db,
      'ADMIN',
      'IMPORT_FAMILIES',
      'family',
      '',
      `Se importaron ${families.length} cuentas familiares (${familiesCreated} nuevas, ${familiesUpdated} actualizadas, ${studentsAdded} alumnos)`
    );
  });

  tx();
  return { familiesCreated, familiesUpdated, studentsAdded };
}
