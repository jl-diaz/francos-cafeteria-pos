import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { formatCents } from '../db/repository.js';
import type { FamilyBalanceRow, SchoolLevel, Student, WeeklyStatement } from '../db/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DOC_STYLE = {
  ink: '#111827',
  accent: '#1E3317',
  muted: '#52525B',
  border: '#D4D4D8',
  lineLight: '#E4E4E7',
  surfaceSoft: '#F4F4F5',
  rowAlt: '#FAFAFA',
};

const SCHOOL_LEVEL_ES: Record<SchoolLevel, string> = {
  PARVULARIA: 'Primera Infancia',
  PRIMER_CICLO: '1° Ciclo',
  CUARTO_A_BACHILLERATO: '4° a Bachillerato',
  PERSONAL: 'Personal / Docente',
};

const PAYMENT_PREF_ES: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  TRANSFERENCIA: 'Transferencia Bancaria',
  PREPAGO: 'Prepago (Saldo a favor)',
};

function resolveLogoPath(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../../frontend/public/francos-logo.png'),
    path.resolve(__dirname, '../../../frontend/dist/francos-logo.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function pdfToBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function drawDocumentHeader(
  doc: PDFKit.PDFDocument,
  settings: Record<string, string>,
  badgeLabel: string,
  badgeValue: string
): number {
  const left = 44;
  const contentWidth = doc.page.width - left * 2;
  const topY = 34;
  const logoPath = resolveLogoPath();

  const businessName = settings.business_name || "Franco's Cafetería and Catering";
  const businessSlogan = settings.business_slogan || 'La comida hecha con amor alimenta el corazón';
  const businessPhone = settings.business_phone || '7942-4666';
  const businessOwner = settings.business_owner || 'Maribel Hernandez Sosa';
  const schoolName = settings.school_name || 'Colegio García Flamenco';
  const city = settings.city || 'San Salvador, El Salvador';

  let textX = left;
  if (logoPath) {
    try {
      doc.image(logoPath, left, topY + 2, { fit: [64, 52], align: 'center', valign: 'center' });
      textX = left + 76;
    } catch {
      textX = left;
    }
  }

  const badgeWidth = 118;
  const badgeX = left + contentWidth - badgeWidth;
  const headerTextW = badgeX - textX - 12;

  doc
    .font('Helvetica-Bold')
    .fontSize(13.5)
    .fillColor(DOC_STYLE.ink)
    .text(businessName, textX, topY + 2, { width: headerTextW });

  doc
    .font('Helvetica-Oblique')
    .fontSize(8.4)
    .fillColor(DOC_STYLE.accent)
    .text(`"${businessSlogan}"`, textX, doc.y + 1, { width: headerTextW });

  doc
    .font('Helvetica')
    .fontSize(8.2)
    .fillColor(DOC_STYLE.muted)
    .text(`Tel: ${businessPhone}  •  Propietaria: ${businessOwner}`, textX, doc.y + 1.5, {
      width: headerTextW,
    });

  doc
    .font('Helvetica')
    .fontSize(8.2)
    .fillColor(DOC_STYLE.muted)
    .text(`${schoolName}  •  ${city}`, textX, doc.y + 1, {
      width: headerTextW,
    });

  // Sober account box (white fill, crisp 1pt gray border)
  doc
    .roundedRect(badgeX, topY + 4, badgeWidth, 44, 4)
    .fillAndStroke('#FFFFFF', DOC_STYLE.border);

  doc
    .font('Helvetica-Bold')
    .fontSize(7.2)
    .fillColor(DOC_STYLE.muted)
    .text(badgeLabel.toUpperCase(), badgeX, topY + 12, {
      width: badgeWidth,
      align: 'center',
    });

  doc
    .font('Helvetica-Bold')
    .fontSize(12.2)
    .fillColor(DOC_STYLE.ink)
    .text(badgeValue, badgeX, topY + 24, {
      width: badgeWidth,
      align: 'center',
    });

  const dividerY = Math.max(topY + 60, doc.y + 8);
  doc
    .moveTo(left, dividerY)
    .lineTo(left + contentWidth, dividerY)
    .lineWidth(1.5)
    .strokeColor(DOC_STYLE.accent)
    .stroke();

  return dividerY + 12;
}

function formatCheckOption(selected: boolean, label: string): string {
  return `${label} [${selected ? 'X' : ' '}]`;
}

/**
 * Generates an executive, clean Franco's credit registration & authorization PDF.
 * When `family` is null, generates a blank printable sheet to fill by hand and sign on the spot.
 */
export async function generateFamilyContractPdf(
  family: FamilyBalanceRow | null,
  students: Student[],
  settings: Record<string, string>
): Promise<Buffer> {
  const isBlank = family === null;
  const accountCode = family?.account_code || 'NUEVA';
  const doc = new PDFDocument({
    size: 'LETTER',
    margins: { top: 34, bottom: 36, left: 44, right: 44 },
    info: {
      Title: isBlank
        ? 'Formato Registro de Crédito Escolar (En Blanco)'
        : `Contrato ${accountCode} - ${family.guardian_name}`,
      Author: settings.business_name || "Franco's Cafetería and Catering",
    },
  });

  const left = 44;
  const contentWidth = doc.page.width - left * 2;
  let y = drawDocumentHeader(doc, settings, 'CUENTA', accountCode);

  doc
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .fillColor(DOC_STYLE.ink)
    .text('REGISTRO DE PADRE / MADRE RESPONSABLE DEL CRÉDITO', left, y, {
      width: contentWidth,
      align: 'center',
    });

  const cityShort = (settings.city || 'San Salvador').split(',')[0].trim();
  const currentYear = new Date().getFullYear();
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor(DOC_STYLE.muted)
    .text(`${cityShort}, _____ de ______________ del ${currentYear}`, left, doc.y + 3, {
      width: contentWidth,
      align: 'right',
    });

  y = doc.y + 6;
  doc
    .moveTo(left, y)
    .lineTo(left + contentWidth, y)
    .lineWidth(0.75)
    .strokeColor(DOC_STYLE.lineLight)
    .stroke();
  y += 10;

  // Section 1: Datos del Padre / Madre Responsable
  doc
    .font('Helvetica-Bold')
    .fontSize(8.8)
    .fillColor(DOC_STYLE.ink)
    .text('DATOS DEL PADRE / MADRE RESPONSABLE', left, y);
  y = doc.y + 5;

  const infoBoxHeight = 112;
  doc.roundedRect(left, y, contentWidth, infoBoxHeight, 4).fillAndStroke('#FFFFFF', DOC_STYLE.border);

  const colW = contentWidth / 2 - 20;
  const c1 = left + 12;
  const c2 = left + contentWidth / 2 + 8;

  const relNorm = (family?.relationship || '').toLowerCase();
  const relDisplay = isBlank
    ? 'Padre [ ]  Madre [ ]  Abuelo/a [ ]  Tío/a [ ]  Otro: _________'
    : family.relationship || 'Padre/Madre';

  const guardianRows: Array<[string, string, string, string]> = [
    [
      'Nombre completo:',
      family?.guardian_name || '___________________________________',
      'DUI No.:',
      family?.dui || '____________________',
    ],
    [
      'Teléfono / WhatsApp:',
      family?.whatsapp || '____________________',
      'Otro teléfono:',
      family?.secondary_phone || '____________________',
    ],
    [
      'Correo electrónico:',
      family?.email || '___________________________________',
      'Tipo de Cuenta:',
      family
        ? family.account_type === 'FAMILY'
          ? 'Grupo Familiar'
          : 'Individual'
        : 'Familiar [ ]  Individual [ ]',
    ],
  ];

  guardianRows.forEach(([l1, v1, l2, v2], idx) => {
    const ry = y + 10 + idx * 19;
    doc.font('Helvetica-Bold').fontSize(8.2).fillColor(DOC_STYLE.muted).text(l1, c1, ry, { continued: true });
    doc.font('Helvetica').fillColor(DOC_STYLE.ink).text(` ${v1}`, { width: colW });
    doc.font('Helvetica-Bold').fillColor(DOC_STYLE.muted).text(l2, c2, ry, { continued: true });
    doc.font('Helvetica').fillColor(DOC_STYLE.ink).text(` ${v2}`, { width: colW });
  });

  const addrY = y + 67;
  doc.font('Helvetica-Bold').fontSize(8.2).fillColor(DOC_STYLE.muted).text('Dirección:', c1, addrY, {
    continued: true,
  });
  doc
    .font('Helvetica')
    .fillColor(DOC_STYLE.ink)
    .text(
      ` ${family?.address || '__________________________________________________________________________________'}`,
      { width: contentWidth - 24 }
    );

  const relY = y + 87;
  doc.font('Helvetica-Bold').fontSize(8.2).fillColor(DOC_STYLE.muted).text('Parentesco:', c1, relY, {
    continued: true,
  });
  doc
    .font('Helvetica')
    .fillColor(DOC_STYLE.ink)
    .text(
      isBlank
        ? ` ${relDisplay}`
        : ` ${relDisplay}   (${formatCheckOption(relNorm.includes('padre') && !relNorm.includes('madre'), 'Padre')}  ${formatCheckOption(relNorm.includes('madre'), 'Madre')}  ${formatCheckOption(relNorm.includes('abuel'), 'Abuelo/a')}  ${formatCheckOption(relNorm.includes('tio') || relNorm.includes('tío'), 'Tío/a')})`,
      { width: contentWidth - 24 }
    );

  y += infoBoxHeight + 12;

  // Section 2: Datos del Niño / Niña - Cliente
  const activeStudents = students.filter((s) => s.active === 1);
  const displayStudents = activeStudents.length > 0 ? activeStudents : students;
  const hasSiblings = displayStudents.length > 1;
  const schoolName = settings.school_name || 'Colegio García Flamenco';

  doc
    .font('Helvetica-Bold')
    .fontSize(8.8)
    .fillColor(DOC_STYLE.ink)
    .text('DATOS DEL NIÑO / NIÑA - CLIENTE Y HERMANOS VINCULADOS', left, y);
  doc
    .font('Helvetica')
    .fontSize(8.1)
    .fillColor(DOC_STYLE.muted)
    .text(
      `Colegio: ${schoolName}   •   ¿Tiene hermanos con crédito en Franco's?  ${
        isBlank
          ? 'Sí [ ]   No [ ]'
          : `${formatCheckOption(hasSiblings, 'Sí')}   ${formatCheckOption(!hasSiblings, 'No')}`
      }`,
      left,
      doc.y + 2
    );
  y = doc.y + 6;

  const cols = [24, 178, 108, 96, contentWidth - 406];
  const drawTableHeader = (headerY: number) => {
    doc.rect(left, headerY, contentWidth, 20).fillAndStroke(DOC_STYLE.surfaceSoft, DOC_STYLE.border);
    const titles = ['#', 'Nombre completo del niño/a', 'Grado / Sección', 'Nivel', 'Alergias / Notas'];
    let x = left;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(DOC_STYLE.ink);
    titles.forEach((title, i) => {
      doc.text(title, x + 5, headerY + 6, { width: cols[i] - 8 });
      x += cols[i];
    });
    return headerY + 20;
  };

  y = drawTableHeader(y);

  if (isBlank) {
    for (let i = 0; i < 3; i++) {
      const rowH = 22;
      doc.rect(left, y, contentWidth, rowH).fillAndStroke(i % 2 === 1 ? DOC_STYLE.rowAlt : '#FFFFFF', DOC_STYLE.lineLight);
      doc.font('Helvetica').fontSize(8.2).fillColor(DOC_STYLE.muted).text(String(i + 1), left + 6, y + 7, { width: cols[0] - 8 });
      y += rowH;
    }
  } else if (displayStudents.length === 0) {
    doc.rect(left, y, contentWidth, 22).fillAndStroke('#FFFFFF', DOC_STYLE.lineLight);
    doc
      .font('Helvetica')
      .fontSize(8.2)
      .fillColor(DOC_STYLE.muted)
      .text('Sin alumnos registrados', left + 8, y + 6, { width: contentWidth - 16, align: 'center' });
    y += 22;
  } else {
    displayStudents.forEach((stu, index) => {
      const gradeSection =
        stu.school_level === 'PERSONAL'
          ? 'Docente / Personal'
          : `${stu.grade}${stu.section ? ` ${stu.section}` : ''}`;
      const allergies = stu.allergies_notes || 'Ninguna';
      const rowHeight = Math.max(
        20,
        doc.heightOfString(stu.full_name, { width: cols[1] - 10 }) + 8,
        doc.heightOfString(allergies, { width: cols[4] - 10 }) + 8
      );

      if (y + rowHeight > 690) {
        doc.addPage();
        y = drawDocumentHeader(doc, settings, 'CUENTA', accountCode);
        y = drawTableHeader(y);
      }

      doc
        .rect(left, y, contentWidth, rowHeight)
        .fillAndStroke(index % 2 === 1 ? DOC_STYLE.rowAlt : '#FFFFFF', DOC_STYLE.lineLight);

      const cells = [
        String(index + 1),
        stu.full_name,
        gradeSection,
        SCHOOL_LEVEL_ES[stu.school_level] || stu.school_level,
        allergies,
      ];
      let x = left;
      doc.font('Helvetica').fontSize(8.2).fillColor(DOC_STYLE.ink);
      cells.forEach((val, i) => {
        doc.text(val, x + 5, y + 5, { width: cols[i] - 8 });
        x += cols[i];
      });

      y += rowHeight;
    });
  }

  y += 10;
  if (y > 520) {
    doc.addPage();
    y = drawDocumentHeader(doc, settings, 'CUENTA', accountCode);
  }

  // Section 3: Datos del Crédito
  doc
    .font('Helvetica-Bold')
    .fontSize(8.8)
    .fillColor(DOC_STYLE.ink)
    .text('DATOS DEL CRÉDITO', left, y);
  y = doc.y + 5;

  const creditBoxH = 68;
  doc.roundedRect(left, y, contentWidth, creditBoxH, 4).fillAndStroke('#FFFFFF', DOC_STYLE.border);

  const payDayNorm = (family?.payment_day || '').toLowerCase();
  const payDayStr = isBlank
    ? 'Sábado [ ]   Lunes [ ]   Otro: ___________'
    : `${family.payment_day || 'Sábado'}  (${formatCheckOption(payDayNorm.includes('sab') || payDayNorm.includes('sáb'), 'Sábado')}  ${formatCheckOption(payDayNorm.includes('lun'), 'Lunes')})`;

  const payPrefStr = isBlank
    ? 'Efectivo [ ]   Transferencia [ ]   Otro: ________'
    : PAYMENT_PREF_ES[family.payment_method_pref] || family.payment_method_pref;

  const creditRows: Array<[string, string, string, string]> = [
    [
      'Fecha inicio crédito:',
      family?.credit_start_date || '____ / ____ / 202__',
      'Límite semanal sugerido:',
      family
        ? family.weekly_limit_cents > 0
          ? formatCents(family.weekly_limit_cents)
          : 'Sin límite definido'
        : '$ ____________',
    ],
    ['Día de pago:', payDayStr, 'Forma de pago:', payPrefStr],
    [
      'Saldo anterior al registrarse:',
      family ? formatCents(family.initial_balance_cents) : '$ ____________',
      'Estado del contrato:',
      family ? (family.contract_signed ? 'Firmado' : 'Pendiente de firma') : 'Pendiente de firma',
    ],
  ];

  creditRows.forEach(([l1, v1, l2, v2], idx) => {
    const ry = y + 9 + idx * 19;
    doc.font('Helvetica-Bold').fontSize(8.1).fillColor(DOC_STYLE.muted).text(l1, c1, ry, { continued: true });
    doc.font('Helvetica').fillColor(DOC_STYLE.ink).text(` ${v1}`, { width: colW });
    doc.font('Helvetica-Bold').fillColor(DOC_STYLE.muted).text(l2, c2, ry, { continued: true });
    doc.font('Helvetica').fillColor(DOC_STYLE.ink).text(` ${v2}`, { width: colW });
  });

  y += creditBoxH + 12;

  // Section 4: 7 Condiciones del Crédito
  const weeks = settings.suspension_weeks_threshold || '2';
  const cutoff = settings.parvularia_cutoff_time || '07:30';
  const bullets = [
    '1. El crédito es semanal, de Lunes a Sábado.',
    '2. El reporte se envía el día Sábado por WhatsApp con el detalle por día y por hijo.',
    '3. Si no se cancela el total, el saldo pendiente pasa automáticamente a la siguiente semana como Saldo Anterior.',
    '4. El Total a Pagar es: Semana + Saldo Anterior - Abono.',
    '5. El Padre / Madre Responsable es la única persona autorizada para autorizar, reclamar o cancelar el crédito.',
    `6. Cafetería Franco's puede suspender el crédito si hay ${weeks} semanas sin abono.`,
    `7. El horario de recepción de pedido para primera infancia y 1° ciclo es hasta las ${cutoff} a.m., para evitar retraso en el servicio. Después de esa hora ya no se podrá enviar el refrigerio hasta el siguiente receso.`,
  ];

  doc.font('Helvetica').fontSize(8);
  let calcTermsH = 26;
  for (const b of bullets) {
    calcTermsH += doc.heightOfString(b, { width: contentWidth - 26 }) + 3;
  }
  const termsHeight = Math.max(118, calcTermsH + 6);

  if (y + termsHeight + 100 > 750) {
    doc.addPage();
    y = drawDocumentHeader(doc, settings, 'CUENTA', accountCode);
  }

  doc.roundedRect(left, y, contentWidth, termsHeight, 4).fillAndStroke(DOC_STYLE.rowAlt, DOC_STYLE.lineLight);
  doc.rect(left, y, 3, termsHeight).fill(DOC_STYLE.accent);
  doc
    .font('Helvetica-Bold')
    .fontSize(8.8)
    .fillColor(DOC_STYLE.ink)
    .text('CONDICIONES DEL CRÉDITO', left + 12, y + 8);

  let termY = y + 22;
  doc.font('Helvetica').fontSize(8).fillColor('#27272A');
  for (const b of bullets) {
    doc.text(b, left + 14, termY, { width: contentWidth - 26 });
    termY = doc.y + 3;
  }

  y += termsHeight + 12;

  // Section 5: Autorización + Signatures
  doc
    .font('Helvetica-Bold')
    .fontSize(8.6)
    .fillColor(DOC_STYLE.ink)
    .text('AUTORIZACIÓN', left, y);
  const authName = family?.guardian_name || '________________________________________';
  doc
    .font('Helvetica')
    .fontSize(8.3)
    .fillColor(DOC_STYLE.ink)
    .text(
      `Yo, ${authName}, en mi calidad de Padre / Madre Responsable, autorizo que mi hijo/a consuma en ${settings.business_name || "Cafetería Franco's"} y me comprometo a cancelar el total cada semana.`,
      left,
      doc.y + 3,
      { width: contentWidth }
    );

  y = doc.y + 34;
  if (y > 720) {
    doc.addPage();
    y = 90;
  }

  const sigW = (contentWidth - 48) / 2;
  const sigLeftX = left;
  const sigRightX = left + sigW + 48;

  doc.moveTo(sigLeftX, y).lineTo(sigLeftX + sigW, y).lineWidth(0.9).strokeColor(DOC_STYLE.ink).stroke();
  doc.moveTo(sigRightX, y).lineTo(sigRightX + sigW, y).lineWidth(0.9).strokeColor(DOC_STYLE.ink).stroke();

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(DOC_STYLE.ink);
  doc.text('Firma del Padre / Madre Responsable', sigLeftX, y + 5, { width: sigW, align: 'center' });
  doc.text(`Recibido por ${settings.business_name || "Franco's Cafetería"}`, sigRightX, y + 5, {
    width: sigW,
    align: 'center',
  });

  doc.font('Helvetica').fontSize(8).fillColor(DOC_STYLE.muted);
  doc.text(`DUI: ${family?.dui || '_____________________'}`, sigLeftX, y + 18, {
    width: sigW,
    align: 'center',
  });
  doc.text('Fecha: ____ / ____ / ________', sigRightX, y + 18, {
    width: sigW,
    align: 'center',
  });

  return pdfToBuffer(doc);
}

/**
 * Generates an executive, clean weekly statement PDF optimized for WhatsApp sharing.
 */
export async function generateWeeklyStatementPdf(
  statement: WeeklyStatement,
  settings: Record<string, string>
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'LETTER',
    margins: { top: 38, bottom: 40, left: 44, right: 44 },
    info: {
      Title: `Estado de Cuenta ${statement.family.account_code} (${statement.week_start} al ${statement.week_end})`,
      Author: settings.business_name || "Franco's Cafetería y Catering",
    },
  });

  const left = 44;
  const contentWidth = doc.page.width - left * 2;
  let y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);

  // Clean Title + Period Row
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor(DOC_STYLE.ink)
    .text('ESTADO DE CUENTA SEMANAL', left, y, { width: contentWidth - 190 });

  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor(DOC_STYLE.muted)
    .text(`Período: ${statement.week_start} al ${statement.week_end}`, left, y + 1, {
      width: contentWidth,
      align: 'right',
    });

  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(DOC_STYLE.muted)
    .text(
      `Titular: ${statement.family.guardian_name}   •   WhatsApp: ${statement.family.whatsapp}`,
      left,
      y + 17
    );

  y += 38;

  // Unified 5-column Summary Strip (includes intermediate TOTAL = Semana + Saldo Anterior)
  const summaryH = 52;
  const colW = contentWidth / 5;
  const hasPrepaid = statement.available_credit_cents > 0;

  doc.roundedRect(left, y, contentWidth, summaryH, 4).fillAndStroke('#FFFFFF', DOC_STYLE.border);
  for (let i = 1; i < 5; i++) {
    const vx = left + colW * i;
    doc
      .moveTo(vx, y + 8)
      .lineTo(vx, y + summaryH - 8)
      .lineWidth(0.75)
      .strokeColor(DOC_STYLE.lineLight)
      .stroke();
  }

  const metrics = [
    {
      label: 'SALDO ANTERIOR',
      value: formatCents(statement.previous_balance_cents),
      valColor: DOC_STYLE.ink,
    },
    {
      label: 'CONSUMO SEMANA',
      value: formatCents(statement.week_consumption_cents),
      valColor: DOC_STYLE.ink,
    },
    {
      label: 'TOTAL (SEM.+ANT.)',
      value: formatCents(statement.subtotal_with_previous_cents),
      valColor: DOC_STYLE.ink,
    },
    {
      label: 'ABONO / DISP.',
      value: formatCents(statement.week_payments_cents),
      valColor: DOC_STYLE.accent,
    },
    hasPrepaid
      ? {
          label: 'NUEVO SALDO DISP.',
          value: formatCents(statement.available_credit_cents),
          valColor: DOC_STYLE.accent,
        }
      : {
          label: 'TOTAL A PAGAR',
          value: formatCents(statement.total_due_cents),
          valColor: DOC_STYLE.ink,
        },
  ];

  metrics.forEach((m, i) => {
    const mx = left + i * colW;
    doc
      .font('Helvetica-Bold')
      .fontSize(6.8)
      .fillColor(DOC_STYLE.muted)
      .text(m.label, mx + 4, y + 10, { width: colW - 8, align: 'center' });
    doc
      .font('Helvetica-Bold')
      .fontSize(11.8)
      .fillColor(m.valColor)
      .text(m.value, mx + 4, y + 24, { width: colW - 8, align: 'center' });
  });

  y += summaryH + 16;

  // Consolidated Daily Totals ("TOTAL POR DIA" matching Excel layout)
  if (statement.daily_breakdown.length > 0) {
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(DOC_STYLE.ink)
      .text('RESUMEN DIARIO CONSOLIDADO (TOTAL POR DÍA)', left, y);
    y += 14;

    const dColDate = 84;
    const dColTotal = 84;
    const dColDetail = contentWidth - dColDate - dColTotal;

    doc.rect(left, y, contentWidth, 20).fillAndStroke(DOC_STYLE.surfaceSoft, DOC_STYLE.border);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(DOC_STYLE.ink);
    doc.text('Fecha', left + 8, y + 6, { width: dColDate - 10 });
    doc.text('Detalle por hijo en el día', left + dColDate + 4, y + 6, { width: dColDetail - 10 });
    doc.text('TOTAL POR DÍA', left + dColDate + dColDetail, y + 6, { width: dColTotal - 8, align: 'right' });
    y += 20;

    for (let di = 0; di < statement.daily_breakdown.length; di++) {
      const day = statement.daily_breakdown[di];
      const daySummary = day.students
        .map((st) => `${st.student_name}: ${formatCents(st.subtotal_cents)}`)
        .join('   •   ');
      const dTextH = doc.font('Helvetica').fontSize(8.3).heightOfString(daySummary, {
        width: dColDetail - 12,
      });
      const dRowH = Math.max(20, dTextH + 9);

      if (y + dRowH > 720) {
        doc.addPage();
        y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
      }

      doc
        .rect(left, y, contentWidth, dRowH)
        .fillAndStroke(di % 2 === 1 ? DOC_STYLE.rowAlt : '#FFFFFF', DOC_STYLE.lineLight);

      doc.font('Helvetica-Bold').fontSize(8.3).fillColor(DOC_STYLE.ink).text(day.date, left + 8, y + 6, {
        width: dColDate - 10,
      });
      doc.font('Helvetica').fontSize(8.3).fillColor(DOC_STYLE.muted).text(daySummary, left + dColDate + 4, y + 6, {
        width: dColDetail - 12,
      });
      doc
        .font('Helvetica-Bold')
        .fontSize(8.6)
        .fillColor(DOC_STYLE.ink)
        .text(formatCents(day.total_cents), left + dColDate + dColDetail, y + 6, {
          width: dColTotal - 8,
          align: 'right',
        });

      y += dRowH;
    }

    y += 16;
    if (y > 670) {
      doc.addPage();
      y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
    }
  }

  // Student-by-student consumption breakdown
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor(DOC_STYLE.ink)
    .text('DETALLE DE CONSUMOS POR ALUMNO / TITULAR', left, y);
  y += 15;

  if (statement.students_breakdown.length === 0) {
    doc.roundedRect(left, y, contentWidth, 32, 4).fillAndStroke(DOC_STYLE.rowAlt, DOC_STYLE.lineLight);
    doc
      .font('Helvetica')
      .fontSize(8.8)
      .fillColor(DOC_STYLE.muted)
      .text(
        'Sin consumos al crédito registrados en este período (solo saldo anterior / abonos).',
        left + 12,
        y + 10,
        { width: contentWidth - 24 }
      );
    y += 44;
  } else {
    for (const stu of statement.students_breakdown) {
      if (y > 670) {
        doc.addPage();
        y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
      }

      // Clean student header row with bottom rule
      doc.rect(left, y, contentWidth, 22).fillAndStroke(DOC_STYLE.surfaceSoft, DOC_STYLE.border);
      const stuTitle = `${stu.student_name}${stu.grade ? `  —  ${stu.grade}${stu.section ? ` ${stu.section}` : ''}` : ''}`;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(DOC_STYLE.ink).text(stuTitle, left + 10, y + 6.5, {
        width: contentWidth - 130,
      });
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(DOC_STYLE.ink)
        .text(`Subtotal: ${formatCents(stu.subtotal_cents)}`, left + contentWidth - 125, y + 6.5, {
          width: 115,
          align: 'right',
        });

      y += 22;

      const colDate = 98;
      const colTotal = 74;
      const colDetail = contentWidth - colDate - colTotal;

      for (let oi = 0; oi < stu.orders.length; oi++) {
        const order = stu.orders[oi];
        const summary = order.items
          .map((it) => `${it.quantity}x ${it.product_name_snapshot}`)
          .join(', ');
        const textH = doc.font('Helvetica').fontSize(8.5).heightOfString(summary, {
          width: colDetail - 12,
        });
        const rowH = Math.max(20, textH + 10);

        if (y + rowH > 725) {
          doc.addPage();
          y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
        }

        doc
          .rect(left, y, contentWidth, rowH)
          .fillAndStroke(oi % 2 === 1 ? DOC_STYLE.rowAlt : '#FFFFFF', DOC_STYLE.lineLight);

        doc
          .font('Helvetica')
          .fontSize(8.2)
          .fillColor(DOC_STYLE.muted)
          .text(order.consumed_at.slice(0, 16), left + 8, y + 6, { width: colDate - 10 });

        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(DOC_STYLE.ink)
          .text(summary, left + colDate + 4, y + 6, { width: colDetail - 12 });

        doc
          .font('Helvetica-Bold')
          .fontSize(8.6)
          .fillColor(DOC_STYLE.ink)
          .text(formatCents(order.total_cents), left + colDate + colDetail, y + 6, {
            width: colTotal - 8,
            align: 'right',
          });

        y += rowH;
      }

      y += 12;
    }
  }

  // Weekly Payments Section
  if (statement.payments.length > 0) {
    if (y > 660) {
      doc.addPage();
      y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
    }

    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(DOC_STYLE.ink)
      .text('ABONOS Y PREPAGOS DE LA SEMANA', left, y);
    y += 15;

    for (let pi = 0; pi < statement.payments.length; pi++) {
      const p = statement.payments[pi];
      if (y + 22 > 730) {
        doc.addPage();
        y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
      }

      doc
        .rect(left, y, contentWidth, 21)
        .fillAndStroke(pi % 2 === 1 ? DOC_STYLE.rowAlt : '#FFFFFF', DOC_STYLE.lineLight);

      doc.font('Helvetica').fontSize(8.3).fillColor(DOC_STYLE.muted).text(p.paid_at.slice(0, 16), left + 8, y + 6, {
        width: 110,
      });
      const desc = p.reference ? `${p.method} • Ref: ${p.reference}` : p.method;
      doc.font('Helvetica').fontSize(8.5).fillColor(DOC_STYLE.ink).text(desc, left + 122, y + 6, {
        width: contentWidth - 210,
      });
      doc
        .font('Helvetica-Bold')
        .fontSize(8.6)
        .fillColor(DOC_STYLE.accent)
        .text(`+${formatCents(p.amount_cents)}`, left + contentWidth - 88, y + 6, {
          width: 80,
          align: 'right',
        });

      y += 21;
    }

    y += 14;
  }

  if (y > 685) {
    doc.addPage();
    y = drawDocumentHeader(doc, settings, 'CUENTA FAMILIAR', statement.family.account_code);
  }

  // Closing formula note (clean neutral footer box)
  doc.roundedRect(left, y, contentWidth, 44, 4).fillAndStroke(DOC_STYLE.rowAlt, DOC_STYLE.lineLight);
  doc
    .font('Helvetica-Bold')
    .fontSize(8.2)
    .fillColor(DOC_STYLE.ink)
    .text(
      `Resumen: Semana (${formatCents(statement.week_consumption_cents)}) + Saldo ant. (${formatCents(statement.previous_balance_cents)}) = Total (${formatCents(statement.subtotal_with_previous_cents)}) - Abono (${formatCents(statement.week_payments_cents)})`,
      left + 12,
      y + 9,
      { width: contentWidth - 24 }
    );
  doc
    .font('Helvetica')
    .fontSize(8.2)
    .fillColor(DOC_STYLE.muted)
    .text(
      "Gracias por preferir Franco's Cafetería y Catering. Si realiza transferencia bancaria, por favor comparta su comprobante por WhatsApp.",
      left + 12,
      y + 23,
      { width: contentWidth - 24 }
    );

  return pdfToBuffer(doc);
}
