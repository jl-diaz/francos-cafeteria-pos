import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  Printer,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type { FulfillmentStatus, OrderPaymentMethod, OrderType, OrderWithDetails } from '../types';
import {
  FULFILLMENT_LABELS,
  ORDER_TYPE_LABELS,
  dollarsToCents,
  formatCents,
  getTodayLocalISO,
} from '../utils/format';
import { printThermalOrderTicket } from '../utils/print';
import { ConfirmModal } from '../components/ConfirmModal';
import { Modal } from '../components/Modal';
import { CardsGridSkeleton, LoadMoreBar, PAGE_SIZE } from '../components/Skeleton';

type OrderTab = 'ALL' | 'PARVULARIA' | 'BACHILLERATO' | 'PENDING_PAYMENT';
type FulfillmentFilter = 'ALL' | FulfillmentStatus;

export function OrdersPage({
  settings,
  onRequireAdmin,
  onNotify,
}: {
  settings: Record<string, string>;
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [orders, setOrders] = useState<OrderWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<OrderTab>('ALL');
  const [fulfillmentFilter, setFulfillmentFilter] = useState<FulfillmentFilter>('ALL');
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [todayOnly, setTodayOnly] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState<OrderWithDetails | null>(null);
  const [settlingOrder, setSettlingOrder] = useState<OrderWithDetails | null>(null);
  const [settleMethod, setSettleMethod] = useState<OrderPaymentMethod>('EFECTIVO');
  const [settleCashInput, setSettleCashInput] = useState('');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const params: {
        date?: string;
        order_type?: OrderType;
        payment_status?: 'P';
        fulfillment_status?: FulfillmentStatus;
      } = {};
      if (todayOnly) {
        params.date = dateFilter || getTodayLocalISO();
      } else if (dateFilter) {
        params.date = dateFilter;
      }
      if (tab === 'PARVULARIA') params.order_type = 'RESERVA_PARVULARIA_1CICLO';
      if (tab === 'BACHILLERATO') params.order_type = 'RESERVA_4_BACHILLERATO';
      if (tab === 'PENDING_PAYMENT') params.payment_status = 'P';
      if (fulfillmentFilter !== 'ALL') params.fulfillment_status = fulfillmentFilter;

      const data = await api.listOrders(params);
      setOrders(data);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'No se pudieron cargar las órdenes.');
    } finally {
      setLoading(false);
    }
  }, [tab, fulfillmentFilter, dateFilter, todayOnly, onNotify]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  async function handleFulfillment(orderId: number, status: FulfillmentStatus) {
    setBusyOrderId(orderId);
    try {
      const updated = await api.updateOrderFulfillment(orderId, status);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      onNotify('success', `Orden #${updated.order_number} marcada como ${FULFILLMENT_LABELS[status]}.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
        return;
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al actualizar estado.');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleSettlePayment(
    order: OrderWithDetails,
    status: '/' | 'C',
    method: OrderPaymentMethod = 'EFECTIVO',
    cashCents?: number
  ) {
    setBusyOrderId(order.id);
    try {
      const updated = await api.updateOrderPaymentStatus(
        order.id,
        status,
        status === '/' && method === 'EFECTIVO' ? (cashCents ?? order.total_cents) : undefined,
        status === '/' ? method : undefined
      );
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updated : o)));
      const drawerNote = updated.drawer?.triggered ? ' • Cajón abierto.' : '';
      onNotify(
        'success',
        `Orden #${order.order_number} actualizada a ${
          status === '/'
            ? method === 'TRANSFERENCIA'
              ? 'Contado (/ Transferencia)'
              : 'Contado (/ Efectivo)'
            : 'Crédito (C)'
        }.${drawerNote}`
      );
      setSettlingOrder(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
        return;
      }
      onNotify('error', err instanceof Error ? err.message : 'No se pudo liquidar la orden.');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handlePrintOrder(order: OrderWithDetails) {
    setBusyOrderId(order.id);
    try {
      const res = await api.printOrderReceipt(order.id);
      setOrders((prev) => prev.map((o) => (o.id === order.id ? res.order : o)));
      if (res.fallbackBrowser) {
        printThermalOrderTicket(
          res.order,
          settings.printer_width_mm,
          settings.business_name,
          settings.school_name,
          settings.city
        );
      }
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'No se pudo imprimir el ticket.');
    } finally {
      setBusyOrderId(null);
    }
  }

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.order_number.toLowerCase().includes(q) ||
        (o.student_code && o.student_code.toLowerCase().includes(q)) ||
        (o.student_name && o.student_name.toLowerCase().includes(q)) ||
        (o.guardian_name && o.guardian_name.toLowerCase().includes(q)) ||
        (o.account_code && o.account_code.toLowerCase().includes(q)) ||
        (o.notes && o.notes.toLowerCase().includes(q)) ||
        o.items.some(
          (it) =>
            it.product_name_snapshot.toLowerCase().includes(q) ||
            (it.notes && it.notes.toLowerCase().includes(q))
        )
    );
  }, [orders, search]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [tab, fulfillmentFilter, search, dateFilter, todayOnly]);

  const visibleOrders = useMemo(
    () => filteredOrders.slice(0, visibleCount),
    [filteredOrders, visibleCount]
  );

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">Órdenes y Reservas</h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Control separado por nivel escolar, corte {settings.parvularia_cutoff_time || '07:30'} a.m. y cobro de pendientes (P)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setTodayOnly((v) => !v);
              setDateFilter('');
            }}
            className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold border transition ${
              todayOnly
                ? 'bg-[#5B9A40] text-white border-[#5B9A40]'
                : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
            }`}
          >
            {todayOnly ? 'Solo Hoy' : 'Todas las Fechas'}
          </button>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => {
              setTodayOnly(false);
              setDateFilter(e.target.value);
            }}
            className="min-h-[42px] px-3 rounded-xl border border-stone-200 text-xs font-medium bg-white"
          />
          <button
            type="button"
            onClick={loadOrders}
            className="min-h-[42px] px-3.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Actualizar
          </button>
        </div>
      </div>

      {/* Tabs + Quick Search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(
            [
              ['ALL', 'Todas'],
              ['PARVULARIA', 'Primera Infancia / 1° Ciclo'],
              ['BACHILLERATO', '4° a Bachillerato'],
              ['PENDING_PAYMENT', 'Pendientes de Cobro (P)'],
            ] as Array<[OrderTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[44px] px-4 rounded-2xl text-xs sm:text-sm font-semibold whitespace-nowrap transition ${
                tab === id
                  ? 'bg-[#1E3317] text-white shadow-xs'
                  : 'bg-white border border-stone-200 text-stone-700 hover:bg-[#EEF6EA] hover:text-[#1E3317]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar orden o alumno..."
            className="w-full min-h-[44px] pl-10 pr-3 rounded-2xl bg-white border border-stone-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
          />
        </div>
      </div>

      {/* Fulfillment Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-stone-500 mr-1">Estado de preparación:</span>
        {(
          [
            ['ALL', 'Todos los estados'],
            ['PENDING', 'Pendientes'],
            ['PREPARING', 'En preparación'],
            ['DELIVERED', 'Completadas'],
            ['CANCELLED', 'Canceladas'],
          ] as Array<[FulfillmentFilter, string]>
        ).map(([statusKey, label]) => (
          <button
            key={statusKey}
            type="button"
            onClick={() => setFulfillmentFilter(statusKey)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border transition ${
              fulfillmentFilter === statusKey
                ? 'bg-[#5B9A40] text-white border-[#5B9A40] shadow-xs'
                : 'bg-white border-stone-200 text-stone-700 hover:bg-[#EEF6EA] hover:text-[#1E3317]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {orders.length >= 100 && (
        <div className="rounded-2xl bg-[#FBF7EB] border border-[#DFCFA3] px-4 py-2 text-xs font-medium text-[#6E5312]">
          Mostrando las últimas 100 órdenes; usa la búsqueda o el filtro de fecha para acotar resultados.
        </div>
      )}

      {/* Orders Grid */}
      {loading ? (
        <CardsGridSkeleton count={6} />
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-3xl bg-white border border-stone-200 p-10 text-center text-sm text-stone-500">
          No hay órdenes en esta vista.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleOrders.map((order) => {
            const paymentBadge =
              order.payment_status === '/'
                ? 'bg-[#EEF6EA] text-[#477C31]'
                : order.payment_status === 'P'
                  ? 'bg-[#FBF7EB] text-[#846214]'
                  : 'bg-blue-100 text-blue-800';

            const fulfillmentBadge =
              order.fulfillment_status === 'DELIVERED'
                ? 'bg-[#EEF6EA] text-[#477C31] border-[#C9DFBF]'
                : order.fulfillment_status === 'PREPARING'
                  ? 'bg-[#FBF7EB] text-[#846214] border-[#DFCFA3]'
                  : order.fulfillment_status === 'CANCELLED'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-stone-100 text-stone-700 border-stone-200';

            return (
              <div
                key={order.id}
                className="rounded-3xl bg-white border border-stone-200 p-4 shadow-sm flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold text-stone-500">
                        #{order.order_number}
                      </span>
                      <h3 className="font-bold text-stone-900 text-base leading-tight">
                        {order.student_code && (
                          <span className="mr-1.5 px-1.5 py-0.5 rounded-md bg-[#1E3317] text-white text-[11px] font-bold align-middle">
                            {order.student_code}
                          </span>
                        )}
                        {order.student_name || 'Público General'}
                      </h3>
                      <p className="text-xs text-stone-500">
                        {order.student_grade
                          ? `${order.student_grade} ${order.student_section || ''} • ${order.guardian_name}`
                          : ORDER_TYPE_LABELS[order.order_type]}
                      </p>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className={`px-2.5 py-0.5 rounded-lg text-xs font-bold whitespace-nowrap ${paymentBadge}`}>
                        {order.payment_status === '/'
                          ? order.payment_method === 'TRANSFERENCIA'
                            ? '/ Contado (Transf.)'
                            : '/ Contado'
                          : order.payment_status === 'P'
                            ? 'P Pendiente'
                            : 'C Crédito'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border whitespace-nowrap ${fulfillmentBadge}`}>
                        {FULFILLMENT_LABELS[order.fulfillment_status]}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                    <span className="inline-flex items-center gap-1 bg-stone-100 px-2 py-1 rounded-lg">
                      <Clock className="w-3.5 h-3.5 text-stone-500" />
                      {order.consumed_at.slice(0, 16)}
                    </span>
                    {order.delivery_time && (
                      <span className="inline-flex items-center gap-1 bg-[#FBF7EB] border border-[#DFCFA3] text-[#6E5312] px-2 py-1 rounded-lg font-semibold">
                        Entrega: {order.delivery_time}
                      </span>
                    )}
                    {order.is_late_order === 1 && (
                      <span className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 text-rose-700 px-2 py-1 rounded-lg font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5" /> Después de corte
                      </span>
                    )}
                  </div>

                  <div className="rounded-2xl bg-stone-50 border border-stone-100 p-3 space-y-1.5">
                    {order.items.map((item) => (
                      <div key={item.id} className="space-y-0.5">
                        <div className="flex justify-between text-xs text-stone-800">
                          <span>
                            <strong>{item.quantity}x</strong> [{item.product_code_snapshot}]{' '}
                            {item.product_name_snapshot}
                          </span>
                          <span className="font-semibold">{formatCents(item.subtotal_cents)}</span>
                        </div>
                        {item.notes && (
                          <p className="text-[11px] font-semibold text-[#846214] bg-[#FBF7EB] border border-[#DFCFA3] rounded-lg px-2 py-0.5 inline-block">
                            Nota: {item.notes}
                          </p>
                        )}
                      </div>
                    ))}
                    {order.notes && (
                      <div className="rounded-xl bg-[#FBF7EB] border border-[#DFCFA3] px-2.5 py-1.5 text-xs text-[#6E5312]">
                        <strong>Nota del pedido:</strong> {order.notes}
                      </div>
                    )}
                    <div className="border-t border-stone-200 pt-1.5 mt-1.5 flex justify-between text-sm font-bold text-stone-900">
                      <span>Total</span>
                      <span>{formatCents(order.total_cents)}</span>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="space-y-2 pt-1">
                  {order.payment_status === 'P' && order.fulfillment_status !== 'CANCELLED' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => {
                          setSettlingOrder(order);
                          setSettleMethod('EFECTIVO');
                          setSettleCashInput((order.total_cents / 100).toFixed(2));
                        }}
                        className="min-h-[40px] rounded-xl bg-[#477C31] hover:bg-[#3A6827] text-white text-xs font-semibold transition disabled:opacity-50"
                      >
                        Cobrar Contado (/)
                      </button>
                      {order.family_id && (
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => handleSettlePayment(order, 'C')}
                          className="min-h-[40px] rounded-xl bg-[#1E3317] hover:bg-[#2B4721] text-white text-xs font-semibold transition disabled:opacity-50"
                        >
                          Pasar a Crédito (C)
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {order.fulfillment_status === 'PENDING' && (
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleFulfillment(order.id, 'PREPARING')}
                        className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#FBF7EB] hover:bg-[#F5ECD2] text-[#6E5312] border border-[#DFCFA3] text-xs font-semibold flex items-center justify-center gap-1 transition disabled:opacity-50"
                      >
                        <ChefHat className="w-3.5 h-3.5" /> Preparar
                      </button>
                    )}
                    {(order.fulfillment_status === 'PENDING' ||
                      order.fulfillment_status === 'PREPARING') && (
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleFulfillment(order.id, 'DELIVERED')}
                        className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#EEF6EA] hover:bg-[#DFECD8] border border-[#C9DFBF] text-[#1E3317] text-xs font-semibold flex items-center justify-center gap-1 transition disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#5B9A40]" /> Entregado
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyOrderId === order.id}
                      onClick={() => handlePrintOrder(order)}
                      className="min-h-[40px] px-3 rounded-xl bg-[#EEF6EA] hover:bg-[#DFECD8] border border-[#C9DFBF] text-[#1E3317] text-xs font-semibold flex items-center justify-center gap-1 transition disabled:opacity-50"
                      title="Imprimir ticket minimalista en SAT 22T UE"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#5B9A40]" />
                      {order.printed_receipt ? 'Reimprimir' : 'Imprimir'}
                    </button>
                    {order.fulfillment_status !== 'CANCELLED' && (
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => setConfirmCancelOrder(order)}
                        className="min-h-[40px] px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-50"
                        title="Cancelar orden (requiere PIN Admin)"
                      >
                        <XCircle className="w-4 h-4" /> Cancelar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          <LoadMoreBar
            shownCount={visibleOrders.length}
            totalCount={filteredOrders.length}
            itemLabel="órdenes"
            onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
          />
        </>
      )}

      <ConfirmModal
        open={Boolean(confirmCancelOrder)}
        onCancel={() => setConfirmCancelOrder(null)}
        onConfirm={async () => {
          if (!confirmCancelOrder) return;
          const target = confirmCancelOrder;
          try {
            await handleFulfillment(target.id, 'CANCELLED');
          } finally {
            setConfirmCancelOrder(null);
          }
        }}
        title="Cancelar orden"
        message={
          confirmCancelOrder
            ? `¿Seguro que deseas cancelar la orden #${confirmCancelOrder.order_number} por ${formatCents(confirmCancelOrder.total_cents)}? Esta acción requiere PIN Admin y revierte crédito si corresponde.`
            : ''
        }
        confirmLabel="Sí, cancelar orden"
        tone="danger"
        loading={Boolean(confirmCancelOrder && busyOrderId === confirmCancelOrder.id)}
      />

      <Modal
        open={Boolean(settlingOrder)}
        onClose={() => {
          if (!busyOrderId) setSettlingOrder(null);
        }}
        title={settlingOrder ? `Cobrar Orden #${settlingOrder.order_number}` : ''}
        subtitle={
          settlingOrder
            ? `Total a cobrar: ${formatCents(settlingOrder.total_cents)}`
            : undefined
        }
        maxWidthClass="max-w-sm"
      >
        {settlingOrder && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSettleMethod('EFECTIVO')}
                className={`min-h-[44px] rounded-xl text-xs font-bold border transition ${
                  settleMethod === 'EFECTIVO'
                    ? 'bg-[#477C31] border-[#477C31] text-white'
                    : 'bg-stone-50 border-stone-200 text-stone-700'
                }`}
              >
                Efectivo
              </button>
              <button
                type="button"
                onClick={() => setSettleMethod('TRANSFERENCIA')}
                className={`min-h-[44px] rounded-xl text-xs font-bold border transition ${
                  settleMethod === 'TRANSFERENCIA'
                    ? 'bg-[#1E3317] border-[#1E3317] text-white'
                    : 'bg-stone-50 border-stone-200 text-stone-700'
                }`}
              >
                Transferencia
              </button>
            </div>

            {settleMethod === 'EFECTIVO' ? (
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-stone-700">
                  Efectivo recibido ($)
                </label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={settleCashInput}
                  onChange={(e) => setSettleCashInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-300 text-base font-bold"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[1, 5, 10, 20].map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setSettleCashInput(bill.toFixed(2))}
                      className="min-h-[40px] px-3 rounded-xl bg-stone-100 hover:bg-[#EEF6EA] text-xs font-bold text-stone-800"
                    >
                      ${bill}
                    </button>
                  ))}
                </div>
                {(() => {
                  const received = dollarsToCents(settleCashInput);
                  const diff = received - settlingOrder.total_cents;
                  return (
                    <p className={`text-xs font-bold ${diff < 0 ? 'text-rose-600' : 'text-[#477C31]'}`}>
                      {diff < 0
                        ? `Falta ${formatCents(Math.abs(diff))}`
                        : `Cambio a devolver: ${formatCents(diff)}`}
                    </p>
                  );
                })()}
              </div>
            ) : (
              <p className="text-xs text-stone-600 rounded-xl bg-stone-50 border border-stone-200 p-3">
                Se registrará el cobro completo por <strong>{formatCents(settlingOrder.total_cents)}</strong> vía transferencia bancaria (el cajón no se abrirá).
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyOrderId === settlingOrder.id}
                onClick={() => setSettlingOrder(null)}
                className="min-h-[42px] px-4 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  busyOrderId === settlingOrder.id ||
                  (settleMethod === 'EFECTIVO' &&
                    dollarsToCents(settleCashInput) < settlingOrder.total_cents)
                }
                onClick={() =>
                  handleSettlePayment(
                    settlingOrder,
                    '/',
                    settleMethod,
                    settleMethod === 'EFECTIVO' ? dollarsToCents(settleCashInput) : undefined
                  )
                }
                className="min-h-[42px] px-5 rounded-xl bg-[#477C31] hover:bg-[#3A6827] disabled:opacity-45 text-white text-sm font-semibold"
              >
                {busyOrderId === settlingOrder.id ? 'Cobrando...' : 'Confirmar Cobro'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
