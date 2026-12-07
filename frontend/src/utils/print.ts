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

  const studentLines: string[] = [];
  if (order.student_name) {
    const codePrefix = order.student_code ? `[${escapeHtml(order.student_code)}] ` : '';
    studentLines.push(
      `<div class="pay-ref"><strong>Estudiante:</strong> ${codePrefix}${escapeHtml(order.student_name)}</div>`
    );
    if (order.student_school_level === 'PERSONAL') {
      studentLines.push(`<div class="pay-ref"><strong>Nivel:</strong> Docente / Personal</div>`);
    } else if (order.student_grade) {
      const sectionLabel = order.student_section
        ? ` &bull; <strong>Sección:</strong> ${escapeHtml(order.student_section)}`
        : '';
      studentLines.push(
        `<div class="pay-ref"><strong>Grado:</strong> ${escapeHtml(order.student_grade)}${sectionLabel}</div>`
      );
    }
  }
  if (order.delivery_time) {
    const lateTag = order.is_late_order === 1 ? ' (Después de corte)' : '';
    studentLines.push(
      `<div class="pay-ref"><strong>Hora de entrega:</strong> ${escapeHtml(order.delivery_time)}${escapeHtml(lateTag)}</div>`
    );
  }

  const studentSectionHtml =
    studentLines.length > 0 ? `<div class="divider"></div>${studentLines.join('')}` : '';

  const accountRef =
    order.payment_status === 'C' && order.account_code
      ? `<div class="pay-ref"><strong>Cuenta:</strong> ${escapeHtml(order.account_code)}</div>`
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

      ${studentSectionHtml}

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

function checkMark(selected: boolean, label: string): string {
  return `${escapeHtml(label)} [${selected ? 'X' : '&nbsp;'}]`;
}

