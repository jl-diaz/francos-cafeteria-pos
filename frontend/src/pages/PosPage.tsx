import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  AlertTriangle,
  Check,
  Clock,
  Delete,
  Hash,
  KeyRound,
  Keyboard,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserPlus,
  UserX,
  Wallet,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type {
  OrderPaymentMethod,
  OrderType,
  OrderWithDetails,
  PaymentStatusCode,
  Product,
  ProductCategory,
  ProductCategoryRow,
  StudentSearchResult,
} from '../types';
import {
  CATEGORY_LABELS,
  ORDER_TYPE_LABELS,
  SCHOOL_LEVEL_LABELS,
  dollarsToCents,
  formatCents,
  getCategoryLabel,
} from '../utils/format';
import { printThermalOrderTicket } from '../utils/print';
import { ConfirmModal } from '../components/ConfirmModal';
import { Modal } from '../components/Modal';
import { PosGridSkeleton } from '../components/Skeleton';
import { StudentPickerModal } from '../components/StudentPickerModal';

interface CartLine {
  product: Product;
  quantity: number;
  notes: string;
}

const POS_DRAFT_KEY = 'francos_pos_draft';

interface PosDraft {
  cart: CartLine[];
  selectedStudent: StudentSearchResult | null;
  orderType: OrderType;
  deliveryTime: string;
  orderNotes: string;
  contadoMethod: OrderPaymentMethod;
  cashInput: string;
}

