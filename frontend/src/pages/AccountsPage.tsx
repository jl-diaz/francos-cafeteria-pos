import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  CircleDashed,
  Copy,
  Download,
  Loader2,
  MessageCircle,
  PlusCircle,
  RotateCcw,
  Search,
  Send,
  Wallet,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type {
  FamilyBalanceRow,
  PaymentMethod,
  WeeklyStatement,
  WhatsAppBatchStatus,
} from '../types';
import {
  dollarsToCents,
  formatCents,
  formatWhatsAppNumberDisplay,
  getCurrentWeekRange,
} from '../utils/format';
import { downloadPdfFromEndpoint } from '../utils/print';
import { ConfirmModal } from '../components/ConfirmModal';
import { Modal } from '../components/Modal';
import { LoadMoreBar, PAGE_SIZE, StatementsListSkeleton } from '../components/Skeleton';
import { WhatsAppBatchModal } from '../components/WhatsAppBatchModal';

type DispatchFilter = 'ALL' | 'PENDING' | 'SENT';
const LAST_WEEK_STORAGE_KEY = 'francos_last_active_week';

export function AccountsPage({
  adminUnlocked,
  onRequireAdmin,
  onNotify,
}: {
  adminUnlocked: boolean;
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const initialRange = useMemo(() => getCurrentWeekRange(), []);
  const [weekStart, setWeekStart] = useState(initialRange.weekStart);
  const [weekEnd, setWeekEnd] = useState(initialRange.weekEnd);
  const [statements, setStatements] = useState<WeeklyStatement[]>([]);
  const [allFamilies, setAllFamilies] = useState<FamilyBalanceRow[]>([]);
  const [dispatchFilter, setDispatchFilter] = useState<DispatchFilter>('ALL');
  const [search, setSearch] = useState('');
  const [downloadingPdfId, setDownloadingPdfId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [selectedStatement, setSelectedStatement] = useState<WeeklyStatement | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Payment Modal State
  const [paymentFamily, setPaymentFamily] = useState<FamilyBalanceRow | null>(null);
  const [payFamilySearch, setPayFamilySearch] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('EFECTIVO');
  const [payReference, setPayReference] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [resettingDispatches, setResettingDispatches] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  // WhatsApp Bulk Selective Dispatch State
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waBatch, setWaBatch] = useState<WhatsAppBatchStatus | null>(null);
  const notifiedBatchRef = useRef<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [stmts, fams] = await Promise.all([
        api.getWeeklyStatements(weekStart, weekEnd),
        api.listFamilies(),
      ]);
      setStatements(stmts);
      setAllFamilies(fams);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al cargar cuentas semanales.');
    } finally {
      setLoading(false);
    }
  }, [weekStart, weekEnd, onNotify]);

  useEffect(() => {
    const syncWeekOnMonday = () => {
      const current = getCurrentWeekRange();
      const lastSeen = localStorage.getItem(LAST_WEEK_STORAGE_KEY);
      if (lastSeen !== current.weekStart) {
        localStorage.setItem(LAST_WEEK_STORAGE_KEY, current.weekStart);
        setWeekStart(current.weekStart);
        setWeekEnd(current.weekEnd);
      }
    };
    syncWeekOnMonday();
    window.addEventListener('focus', syncWeekOnMonday);
    return () => window.removeEventListener('focus', syncWeekOnMonday);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Recover active WhatsApp batch state if Admin is unlocked
  useEffect(() => {
    if (!adminUnlocked) return;
    let active = true;
    api
      .getWhatsAppBatchStatus()
      .then((batch) => {
        if (!active) return;
        if (batch.status === 'RUNNING') {
          setWaBatch(batch);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [adminUnlocked]);

  // Poll live progress while a WhatsApp batch is running
  useEffect(() => {
    if (!adminUnlocked || waBatch?.status !== 'RUNNING') return;

    const timer = window.setInterval(async () => {
      try {
        const next = await api.getWhatsAppBatchStatus();
        setWaBatch(next);
        if (next.status !== 'RUNNING') {
          void loadData();
          if (next.batchId && notifiedBatchRef.current !== next.batchId) {
            notifiedBatchRef.current = next.batchId;
            const pendingCount = next.failedCount + next.skippedCount;
            if (next.status === 'COMPLETED' && pendingCount === 0) {
              onNotify(
                'success',
                `¡Envío por WhatsApp completado! ${next.sentCount} de ${next.total} enviados.`
              );
              setSelectedIds([]);
            } else {
              onNotify(
                pendingCount > 0 ? 'error' : 'success',
                `Envío finalizado: ${next.sentCount} enviados ✓, ${pendingCount} quedaron pendientes.`
              );
              const sentSet = new Set(
                next.items.filter((i) => i.status === 'SENT').map((i) => i.familyId)
              );
              setSelectedIds((prev) => prev.filter((id) => !sentSet.has(id)));
            }
          }
        }
      } catch {
        // Ignore transient polling error
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [adminUnlocked, waBatch?.status, loadData, onNotify]);

  async function handleResetWeekDispatches() {
    setResettingDispatches(true);
    try {
      await api.resetWeeklyDispatches(weekStart, weekEnd);
      onNotify('success', 'Todos los envíos de esta semana se reiniciaron a Pendiente.');
      loadData();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'No se pudieron reiniciar los envíos.');
    } finally {
      setResettingDispatches(false);
    }
  }

  const totals = useMemo(() => {
    let receivable = 0;
    let prepaid = 0;
    let weekConsumption = 0;
    let weekPayments = 0;
    let sentCount = 0;

    for (const s of statements) {
      weekConsumption += s.week_consumption_cents;
      weekPayments += s.week_payments_cents;
      if (s.total_due_cents > 0) receivable += s.total_due_cents;
      if (s.available_credit_cents > 0) prepaid += s.available_credit_cents;
      if (s.dispatched) sentCount += 1;
    }

    return {
      receivable,
      prepaid,
      weekConsumption,
      weekPayments,
      sentCount,
      totalCount: statements.length,
    };
  }, [statements]);

  const filteredStatements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return statements.filter((s) => {
      if (dispatchFilter === 'PENDING' && s.dispatched) return false;
      if (dispatchFilter === 'SENT' && !s.dispatched) return false;
      if (!q) return true;
      return (
        s.family.guardian_name.toLowerCase().includes(q) ||
        s.family.account_code.toLowerCase().includes(q) ||
        s.family.whatsapp.toLowerCase().includes(q)
      );
    });
  }, [statements, dispatchFilter, search]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [dispatchFilter, search, weekStart, weekEnd]);

  const visibleStatements = useMemo(
    () => filteredStatements.slice(0, visibleCount),
    [filteredStatements, visibleCount]
  );

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedStatements = useMemo(
    () => statements.filter((s) => selectedIdSet.has(s.family.id)),
    [statements, selectedIdSet]
  );

  function toggleFamilySelection(familyId: number) {
    setSelectedIds((prev) =>
      prev.includes(familyId) ? prev.filter((id) => id !== familyId) : [...prev, familyId]
    );
  }

  function selectAllPendingFiltered() {
    setSelectedIds(filteredStatements.filter((s) => !s.dispatched).map((s) => s.family.id));
  }

  function handleOpenWhatsAppBatch() {
    if (!adminUnlocked) {
      onRequireAdmin();
      onNotify('error', 'Desbloquea el PIN Admin para enviar estados de cuenta por WhatsApp.');
      return;
    }
    if (selectedStatements.length === 0 && waBatch?.status !== 'RUNNING') {
      onNotify('error', 'Selecciona al menos una familia de la lista para enviar por WhatsApp.');
      return;
    }
    setWaModalOpen(true);
  }

  async function handleDownloadStatementPdf(stmt: WeeklyStatement) {
    setDownloadingPdfId(stmt.family.id);
    try {
      const safeCode = stmt.family.account_code.replace(/[^a-zA-Z0-9_-]/g, '');
      await downloadPdfFromEndpoint(
        api.getWeeklyStatementPdfUrl(stmt.family.id, weekStart, weekEnd),
        `Estado-Cuenta-${safeCode}-${weekStart}.pdf`
      );
      onNotify(
        'success',
        `PDF descargado (${stmt.family.account_code}) listo para enviar por WhatsApp.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'No se pudo descargar el PDF.');
    } finally {
      setDownloadingPdfId(null);
    }
  }

  async function toggleDispatch(stmt: WeeklyStatement, nextSent: boolean) {
    try {
      const res = await api.setWeeklyDispatch({
        family_id: stmt.family.id,
        week_start: weekStart,
        week_end: weekEnd,
        sent: nextSent,
      });

      setStatements((prev) =>
        prev.map((s) =>
          s.family.id === stmt.family.id
            ? { ...s, dispatched: res.sent === 1, dispatched_at: res.sent_at }
            : s
        )
      );
      if (selectedStatement?.family.id === stmt.family.id) {
        setSelectedStatement((prev) =>
          prev ? { ...prev, dispatched: res.sent === 1, dispatched_at: res.sent_at } : null
        );
      }

      onNotify(
        'success',
        nextSent
          ? `Marcado como enviado ✓ (${stmt.family.guardian_name}).`
          : `Marcado como pendiente de envío (${stmt.family.guardian_name}).`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al actualizar envío.');
    }
  }

  async function handleCopyWhatsApp(stmt: WeeklyStatement) {
    try {
      await navigator.clipboard.writeText(stmt.whatsapp_text);
      setCopiedId(stmt.family.id);
      onNotify('success', `Estado de cuenta de ${stmt.family.guardian_name} copiado para WhatsApp.`);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotify('error', 'No se pudo copiar al portapapeles.');
    }
  }

  async function handleSubmitPayment(e: FormEvent) {
    e.preventDefault();
    if (!paymentFamily || submittingPayment) return;
    const cents = dollarsToCents(payAmount);
    if (cents <= 0) {
      onNotify('error', 'Ingresa un monto válido mayor a $0.00.');
      return;
    }

    setSubmittingPayment(true);
    try {
      const res = await api.recordPayment({
        family_id: paymentFamily.id,
        amount_cents: cents,
        method: payMethod,
        reference: payReference,
        notes: payNotes,
      });
      const drawerNote = res.drawer?.triggered ? ' • Cajón SAT 119X abierto.' : '';
      onNotify(
        'success',
        `Abono de ${formatCents(cents)} registrado para ${paymentFamily.guardian_name}.${drawerNote}`
      );
      setPaymentFamily(null);
      setPayAmount('');
      setPayReference('');
      setPayNotes('');
      loadData();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al registrar abono.');
    } finally {
      setSubmittingPayment(false);
    }
  }

  const dispatchPct =
    totals.totalCount > 0 ? Math.round((totals.sentCount / totals.totalCount) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">
            Cuentas por Cobrar y Cierre de Sábado
          </h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Fórmula: Consumo semana + Saldo anterior - Abonos = Total a pagar (o saldo a favor)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex flex-wrap items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-2xl px-3 py-1.5 text-xs w-full sm:w-auto">
            <Calendar className="w-4 h-4 text-stone-500 shrink-0" />
            <span>Del</span>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
              className="bg-white border border-stone-200 rounded-lg px-2 py-1 font-medium min-w-0 flex-1 sm:flex-initial"
            />
            <span>al</span>
            <input
              type="date"
              value={weekEnd}
              onChange={(e) => setWeekEnd(e.target.value)}
              className="bg-white border border-stone-200 rounded-lg px-2 py-1 font-medium min-w-0 flex-1 sm:flex-initial"
            />
          </div>
          {allFamilies.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPaymentFamily(allFamilies[0]);
                setPayAmount('');
              }}
              className="min-h-[42px] px-4 rounded-2xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <PlusCircle className="w-4 h-4" /> Registrar Abono / Prepago
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white border border-stone-200 p-4">
          <p className="text-xs text-stone-500">Consumo de la semana</p>
          <p className="text-2xl font-bold text-stone-900 mt-1">
            {formatCents(totals.weekConsumption)}
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-stone-200 p-4">
          <p className="text-xs text-stone-500">Abonos de la semana</p>
          <p className="text-2xl font-bold text-[#477C31] mt-1">
            {formatCents(totals.weekPayments)}
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-stone-200 p-4">
          <p className="text-xs text-stone-500">Total por cobrar</p>
          <p className="text-2xl font-bold text-[#9A761D] mt-1">
            {formatCents(totals.receivable)}
          </p>
        </div>
        <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] p-4">
          <p className="text-xs text-[#1E3317] font-semibold">Saldos a favor (Prepagos)</p>
          <p className="text-2xl font-bold text-[#1E3317] mt-1">
            {formatCents(totals.prepaid)}
          </p>
        </div>
      </div>

      {/* WhatsApp Dispatch Progress, Search & Filter Bar */}
      <div className="rounded-2xl bg-white border border-stone-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[220px] space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-stone-700">Control de envíos WhatsApp del sábado</span>
              <span className="text-[#477C31]">
                {totals.sentCount} de {totals.totalCount} enviados ({dispatchPct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-stone-100 overflow-hidden">
              <div
                className="h-full bg-[#5B9A40] transition-all duration-300"
                style={{ width: `${dispatchPct}%` }}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            {(
              [
                ['ALL', `Todos (${totals.totalCount})`],
                ['PENDING', `Pendientes (${totals.totalCount - totals.sentCount})`],
                ['SENT', `Enviados (${totals.sentCount})`],
              ] as Array<[DispatchFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDispatchFilter(id)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition ${
                  dispatchFilter === id
                    ? 'bg-[#1E3317] text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-[#EEF6EA] hover:text-[#1E3317]'
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              disabled={resettingDispatches}
              onClick={() => setConfirmResetOpen(true)}
              className="min-h-[38px] px-3 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
              title="Reiniciar todos los envíos de esta semana a Pendiente (se reinicia automático cada lunes)"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reiniciar
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar familia, código (FAM-001) o número de WhatsApp..."
            className="w-full min-h-[42px] pl-10 pr-3 rounded-xl border border-stone-200 bg-stone-50/70 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
          />
        </div>
      </div>

      {initialRange.isMonday && (
        <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] px-4 py-2.5 text-xs text-[#1E3317] font-medium">
          Inicio de semana (Lunes): todos los estados de envío de esta semana comienzan como <strong>Pendiente de envío</strong>.
        </div>
      )}

      {/* Live Background Loading Banner while WhatsApp Batch is Running */}
      {waBatch?.status === 'RUNNING' && (
        <div className="rounded-2xl bg-[#EEF6EA] border border-[#5B9A40] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-3 min-w-0">
            <Loader2 className="w-5 h-5 text-[#5B9A40] animate-spin shrink-0" />
            <div className="text-xs min-w-0">
              <p className="font-bold text-[#1E3317]">
                Enviando estados de cuenta por WhatsApp ({waBatch.processedCount} de {waBatch.total})...
              </p>
              <p className="text-[#35522B] truncate">
                {waBatch.currentFamilyName
                  ? `Procesando ahora: ${waBatch.currentFamilyName} • Enviados: ${waBatch.sentCount}`
                  : `Enviados: ${waBatch.sentCount} • Fallidos: ${waBatch.failedCount}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setWaModalOpen(true)}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold shrink-0"
          >
            Ver progreso en vivo
          </button>
        </div>
      )}

      {/* Selective WhatsApp Bulk Action Bar */}
      {!loading && filteredStatements.length > 0 && (
        <div className="rounded-2xl bg-white border border-stone-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 mr-1">
              <CheckSquare className="w-4 h-4 text-[#5B9A40]" />
              Selección WhatsApp:
            </span>
            <button
              type="button"
              onClick={selectAllPendingFiltered}
              className="min-h-[36px] px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold"
            >
              Seleccionar pendientes
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="min-h-[36px] px-3 rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 text-xs font-semibold"
              >
                Limpiar ({selectedIds.length})
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleOpenWhatsAppBatch}
            disabled={selectedStatements.length === 0 && waBatch?.status !== 'RUNNING'}
            className="min-h-[42px] px-4 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-45 transition"
          >
            {waBatch?.status === 'RUNNING' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Enviando ({waBatch.processedCount}/{waBatch.total})...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                Enviar por WhatsApp ({selectedStatements.length})
              </>
            )}
          </button>
        </div>
      )}

      {/* Weekly Statements List */}
      {loading ? (
        <StatementsListSkeleton count={5} />
      ) : filteredStatements.length === 0 ? (
        <div className="rounded-3xl bg-white border border-stone-200 p-10 text-center text-sm text-stone-500">
          No hay estados de cuenta en este filtro o rango de fechas.
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {visibleStatements.map((stmt) => {
            const hasPrepaid = stmt.available_credit_cents > 0;
            return (
              <div
                key={stmt.family.id}
                className={`rounded-3xl bg-white border p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition ${
                  selectedIdSet.has(stmt.family.id)
                    ? 'border-[#5B9A40] ring-2 ring-[#5B9A40]/20 bg-[#EEF6EA]/35'
                    : stmt.dispatched
                      ? 'border-[#C9DFBF] bg-[#EEF6EA]/25'
                      : 'border-stone-200'
                }`}
              >
                <div className="flex items-start gap-3">
                  <label
                    className="pt-1 cursor-pointer shrink-0 flex items-center"
                    title="Seleccionar para envío masivo por WhatsApp"
                  >
                    <input
                      type="checkbox"
                      checked={selectedIdSet.has(stmt.family.id)}
                      onChange={() => toggleFamilySelection(stmt.family.id)}
                      className="w-5 h-5 rounded accent-[#5B9A40] cursor-pointer"
                    />
                  </label>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg bg-[#1E3317] text-white text-[11px] font-bold">
                        {stmt.family.account_code}
                      </span>
                      <h3 className="font-bold text-stone-900 text-base">
                        {stmt.family.guardian_name}
                      </h3>
                      <span className="text-xs text-stone-500">
                        •{' '}
                        {formatWhatsAppNumberDisplay(
                          stmt.family.whatsapp,
                          stmt.family.whatsapp_country_code
                        )}
                      </span>

                    <button
                      type="button"
                      onClick={() => toggleDispatch(stmt, !stmt.dispatched)}
                      className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition ${
                        stmt.dispatched
                          ? 'bg-[#EEF6EA] text-[#1E3317] border border-[#C9DFBF] hover:bg-[#DFECD8]'
                          : 'bg-[#FBF7EB] text-[#846214] hover:bg-[#F5ECD2] border border-[#DFCFA3]'
                      }`}
                    >
                      {stmt.dispatched ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#5B9A40]" /> Enviado ✓
                        </>
                      ) : (
                        <>
                          <CircleDashed className="w-3.5 h-3.5" /> Pendiente de envío
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-stone-600 pt-1">
                    <span>
                      Saldo anterior: <strong>{formatCents(stmt.previous_balance_cents)}</strong>
                    </span>
                    <span>
                      Consumo semana: <strong>{formatCents(stmt.week_consumption_cents)}</strong>
                    </span>
                    <span>
                      Abonos: <strong className="text-[#477C31]">{formatCents(stmt.week_payments_cents)}</strong>
                    </span>
                    {stmt.dispatched && stmt.dispatched_at && (
                      <span className="text-[#477C31]">
                        Enviado: {stmt.dispatched_at.slice(0, 16)}
                      </span>
                    )}
                  </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3">
                  <div className="text-left lg:text-right">
                    <p className="text-[11px] text-stone-500">
                      {hasPrepaid ? 'Saldo a favor disponible' : 'Total a pagar'}
                    </p>
                    <p
                      className={`text-xl font-bold ${
                        hasPrepaid
                          ? 'text-[#477C31]'
                          : stmt.total_due_cents > 0
                            ? 'text-[#9A761D]'
                            : 'text-stone-800'
                      }`}
                    >
                      {hasPrepaid
                        ? formatCents(stmt.available_credit_cents)
                        : formatCents(stmt.total_due_cents)}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentFamily(stmt.family);
                        setPayAmount(
                          stmt.total_due_cents > 0
                            ? (stmt.total_due_cents / 100).toFixed(2)
                            : ''
                        );
                      }}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Wallet className="w-3.5 h-3.5" /> Abonar
                    </button>
                    <button
                      type="button"
                      disabled={downloadingPdfId === stmt.family.id}
                      onClick={() => handleDownloadStatementPdf(stmt)}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#FBF7EB] hover:bg-[#F5ECD2] border border-[#DFCFA3] text-[#6E5312] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                      title="Descargar PDF elegante para adjuntar por WhatsApp"
                    >
                      <Download className="w-3.5 h-3.5 text-[#9A761D]" />
                      {downloadingPdfId === stmt.family.id ? 'Generando...' : 'PDF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyWhatsApp(stmt)}
                      className="min-h-[42px] px-3.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold flex items-center gap-1.5"
                    >
                      {copiedId === stmt.family.id ? (
                        <Check className="w-3.5 h-3.5 text-[#477C31]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copiar
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedStatement(stmt)}
                      className="min-h-[42px] px-3.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> Ver / WhatsApp
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          <LoadMoreBar
            shownCount={visibleStatements.length}
            totalCount={filteredStatements.length}
            itemLabel="estados de cuenta"
            onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
          />
        </>
      )}

      {/* Statement Detail & WhatsApp Preview Modal */}
      <Modal
        open={Boolean(selectedStatement)}
        onClose={() => setSelectedStatement(null)}
        title={
          selectedStatement
            ? `Estado Semanal — ${selectedStatement.family.guardian_name}`
            : ''
        }
        subtitle={
          selectedStatement
            ? `Del ${selectedStatement.week_start} al ${selectedStatement.week_end}`
            : ''
        }
        maxWidthClass="max-w-2xl"
      >
        {selectedStatement && (
          <div className="space-y-4">
            {/* Summary Formula Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-2xl bg-stone-50 border border-stone-200 p-3 text-center">
              <div>
                <p className="text-[10px] font-bold text-stone-500 uppercase">Saldo ant.</p>
                <p className="text-sm font-bold text-stone-900">
                  {formatCents(selectedStatement.previous_balance_cents)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-stone-500 uppercase">Semana</p>
                <p className="text-sm font-bold text-stone-900">
                  {formatCents(selectedStatement.week_consumption_cents)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-stone-500 uppercase">Total (Sem.+Ant.)</p>
                <p className="text-sm font-bold text-stone-900">
                  {formatCents(selectedStatement.subtotal_with_previous_cents)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-stone-500 uppercase">Abono / Disp.</p>
                <p className="text-sm font-bold text-[#477C31]">
                  {formatCents(selectedStatement.week_payments_cents)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-stone-500 uppercase">
                  {selectedStatement.available_credit_cents > 0 ? 'Saldo disp.' : 'Total a pagar'}
                </p>
                <p
                  className={`text-sm font-bold ${
                    selectedStatement.available_credit_cents > 0
                      ? 'text-[#477C31]'
                      : 'text-[#9A761D]'
                  }`}
                >
                  {selectedStatement.available_credit_cents > 0
                    ? formatCents(selectedStatement.available_credit_cents)
                    : formatCents(selectedStatement.total_due_cents)}
                </p>
              </div>
            </div>

            {/* Consolidated Daily Totals ("TOTAL POR DIA") */}
            {selectedStatement.daily_breakdown.length > 0 && (
              <div className="rounded-2xl border border-stone-200 p-3.5 space-y-2">
                <p className="text-xs font-bold text-stone-800 uppercase tracking-wide">
                  Resumen por Día (Total por Día)
                </p>
                <div className="space-y-1.5">
                  {selectedStatement.daily_breakdown.map((day) => (
                    <div
                      key={day.date}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-xl bg-stone-50 border border-stone-100 px-3 py-2"
                    >
                      <div>
                        <strong className="text-stone-900">{day.date}</strong>
                        <span className="text-stone-500 ml-2">
                          {day.students
                            .map((s) => `${s.student_name}: ${formatCents(s.subtotal_cents)}`)
                            .join(' • ')}
                        </span>
                      </div>
                      <span className="font-bold text-stone-900">
                        Total día: {formatCents(day.total_cents)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedStatement.students_breakdown.map((student) => (
              <div
                key={student.student_id}
                className="rounded-2xl border border-stone-200 p-3.5 space-y-2"
              >
                <div className="flex justify-between items-center border-b border-stone-100 pb-2">
                  <div>
                    <p className="font-bold text-sm text-stone-900">{student.student_name}</p>
                    <p className="text-xs text-stone-500">
                      {student.grade} {student.section}
                    </p>
                  </div>
                  <span className="font-bold text-sm text-stone-900">
                    {formatCents(student.subtotal_cents)}
                  </span>
                </div>

                {student.orders.map((ord) => (
                  <div key={ord.order_id} className="text-xs text-stone-600 flex justify-between gap-2">
                    <span>
                      <strong>{ord.consumed_at.slice(0, 16)}</strong> —{' '}
                      {ord.items
                        .map((i) => `${i.quantity}x ${i.product_name_snapshot}`)
                        .join(', ')}
                    </span>
                    <span className="font-semibold text-stone-800 whitespace-nowrap">
                      {formatCents(ord.total_cents)}
                    </span>
                  </div>
                ))}
              </div>
            ))}

            <div className="rounded-2xl bg-stone-50 border border-stone-200 p-3.5">
              <p className="text-xs font-bold text-stone-700 mb-2">
                Mensaje formateado para WhatsApp
              </p>
              <pre className="whitespace-pre-wrap font-sans text-xs text-stone-700 bg-white border border-stone-200 rounded-xl p-3 max-h-52 overflow-y-auto">
                {selectedStatement.whatsapp_text}
              </pre>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  toggleDispatch(selectedStatement, !selectedStatement.dispatched)
                }
                className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                  selectedStatement.dispatched
                    ? 'bg-[#EEF6EA] border-[#C9DFBF] text-[#1E3317]'
                    : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#846214]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {selectedStatement.dispatched
                  ? 'Enviado ✓ (clic para desmarcar)'
                  : 'Marcar como Enviado ✓'}
              </button>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={downloadingPdfId === selectedStatement.family.id}
                  onClick={() => handleDownloadStatementPdf(selectedStatement)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#FBF7EB] hover:bg-[#F5ECD2] border border-[#DFCFA3] text-[#6E5312] text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
                >
                  <Download className="w-4 h-4 text-[#9A761D]" />
                  {downloadingPdfId === selectedStatement.family.id ? 'Generando...' : 'Descargar PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyWhatsApp(selectedStatement)}
                  className="min-h-[44px] px-4 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-sm font-semibold flex items-center gap-2"
                >
                  <Copy className="w-4 h-4" /> Copiar Texto
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handleCopyWhatsApp(selectedStatement);
                    if (!selectedStatement.dispatched) {
                      await toggleDispatch(selectedStatement, true);
                    }
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" /> Copiar y Marcar Enviado
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Record Payment Modal */}
      <Modal
        open={Boolean(paymentFamily)}
        onClose={() => {
          setPaymentFamily(null);
          setPayFamilySearch('');
        }}
        title="Registrar Abono o Prepago"
        subtitle="Requiere sesión de Administrador desbloqueada"
        maxWidthClass="max-w-md"
      >
        {paymentFamily && (
          <form onSubmit={handleSubmitPayment} className="space-y-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-stone-700">
                Seleccionar Cuenta Familiar
              </label>
              <input
                type="text"
                value={payFamilySearch}
                onChange={(e) => {
                  const q = e.target.value;
                  setPayFamilySearch(q);
                  const lower = q.trim().toLowerCase();
                  if (lower) {
                    const match = allFamilies.find(
                      (f) =>
                        f.account_code.toLowerCase().includes(lower) ||
                        f.guardian_name.toLowerCase().includes(lower)
                    );
                    if (match) {
                      setPaymentFamily(match);
                      setPayAmount(
                        match.current_balance_cents > 0
                          ? (match.current_balance_cents / 100).toFixed(2)
                          : ''
                      );
                    }
                  }
                }}
                placeholder="Filtrar por código (FAM-001) o nombre..."
                className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
              />
              <select
                value={paymentFamily.id}
                onChange={(e) => {
                  const found = allFamilies.find((f) => f.id === Number(e.target.value));
                  if (found) {
                    setPaymentFamily(found);
                    setPayAmount(
                      found.current_balance_cents > 0
                        ? (found.current_balance_cents / 100).toFixed(2)
                        : ''
                    );
                  }
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                {allFamilies
                  .filter((f) => {
                    const q = payFamilySearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      f.account_code.toLowerCase().includes(q) ||
                      f.guardian_name.toLowerCase().includes(q)
                    );
                  })
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.account_code} — {f.guardian_name} (Saldo:{' '}
                      {formatCents(f.current_balance_cents)})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Monto del Abono ($) *
              </label>
              <input
                required
                type="number"
                step="0.05"
                min="0.05"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="Ej. 10.00"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-base font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Método de Pago
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                <option value="EFECTIVO">Efectivo</option>
                <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                <option value="OTRO">Otro</option>
              </select>
            </div>

            <div className="rounded-xl bg-[#FBF7EB] border border-[#DFCFA3] px-3 py-2 text-xs text-[#6E5312]">
              Saldo actual de la cuenta:{' '}
              <strong>
                {paymentFamily.current_balance_cents < 0
                  ? `A favor ${formatCents(Math.abs(paymentFamily.current_balance_cents))}`
                  : formatCents(paymentFamily.current_balance_cents)}
              </strong>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Referencia / Comprobante (opcional)
              </label>
              <input
                type="text"
                value={payReference}
                onChange={(e) => setPayReference(e.target.value)}
                placeholder="Ej. TRANSF-1042"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Nota (opcional)
              </label>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPaymentFamily(null)}
                className="px-4 py-2.5 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submittingPayment}
                className="px-5 py-2.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold transition disabled:opacity-50"
              >
                {submittingPayment ? 'Guardando...' : 'Guardar Abono'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={confirmResetOpen}
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={async () => {
          try {
            await handleResetWeekDispatches();
          } finally {
            setConfirmResetOpen(false);
          }
        }}
        title="Reiniciar envíos de la semana"
        message={`¿Seguro que deseas reiniciar todos los estados de envío de WhatsApp (${weekStart} al ${weekEnd}) a "Pendiente"? Esta acción requiere PIN Admin.`}
        confirmLabel="Sí, reiniciar envíos"
        tone="danger"
        loading={resettingDispatches}
      />

      <WhatsAppBatchModal
        open={waModalOpen}
        onClose={() => {
          setWaModalOpen(false);
          void loadData();
        }}
        selectedStatements={selectedStatements}
        weekStart={weekStart}
        weekEnd={weekEnd}
        activeBatch={waBatch}
        onBatchUpdated={(batch) => {
          setWaBatch(batch);
          if (batch.status !== 'RUNNING') {
            void loadData();
          }
        }}
        onRequireAdmin={onRequireAdmin}
        onNotify={onNotify}
      />
    </div>
  );
}
