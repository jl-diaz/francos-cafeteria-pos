import type Database from 'better-sqlite3';
import {
  formatCents,
  formatLocalDateTime,
  getAllSettings,
  type OrderWithDetails,
} from '../db/repository.js';
import {
  getHardwareConnectionConfig,
  sendEscPosBytes,
  type HardwareInterfaceMode,
} from './escposTransport.js';

export interface PrinterResult {
  printed: boolean;
  fallbackBrowser: boolean;
  mode: HardwareInterfaceMode;
  target: string;
  message: string;
}

const CP850_MAP: Record<string, number> = {
  á: 0xa0,
  é: 0x82,
  í: 0xa1,
  ó: 0xa2,
  ú: 0xa3,
  ñ: 0xa4,
  Ñ: 0xa5,
  ü: 0x81,
  Ü: 0x9a,
  É: 0x90,
  Á: 0x41,
  Í: 0x49,
  Ó: 0x4f,
  Ú: 0x55,
  '¿': 0xa8,
  '¡': 0xad,
  '°': 0xf8,
  º: 0xa7,
  ª: 0xa6,
  '•': 0x2a,
  '—': 0x2d,
  '–': 0x2d,
};

/**
 * Encodes Spanish text into single-byte CP850/CP437-compatible ESC/POS bytes so accents
 * and ñ render cleanly without UTF-8 mojibake on SAT 22T UE printers.
 */
