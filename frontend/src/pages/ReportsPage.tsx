import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Copy,
  DatabaseBackup,
  Globe,
  History,
  KeyRound,
  Lock,
  Power,
  Printer,
  Save,
  ShieldAlert,
  Smartphone,
  TrendingUp,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type {
  AuditLogEntry,
  DailyReport,
  FamilyBalanceRow,
  OrderWithDetails,
  TunnelStatus,
} from '../types';
import {
  formatAuditDateTime,
  formatCents,
  getLocalDateTimeShort,
  getTodayLocalISO,
} from '../utils/format';
import { printThermalOrderTicket } from '../utils/print';
import { ChangePinForm } from '../components/AdminPinModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { ReportsKpiSkeleton } from '../components/Skeleton';

const AUDIT_ACTION_LABELS: Record<string, string> = {
  UNLOCK_ADMIN: 'Sesión Admin abierta',
  UNLOCK_FAILED: 'PIN incorrecto',
  LOCK_ADMIN: 'Sesión Admin cerrada',
  CHANGE_PIN: 'PIN cambiado',
  CHANGE_PIN_FAILED: 'Error al cambiar PIN',
  OPEN_DRAWER_MANUAL: 'Cajón abierto',
  PRINT_TEST_RECEIPT: 'Prueba de impresora',
  UPDATE_SETTINGS: 'Ajustes guardados',
  CREATE_CATEGORY: 'Categoría agregada',
  DELETE_CATEGORY: 'Categoría eliminada',
  UPSERT_PRODUCT: 'Producto guardado',
  UPDATE_PRODUCT: 'Producto actualizado',
  CREATE_FAMILY: 'Familia registrada',
  UPDATE_FAMILY: 'Familia actualizada',
  DELETE_FAMILY: 'Familia eliminada',
  ADD_STUDENT: 'Alumno agregado',
  UPDATE_STUDENT: 'Alumno actualizado',
  ORDER_LIMIT_OVERRIDE: 'Exceso autorizado',
  UPDATE_ORDER_PAYMENT: 'Pago de orden cambiado',
  CANCEL_ORDER: 'Orden cancelada',
  RECORD_PAYMENT: 'Abono registrado',
  RESET_WEEKLY_DISPATCHES: 'Envíos reiniciados',
  MONDAY_DISPATCH_CYCLE_RESET: 'Inicio semanal',
  IMPORT_PRODUCTS: 'Catálogo importado',
  IMPORT_FAMILIES: 'Familias importadas',
  CREATE_BACKUP: 'Respaldo creado',
  START_MOBILE_TUNNEL: 'Túnel móvil activado',
  STOP_MOBILE_TUNNEL: 'Túnel móvil apagado',
};

const LEGACY_SETTING_KEYS: Record<string, string> = {
  business_slogan: 'Lema',
  business_phone: 'Teléfono',
  business_owner: 'Propietaria',
  parvularia_cutoff_time: 'Hora de corte',
  suspension_weeks_threshold: 'Semanas de mora',
  printer_width_mm: 'Ancho de ticket',
  drawer_mode: 'Modo de impresora',
  drawer_target: 'Destino de impresora',
  drawer_pin_channel: 'Canal RJ11',
  auto_open_drawer_on_cash: 'Abrir cajón automático',
  auto_print_receipt: 'Impresión automática',
};

function formatAuditDetails(action: string, details: string): string {
  if (action === 'UPDATE_SETTINGS' && details.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(details) as Record<string, unknown>;
      const labels = Object.keys(parsed).map((k) => LEGACY_SETTING_KEYS[k] || k);
      return labels.length > 0
        ? `Se actualizaron ajustes: ${labels.join(', ')}`
        : 'Se actualizaron los ajustes del sistema';
    } catch {
      return details;
    }
  }
  return details;
}

