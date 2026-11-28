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
  PARVULARIA: 'Parvularia',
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
  const topY = 38;
  const logoPath = resolveLogoPath();

  const businessName = settings.business_name || "Franco's Cafetería y Catering";
  const schoolName = settings.school_name || 'Colegio García Flamenco';
  const city = settings.city || 'San Salvador, El Salvador';

  let textX = left;
  if (logoPath) {
    try {
      doc.image(logoPath, left, topY + 2, { fit: [64, 46], align: 'center', valign: 'center' });
      textX = left + 76;
    } catch {
      textX = left;
    }
  }

  const badgeWidth = 118;
  const badgeX = left + contentWidth - badgeWidth;

  doc
    .font('Helvetica-Bold')
    .fontSize(14.5)
    .fillColor(DOC_STYLE.ink)
    .text(businessName, textX, topY + 8, { width: badgeX - textX - 12 });

  doc
    .font('Helvetica')
    .fontSize(9.2)
    .fillColor(DOC_STYLE.muted)
    .text(`${schoolName}  •  ${city}`, textX, doc.y + 2, {
      width: badgeX - textX - 12,
    });

  // Sober account box (white fill, crisp 1pt gray border)
  doc
    .roundedRect(badgeX, topY + 4, badgeWidth, 42, 4)
    .fillAndStroke('#FFFFFF', DOC_STYLE.border);

  doc
    .font('Helvetica-Bold')
    .fontSize(7.2)
    .fillColor(DOC_STYLE.muted)
    .text(badgeLabel.toUpperCase(), badgeX, topY + 11, {
      width: badgeWidth,
      align: 'center',
    });

  doc
    .font('Helvetica-Bold')
    .fontSize(12.5)
    .fillColor(DOC_STYLE.ink)
    .text(badgeValue, badgeX, topY + 22, {
      width: badgeWidth,
      align: 'center',
    });

  const dividerY = topY + 56;
  doc
    .moveTo(left, dividerY)
    .lineTo(left + contentWidth, dividerY)
    .lineWidth(1.5)
    .strokeColor(DOC_STYLE.accent)
    .stroke();

  return dividerY + 14;
}

/**
 * Generates an executive, clean Franco's credit contract PDF aligned 1:1 with browser printing.
 */