export function encodeEscPosText(text: string): Buffer {
  const bytes: number[] = [];
  for (const ch of text) {
    const mapped = CP850_MAP[ch];
    if (mapped !== undefined) {
      bytes.push(mapped);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (ch === '\n' || ch === '\r') {
      bytes.push(code);
    } else {
      const ascii = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const cleanCode = ascii.charCodeAt(0);
      bytes.push(cleanCode >= 0x20 && cleanCode <= 0x7e ? cleanCode : 0x20);
    }
  }
  return Buffer.from(bytes);
}

function wrapText(text: string, maxLen: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [''];
  if (trimmed.length <= maxLen) return [trimmed];

  const lines: string[] = [];
  let remaining = trimmed;
  while (remaining.length > maxLen) {
    let splitAt = remaining.lastIndexOf(' ', maxLen);
    if (splitAt <= 0) splitAt = maxLen;
    lines.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining) lines.push(remaining);
  return lines;
}

function formatLeftRightLines(left: string, right: string, cols: number): string[] {
  const cleanRight = right.trim();
  const minGap = 1;
  const maxLeftOnAmountLine = Math.max(8, cols - cleanRight.length - minGap);
  const wrapped = wrapText(left, cols);

  if (wrapped.length === 1 && wrapped[0].length <= maxLeftOnAmountLine) {
    const spaces = cols - wrapped[0].length - cleanRight.length;
    return [`${wrapped[0]}${' '.repeat(Math.max(1, spaces))}${cleanRight}`];
  }

  const lastIdx = wrapped.length - 1;
  if (wrapped[lastIdx].length <= maxLeftOnAmountLine) {
    const spaces = cols - wrapped[lastIdx].length - cleanRight.length;
    wrapped[lastIdx] = `${wrapped[lastIdx]}${' '.repeat(Math.max(1, spaces))}${cleanRight}`;
    return wrapped;
  }

  const rightOnly = `${' '.repeat(Math.max(0, cols - cleanRight.length))}${cleanRight}`;
  return [...wrapped, rightOnly];
}

function describeOrderStudentAndDelivery(order: OrderWithDetails): string[] {
  const lines: string[] = [];
  if (order.student_name) {
    const codePrefix = order.student_code ? `[${order.student_code}] ` : '';
    lines.push(`Estudiante: ${codePrefix}${order.student_name}`);

    if (order.student_school_level === 'PERSONAL') {
      lines.push('Nivel: Docente / Personal');
    } else if (order.student_grade) {
      const sec = order.student_section ? ` - Secc. ${order.student_section}` : '';
      lines.push(`Grado: ${order.student_grade}${sec}`);
    }
  }
  if (order.delivery_time) {
    const lateTag = order.is_late_order === 1 ? ' (Despues de corte)' : '';
    lines.push(`Hora entrega: ${order.delivery_time}${lateTag}`);
  }
  return lines;
}

function describeOrderPaymentMethod(order: OrderWithDetails): string[] {
  if (order.payment_status === '/') {
    const methodLabel =
      order.payment_method === 'TRANSFERENCIA' ? 'Contado (Transferencia)' : 'Contado (Efectivo)';
    const lines = [`Forma de pago: ${methodLabel}`];
    if (order.payment_method !== 'TRANSFERENCIA' && order.cash_received_cents !== null) {
      lines.push(`Efectivo recibido: ${formatCents(order.cash_received_cents)}`);
      lines.push(`Cambio: ${formatCents(order.change_cents ?? 0)}`);
    }
    return lines;
  }

  if (order.payment_status === 'P') {
    return ['Forma de pago: Pendiente (P)'];
  }

  const lines = ['Forma de pago: Crédito escolar (C)'];
  if (order.account_code) {
    lines.push(`Cuenta: ${order.account_code}`);
  }
  return lines;
}

/**
 * Builds minimalist ESC/POS receipt bytes for the SAT 22T UE thermal printer:
 * 1) Cafeteria details, 2) Purchased items with prices, 3) Total, 4) Payment method.
 */
export function buildOrderReceiptBytes(
  order: OrderWithDetails,
  settings: Record<string, string>
): Buffer {
  const is58 = settings.printer_width_mm === '58';
  const cols = is58 ? 32 : 48;
  const divider = '-'.repeat(cols);

  const businessName = settings.business_name || "Franco's Cafetería y Catering";
  const schoolName = settings.school_name || 'Colegio García Flamenco';
  const city = settings.city || 'San Salvador, El Salvador';

  const parts: Buffer[] = [
    Buffer.from([0x1b, 0x40]), // ESC @ initialize
    Buffer.from([0x1b, 0x74, 0x02]), // ESC t 2 (CP850)
    // Centered header (datos del cafetín)
    Buffer.from([0x1b, 0x61, 0x01]), // Align center
    Buffer.from([0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01]), // Bold + double-height
    encodeEscPosText(`${businessName}\n`),
    Buffer.from([0x1b, 0x45, 0x00, 0x1d, 0x21, 0x00]), // Normal size
    encodeEscPosText(`${schoolName}\n`),
    encodeEscPosText(`${city}\n`),
    encodeEscPosText(`Ticket #${order.order_number}  ${order.consumed_at.slice(0, 16)}\n`),
    encodeEscPosText(`${divider}\n`),
    // Left-aligned items (lo comprado con su precio)
    Buffer.from([0x1b, 0x61, 0x00]),
  ];

  for (const item of order.items) {
    const unitInfo =
      item.quantity > 1 ? ` (${formatCents(item.unit_price_cents)} c/u)` : '';
    const left = `${item.quantity}x ${item.product_name_snapshot}${unitInfo}`;
    const right = formatCents(item.subtotal_cents);
    for (const line of formatLeftRightLines(left, right, cols)) {
      parts.push(encodeEscPosText(`${line}\n`));
    }
    if (item.notes?.trim()) {
      for (const noteLine of wrapText(`  Nota: ${item.notes.trim()}`, cols)) {
        parts.push(encodeEscPosText(`${noteLine}\n`));
      }
    }
  }

  parts.push(encodeEscPosText(`${divider}\n`));

  // Total
  parts.push(Buffer.from([0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01]));
  for (const line of formatLeftRightLines('TOTAL', formatCents(order.total_cents), cols)) {
    parts.push(encodeEscPosText(`${line}\n`));
  }
  parts.push(Buffer.from([0x1b, 0x45, 0x00, 0x1d, 0x21, 0x00]));

  // Datos del estudiante, grado, sección y hora de entrega (si aplica)
  const studentDeliveryLines = describeOrderStudentAndDelivery(order);
  if (studentDeliveryLines.length > 0) {
    parts.push(encodeEscPosText(`${divider}\n`));
    for (const sLine of studentDeliveryLines) {
      for (const wrapped of wrapText(sLine, cols)) {
        parts.push(encodeEscPosText(`${wrapped}\n`));
      }
    }
  }

  // Forma en que se canceló
  parts.push(encodeEscPosText(`${divider}\n`));
  for (const payLine of describeOrderPaymentMethod(order)) {
    for (const wrapped of wrapText(payLine, cols)) {
      parts.push(encodeEscPosText(`${wrapped}\n`));
    }
  }
  if (order.notes?.trim()) {
    for (const wrapped of wrapText(`Nota pedido: ${order.notes.trim()}`, cols)) {
      parts.push(encodeEscPosText(`${wrapped}\n`));
    }
  }

  // Minimal closing & cut
  parts.push(Buffer.from([0x1b, 0x61, 0x01]));
  parts.push(encodeEscPosText('\n¡Gracias por su compra!\n\n\n\n'));
  parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00])); // GS V 66 0 partial cut

  return Buffer.concat(parts);
}