export function ReportsPage({
  settings,
  adminUnlocked,
  onRequireAdmin,
  onPinChanged,
  onSettingsUpdated,
  onNotify,
}: {
  settings: Record<string, string>;
  adminUnlocked: boolean;
  onRequireAdmin: () => void;
  onPinChanged: () => void;
  onSettingsUpdated: (next: Record<string, string>) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [date, setDate] = useState(getTodayLocalISO());
  const [loadingReports, setLoadingReports] = useState(true);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [overdue, setOverdue] = useState<FamilyBalanceRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditScope, setAuditScope] = useState<'day' | 'week'>('day');
  const [backupFile, setBackupFile] = useState<string | null>(null);

  const [businessSlogan, setBusinessSlogan] = useState(
    settings.business_slogan || 'La comida hecha con amor alimenta el corazón'
  );
  const [businessPhone, setBusinessPhone] = useState(settings.business_phone || '7942-4666');
  const [businessOwner, setBusinessOwner] = useState(
    settings.business_owner || 'Maribel Hernandez Sosa'
  );
  const [cutoffTime, setCutoffTime] = useState(settings.parvularia_cutoff_time || '07:30');
  const [weeksThreshold, setWeeksThreshold] = useState(
    settings.suspension_weeks_threshold || '2'
  );
  const [printerWidth, setPrinterWidth] = useState(settings.printer_width_mm || '80');
  const [drawerMode, setDrawerMode] = useState(settings.drawer_mode || 'DISABLED');
  const [drawerTarget, setDrawerTarget] = useState(settings.drawer_target || '');
  const [drawerChannel, setDrawerChannel] = useState(settings.drawer_pin_channel || '2');
  const [autoOpenDrawer, setAutoOpenDrawer] = useState(
    settings.auto_open_drawer_on_cash !== '0'
  );
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(
    settings.auto_print_receipt === '1'
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingHardware, setTestingHardware] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [confirmSuspendFamily, setConfirmSuspendFamily] = useState<FamilyBalanceRow | null>(null);
  const [suspendingId, setSuspendingId] = useState<number | null>(null);
  const [tunnelStatus, setTunnelStatus] = useState<TunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);

  useEffect(() => {
    setBusinessSlogan(settings.business_slogan || 'La comida hecha con amor alimenta el corazón');
    setBusinessPhone(settings.business_phone || '7942-4666');
    setBusinessOwner(settings.business_owner || 'Maribel Hernandez Sosa');
    setCutoffTime(settings.parvularia_cutoff_time || '07:30');
    setWeeksThreshold(settings.suspension_weeks_threshold || '2');
    setPrinterWidth(settings.printer_width_mm || '80');
    setDrawerMode(settings.drawer_mode || 'DISABLED');
    setDrawerTarget(settings.drawer_target || '');
    setDrawerChannel(settings.drawer_pin_channel || '2');
    setAutoOpenDrawer(settings.auto_open_drawer_on_cash !== '0');
    setAutoPrintReceipt(settings.auto_print_receipt === '1');
  }, [settings]);

  const loadReports = useCallback(async () => {
    setLoadingReports(true);
    try {
      const [rep, ov] = await Promise.all([
        api.getDailyReport(date),
        api.listOverdueFamilies(Number(weeksThreshold) || 2),
      ]);
      setReport(rep);
      setOverdue(ov);

      if (adminUnlocked) {
        const [logs, tunnel] = await Promise.all([
          api.listAuditLogs({ scope: auditScope, date, limit: 250 }),
          api.getTunnelStatus().catch(() => null),
        ]);
        setAuditLogs(logs);
        setTunnelStatus(tunnel);
      } else {
        setAuditLogs([]);
        setTunnelStatus(null);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al cargar reportes.');
    } finally {
      setLoadingReports(false);
    }
  }, [date, auditScope, weeksThreshold, adminUnlocked, onNotify]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  function handleProtectedError(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
      onRequireAdmin();
    }
    onNotify('error', err instanceof Error ? err.message : fallback);
  }

  async function handleBackup() {
    setBackingUp(true);
    try {
      const res = await api.createBackup();
      setBackupFile(res.file);
      onNotify('success', 'Respaldo SQLite creado correctamente.');
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'No se pudo crear el respaldo.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleTestDrawer() {
    setTestingHardware(true);
    try {
      const res = await api.openCashDrawer();
      onNotify(res.triggered ? 'success' : 'error', res.message);
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'No se pudo probar el cajón.');
    } finally {
      setTestingHardware(false);
    }
  }

  async function handleTestPrinter() {
    setTestingHardware(true);
    try {
      const res = await api.printTestReceipt();
      if (res.fallbackBrowser) {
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
          consumed_at: getLocalDateTimeShort(),
          created_at: '',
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
        printThermalOrderTicket(
          sampleOrder,
          printerWidth,
          settings.business_name,
          settings.school_name,
          settings.city
        );
      }
      onNotify('success', res.message);
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'No se pudo probar la impresora SAT 22T UE.');
    } finally {
      setTestingHardware(false);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (drawerMode !== 'DISABLED' && !drawerTarget.trim()) {
      onNotify('error', 'Ingresa el destino de la impresora o puerto COM antes de guardar.');
      return;
    }

    setSavingSettings(true);
    try {
      const updated = await api.updateSettings({
        business_slogan: businessSlogan.trim(),
        business_phone: businessPhone.trim(),
        business_owner: businessOwner.trim(),
        parvularia_cutoff_time: cutoffTime,
        suspension_weeks_threshold: weeksThreshold,
        printer_width_mm: printerWidth,
        drawer_mode: drawerMode,
        drawer_target: drawerTarget.trim(),
        drawer_pin_channel: drawerChannel,
        auto_open_drawer_on_cash: autoOpenDrawer ? '1' : '0',
        auto_print_receipt: autoPrintReceipt ? '1' : '0',
      });
      onSettingsUpdated(updated);
      onNotify('success', 'Configuración guardada.');
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'Error al guardar configuración.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSuspendFamily(fam: FamilyBalanceRow) {
    setSuspendingId(fam.id);
    try {
      await api.updateFamily(fam.id, { status: 'SUSPENDED' });
      onNotify('success', `Cuenta ${fam.account_code} suspendida.`);
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'Error al suspender cuenta.');
    } finally {
      setSuspendingId(null);
    }
  }

  async function handleStartTunnel() {
    setTunnelBusy(true);
    try {
      const status = await api.startTunnel();
      setTunnelStatus(status);
      if (status.running && status.url) {
        onNotify('success', 'Túnel HTTPS activo. Escanea el código QR desde tu teléfono.');
      } else {
        onNotify(
          'error',
          status.lastError || 'No se pudo activar el túnel HTTPS. Verifica tu conexión a internet.'
        );
      }
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'No se pudo iniciar el túnel HTTPS.');
    } finally {
      setTunnelBusy(false);
    }
  }

  async function handleStopTunnel() {
    setTunnelBusy(true);
    try {
      const status = await api.stopTunnel();
      setTunnelStatus(status);
      onNotify('success', 'Túnel HTTPS detenido.');
      loadReports();
    } catch (err) {
      handleProtectedError(err, 'No se pudo detener el túnel.');
    } finally {
      setTunnelBusy(false);
    }
  }

  async function handleCopyTunnelUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      onNotify('success', 'Enlace copiado al portapapeles.');
    } catch {
      onNotify('error', 'No se pudo copiar el enlace.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header + Backup */}
      <div className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">
            Reportes, Seguridad, Cajón y Respaldos
          </h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Resumen diario, alertas de mora, cajón SAT 119X, cambio de PIN y bitácora de auditoría
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-h-[44px] px-3 rounded-2xl border border-stone-200 text-sm font-medium bg-white"
          />
          <button
            type="button"
            disabled={backingUp}
            onClick={handleBackup}
            className="min-h-[44px] px-4 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            <DatabaseBackup className="w-4 h-4" /> {backingUp ? 'Respaldando...' : 'Respaldar BD Ahora'}
          </button>
        </div>
      </div>

      {backupFile && (
        <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] px-4 py-3 text-xs text-[#1E3317]">
          Respaldo guardado: <code className="font-mono font-semibold">{backupFile}</code> (carpeta backups/)
        </div>
      )}

      {/* Daily Summary KPIs */}
      {loadingReports && !report ? (
        <ReportsKpiSkeleton />
      ) : (
        report && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-2xl bg-white border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Contado (/)</p>
            <p className="text-xl font-bold text-[#477C31] mt-1">
              {formatCents(report.cash_sales_cents)}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Crédito (C)</p>
            <p className="text-xl font-bold text-blue-700 mt-1">
              {formatCents(report.credit_sales_cents)}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Pendiente (P)</p>
            <p className="text-xl font-bold text-[#9A761D] mt-1">
              {formatCents(report.pending_sales_cents)}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Abonos recibidos</p>
            <p className="text-xl font-bold text-stone-900 mt-1">
              {formatCents(report.payments_collected_cents)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] p-4 col-span-2 lg:col-span-1">
            <p className="text-xs text-[#1E3317] font-semibold">Total Vendido (/ + C)</p>
            <p className="text-xl font-bold text-[#1E3317] mt-1">
              {formatCents(report.total_sales_cents)}
            </p>
            <p className="text-[11px] text-[#35522B] mt-0.5">{report.orders_count} órdenes</p>
          </div>
        </div>
        )
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top Products + Overdue */}
        <div className="space-y-4">
          <div className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#5B9A40]" />
              <h2 className="font-bold text-stone-900 text-base">
                Productos Más Vendidos ({date})
              </h2>
            </div>

            {!report || report.top_products.length === 0 ? (
              <p className="text-sm text-stone-500 py-6 text-center">
                Sin ventas registradas en esta fecha.
              </p>
            ) : (
              <div className="space-y-2">
                {report.top_products.map((item) => (
                  <div
                    key={item.product_code}
                    className="flex items-center justify-between rounded-2xl bg-stone-50 border border-stone-100 px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <span className="text-xs font-bold text-stone-500 mr-2">
                        [{item.product_code}]
                      </span>
                      <span className="font-semibold text-stone-900">{item.product_name}</span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-stone-900">{item.quantity_sold} uds</span>
                      <span className="text-xs text-stone-500 ml-2">
                        ({formatCents(item.revenue_cents)})
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-600" />
              <h2 className="font-bold text-stone-900 text-base">
                Cuentas con +{weeksThreshold} semanas sin abono
              </h2>
            </div>

            {overdue.length === 0 ? (
              <p className="text-sm text-stone-500 py-4 text-center">
                No hay cuentas con mora mayor a {weeksThreshold} semanas.
              </p>
            ) : (
              <div className="space-y-2">
                {overdue.map((fam) => (
                  <div
                    key={fam.id}
                    className="rounded-2xl bg-rose-50/70 border border-rose-200 p-3 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold text-sm text-stone-900">
                        {fam.guardian_name} ({fam.account_code})
                      </p>
                      <p className="text-xs text-rose-700 font-semibold">
                        Debe: {formatCents(fam.current_balance_cents)} • WhatsApp: {fam.whatsapp}
                      </p>
                    </div>
                    {fam.status !== 'SUSPENDED' ? (
                      <button
                        type="button"
                        disabled={suspendingId === fam.id}
                        onClick={() => setConfirmSuspendFamily(fam)}
                        className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" /> Suspender
                      </button>
                    ) : (
                      <span className="text-xs font-bold text-rose-800 px-2 py-1 rounded-lg bg-rose-100">
                        Suspendida
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Settings, Cash Drawer SAT 119X, Change PIN */}
        <div className="space-y-4">
          <form
            onSubmit={handleSaveSettings}
            className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-stone-900 text-base">
                  Impresora SAT 22T UE y Cajón SAT 119X
                </h2>
                <p className="text-[11px] text-stone-500">
                  Papel térmico {printerWidth} mm • Interfaces USB / Ethernet LAN + Puerto RJ11
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingHardware}
                  onClick={handleTestPrinter}
                  className="px-3 py-1.5 rounded-xl bg-[#EEF6EA] border border-[#C9DFBF] hover:bg-[#DFECD8] text-[#1E3317] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5 text-[#5B9A40]" /> Probar Impresora
                </button>
                <button
                  type="button"
                  disabled={testingHardware}
                  onClick={handleTestDrawer}
                  className="px-3 py-1.5 rounded-xl bg-[#FBF7EB] border border-[#DFCFA3] hover:bg-[#F5ECD2] text-[#6E5312] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#9A761D]" /> Probar Cajón
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cfg-owner" className="block text-xs font-semibold text-stone-600 mb-1">
                  Propietaria (Contratos)
                </label>
                <input
                  id="cfg-owner"
                  type="text"
                  value={businessOwner}
                  onChange={(e) => setBusinessOwner(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="cfg-phone" className="block text-xs font-semibold text-stone-600 mb-1">
                  Teléfono Cafetería
                </label>
                <input
                  id="cfg-phone"
                  type="text"
                  value={businessPhone}
                  onChange={(e) => setBusinessPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="cfg-slogan" className="block text-xs font-semibold text-stone-600 mb-1">
                  Eslogan en Contratos
                </label>
                <input
                  id="cfg-slogan"
                  type="text"
                  value={businessSlogan}
                  onChange={(e) => setBusinessSlogan(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="cfg-cutoff" className="block text-xs font-semibold text-stone-600 mb-1">
                  Corte Primera Infancia
                </label>
                <input
                  id="cfg-cutoff"
                  type="time"
                  value={cutoffTime}
                  onChange={(e) => setCutoffTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="cfg-weeks" className="block text-xs font-semibold text-stone-600 mb-1">
                  Semanas Mora
                </label>
                <input
                  id="cfg-weeks"
                  type="number"
                  min="1"
                  max="12"
                  value={weeksThreshold}
                  onChange={(e) => setWeeksThreshold(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="cfg-drawer-mode" className="block text-xs font-semibold text-stone-600 mb-1">
                  Conexión Impresora SAT 22T UE
                </label>
                <select
                  id="cfg-drawer-mode"
                  value={drawerMode}
                  onChange={(e) => setDrawerMode(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="DISABLED">Sin conexión directa (Navegador)</option>
                  <option value="PRINTER_SHARE">USB Compartida Windows (\\localhost\SAT22T)</option>
                  <option value="NETWORK_TCP">Red Ethernet LAN (IP:9100)</option>
                  <option value="SERIAL_PORT">Puerto Serial (COM)</option>
                </select>
              </div>
              <div>
                <label htmlFor="cfg-printer-width" className="block text-xs font-semibold text-stone-600 mb-1">
                  Ancho Papel Térmico
                </label>
                <select
                  id="cfg-printer-width"
                  value={printerWidth}
                  onChange={(e) => setPrinterWidth(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="80">80 mm (SAT 22T UE estándar)</option>
                  <option value="58">58 mm (Compacto)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="cfg-drawer-channel" className="block text-xs font-semibold text-stone-600 mb-1">
                  Canal Pulso RJ11 (Cajón SAT 119X)
                </label>
                <select
                  id="cfg-drawer-channel"
                  value={drawerChannel}
                  onChange={(e) => setDrawerChannel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="2">Pin 2 (Estándar SAT 119X)</option>
                  <option value="5">Pin 5 (Alternativo)</option>
                </select>
              </div>
            </div>

            {drawerMode !== 'DISABLED' && (
              <div>
                <label htmlFor="cfg-drawer-target" className="block text-xs font-semibold text-stone-600 mb-1">
                  {drawerMode === 'PRINTER_SHARE'
                    ? 'Ruta Impresora Compartida (ej. \\\\localhost\\SAT22T)'
                    : drawerMode === 'NETWORK_TCP'
                      ? 'IP de la impresora en red (ej. 192.168.1.100 o 192.168.1.100:9100)'
                      : 'Puerto COM (ej. COM3)'}
                </label>
                <input
                  id="cfg-drawer-target"
                  type="text"
                  value={drawerTarget}
                  onChange={(e) => setDrawerTarget(e.target.value)}
                  placeholder={
                    drawerMode === 'PRINTER_SHARE'
                      ? '\\\\localhost\\SAT22T'
                      : drawerMode === 'NETWORK_TCP'
                        ? '192.168.1.100:9100'
                        : 'COM3'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm font-mono"
                />
              </div>
            )}

            <div className="space-y-2 rounded-2xl bg-stone-50 border border-stone-200 p-3">
              <label className="flex items-center gap-2.5 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoOpenDrawer}
                  onChange={(e) => setAutoOpenDrawer(e.target.checked)}
                  className="w-4 h-4 accent-[#5B9A40]"
                />
                Abrir cajón SAT 119X automáticamente al cobrar en efectivo o registrar abono
              </label>
              <label className="flex items-center gap-2.5 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPrintReceipt}
                  onChange={(e) => setAutoPrintReceipt(e.target.checked)}
                  className="w-4 h-4 accent-[#5B9A40]"
                />
                Imprimir ticket minimalista automáticamente al finalizar cada venta
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> {savingSettings ? 'Guardando...' : 'Guardar Ajustes'}
              </button>
            </div>
          </form>

          <ChangePinForm onPinChanged={onPinChanged} onNotify={onNotify} />
        </div>
      </div>

      {/* Mobile Tunnel & Phone WhatsApp Panel */}
      <div className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-[#5B9A40]" />
            <div>
              <h2 className="font-bold text-stone-900 text-base">
                Acceso desde Teléfono (Túnel HTTPS y Red Local)
              </h2>
              <p className="text-xs text-stone-500">
                Abre el POS en tu celular para descargar PDFs o copiar textos de Cuentas Sábado directo a tu WhatsApp
              </p>
            </div>
          </div>

          {!adminUnlocked ? (
            <button
              type="button"
              onClick={onRequireAdmin}
              className="px-3.5 py-2 rounded-xl bg-stone-900 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5" /> Desbloquear PIN Admin
            </button>
          ) : tunnelStatus?.running ? (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={handleStopTunnel}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Power className="w-3.5 h-3.5" /> {tunnelBusy ? 'Apagando...' : 'Apagar Túnel'}
            </button>
          ) : (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={handleStartTunnel}
              className="px-4 py-2 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Globe className="w-3.5 h-3.5" /> {tunnelBusy ? 'Iniciando túnel...' : 'Crear Túnel HTTPS'}
            </button>
          )}
        </div>

        {adminUnlocked && tunnelStatus && (
          <div className="space-y-3">
            {tunnelStatus.running && tunnelStatus.url ? (
              <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] p-4 flex flex-col sm:flex-row items-center gap-4">
                {tunnelStatus.qrDataUrl && (
                  <img
                    src={tunnelStatus.qrDataUrl}
                    alt="QR del túnel HTTPS para teléfono"
                    className="w-36 h-36 rounded-xl bg-white p-1.5 border border-[#C9DFBF] shrink-0"
                  />
                )}
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[#5B9A40] text-white text-[11px] font-bold">
                    Túnel HTTPS Activo (datos móviles o cualquier Wi-Fi)
                  </div>
                  <p className="font-mono text-xs sm:text-sm font-bold text-[#1E3317] break-all">
                    {tunnelStatus.url}
                  </p>
                  <p className="text-xs text-[#35522B]">
                    Escanea este QR con la cámara de tu teléfono. Para mayor seguridad, apaga el túnel al terminar tu cierre y evita usar el PIN de fábrica 1234.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopyTunnelUrl(tunnelStatus.url!)}
                    className="px-3 py-1.5 rounded-xl bg-white border border-[#C9DFBF] text-[#1E3317] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-stone-50"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copiar Enlace HTTPS
                  </button>
                </div>
              </div>
            ) : (
              !tunnelStatus.cloudflaredAvailable && (
                <div className="rounded-2xl bg-[#FBF7EB] border border-[#DFCFA3] p-3.5 text-xs text-[#6E5312]">
                  Para crear el túnel HTTPS hacia datos móviles, instala{' '}
                  <strong>cloudflared</strong> en esta PC ejecutando en PowerShell:{' '}
                  <code className="font-mono font-semibold bg-white px-1.5 py-0.5 rounded border border-[#DFCFA3]">
                    winget install Cloudflare.cloudflared
                  </code>{' '}
                  (o usa la red Wi-Fi local abajo sin instalar nada).
                </div>
              )
            )}

            {tunnelStatus.localUrls.length > 0 && (
              <div className="rounded-2xl bg-stone-50 border border-stone-200 p-3.5 space-y-2">
                <p className="text-xs font-bold text-stone-700">
                  Acceso directo por Wi-Fi local (si el teléfono y el Mini PC están en la misma red)
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {tunnelStatus.localUrls.map((entry) => (
                    <div
                      key={entry.url}
                      className="rounded-xl bg-white border border-stone-200 p-3 flex items-center gap-3"
                    >
                      <img
                        src={entry.qrDataUrl}
                        alt={`QR Wi-Fi ${entry.label}`}
                        className="w-20 h-20 rounded-lg border border-stone-100 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-[11px] font-semibold text-stone-500 truncate">
                          {entry.label}
                        </p>
                        <p className="font-mono text-xs font-bold text-stone-900 break-all">
                          {entry.url}
                        </p>
                        <button
                          type="button"
                          onClick={() => handleCopyTunnelUrl(entry.url)}
                          className="text-[11px] font-semibold text-[#477C31] hover:underline inline-flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" /> Copiar URL
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Audit Log Panel */}
      <div className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-stone-700" />
            <div>
              <h2 className="font-bold text-stone-900 text-base">
                Bitácora de Auditoría (Seguridad y Créditos)
              </h2>
              {adminUnlocked && (
                <p className="text-[11px] text-stone-500">
                  {auditScope === 'day'
                    ? `Mostrando registros del día ${date}`
                    : `Mostrando registros de la semana de ${date}`}
                </p>
              )}
            </div>
          </div>
          {adminUnlocked ? (
            <div className="inline-flex rounded-xl bg-stone-100 p-0.5 border border-stone-200">
              <button
                type="button"
                onClick={() => setAuditScope('day')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  auditScope === 'day'
                    ? 'bg-white text-[#1E3317] shadow-xs border border-stone-200'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Del día
              </button>
              <button
                type="button"
                onClick={() => setAuditScope('week')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  auditScope === 'week'
                    ? 'bg-white text-[#1E3317] shadow-xs border border-stone-200'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                De la semana
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onRequireAdmin}
              className="px-3.5 py-1.5 rounded-xl bg-stone-900 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5" /> Desbloquear para ver
            </button>
          )}
        </div>

        {!adminUnlocked ? (
          <p className="text-xs text-stone-500 py-3">
            Desbloquea el PIN de administrador para inspeccionar el historial de abonos, cambios de límites, cancelaciones e intentos de acceso.
          </p>
        ) : auditLogs.length === 0 ? (
          <p className="text-xs text-stone-500 py-3">
            {auditScope === 'day'
              ? `Sin registros de auditoría para el ${date}.`
              : `Sin registros de auditoría en la semana de ${date}.`}
          </p>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-stone-500">
                  <th className="py-2 pr-3">Fecha y Hora</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Acción</th>
                  <th className="py-2">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-stone-500">
                      {formatAuditDateTime(log.created_at)}
                    </td>
                    <td className="py-2 pr-3 font-semibold">{log.actor}</td>
                    <td className="py-2 pr-3 font-semibold text-stone-800 whitespace-nowrap">
                      {AUDIT_ACTION_LABELS[log.action] || log.action}
                    </td>
                    <td className="py-2 text-stone-700">
                      {formatAuditDetails(log.action, log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(confirmSuspendFamily)}
        onCancel={() => setConfirmSuspendFamily(null)}
        onConfirm={async () => {
          if (!confirmSuspendFamily) return;
          const fam = confirmSuspendFamily;
          try {
            await handleSuspendFamily(fam);
          } finally {
            setConfirmSuspendFamily(null);
          }
        }}
        title="Suspender crédito familiar"
        message={
          confirmSuspendFamily
            ? `¿Seguro que deseas suspender el crédito de ${confirmSuspendFamily.guardian_name} (${confirmSuspendFamily.account_code})? Saldo actual: ${formatCents(confirmSuspendFamily.current_balance_cents)}.`
            : ''
        }
        confirmLabel="Sí, suspender crédito"
        tone="danger"
        loading={Boolean(confirmSuspendFamily && suspendingId === confirmSuspendFamily.id)}
      />
    </div>
  );
}
