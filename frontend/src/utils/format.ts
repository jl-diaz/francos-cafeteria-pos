import type {
  FulfillmentStatus,
  OrderType,
  PaymentStatusCode,
  SchoolLevel,
} from '../types';

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

export function dollarsToCents(raw: string): number {
  const cleaned = raw.replace(/[^0-9.-]/g, '').trim();
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/**
 * Formats Salvadoran DUI input automatically as 00000000-0 while typing.
 */
export function formatDuiInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 9);
  if (digits.length <= 8) return digits;
  return `${digits.slice(0, 8)}-${digits.slice(8)}`;
}

export const WHATSAPP_COUNTRY_CODES: ReadonlyArray<{
  code: string;
  label: string;
  short: string;
}> = [
  { code: '503', label: 'El Salvador (+503)', short: '+503' },
  { code: '502', label: 'Guatemala (+502)', short: '+502' },
  { code: '504', label: 'Honduras (+504)', short: '+504' },
  { code: '505', label: 'Nicaragua (+505)', short: '+505' },
  { code: '506', label: 'Costa Rica (+506)', short: '+506' },
  { code: '507', label: 'Panamá (+507)', short: '+507' },
  { code: '1', label: 'EE.UU. / Canadá (+1)', short: '+1' },
  { code: '52', label: 'México (+52)', short: '+52' },
  { code: '57', label: 'Colombia (+57)', short: '+57' },
  { code: '34', label: 'España (+34)', short: '+34' },
];

/**
 * Formats WhatsApp input cleanly: 0000-0000 for El Salvador (+503), or up to 15 digits for foreign numbers.
 */
export function formatPhoneInput(raw: string, countryCode: string = '503'): string {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('+')) {
    return `+${trimmed.slice(1).replace(/[^\d\s-]/g, '').slice(0, 15)}`;
  }
  const cleanCode = countryCode.replace(/\D/g, '') || '503';
  if (cleanCode === '503') {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    if (digits.length <= 4) return digits;
    return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  }
  return raw.replace(/[^\d\s-]/g, '').slice(0, 16);
}

export function formatWhatsAppNumberDisplay(
  whatsapp: string,
  countryCode: string = '503'
): string {
  const trimmed = whatsapp.trim();
  if (trimmed.startsWith('+')) return trimmed;
  const cleanCode = countryCode.replace(/\D/g, '') || '503';
  return `+${cleanCode} ${trimmed}`;
}

export function getTodayLocalISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function getLocalDateTimeShort(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatAuditDateTime(raw: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw.trim());
  if (!match) return raw;
  const [, datePart, hhRaw, mm, ss] = match;
  const hour24 = Number(hhRaw);
  const period = hour24 >= 12 ? 'p.m.' : 'a.m.';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${datePart} · ${hour12}:${mm}${ss ? `:${ss}` : ''} ${period}`;
}

export function getCurrentWeekRange(): {
  weekStart: string;
  weekEnd: string;
  isMonday: boolean;
} {
  const now = new Date();
  const day = now.getDay(); // 0=Sun, 1=Mon ... 6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
  const saturday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 5);

  const fmt = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  return {
    weekStart: fmt(monday),
    weekEnd: fmt(saturday),
    isMonday: day === 1,
  };
}

export function downloadCsvTemplate(filename: string, csvContent: string): void {
  const bom = '\uFEFF';
  const blob = new Blob([bom + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const CATEGORY_LABELS: Record<string, string> = {
  DESAYUNOS: 'Desayunos',
  ALMUERZOS: 'Almuerzos',
  PUPUSAS_SNACKS: 'Pupusas y Snacks',
  BEBIDAS: 'Bebidas',
  COMBOS: 'Combos',
  COMPLEMENTOS: 'Complementos',
};

export function getCategoryLabel(
  slug: string,
  categories?: Array<{ slug: string; name: string }>
): string {
  const match = categories?.find((c) => c.slug === slug);
  if (match) return match.name;
  return CATEGORY_LABELS[slug] || slug;
}

export const SCHOOL_LEVEL_LABELS: Record<SchoolLevel, string> = {
  PARVULARIA: 'Primera Infancia',
  PRIMER_CICLO: '1° Ciclo',
  CUARTO_A_BACHILLERATO: '4° a Bachillerato',
  PERSONAL: 'Personal / Docente',
};

export const GRADES_BY_LEVEL: Record<SchoolLevel, string[]> = {
  PARVULARIA: ['Parvularia 4', 'Parvularia 5', 'Parvularia 6'],
  PRIMER_CICLO: ['1° Grado', '2° Grado', '3° Grado'],
  CUARTO_A_BACHILLERATO: [
    '4° Grado',
    '5° Grado',
    '6° Grado',
    '7° Grado',
    '8° Grado',
    '9° Grado',
    '1° Bachillerato',
    '2° Bachillerato',
    '3° Bachillerato',
  ],
  PERSONAL: [],
};

export const SECTION_OPTIONS = ['A', 'B', 'C', 'D', 'Única'];

export const RELATIONSHIP_OPTIONS = [
  'Madre',
  'Padre',
  'Encargado/a',
  'Abuelo/a',
  'Tío/a',
  'Cuenta Propia (Docente / Personal)',
  'Otro',
];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatusCode, string> = {
  '/': '/ Cancelado (Contado)',
  P: 'P Pendiente',
  C: 'C Crédito',
};

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  POS_DIRECTO: 'Venta Directa (POS)',
  RESERVA_PARVULARIA_1CICLO: 'Reserva Primera Infancia / 1° Ciclo',
  RESERVA_4_BACHILLERATO: 'Reserva 4° a Bachillerato',
};

export const FULFILLMENT_LABELS: Record<FulfillmentStatus, string> = {
  PENDING: 'Pendiente',
  PREPARING: 'En preparación',
  DELIVERED: 'Entregado',
  CANCELLED: 'Cancelado',
};
