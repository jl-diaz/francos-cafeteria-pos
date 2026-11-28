import { ApiError } from '../api/client';
import type { FamilyBalanceRow, OrderWithDetails, Student } from '../types';
import {
  SCHOOL_LEVEL_LABELS,
  formatCents,
} from './format';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function openPrintWindow(title: string, htmlBody: string, css: string): void {
  const fullHtml = `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>${css}</style>
</head>
<body>
  ${htmlBody}
</body>
</html>`;

  // Hidden iframe avoids popup blockers and prevents printing the main POS screen
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  let printed = false;
  iframe.addEventListener(
    'load',
    () => {
      if (printed) return;
      printed = true;
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        return;
      }
      win.addEventListener('afterprint', cleanup, { once: true });
      window.setTimeout(cleanup, 60000);
      win.focus();
      win.print();
    },
    { once: true }
  );

  // srcdoc loads once with full HTML + assets (avoids firing load on initial about:blank)
  iframe.srcdoc = fullHtml;
  document.body.appendChild(iframe);
}

/**
 * Triggers a genuine binary download for a backend-generated PDF (contract or weekly statement).
 */
export async function downloadPdfFromEndpoint(url: string, filename: string): Promise<void> {
  const token = sessionStorage.getItem('francos_admin_token');
  const res = await fetch(url, {
    headers: token ? { 'x-admin-token': token } : undefined,
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    const msg =
      errBody && typeof errBody === 'object' && 'error' in errBody
        ? String((errBody as { error: unknown }).error)
        : `No se pudo descargar el PDF (HTTP ${res.status})`;
    const code =
      errBody && typeof errBody === 'object' && 'code' in errBody
        ? String((errBody as { code: unknown }).code)
        : undefined;
    throw new ApiError(msg, res.status, code);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function printThermalOrderTicket(
  order: OrderWithDetails,
  widthMm: string = '80',
  businessName: string = "Franco's Cafetería y Catering",
  schoolName: string = 'Colegio García Flamenco',
  city: string = 'San Salvador, El Salvador'
): void {
  const is58 = widthMm === '58';
  const paperWidth = is58 ? '54mm' : '74mm';
  const fontSize = is58 ? '11px' : '12px';

  const itemsRows = order.items
    .map(
      (item) => `
      <tr>
        <td style="padding:3px 0;vertical-align:top;">
          <strong>${item.quantity}x</strong> ${escapeHtml(item.product_name_snapshot)}${
            item.quantity > 1
              ? ` <span class="unit">(${formatCents(item.unit_price_cents)} c/u)</span>`
              : ''
          }${
            item.notes
              ? `<div class="muted" style="padding-left:8px;">Nota: ${escapeHtml(item.notes)}</div>`
              : ''
          }
        </td>
        <td style="padding:3px 0;text-align:right;vertical-align:top;white-space:nowrap;font-weight:600;">
          ${formatCents(item.subtotal_cents)}
        </td>
      </tr>`
    )
    .join('');

  const orderNotesHtml = order.notes
    ? `<div class="pay-ref" style="margin-top:4px;"><strong>Nota:</strong> ${escapeHtml(order.notes)}</div>`
    : '';

  let paymentLabel = 'Crédito escolar (C)';
  if (order.payment_status === '/') {
    paymentLabel =
      order.payment_method === 'TRANSFERENCIA'
        ? 'Contado (Transferencia)'
        : 'Contado (Efectivo)';
  } else if (order.payment_status === 'P') {
    paymentLabel = 'Pendiente (P)';
  }

  const cashDetails =
    order.payment_status === '/' &&
    order.payment_method !== 'TRANSFERENCIA' &&
    order.cash_received_cents !== null
      ? `
        <div class="row"><span>Efectivo recibido:</span><span>${formatCents(order.cash_received_cents)}</span></div>
        <div class="row"><span>Cambio:</span><span>${formatCents(order.change_cents ?? 0)}</span></div>
      `
      : '';

  const accountRef =
    order.payment_status !== '/' && (order.account_code || order.student_name)
      ? `<div class="pay-ref">${escapeHtml(
          [order.account_code, order.student_name].filter(Boolean).join(' • ')
        )}</div>`
      : '';

  const html = `
    <div class="ticket">
      <div class="center">
        <div class="title">${escapeHtml(businessName)}</div>
        <div class="muted">${escapeHtml(schoolName)}</div>
        <div class="muted">${escapeHtml(city)}</div>
        <div class="muted" style="margin-top:3px;">Ticket #${escapeHtml(order.order_number)} • ${escapeHtml(order.consumed_at.slice(0, 16))}</div>
      </div>

      <div class="divider"></div>
      <table>
        <tbody>${itemsRows}</tbody>
      </table>
      <div class="divider"></div>

      <div class="total-row">
        <span>TOTAL</span>
        <span>${formatCents(order.total_cents)}</span>
      </div>

      <div class="divider"></div>
      <div class="pay-method"><strong>Forma de pago:</strong> ${escapeHtml(paymentLabel)}</div>
      ${cashDetails}
      ${accountRef}
      ${orderNotesHtml}

      <div class="center muted" style="margin-top:10px;">¡Gracias por su compra!</div>
    </div>
  `;

  const css = `
    @page { margin: 4mm; }
    body { margin: 0; font-family: 'Courier New', monospace; font-size: ${fontSize}; color: #111; }
    .ticket { width: ${paperWidth}; margin: 0 auto; }
    .center { text-align: center; }
    .title { font-weight: bold; font-size: 14px; }
    .muted { font-size: 10px; color: #444; }
    .unit { font-size: 10px; color: #555; }
    .divider { border-top: 1px dashed #333; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; }
    .total-row { display: flex; justify-content: space-between; font-weight: bold; font-size: 15px; margin: 4px 0; }
    .pay-method { font-size: 11px; margin-top: 2px; }
    .pay-ref { font-size: 10px; color: #333; margin-top: 2px; }
    .row { display: flex; justify-content: space-between; font-size: 11px; margin-top: 2px; }
  `;

  openPrintWindow(`Ticket ${order.order_number}`, html, css);
}

export function printFamilyContract(
  family: FamilyBalanceRow,
  students: Student[],
  settings: Record<string, string>
): void {
  const businessName = settings.business_name || "Franco's Cafetería y Catering";
  const schoolName = settings.school_name || 'Colegio García Flamenco';
  const city = settings.city || 'San Salvador, El Salvador';
  const displayStudents = students.length > 0 ? students : [];
  const studentRows =
    displayStudents.length === 0
      ? `<tr><td colspan="5" style="text-align:center;color:#52525b;">Sin alumnos registrados</td></tr>`
      : displayStudents
          .map((s, idx) => {
            const gradeSection =
              s.school_level === 'PERSONAL'
                ? 'Docente / Personal'
                : `${s.grade}${s.section ? ` ${s.section}` : ''}`;
            return `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td><strong>${escapeHtml(s.full_name)}</strong></td>
        <td>${escapeHtml(gradeSection)}</td>
        <td>${escapeHtml(SCHOOL_LEVEL_LABELS[s.school_level] || s.school_level)}</td>
        <td>${escapeHtml(s.allergies_notes || 'Ninguna')}</td>
      </tr>`;
          })
          .join('');

  const paymentLabels: Record<string, string> = {
    EFECTIVO: 'Efectivo',
    TRANSFERENCIA: 'Transferencia Bancaria',
    PREPAGO: 'Prepago (Saldo a favor)',
  };

  const html = `
    <div class="sheet">
      <div class="header">
        <div class="brand">
          <img src="/francos-logo.png" alt="Franco's Cafeteria" class="logo" />
          <div>
            <h1>${escapeHtml(businessName)}</h1>
            <p>${escapeHtml(schoolName)} &bull; ${escapeHtml(city)}</p>
          </div>
        </div>
        <div class="code-box">
          <span>CUENTA</span>
          <strong>${escapeHtml(family.account_code)}</strong>
        </div>
      </div>

      <h2>FICHA DE REGISTRO Y AUTORIZACIÓN DE CRÉDITO ESCOLAR</h2>

      <div class="grid">
        <div><label>Responsable:</label> <span>${escapeHtml(family.guardian_name)}</span></div>
        <div><label>Parentesco:</label> <span>${escapeHtml(family.relationship)}</span></div>
        <div><label>DUI:</label> <span>${escapeHtml(family.dui || '________________________')}</span></div>
        <div><label>WhatsApp:</label> <span>${escapeHtml(family.whatsapp)}</span></div>
        <div><label>Tipo de Cuenta:</label> <span>${family.account_type === 'FAMILY' ? 'Grupo Familiar' : 'Individual'}</span></div>
        <div><label>Pago Preferido:</label> <span>${escapeHtml(paymentLabels[family.payment_method_pref] || family.payment_method_pref)}</span></div>
        <div><label>Límite Semanal:</label> <span>${family.weekly_limit_cents > 0 ? formatCents(family.weekly_limit_cents) : 'Sin límite definido'}</span></div>
        <div><label>Estado del Contrato:</label> <span>${family.contract_signed ? 'Firmado' : 'Pendiente de firma'}</span></div>
      </div>

      <h3>Alumnos / Titulares Autorizados</h3>
      <table>
        <thead>
          <tr>
            <th style="width:32px;text-align:center;">#</th>
            <th>Nombre completo</th>
            <th>Grado / Sección</th>
            <th>Nivel</th>
            <th>Alergias / Notas</th>
          </tr>
        </thead>
        <tbody>${studentRows}</tbody>
      </table>

      <div class="terms">
        <h3>Condiciones del Servicio de Crédito Escolar</h3>
        <ul>
          <li>El corte semanal de consumos comprende de <strong>lunes a sábado</strong>.</li>
          <li>El estado de cuenta consolidado (detallado por hijo, producto, fecha y hora) se envía cada <strong>sábado vía WhatsApp</strong> al número registrado.</li>
          <li>Fórmula semanal aplicada: <em>Total a pagar = Saldo anterior + Consumo de la semana &minus; Abonos</em>.</li>
          <li>Tras <strong>${escapeHtml(settings.suspension_weeks_threshold || '2')} semanas consecutivas sin abono</strong>, el crédito familiar podrá suspenderse temporalmente hasta ponerse al día.</li>
          <li>Los pedidos anticipados de Parvularia y 1° Ciclo deben realizarse antes de las <strong>${escapeHtml(settings.parvularia_cutoff_time || '07:30')} a.m.</strong></li>
        </ul>
      </div>

      <div class="signatures">
        <div class="sig">
          <div class="line"></div>
          <p>Firma del Padre / Responsable</p>
          <small>DUI: ${escapeHtml(family.dui || '_____________________')}</small>
        </div>
        <div class="sig">
          <div class="line"></div>
          <p>Recibido por ${escapeHtml(businessName)}</p>
          <small>Fecha: ____ / ____ / ________</small>
        </div>
      </div>
    </div>
  `;

  const css = `
    @page { size: letter; margin: 16mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #18181b; font-size: 11.5px; line-height: 1.45; margin: 0; }
    .sheet { max-width: 730px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #1E3317; padding-bottom: 12px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo { width: 64px; height: auto; object-fit: contain; }
    .header h1 { margin: 0; font-size: 17px; color: #111827; letter-spacing: -0.01em; }
    .header p { margin: 2px 0 0; color: #52525b; font-size: 11px; }
    .code-box { border: 1px solid #d4d4d8; border-radius: 6px; padding: 6px 14px; text-align: center; background: #ffffff; }
    .code-box span { display: block; font-size: 9px; letter-spacing: 0.08em; color: #52525b; font-weight: 700; }
    .code-box strong { font-size: 15px; color: #111827; }
    h2 { font-size: 12px; text-align: center; letter-spacing: 0.04em; color: #111827; border-bottom: 1px solid #e4e4e7; padding-bottom: 8px; margin: 16px 0 14px; }
    h3 { font-size: 11.5px; font-weight: 700; margin: 16px 0 8px; color: #111827; text-transform: uppercase; letter-spacing: 0.03em; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px 18px; border: 1px solid #d4d4d8; padding: 12px 14px; border-radius: 6px; background: #ffffff; }
    .grid label { font-weight: 600; color: #52525b; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td { border: 1px solid #e4e4e7; padding: 7px 8px; text-align: left; font-size: 11px; }
    th { background: #f4f4f5; color: #18181b; font-weight: 700; }
    tbody tr:nth-child(even) { background: #fafafa; }
    .terms { margin-top: 16px; border: 1px solid #e4e4e7; border-left: 3px solid #1E3317; border-radius: 4px; padding: 10px 14px; background: #fafafa; }
    .terms h3 { margin-top: 0; }
    .terms ul { margin: 6px 0 0; padding-left: 16px; color: #27272a; }
    .terms li { margin-bottom: 4px; }
    .signatures { display: flex; justify-content: space-between; gap: 48px; margin-top: 52px; }
    .sig { flex: 1; text-align: center; }
    .sig .line { border-top: 1px solid #18181b; margin-bottom: 6px; }
    .sig p { margin: 0; font-weight: 600; font-size: 11px; }
    .sig small { color: #52525b; font-size: 10px; }
  `;

  openPrintWindow(`Contrato ${family.account_code} - ${family.guardian_name}`, html, css);
}