/**
 * Builds a concise hardware test ticket for validating SAT 22T UE printing & auto-cut.
 */
export function buildTestReceiptBytes(settings: Record<string, string>): Buffer {
  const sampleOrder: OrderWithDetails = {
    id: 0,
    order_number: 'PRUEBA-001',
    family_id: null,
    student_id: null,
    payment_status: '/',
    payment_method: 'EFECTIVO',
    order_type: 'POS_DIRECTO',
    fulfillment_status: 'DELIVERED',
    delivery_time: null,
    is_late_order: 0,
    cash_received_cents: 500,
    change_cents: 400,
    total_cents: 100,
    notes: '',
    printed_receipt: 1,
    printed_kitchen_ticket: 0,
    consumed_at: formatLocalDateTime().slice(0, 16),
    created_at: '',
    student_code: null,
    student_name: null,
    student_grade: null,
    student_section: null,
    student_school_level: null,
    guardian_name: null,
    account_code: null,
    items: [
      {
        id: 0,
        order_id: 0,
        product_id: 0,
        product_code_snapshot: '00',
        product_name_snapshot: 'Prueba Impresora SAT 22T UE',
        quantity: 1,
        unit_price_cents: 100,
        subtotal_cents: 100,
        notes: '',
      },
    ],
  };

  return buildOrderReceiptBytes(sampleOrder, settings);
}

/**
 * Sends a minimalist customer receipt to the SAT 22T UE printer if configured, or signals
 * browser printing fallback when the hardware interface is set to DISABLED.
 */
export async function printOrderReceipt(
  db: Database.Database,
  order: OrderWithDetails
): Promise<PrinterResult> {
  const config = getHardwareConnectionConfig(db);
  if (config.mode === 'DISABLED' || !config.target) {
    return {
      printed: false,
      fallbackBrowser: true,
      mode: config.mode,
      target: config.target,
      message:
        'SAT 22T UE sin puerto/IP directo configurado: abriendo impresión desde el navegador.',
    };
  }

  const settings = getAllSettings(db);
  const bytes = buildOrderReceiptBytes(order, settings);
  const res = await sendEscPosBytes(config, bytes, `sat22t-order-${order.order_number}`);

  if (!res.sent) {
    return {
      printed: false,
      fallbackBrowser: true,
      mode: res.mode,
      target: res.target,
      message: res.message,
    };
  }

  return {
    printed: true,
    fallbackBrowser: false,
    mode: res.mode,
    target: res.target,
    message: `Ticket #${order.order_number} impreso en SAT 22T UE (${res.message}).`,
  };
}

/**
 * Sends a hardware test ticket to the SAT 22T UE thermal printer.
 */
export async function printTestReceipt(db: Database.Database): Promise<PrinterResult> {
  const config = getHardwareConnectionConfig(db);
  if (config.mode === 'DISABLED' || !config.target) {
    return {
      printed: false,
      fallbackBrowser: true,
      mode: config.mode,
      target: config.target,
      message:
        'SAT 22T UE en simulación: abriendo ticket de prueba en navegador (o configura USB / IP en Reportes).',
    };
  }

  const settings = getAllSettings(db);
  const bytes = buildTestReceiptBytes(settings);
  const res = await sendEscPosBytes(config, bytes, 'sat22t-test');

  if (!res.sent) {
    return {
      printed: false,
      fallbackBrowser: true,
      mode: res.mode,
      target: res.target,
      message: res.message,
    };
  }

  return {
    printed: true,
    fallbackBrowser: false,
    mode: res.mode,
    target: res.target,
    message: `Ticket de prueba enviado a SAT 22T UE (${res.message}).`,
  };
}