function loadPosDraft(): Partial<PosDraft> {
  try {
    const raw = sessionStorage.getItem(POS_DRAFT_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<PosDraft>;
  } catch {
    return {};
  }
}

export function PosPage({
  settings,
  adminUnlocked,
  onRequireAdmin,
  onNotify,
}: {
  settings: Record<string, string>;
  adminUnlocked: boolean;
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [initialDraft] = useState<Partial<PosDraft>>(() => loadPosDraft());
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategoryRow[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<ProductCategory | 'ALL'>('ALL');
  const [searchOrCode, setSearchOrCode] = useState('');
  const [showKeypad, setShowKeypad] = useState(false);

  const [selectedStudent, setSelectedStudent] = useState<StudentSearchResult | null>(
    initialDraft.selectedStudent ?? null
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const [orderType, setOrderType] = useState<OrderType>(initialDraft.orderType ?? 'POS_DIRECTO');
  const [deliveryTime, setDeliveryTime] = useState(initialDraft.deliveryTime ?? '09:15');
  const [orderNotes, setOrderNotes] = useState(initialDraft.orderNotes ?? '');
  const [authorizeLimitOverride, setAuthorizeLimitOverride] = useState(false);

  const [cart, setCart] = useState<CartLine[]>(initialDraft.cart ?? []);
  const [contadoMethod, setContadoMethod] = useState<OrderPaymentMethod>(
    initialDraft.contadoMethod ?? 'EFECTIVO'
  );
  const [cashInput, setCashInput] = useState(initialDraft.cashInput ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [printingOrder, setPrintingOrder] = useState(false);
  const [completedOrder, setCompletedOrder] = useState<OrderWithDetails | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const gridRef = useRef<HTMLDivElement>(null);
  const ticketRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLoadingProducts(true);
    Promise.all([api.listProducts(), api.listCategories()])
      .then(([prods, cats]) => {
        setProducts(prods);
        setCategories(cats);
      })
      .catch((err) => onNotify('error', err.message))
      .finally(() => setLoadingProducts(false));
  }, [onNotify]);

  useEffect(() => {
    if (!gridRef.current || gridRef.current.children.length === 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(
      gridRef.current.children,
      { scale: 0.96, opacity: 0 },
      {
        scale: 1,
        opacity: 1,
        duration: 0.18,
        stagger: 0.012,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      }
    );
  }, [selectedCategory, products.length]);

  const filteredProducts = useMemo(() => {
    const q = searchOrCode.trim().toUpperCase();
    return products.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return p.code.toUpperCase().includes(q) || p.name.toUpperCase().includes(q);
    });
  }, [products, selectedCategory, searchOrCode]);

  const totalCents = useMemo(
    () => cart.reduce((acc, line) => acc + line.product.price_cents * line.quantity, 0),
    [cart]
  );

  const cashReceivedCents = useMemo(() => {
    if (!cashInput.trim()) return null;
    return dollarsToCents(cashInput);
  }, [cashInput]);

  const changeCents = useMemo(() => {
    if (cashReceivedCents === null) return null;
    return cashReceivedCents - totalCents;
  }, [cashReceivedCents, totalCents]);

  const allowedOrderTypes = useMemo<Set<OrderType>>(() => {
    if (!selectedStudent) {
      return new Set<OrderType>(['POS_DIRECTO']);
    }
    if (
      selectedStudent.school_level === 'PARVULARIA' ||
      selectedStudent.school_level === 'PRIMER_CICLO'
    ) {
      return new Set<OrderType>(['POS_DIRECTO', 'RESERVA_PARVULARIA_1CICLO']);
    }
    return new Set<OrderType>(['POS_DIRECTO', 'RESERVA_4_BACHILLERATO']);
  }, [selectedStudent]);

  function addProductToCart(product: Product) {
    setCart((prev) => {
      const existing = prev.find((line) => line.product.id === product.id);
      if (existing) {
        return prev.map((line) =>
          line.product.id === product.id ? { ...line, quantity: line.quantity + 1 } : line
        );
      }
      return [...prev, { product, quantity: 1, notes: '' }];
    });

    if (ticketRef.current) {
      gsap.fromTo(
        ticketRef.current,
        { scale: 0.99 },
        { scale: 1, duration: 0.16, ease: 'power1.out' }
      );
    }
  }

  function handleCodeSubmit(codeText: string = searchOrCode) {
    const clean = codeText.trim().toUpperCase();
    if (!clean) return;

    const exact = products.find((p) => p.code.toUpperCase() === clean);
    if (exact) {
      addProductToCart(exact);
      setSearchOrCode('');
      return;
    }

    if (filteredProducts.length === 1) {
      addProductToCart(filteredProducts[0]);
      setSearchOrCode('');
      return;
    }

    onNotify('error', `No se encontró producto con código "${clean}".`);
  }

  function updateQuantity(productId: number, delta: number) {
    setCart((prev) =>
      prev
        .map((line) =>
          line.product.id === productId
            ? { ...line, quantity: line.quantity + delta }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
  }

  function updateLineNote(productId: number, notes: string) {
    setCart((prev) =>
      prev.map((line) => (line.product.id === productId ? { ...line, notes } : line))
    );
  }

  function handleSelectStudent(student: StudentSearchResult) {
    setSelectedStudent(student);
    setAuthorizeLimitOverride(false);
    if (student.school_level === 'PARVULARIA' || student.school_level === 'PRIMER_CICLO') {
      setOrderType('RESERVA_PARVULARIA_1CICLO');
    } else {
      setOrderType('POS_DIRECTO');
    }
  }

  useEffect(() => {
    try {
      const draft: PosDraft = {
        cart,
        selectedStudent,
        orderType,
        deliveryTime,
        orderNotes,
        contadoMethod,
        cashInput,
      };
      if (cart.length === 0 && !selectedStudent && !orderNotes && !cashInput) {
        sessionStorage.removeItem(POS_DRAFT_KEY);
      } else {
        sessionStorage.setItem(POS_DRAFT_KEY, JSON.stringify(draft));
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [cart, selectedStudent, orderType, deliveryTime, orderNotes, contadoMethod, cashInput]);

  function clearSale() {
    setCart([]);
    setCashInput('');
    setContadoMethod('EFECTIVO');
    setOrderNotes('');
    setSelectedStudent(null);
    setOrderType('POS_DIRECTO');
    setAuthorizeLimitOverride(false);
    try {
      sessionStorage.removeItem(POS_DRAFT_KEY);
    } catch {
      // Ignore
    }
  }

  async function handleManualOpenDrawer() {
    try {
      const res = await api.openCashDrawer();
      onNotify(res.triggered ? 'success' : 'error', res.message);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
        return;
      }
      onNotify('error', err instanceof Error ? err.message : 'No se pudo abrir el cajón.');
    }
  }

  async function handlePrintCompletedOrder(order: OrderWithDetails) {
    setPrintingOrder(true);
    try {
      const res = await api.printOrderReceipt(order.id);
      setCompletedOrder((prev) =>
        prev
          ? {
              ...res.order,
              drawer: prev.drawer,
              printer: res,
            }
          : res.order
      );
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
      setPrintingOrder(false);
    }
  }

  async function submitOrder(paymentStatus: PaymentStatusCode) {
    if (cart.length === 0) {
      onNotify('error', 'Agrega al menos un producto al ticket.');
      return;
    }
    if (paymentStatus === 'C' && !selectedStudent) {
      onNotify('error', 'Selecciona primero un alumno para cargar al crédito (C).');
      setPickerOpen(true);
      return;
    }
    if (
      paymentStatus === '/' &&
      contadoMethod === 'EFECTIVO' &&
      cashReceivedCents !== null &&
      cashReceivedCents < totalCents
    ) {
      onNotify('error', 'El efectivo recibido es menor que el total a cobrar.');
      return;
    }

    setSubmitting(true);
    try {
      const order = await api.createOrder({
        student_id: selectedStudent?.id ?? null,
        family_id: selectedStudent?.family_id ?? null,
        payment_status: paymentStatus,
        payment_method: paymentStatus === '/' ? contadoMethod : undefined,
        order_type: orderType,
        delivery_time:
          orderType === 'RESERVA_PARVULARIA_1CICLO' ? deliveryTime : null,
        cash_received_cents:
          paymentStatus === '/' && contadoMethod === 'EFECTIVO' ? cashReceivedCents : null,
        notes: orderNotes,
        allow_limit_override: adminUnlocked && authorizeLimitOverride,
        items: cart.map((line) => ({
          product_id: line.product.id,
          quantity: line.quantity,
          notes: line.notes,
        })),
      });

      setCompletedOrder(order);
      if (order.printer?.fallbackBrowser) {
        printThermalOrderTicket(
          order,
          settings.printer_width_mm,
          settings.business_name,
          settings.school_name,
          settings.city
        );
      }
      onNotify(
        'success',
        `Orden #${order.order_number} registrada (${formatCents(order.total_cents)}).`
      );
      clearSale();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al guardar la orden.');
    } finally {
      setSubmitting(false);
    }
  }

  const exceedsWeeklyLimit = Boolean(
    selectedStudent &&
      selectedStudent.weekly_limit_cents > 0 &&
      selectedStudent.current_balance_cents + totalCents > selectedStudent.weekly_limit_cents
  );

  const isSuspended = selectedStudent?.family_status === 'SUSPENDED';

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 lg:gap-4 h-full">
      {/* LEFT COLUMN: Student selector + Code keypad + Product grid */}
      <div className="md:col-span-7 xl:col-span-8 min-w-0 flex flex-col gap-3">
        {/* Student / Account & Order Type Banner */}
        <div className="rounded-3xl bg-white border border-stone-200 p-3.5 shadow-sm flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {selectedStudent ? (
              <div className="flex-1 min-w-[230px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#EEF6EA] border border-[#C9DFBF] text-[#35522B] text-xs font-bold">
                    {selectedStudent.account_code}
                  </span>
                  {selectedStudent.student_code && (
                    <span className="px-2 py-0.5 rounded-lg bg-[#1E3317] text-white text-xs font-bold">
                      {selectedStudent.student_code}
                    </span>
                  )}
                  <h2 className="font-bold text-stone-900 text-base">
                    {selectedStudent.full_name}
                  </h2>
                  <span className="text-xs text-stone-500">
                    {selectedStudent.grade} {selectedStudent.section} •{' '}
                    {SCHOOL_LEVEL_LABELS[selectedStudent.school_level]}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="text-stone-600">
                    Cuenta: <strong>{selectedStudent.guardian_name}</strong>
                  </span>
                  {selectedStudent.current_balance_cents < 0 ? (
                    <span className="font-bold text-emerald-700">
                      Saldo a favor: {formatCents(Math.abs(selectedStudent.current_balance_cents))}
                    </span>
                  ) : (
                    <span className="font-semibold text-stone-800">
                      Saldo actual: {formatCents(selectedStudent.current_balance_cents)}
                    </span>
                  )}
                  {selectedStudent.weekly_limit_cents > 0 && (
                    <span className="text-stone-500">
                      Límite semanal: {formatCents(selectedStudent.weekly_limit_cents)}
                    </span>
                  )}
                  {selectedStudent.allergies_notes && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Alergia: {selectedStudent.allergies_notes}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-stone-100 flex items-center justify-center text-stone-600">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-bold text-stone-900 text-sm sm:text-base">
                    Público General (Venta de Contado)
                  </p>
                  <p className="text-xs text-stone-500">
                    Para cargar a crédito o registrar pedido escolar, selecciona un alumno
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleManualOpenDrawer}
                className="min-h-[44px] px-3.5 rounded-2xl border border-[#DFCFA3] bg-[#FBF7EB] hover:bg-[#F5ECD2] text-[#6E5312] text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition"
                title="Abrir cajón monedero SAT 119X vía SAT 22T UE (requiere PIN Admin)"
              >
                <KeyRound className="w-4 h-4 text-[#9A761D]" />
                Abrir Cajón
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="min-h-[44px] px-4 rounded-2xl bg-[#5B9A40] hover:bg-[#477C31] text-white font-semibold text-sm flex items-center gap-2 active:scale-95 transition shadow-sm"
              >
                <UserPlus className="w-4 h-4" />
                {selectedStudent ? 'Cambiar Alumno' : 'Buscar Alumno'}
              </button>
              {selectedStudent && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStudent(null);
                    setOrderType('POS_DIRECTO');
                    setAuthorizeLimitOverride(false);
                  }}
                  className="min-h-[44px] px-3 rounded-2xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold flex items-center gap-1.5"
                  title="Volver a Contado Público General"
                >
                  <UserX className="w-4 h-4" />
                  Quitar
                </button>
              )}
            </div>
          </div>

          {(isSuspended || exceedsWeeklyLimit) && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 font-medium">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  {isSuspended
                    ? 'Esta cuenta familiar está SUSPENDIDA por mora. Solo se permiten ventas de contado (/).'
                    : `Supera el límite semanal (${formatCents(selectedStudent!.weekly_limit_cents)}). Saldo proyectado: ${formatCents(selectedStudent!.current_balance_cents + totalCents)}.`}
                </span>
              </div>

              {!isSuspended && exceedsWeeklyLimit && (
                adminUnlocked ? (
                  <label className="flex items-center gap-1.5 font-bold text-rose-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={authorizeLimitOverride}
                      onChange={(e) => setAuthorizeLimitOverride(e.target.checked)}
                      className="w-4 h-4 accent-rose-600"
                    />
                    Autorizar exceso (Admin)
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={onRequireAdmin}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                  >
                    Autorizar con PIN
                  </button>
                )
              )}
            </div>
          )}

          {/* Order type & Delivery time */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100">
            {(['POS_DIRECTO', 'RESERVA_PARVULARIA_1CICLO', 'RESERVA_4_BACHILLERATO'] as OrderType[]).map(
              (type) => {
                const isDisabled = !allowedOrderTypes.has(type);
                return (
                  <button
                    key={type}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => setOrderType(type)}
                    title={
                      isDisabled
                        ? selectedStudent
                          ? 'No corresponde al nivel escolar del alumno seleccionado'
                          : 'Selecciona primero un alumno para registrar una reserva'
                        : ORDER_TYPE_LABELS[type]
                    }
                    className={`px-3 py-2 rounded-xl text-xs font-semibold transition disabled:opacity-35 disabled:cursor-not-allowed ${
                      orderType === type
                        ? 'bg-[#1E3317] text-white'
                        : 'bg-stone-100 text-stone-700 hover:bg-[#EEF6EA] hover:text-[#1E3317] disabled:hover:bg-stone-100 disabled:hover:text-stone-700'
                    }`}
                  >
                    {ORDER_TYPE_LABELS[type]}
                  </button>
                );
              }
            )}

            {orderType === 'RESERVA_PARVULARIA_1CICLO' && (
              <div className="flex items-center gap-2 ml-auto bg-[#FBF7EB] border border-[#DFCFA3] px-3 py-1.5 rounded-xl">
                <Clock className="w-4 h-4 text-[#9A761D]" />
                <span className="text-xs font-semibold text-[#6E5312]">Entrega:</span>
                {['09:15', '09:30', '11:45'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDeliveryTime(preset)}
                    className={`px-2 py-0.5 rounded-lg text-xs font-semibold ${
                      deliveryTime === preset
                        ? 'bg-[#9A761D] text-white'
                        : 'bg-white text-[#6E5312] border border-[#DFCFA3]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
                <input
                  type="time"
                  value={deliveryTime}
                  onChange={(e) => setDeliveryTime(e.target.value)}
                  className="text-xs font-semibold bg-white border border-[#DFCFA3] rounded-lg px-2 py-1"
                />
              </div>
            )}
          </div>
        </div>

        {/* Code input + Keypad toggle + Categories */}
        <div className="rounded-3xl bg-white border border-stone-200 p-3.5 shadow-sm flex flex-col gap-2.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCodeSubmit();
              }}
              className="flex-1 min-w-[200px] flex gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchOrCode}
                  onChange={(e) => setSearchOrCode(e.target.value)}
                  placeholder="Código (ej. 01) o nombre..."
                  className="w-full min-h-[44px] pl-10 pr-3 rounded-2xl border border-stone-300 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
                />
              </div>
              <button
                type="submit"
                className="min-h-[46px] px-4 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-semibold active:scale-95 transition flex items-center gap-1.5"
              >
                <Hash className="w-4 h-4" />
                Agregar
              </button>
            </form>

            <button
              type="button"
              onClick={() => setShowKeypad((v) => !v)}
              className={`min-h-[46px] px-4 rounded-2xl border text-sm font-semibold flex items-center gap-2 transition ${
                showKeypad
                  ? 'bg-[#EEF6EA] border-[#5B9A40] text-[#1E3317]'
                  : 'bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Keyboard className="w-4 h-4" />
              Teclado Táctil
            </button>
          </div>

          {showKeypad && (
            <div className="rounded-2xl bg-stone-100/90 border border-stone-200 p-3 grid grid-cols-4 sm:grid-cols-6 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => setSearchOrCode((prev) => `${prev}${digit}`)}
                  className="min-h-[48px] rounded-xl bg-white border border-stone-200 font-bold text-lg text-stone-900 hover:bg-[#EEF6EA] active:scale-95 transition shadow-xs"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSearchOrCode((prev) => prev.slice(0, -1))}
                className="min-h-[48px] rounded-xl bg-stone-200 hover:bg-stone-300 font-semibold text-sm text-stone-800 flex items-center justify-center gap-1 active:scale-95"
              >
                <Delete className="w-4 h-4" /> Borrar
              </button>
              <button
                type="button"
                onClick={() => handleCodeSubmit()}
                className="min-h-[48px] rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white font-bold text-sm flex items-center justify-center gap-1 active:scale-95"
              >
                <Check className="w-4 h-4" /> Enter
              </button>
            </div>
          )}

          {/* Category filter pills */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition ${
                selectedCategory === 'ALL'
                  ? 'bg-[#5B9A40] text-white shadow-xs'
                  : 'bg-stone-100 text-stone-700 hover:bg-[#EEF6EA] hover:text-[#1E3317]'
              }`}
            >
              Todos
            </button>
            {(categories.length > 0
              ? categories.map((c) => ({ slug: c.slug, name: c.name }))
              : Object.entries(CATEGORY_LABELS).map(([slug, name]) => ({ slug, name }))
            ).map((cat) => (
              <button
                key={cat.slug}
                type="button"
                onClick={() => setSelectedCategory(cat.slug)}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition ${
                  selectedCategory === cat.slug
                    ? 'bg-[#5B9A40] text-white shadow-xs'
                    : 'bg-stone-100 text-stone-700 hover:bg-[#EEF6EA] hover:text-[#1E3317]'
                }`}
              >
                {getCategoryLabel(cat.slug, categories)}
              </button>
            ))}
          </div>

          {/* Touch Product Grid */}
          {loadingProducts ? (
            <PosGridSkeleton />
          ) : filteredProducts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 p-8 text-center space-y-2">
              <p className="text-sm font-medium text-stone-600">
                No hay productos que coincidan con la búsqueda o categoría.
              </p>
              {(searchOrCode || selectedCategory !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchOrCode('');
                    setSelectedCategory('ALL');
                  }}
                  className="min-h-[38px] px-4 rounded-xl bg-white border border-stone-200 text-xs font-semibold text-stone-700 hover:bg-stone-100"
                >
                  Mostrar todos los productos
                </button>
              )}
            </div>
          ) : (
            <div
              ref={gridRef}
              className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2 max-h-[46vh] md:max-h-[calc(100vh-330px)] overflow-y-auto pr-1"
            >
              {filteredProducts.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addProductToCart(product)}
                  className="text-left rounded-2xl border border-[#DCE5D8] bg-[#FAFBF9] hover:bg-[#EEF6EA] hover:border-[#5B9A40] active:scale-[0.97] transition p-3.5 flex flex-col justify-between min-h-[104px]"
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="px-2 py-0.5 rounded-lg bg-[#1E3317] text-white text-xs font-bold tracking-wide">
                      {product.code}
                    </span>
                    <span className="text-sm font-bold text-[#9A761D]">
                      {formatCents(product.price_cents)}
                    </span>
                  </div>
                  <p className="mt-2 font-semibold text-stone-900 text-sm leading-snug line-clamp-2">
                    {product.name}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT COLUMN: Current Ticket & Checkout Actions */}
      <div
        ref={ticketRef}
        className="md:col-span-5 xl:col-span-4 min-w-0 rounded-3xl bg-white border border-stone-200 shadow-sm p-3.5 sm:p-4 flex flex-col justify-between gap-3 md:max-h-[calc(100vh-32px)]"
      >
        <div className="flex flex-col gap-3 flex-1 min-h-0">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h2 className="font-bold text-stone-900 text-lg">Orden Actual</h2>
              <p className="text-xs text-stone-500">
                {cart.reduce((s, l) => s + l.quantity, 0)} productos
              </p>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Vaciar
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-10 text-stone-400">
              <ShoppingBag className="w-10 h-10 mb-2 opacity-40" />
              <p className="text-sm font-medium text-stone-500">La orden está vacía</p>
              <p className="text-xs mt-1">Toca un producto o digita su código</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-2 pr-1 max-h-[34vh] md:max-h-[calc(100vh-390px)]">
              {cart.map((line) => (
                <div
                  key={line.product.id}
                  className="rounded-2xl border border-stone-200 bg-stone-50/70 p-3 flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-bold text-stone-500 mr-1.5">
                        [{line.product.code}]
                      </span>
                      <span className="font-semibold text-sm text-stone-900">
                        {line.product.name}
                      </span>
                      <p className="text-xs text-stone-500">
                        {formatCents(line.product.price_cents)} c/u
                      </p>
                    </div>
                    <span className="font-bold text-stone-900 text-sm whitespace-nowrap">
                      {formatCents(line.product.price_cents * line.quantity)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={line.notes}
                      onChange={(e) => updateLineNote(line.product.id, e.target.value)}
                      placeholder="Nota (ej. sin cebolla)"
                      className="flex-1 min-w-0 text-xs px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white focus:outline-none focus:ring-1 focus:ring-[#5B9A40]"
                    />
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQuantity(line.product.id, -1)}
                        className="w-9 h-9 rounded-xl bg-white border border-stone-200 flex items-center justify-center text-stone-700 hover:bg-stone-100 active:scale-90"
                        aria-label="Restar"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-7 text-center font-bold text-sm text-stone-900">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(line.product.id, 1)}
                        className="w-9 h-9 rounded-xl bg-[#5B9A40] text-white flex items-center justify-center hover:bg-[#477C31] active:scale-90"
                        aria-label="Sumar"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Totals, Cash calculator, and 3 Action Buttons */}
        <div className="border-t border-stone-200 pt-3 flex flex-col gap-3">
          <input
            type="text"
            value={orderNotes}
            onChange={(e) => setOrderNotes(e.target.value)}
            placeholder="Nota general del pedido (opcional)..."
            className="w-full text-xs px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
          />

          {/* Cash received / Contado payment method helper */}
          <div className="rounded-2xl bg-stone-50 border border-stone-200 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-stone-600" />
                <button
                  type="button"
                  onClick={() => setContadoMethod('EFECTIVO')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    contadoMethod === 'EFECTIVO'
                      ? 'bg-[#477C31] text-white'
                      : 'bg-white border border-stone-200 text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  Efectivo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContadoMethod('TRANSFERENCIA');
                    setCashInput('');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    contadoMethod === 'TRANSFERENCIA'
                      ? 'bg-[#1E3317] text-white'
                      : 'bg-white border border-stone-200 text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  Transferencia
                </button>
              </div>
              {contadoMethod === 'EFECTIVO' && changeCents !== null && (
                <span
                  className={`text-xs font-bold ${
                    changeCents < 0 ? 'text-rose-600' : 'text-[#477C31]'
                  }`}
                >
                  {changeCents < 0
                    ? `Falta ${formatCents(Math.abs(changeCents))}`
                    : `Cambio: ${formatCents(changeCents)}`}
                </span>
              )}
            </div>
            {contadoMethod === 'EFECTIVO' ? (
              <div className="flex gap-1.5 flex-wrap">
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={cashInput}
                  onChange={(e) => setCashInput(e.target.value)}
                  placeholder="Ej. 5.00"
                  className="w-24 min-h-[40px] px-2.5 py-1.5 rounded-xl border border-stone-300 bg-white text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
                />
                {totalCents > 0 && (
                  <button
                    type="button"
                    onClick={() => setCashInput((totalCents / 100).toFixed(2))}
                    className="min-h-[40px] px-3 rounded-xl bg-[#EEF6EA] border border-[#C9DFBF] text-xs font-bold text-[#1E3317] hover:bg-[#DFECD8] active:scale-95 transition"
                  >
                    Exacto
                  </button>
                )}
                {[1, 5, 10, 20].map((bill) => (
                  <button
                    key={bill}
                    type="button"
                    onClick={() => setCashInput(bill.toFixed(2))}
                    className="min-h-[40px] px-3 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-700 hover:bg-[#EEF6EA] active:scale-95 transition"
                  >
                    ${bill}
                  </button>
                ))}
                {cashInput && (
                  <button
                    type="button"
                    onClick={() => setCashInput('')}
                    className="min-h-[40px] px-2.5 rounded-xl text-xs text-stone-500 hover:bg-stone-200"
                  >
                    Limpiar
                  </button>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-stone-500">
                Cobro de contado por transferencia (el cajón monedero no se abrirá).
              </p>
            )}
          </div>

          <div className="flex items-baseline justify-between px-1">
            <span className="text-sm font-semibold text-stone-600">TOTAL</span>
            <span className="text-3xl font-bold text-stone-900">{formatCents(totalCents)}</span>
          </div>

          {/* 3 Status Payment Buttons: / (Contado), P (Pendiente), C (Crédito) */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={submitting || cart.length === 0}
              onClick={() => submitOrder('/')}
              className="min-h-[58px] rounded-2xl bg-[#477C31] hover:bg-[#3A6827] disabled:opacity-45 text-white font-bold text-sm flex flex-col items-center justify-center active:scale-95 transition shadow-sm"
            >
              <span className="text-base leading-none">/</span>
              <span className="text-[11px] font-semibold mt-1">
                {contadoMethod === 'TRANSFERENCIA' ? 'Transf.' : 'Contado'}
              </span>
            </button>

            <button
              type="button"
              disabled={submitting || cart.length === 0}
              onClick={() => submitOrder('P')}
              className="min-h-[58px] rounded-2xl bg-[#B48924] hover:bg-[#9A761D] disabled:opacity-45 text-white font-bold text-sm flex flex-col items-center justify-center active:scale-95 transition shadow-sm"
            >
              <span className="text-base leading-none">P</span>
              <span className="text-[11px] font-semibold mt-1">Pendiente</span>
            </button>

            <button
              type="button"
              disabled={
                submitting ||
                cart.length === 0 ||
                Boolean(isSuspended) ||
                (exceedsWeeklyLimit && !(adminUnlocked && authorizeLimitOverride))
              }
              onClick={() => submitOrder('C')}
              className="min-h-[58px] rounded-2xl bg-[#1E3317] hover:bg-[#2B4721] disabled:opacity-45 text-white font-bold text-sm flex flex-col items-center justify-center active:scale-95 transition shadow-sm"
            >
              <span className="text-base leading-none">C</span>
              <span className="text-[11px] font-semibold mt-1">Crédito</span>
            </button>
          </div>
        </div>
      </div>

      <StudentPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={handleSelectStudent}
      />

      <ConfirmModal
        open={confirmClearOpen}
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          setCart([]);
          setConfirmClearOpen(false);
        }}
        title="Vaciar orden actual"
        message="¿Seguro que deseas quitar todos los productos de esta orden?"
        confirmLabel="Sí, vaciar"
        tone="danger"
      />

      {/* Completed Order Confirmation Modal with Minimal Receipt Print & Cash Drawer Status */}
      <Modal
        open={Boolean(completedOrder)}
        onClose={() => setCompletedOrder(null)}
        title={completedOrder ? `Ticket #${completedOrder.order_number}` : ''}
        subtitle={
          completedOrder?.student_name
            ? `${completedOrder.student_name} (${completedOrder.account_code || ''})`
            : settings.business_name || "Franco's Cafetería y Catering"
        }
        maxWidthClass="max-w-md"
      >
        {completedOrder && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-stone-50 border border-stone-200 p-4 space-y-2 text-sm">
              <div className="flex justify-between text-xs text-stone-500">
                <span>{settings.school_name || 'Colegio García Flamenco'}</span>
                <span>{completedOrder.consumed_at.slice(0, 16)}</span>
              </div>

              {completedOrder.student_name && (
                <div className="rounded-xl bg-white border border-stone-200 px-3 py-2 text-xs space-y-0.5">
                  <div className="font-bold text-stone-900">
                    {completedOrder.student_code ? `[${completedOrder.student_code}] ` : ''}
                    {completedOrder.student_name}
                  </div>
                  <div className="text-stone-600 flex flex-wrap gap-x-3 gap-y-0.5">
                    {completedOrder.student_school_level === 'PERSONAL' ? (
                      <span>Docente / Personal</span>
                    ) : (
                      completedOrder.student_grade && (
                        <span>
                          <strong>Grado:</strong> {completedOrder.student_grade}
                          {completedOrder.student_section
                            ? ` • Sección ${completedOrder.student_section}`
                            : ''}
                        </span>
                      )
                    )}
                    {completedOrder.delivery_time && (
                      <span className="text-[#846214] font-semibold">
                        Hora de entrega: {completedOrder.delivery_time}
                        {completedOrder.is_late_order === 1 ? ' (Después de corte)' : ''}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="border-t border-stone-200 pt-2 space-y-1.5">
                {completedOrder.items.map((item) => (
                  <div key={item.id} className="space-y-0.5">
                    <div className="flex justify-between text-xs">
                      <span>
                        <strong>{item.quantity}x</strong> {item.product_name_snapshot}
                        {item.quantity > 1 && (
                          <span className="text-stone-400 ml-1">
                            ({formatCents(item.unit_price_cents)} c/u)
                          </span>
                        )}
                      </span>
                      <span className="font-semibold">{formatCents(item.subtotal_cents)}</span>
                    </div>
                    {item.notes && (
                      <p className="text-[11px] font-medium text-[#846214] pl-3">
                        Nota: {item.notes}
                      </p>
                    )}
                  </div>
                ))}
                {completedOrder.notes && (
                  <p className="text-[11px] text-[#6E5312] bg-[#FBF7EB] border border-[#DFCFA3] rounded-lg px-2.5 py-1">
                    <strong>Nota del pedido:</strong> {completedOrder.notes}
                  </p>
                )}
              </div>

              <div className="border-t border-stone-200 pt-2 flex justify-between text-base font-bold">
                <span>Total</span>
                <span>{formatCents(completedOrder.total_cents)}</span>
              </div>

              <div className="border-t border-stone-200 pt-2 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-stone-500">Forma de pago:</span>
                  <span className="font-bold text-stone-900">
                    {completedOrder.payment_status === '/'
                      ? completedOrder.payment_method === 'TRANSFERENCIA'
                        ? 'Contado (Transferencia)'
                        : 'Contado (Efectivo)'
                      : completedOrder.payment_status === 'P'
                        ? 'Pendiente (P)'
                        : 'Crédito escolar (C)'}
                  </span>
                </div>
                {completedOrder.cash_received_cents !== null && (
                  <div className="flex justify-between text-stone-600">
                    <span>Efectivo recibido:</span>
                    <span>{formatCents(completedOrder.cash_received_cents)}</span>
                  </div>
                )}
                {completedOrder.change_cents !== null && (
                  <div className="flex justify-between text-[#477C31] font-bold">
                    <span>Cambio a devolver:</span>
                    <span>{formatCents(completedOrder.change_cents)}</span>
                  </div>
                )}
              </div>
            </div>

            {completedOrder.drawer && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                  completedOrder.drawer.triggered
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-stone-50 border-stone-200 text-stone-600'
                }`}
              >
                Cajón SAT 119X: {completedOrder.drawer.message}
              </div>
            )}

            {completedOrder.printer && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                  completedOrder.printer.printed
                    ? 'bg-[#EEF6EA] border-[#C9DFBF] text-[#1E3317]'
                    : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#6E5312]'
                }`}
              >
                Impresora SAT 22T UE: {completedOrder.printer.message}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={printingOrder}
                onClick={() => handlePrintCompletedOrder(completedOrder)}
                className="min-h-[48px] rounded-2xl bg-[#FBF7EB] hover:bg-[#F5ECD2] border border-[#DFCFA3] text-[#6E5312] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Printer className="w-4 h-4 text-[#9A761D]" />
                {completedOrder.printed_receipt ? 'Reimprimir Ticket' : 'Imprimir Ticket'}
              </button>
              <button
                type="button"
                onClick={() => setCompletedOrder(null)}
                className="min-h-[48px] rounded-2xl bg-[#5B9A40] hover:bg-[#477C31] text-white font-semibold text-sm"
              >
                Listo — Nueva Venta
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