export async function generateFamilyContractPdf(
  family: FamilyBalanceRow,
  students: Student[],
  settings: Record<string, string>
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'LETTER',
    margins: { top: 38, bottom: 40, left: 44, right: 44 },
    info: {
      Title: `Contrato ${family.account_code} - ${family.guardian_name}`,
      Author: settings.business_name || "Franco's Cafetería y Catering",
    },
  });

  const left = 44;
  const contentWidth = doc.page.width - left * 2;
  let y = drawDocumentHeader(doc, settings, 'CUENTA', family.account_code);

  // Clean document title + subtle underline
  doc
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .fillColor(DOC_STYLE.ink)
    .text('FICHA DE REGISTRO Y AUTORIZACIÓN DE CRÉDITO ESCOLAR', left, y, {
      width: contentWidth,
      align: 'center',
    });

  y = doc.y + 8;
  doc
    .moveTo(left, y)
    .lineTo(left + contentWidth, y)
    .lineWidth(0.75)
    .strokeColor(DOC_STYLE.lineLight)
    .stroke();
  y += 14;

  // Family metadata box (clean white card, fine border)
  const infoBoxHeight = 94;
  doc.roundedRect(left, y, contentWidth, infoBoxHeight, 4).fillAndStroke('#FFFFFF', DOC_STYLE.border);

  const colW = contentWidth / 2 - 20;
  const c1 = left + 14;
  const c2 = left + contentWidth / 2 + 8;
  const rows: Array<[string, string, string, string]> = [
    ['Responsable:', family.guardian_name, 'Parentesco:', family.relationship],
    ['DUI:', family.dui || '________________________', 'WhatsApp:', family.whatsapp],
    [
      'Tipo de Cuenta:',
      family.account_type === 'FAMILY' ? 'Grupo Familiar' : 'Individual',
      'Pago Preferido:',
      PAYMENT_PREF_ES[family.payment_method_pref] || family.payment_method_pref,
    ],
    [
      'Límite Semanal:',
      family.weekly_limit_cents > 0 ? formatCents(family.weekly_limit_cents) : 'Sin límite definido',
      'Estado del Contrato:',
      family.contract_signed ? 'Firmado' : 'Pendiente de firma',
    ],
  ];

  rows.forEach(([l1, v1, l2, v2], idx) => {
    const ry = y + 12 + idx * 20;
    doc.font('Helvetica-Bold').fontSize(8.8).fillColor(DOC_STYLE.muted).text(l1, c1, ry, { continued: true });
    doc.font('Helvetica').fillColor(DOC_STYLE.ink).text(` ${v1}`, { width: colW });
    doc.font('Helvetica-Bold').fillColor(DOC_STYLE.muted).text(l2, c2, ry, { continued: true });
    doc.font('Helvetica').fillColor(DOC_STYLE.ink).text(` ${v2}`, { width: colW });
  });

  y += infoBoxHeight + 18;

  // Authorized Students Table
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor(DOC_STYLE.ink)
    .text('ALUMNOS / TITULARES AUTORIZADOS', left, y);
  y += 15;

  const activeStudents = students.filter((s) => s.active === 1);
  const displayStudents = activeStudents.length > 0 ? activeStudents : students;

  const cols = [26, 175, 110, 105, contentWidth - 416];
  const drawTableHeader = (headerY: number) => {
    doc.rect(left, headerY, contentWidth, 22).fillAndStroke(DOC_STYLE.surfaceSoft, DOC_STYLE.border);
    const titles = ['#', 'Nombre completo', 'Grado / Sección', 'Nivel', 'Alergias / Notas'];
    let x = left;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(DOC_STYLE.ink);
    titles.forEach((title, i) => {
      doc.text(title, x + 6, headerY + 6.5, { width: cols[i] - 10 });
      x += cols[i];
    });
    return headerY + 22;
  };

  y = drawTableHeader(y);

  if (displayStudents.length === 0) {
    doc.rect(left, y, contentWidth, 24).fillAndStroke('#FFFFFF', DOC_STYLE.lineLight);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(DOC_STYLE.muted)
      .text('Sin alumnos registrados', left + 8, y + 7, { width: contentWidth - 16, align: 'center' });
    y += 24;
  } else {
    displayStudents.forEach((stu, index) => {
      const gradeSection =
        stu.school_level === 'PERSONAL'
          ? 'Docente / Personal'
          : `${stu.grade}${stu.section ? ` ${stu.section}` : ''}`;
      const allergies = stu.allergies_notes || 'Ninguna';
      const rowHeight = Math.max(
        22,
        doc.heightOfString(stu.full_name, { width: cols[1] - 12 }) + 10,
        doc.heightOfString(allergies, { width: cols[4] - 12 }) + 10
      );

      if (y + rowHeight > 690) {
        doc.addPage();
        y = drawDocumentHeader(doc, settings, 'CUENTA', family.account_code);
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
      doc.font('Helvetica').fontSize(8.5).fillColor(DOC_STYLE.ink);
      cells.forEach((val, i) => {
        doc.text(val, x + 6, y + 6, { width: cols[i] - 10 });
        x += cols[i];
      });

      y += rowHeight;
    });
  }

  y += 18;
  if (y > 560) {
    doc.addPage();
    y = drawDocumentHeader(doc, settings, 'CUENTA', family.account_code);
  }

  // Terms Box (clean left accent bar, neutral subtle background)
  const weeks = settings.suspension_weeks_threshold || '2';
  const cutoff = settings.parvularia_cutoff_time || '07:30';
  const bullets = [
    '• El corte semanal de consumos comprende de lunes a sábado.',
    '• El estado de cuenta consolidado (detallado por hijo, producto, fecha y hora) se envía cada sábado vía WhatsApp al número registrado.',
    '• Fórmula semanal aplicada: Total a pagar = Saldo anterior + Consumo de la semana - Abonos.',
    `• Tras ${weeks} semanas consecutivas sin abono, el crédito familiar podrá suspenderse temporalmente hasta ponerse al día.`,
    `• Los pedidos anticipados de Parvularia y 1° Ciclo deben realizarse antes de las ${cutoff} a.m.`,
  ];

  const termsHeight = 124;
  doc.roundedRect(left, y, contentWidth, termsHeight, 4).fillAndStroke(DOC_STYLE.rowAlt, DOC_STYLE.lineLight);
  doc.rect(left, y, 3, termsHeight).fill(DOC_STYLE.accent);
  doc
    .font('Helvetica-Bold')
    .fontSize(9.2)
    .fillColor(DOC_STYLE.ink)
    .text('CONDICIONES DEL SERVICIO DE CRÉDITO ESCOLAR', left + 12, y + 10);

  let termY = y + 26;
  doc.font('Helvetica').fontSize(8.6).fillColor('#27272A');
  for (const b of bullets) {
    doc.text(b, left + 14, termY, { width: contentWidth - 26 });
    termY = doc.y + 4;
  }

  y += termsHeight + 52;
  if (y > 700) {
    doc.addPage();
    y = 100;
  }

  // Signatures
  const sigW = (contentWidth - 48) / 2;
  const sigLeftX = left;
  const sigRightX = left + sigW + 48;

  doc.moveTo(sigLeftX, y).lineTo(sigLeftX + sigW, y).lineWidth(0.9).strokeColor(DOC_STYLE.ink).stroke();
  doc.moveTo(sigRightX, y).lineTo(sigRightX + sigW, y).lineWidth(0.9).strokeColor(DOC_STYLE.ink).stroke();

  doc.font('Helvetica-Bold').fontSize(9).fillColor(DOC_STYLE.ink);
  doc.text('Firma del Padre / Responsable', sigLeftX, y + 6, { width: sigW, align: 'center' });
  doc.text(`Recibido por ${settings.business_name || "Franco's Cafetería"}`, sigRightX, y + 6, {
    width: sigW,
    align: 'center',
  });

  doc.font('Helvetica').fontSize(8.3).fillColor(DOC_STYLE.muted);
  doc.text(`DUI: ${family.dui || '_____________________'}`, sigLeftX, y + 20, {
    width: sigW,
    align: 'center',
  });
  doc.text('Fecha: ____ / ____ / ________', sigRightX, y + 20, {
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

  // Unified 4-column Summary Strip (clean white, fine vertical rules)
  const summaryH = 50;
  const colW = contentWidth / 4;
  const hasPrepaid = statement.available_credit_cents > 0;

  doc.roundedRect(left, y, contentWidth, summaryH, 4).fillAndStroke('#FFFFFF', DOC_STYLE.border);
  for (let i = 1; i < 4; i++) {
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
      label: 'ABONOS SEMANA',
      value: formatCents(statement.week_payments_cents),
      valColor: DOC_STYLE.accent,
    },
    hasPrepaid
      ? {
          label: 'SALDO A FAVOR',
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
      .fontSize(7.2)
      .fillColor(DOC_STYLE.muted)
      .text(m.label, mx + 6, y + 10, { width: colW - 12, align: 'center' });
    doc
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor(m.valColor)
      .text(m.value, mx + 6, y + 23, { width: colW - 12, align: 'center' });
  });

  y += summaryH + 20;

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
    .fontSize(8.5)
    .fillColor(DOC_STYLE.ink)
    .text(
      `Resumen: Saldo anterior (${formatCents(statement.previous_balance_cents)}) + Consumo (${formatCents(statement.week_consumption_cents)}) - Abonos (${formatCents(statement.week_payments_cents)})`,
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