export function printFamilyContract(
  family: FamilyBalanceRow | null,
  students: Student[],
  settings: Record<string, string>
): void {
  const isBlank = family === null;
  const businessName = settings.business_name || "Franco's Cafetería and Catering";
  const businessSlogan = settings.business_slogan || 'La comida hecha con amor alimenta el corazón';
  const businessPhone = settings.business_phone || '7942-4666';
  const businessOwner = settings.business_owner || 'Maribel Hernandez Sosa';
  const schoolName = settings.school_name || 'Colegio García Flamenco';
  const city = settings.city || 'San Salvador, El Salvador';
  const cityShort = city.split(',')[0].trim();
  const currentYear = new Date().getFullYear();

  const displayStudents = students.length > 0 ? students : [];
  const studentRows = isBlank
    ? [1, 2, 3]
        .map(
          (n) => `
      <tr>
        <td style="text-align:center;height:22px;">${n}</td>
        <td></td>
        <td></td>
        <td></td>
        <td></td>
      </tr>`
        )
        .join('')
    : displayStudents.length === 0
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

  const relNorm = (family?.relationship || '').toLowerCase();
  const relHtml = isBlank
    ? 'Padre [&nbsp;] &nbsp; Madre [&nbsp;] &nbsp; Abuelo/a [&nbsp;] &nbsp; Tío/a [&nbsp;] &nbsp; Otro: ____________'
    : `${escapeHtml(family.relationship)} &nbsp; (${checkMark(relNorm.includes('padre') && !relNorm.includes('madre'), 'Padre')} &nbsp; ${checkMark(relNorm.includes('madre'), 'Madre')} &nbsp; ${checkMark(relNorm.includes('abuel'), 'Abuelo/a')} &nbsp; ${checkMark(relNorm.includes('tio') || relNorm.includes('tío'), 'Tío/a')})`;

  const payDayNorm = (family?.payment_day || '').toLowerCase();
  const payDayHtml = isBlank
    ? 'Sábado [&nbsp;] &nbsp; Lunes [&nbsp;] &nbsp; Otro: ___________'
    : `${escapeHtml(family.payment_day || 'Sábado')} &nbsp; (${checkMark(payDayNorm.includes('sab') || payDayNorm.includes('sáb'), 'Sábado')} &nbsp; ${checkMark(payDayNorm.includes('lun'), 'Lunes')})`;

  const hasSiblings = displayStudents.length > 1;
  const siblingsHtml = isBlank
    ? 'Sí [&nbsp;] &nbsp; No [&nbsp;]'
    : `${checkMark(hasSiblings, 'Sí')} &nbsp; ${checkMark(!hasSiblings, 'No')}`;

  const accountCode = family?.account_code || 'NUEVA';

  const html = `
    <div class="sheet">
      <div class="header">
        <div class="brand">
          <img src="/francos-logo.png" alt="Franco's Cafeteria" class="logo" />
          <div>
            <h1>${escapeHtml(businessName)}</h1>
            <p class="slogan">&ldquo;${escapeHtml(businessSlogan)}&rdquo;</p>
            <p>Tel: ${escapeHtml(businessPhone)} &bull; Propietaria: ${escapeHtml(businessOwner)}</p>
            <p>${escapeHtml(schoolName)} &bull; ${escapeHtml(city)}</p>
          </div>
        </div>
        <div class="code-box">
          <span>CUENTA</span>
          <strong>${escapeHtml(accountCode)}</strong>
        </div>
      </div>

      <h2>REGISTRO DE PADRE / MADRE RESPONSABLE DEL CRÉDITO</h2>
      <p class="date-line">${escapeHtml(cityShort)}, _____ de ______________ del ${currentYear}</p>

      <h3>Datos del Padre / Madre Responsable</h3>
      <div class="grid">
        <div><label>Nombre completo:</label> <span>${escapeHtml(family?.guardian_name || '_________________________________')}</span></div>
        <div><label>DUI No.:</label> <span>${escapeHtml(family?.dui || '______________________')}</span></div>
        <div><label>Teléfono / WhatsApp:</label> <span>${escapeHtml(family?.whatsapp || '______________________')}</span></div>
        <div><label>Otro teléfono:</label> <span>${escapeHtml(family?.secondary_phone || '______________________')}</span></div>
        <div><label>Correo electrónico:</label> <span>${escapeHtml(family?.email || '_________________________________')}</span></div>
        <div><label>Tipo de Cuenta:</label> <span>${
          family
            ? family.account_type === 'FAMILY'
              ? 'Grupo Familiar'
              : 'Individual'
            : 'Familiar [&nbsp;] &nbsp; Individual [&nbsp;]'
        }</span></div>
        <div class="full-span"><label>Dirección:</label> <span>${escapeHtml(family?.address || '__________________________________________________________________________________')}</span></div>
        <div class="full-span"><label>Parentesco:</label> <span>${relHtml}</span></div>
      </div>

      <h3>Datos del Niño / Niña - Cliente</h3>
      <p class="sub-meta">Colegio: <strong>${escapeHtml(schoolName)}</strong> &nbsp;&bull;&nbsp; ¿Tiene hermanos con crédito en Franco's? &nbsp; ${siblingsHtml}</p>
      <table>
        <thead>
          <tr>
            <th style="width:30px;text-align:center;">#</th>
            <th>Nombre completo del niño/a</th>
            <th>Grado / Sección</th>
            <th>Nivel</th>
            <th>Alergias / Notas</th>
          </tr>
        </thead>
        <tbody>${studentRows}</tbody>
      </table>

      <h3>Datos del Crédito</h3>
      <div class="grid">
        <div><label>Fecha inicio crédito:</label> <span>${escapeHtml(family?.credit_start_date || '____ / ____ / 202__')}</span></div>
        <div><label>Límite semanal sugerido:</label> <span>${
          family
            ? family.weekly_limit_cents > 0
              ? formatCents(family.weekly_limit_cents)
              : 'Sin límite definido'
            : '$ ____________'
        }</span></div>
        <div><label>Día de pago:</label> <span>${payDayHtml}</span></div>
        <div><label>Forma de pago:</label> <span>${
          family
            ? escapeHtml(paymentLabels[family.payment_method_pref] || family.payment_method_pref)
            : 'Efectivo [&nbsp;] &nbsp; Transferencia [&nbsp;] &nbsp; Otro: ______'
        }</span></div>
        <div><label>Saldo anterior al registrarse:</label> <span>${
          family ? formatCents(family.initial_balance_cents) : '$ ____________'
        }</span></div>
        <div><label>Estado del contrato:</label> <span>${
          family ? (family.contract_signed ? 'Firmado' : 'Pendiente de firma') : 'Pendiente de firma'
        }</span></div>
      </div>

      <div class="terms">
        <h3>Condiciones del Crédito</h3>
        <ol>
          <li>El crédito es semanal, de <strong>Lunes a Sábado</strong>.</li>
          <li>El reporte se envía el día <strong>Sábado por WhatsApp</strong> con el detalle por día y por hijo.</li>
          <li>Si no se cancela el total, el saldo pendiente pasa automáticamente a la siguiente semana como Saldo Anterior.</li>
          <li>El Total a Pagar es: <em>Semana + Saldo Anterior &minus; Abono</em>.</li>
          <li>El Padre / Madre Responsable es la única persona autorizada para autorizar, reclamar o cancelar el crédito.</li>
          <li>Cafetería Franco's puede suspender el crédito si hay <strong>${escapeHtml(settings.suspension_weeks_threshold || '2')} semanas</strong> sin abono.</li>
          <li>El horario de recepción de pedido para primera infancia y 1° ciclo es hasta las <strong>${escapeHtml(settings.parvularia_cutoff_time || '07:30')} a.m.</strong>, para evitar retraso en el servicio. Después de esa hora ya no se podrá enviar el refrigerio hasta el siguiente receso.</li>
        </ol>
      </div>

      <div class="auth-box">
        <h3>Autorización</h3>
        <p>
          Yo, <strong>${escapeHtml(family?.guardian_name || '________________________________________')}</strong>, en mi calidad de Padre / Madre Responsable, autorizo que mi hijo/a consuma en ${escapeHtml(businessName)} y me comprometo a cancelar el total cada semana.
        </p>
      </div>

      <div class="signatures">
        <div class="sig">
          <div class="line"></div>
          <p>Firma del Padre / Madre Responsable</p>
          <small>DUI: ${escapeHtml(family?.dui || '_____________________')}</small>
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
    @page { size: letter; margin: 13mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #18181b; font-size: 10.8px; line-height: 1.38; margin: 0; }
    .sheet { max-width: 740px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #1E3317; padding-bottom: 9px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo { width: 60px; height: auto; object-fit: contain; }
    .header h1 { margin: 0; font-size: 16px; color: #111827; letter-spacing: -0.01em; }
    .header p { margin: 1px 0 0; color: #52525b; font-size: 10px; }
    .header p.slogan { color: #1E3317; font-style: italic; font-weight: 600; }
    .code-box { border: 1px solid #d4d4d8; border-radius: 6px; padding: 5px 14px; text-align: center; background: #ffffff; }
    .code-box span { display: block; font-size: 8.5px; letter-spacing: 0.08em; color: #52525b; font-weight: 700; }
    .code-box strong { font-size: 14px; color: #111827; }
    h2 { font-size: 11.5px; text-align: center; letter-spacing: 0.04em; color: #111827; margin: 10px 0 2px; }
    .date-line { text-align: right; color: #52525b; font-size: 10px; margin: 0 0 8px; border-bottom: 1px solid #e4e4e7; padding-bottom: 6px; }
    h3 { font-size: 10.5px; font-weight: 700; margin: 10px 0 5px; color: #111827; text-transform: uppercase; letter-spacing: 0.03em; }
    .sub-meta { margin: 0 0 5px; font-size: 10.2px; color: #3f3f46; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 16px; border: 1px solid #d4d4d8; padding: 8px 12px; border-radius: 6px; background: #ffffff; }
    .grid .full-span { grid-column: 1 / -1; }
    .grid label { font-weight: 600; color: #52525b; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    th, td { border: 1px solid #e4e4e7; padding: 5px 7px; text-align: left; font-size: 10.3px; }
    th { background: #f4f4f5; color: #18181b; font-weight: 700; }
    tbody tr:nth-child(even) { background: #fafafa; }
    .terms { margin-top: 10px; border: 1px solid #e4e4e7; border-left: 3px solid #1E3317; border-radius: 4px; padding: 8px 12px; background: #fafafa; }
    .terms h3 { margin-top: 0; }
    .terms ol { margin: 4px 0 0; padding-left: 16px; color: #27272a; }
    .terms li { margin-bottom: 2.5px; }
    .auth-box { margin-top: 9px; }
    .auth-box p { margin: 2px 0 0; font-size: 10.5px; }
    .signatures { display: flex; justify-content: space-between; gap: 48px; margin-top: 34px; }
    .sig { flex: 1; text-align: center; }
    .sig .line { border-top: 1px solid #18181b; margin-bottom: 5px; }
    .sig p { margin: 0; font-weight: 600; font-size: 10.5px; }
    .sig small { color: #52525b; font-size: 9.5px; }
  `;

  openPrintWindow(
    isBlank
      ? 'Formato Registro de Crédito (En Blanco)'
      : `Contrato ${accountCode} - ${family.guardian_name}`,
    html,
    css
  );
}

export function printBlankFamilyContract(settings: Record<string, string>): void {
  printFamilyContract(null, [], settings);
}
