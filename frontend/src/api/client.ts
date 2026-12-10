import type {
  AccountType,
  AuditLogEntry,
  DailyReport,
  DrawerTriggerResult,
  FamiliesImportPreview,
  FamilyBalanceRow,
  FamilyDetailsResponse,
  FamilyImportGroup,
  FamilyStatus,
  FulfillmentStatus,
  OrderType,
  OrderPaymentMethod,
  OrderWithDetails,
  Payment,
  PaymentMethod,
  PaymentMethodPref,
  PaymentStatusCode,
  PrinterResult,
  Product,
  ProductCategory,
  ProductCategoryRow,
  ProductImportRow,
  ProductsImportPreview,
  SchoolLevel,
  Student,
  StudentSearchResult,
  TunnelStatus,
  WeeklyStatement,
  WhatsAppBatchStatus,
  WhatsAppStatus,
} from '../types';

const TOKEN_STORAGE_KEY = 'francos_admin_token';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getStoredAdminToken(): string | null {
  return sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredAdminToken(token: string | null): void {
  if (token) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) || {}),
  };
  if (token) {
    headers['x-admin-token'] = token;
  }

  const res = await fetch(path, {
    ...init,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Error HTTP ${res.status}`;
    const code =
      typeof data === 'object' && data !== null && 'code' in data
        ? String((data as { code: unknown }).code)
        : undefined;
    if (code === 'ADMIN_PIN_REQUIRED') {
      setStoredAdminToken(null);
    }
    throw new ApiError(message, res.status, code);
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{
      ok: boolean;
      service: string;
      counts: { families: number; students: number; products: number; orders: number };
    }>('/api/health'),

  authStatus: () =>
    request<{ unlocked: boolean; isDefaultPin: boolean }>('/api/auth/status'),

  unlockAdmin: async (pin: string) => {
    const res = await request<{ token: string; expiresAt: number; isDefaultPin: boolean }>(
      '/api/auth/unlock',
      {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }
    );
    setStoredAdminToken(res.token);
    return res;
  },

  lockAdmin: async () => {
    try {
      await request<{ ok: boolean }>('/api/auth/lock', { method: 'POST' });
    } finally {
      setStoredAdminToken(null);
    }
  },

  changeAdminPin: (currentPin: string, newPin: string) =>
    request<{ ok: boolean; isDefaultPin: boolean }>('/api/auth/pin', {
      method: 'PUT',
      body: JSON.stringify({ currentPin, newPin }),
    }),

  openCashDrawer: () =>
    request<DrawerTriggerResult>('/api/hardware/open-drawer', {
      method: 'POST',
    }),

  printTestReceipt: () =>
    request<PrinterResult>('/api/hardware/print-test', {
      method: 'POST',
    }),

  printOrderReceipt: (orderId: number) =>
    request<PrinterResult & { order: OrderWithDetails }>(`/api/hardware/print-order/${orderId}`, {
      method: 'POST',
    }),

  getSettings: () => request<Record<string, string>>('/api/settings'),

  updateSettings: (entries: Record<string, string>) =>
    request<Record<string, string>>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(entries),
    }),

  listCategories: () => request<ProductCategoryRow[]>('/api/categories'),

  createCategory: (name: string) =>
    request<ProductCategoryRow>('/api/categories', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  deleteCategory: (id: number) =>
    request<{ ok: boolean }>(`/api/categories/${id}`, {
      method: 'DELETE',
    }),

  listProducts: (params?: { q?: string; category?: ProductCategory | 'ALL'; includeInactive?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params?.includeInactive) qs.set('includeInactive', 'true');
    const query = qs.toString();
    return request<Product[]>(`/api/products${query ? `?${query}` : ''}`);
  },

  upsertProduct: (payload: {
    code: string;
    name: string;
    category: ProductCategory;
    price_cents: number;
    is_quick_button?: boolean;
    sort_order?: number;
    active?: boolean;
  }) =>
    request<Product>('/api/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProduct: (
    id: number,
    payload: {
      code?: string;
      name?: string;
      category?: ProductCategory;
      price_cents?: number;
      is_quick_button?: boolean;
      sort_order?: number;
      active?: boolean;
    }
  ) =>
    request<Product>(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  searchStudents: (q: string = '') =>
    request<StudentSearchResult[]>(`/api/students/search?q=${encodeURIComponent(q)}`),

  listFamilies: (q?: string) =>
    request<FamilyBalanceRow[]>(`/api/families${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  listOverdueFamilies: (weeks: number = 2) =>
    request<FamilyBalanceRow[]>(`/api/families/overdue?weeks=${weeks}`),

  getFamilyDetails: (id: number) => request<FamilyDetailsResponse>(`/api/families/${id}`),

  createFamily: (payload: {
    guardian_name: string;
    dui?: string | null;
    whatsapp_country_code?: string;
    whatsapp: string;
    secondary_phone?: string;
    email?: string;
    address?: string;
    relationship?: string;
    account_type?: AccountType;
    weekly_limit_cents?: number;
    payment_method_pref?: PaymentMethodPref;
    payment_day?: string;
    credit_start_date?: string;
    initial_balance_cents?: number;
    contract_signed?: boolean;
    notes?: string;
    students: Array<{
      student_code?: string | null;
      full_name: string;
      grade: string;
      section?: string;
      school_level: SchoolLevel;
      allergies_notes?: string;
    }>;
  }) =>
    request<{ family: FamilyBalanceRow; students: Student[] }>('/api/families', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFamily: (
    id: number,
    payload: {
      guardian_name?: string;
      dui?: string | null;
      whatsapp_country_code?: string;
      whatsapp?: string;
      secondary_phone?: string;
      email?: string;
      address?: string;
      relationship?: string;
      account_type?: AccountType;
      weekly_limit_cents?: number;
      payment_method_pref?: PaymentMethodPref;
      payment_day?: string;
      credit_start_date?: string;
      initial_balance_cents?: number;
      contract_signed?: boolean;
      status?: FamilyStatus;
      notes?: string;
    }
  ) =>
    request<FamilyBalanceRow>(`/api/families/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteFamily: (id: number) =>
    request<{ ok: boolean; deleted: { id: number; account_code: string; guardian_name: string } }>(
      `/api/families/${id}`,
      { method: 'DELETE' }
    ),

  addStudentToFamily: (
    familyId: number,
    payload: {
      student_code?: string | null;
      full_name: string;
      grade: string;
      section?: string;
      school_level: SchoolLevel;
      allergies_notes?: string;
    }
  ) =>
    request<Student>(`/api/families/${familyId}/students`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStudent: (
    studentId: number,
    payload: {
      student_code?: string | null;
      full_name?: string;
      grade?: string;
      section?: string;
      school_level?: SchoolLevel;
      allergies_notes?: string;
      active?: boolean;
    }
  ) =>
    request<Student>(`/api/students/${studentId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listOrders: (params?: {
    date?: string;
    payment_status?: PaymentStatusCode | '';
    fulfillment_status?: FulfillmentStatus | '';
    order_type?: OrderType | '';
  }) => {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.payment_status) qs.set('payment_status', params.payment_status);
    if (params?.fulfillment_status) qs.set('fulfillment_status', params.fulfillment_status);
    if (params?.order_type) qs.set('order_type', params.order_type);
    const query = qs.toString();
    return request<OrderWithDetails[]>(`/api/orders${query ? `?${query}` : ''}`);
  },

  createOrder: (payload: {
    family_id?: number | null;
    student_id?: number | null;
    payment_status: PaymentStatusCode;
    payment_method?: OrderPaymentMethod;
    order_type?: OrderType;
    fulfillment_status?: FulfillmentStatus;
    delivery_time?: string | null;
    cash_received_cents?: number | null;
    notes?: string;
    allow_suspended?: boolean;
    allow_limit_override?: boolean;
    items: Array<{ product_id: number; quantity: number; notes?: string }>;
  }) =>
    request<OrderWithDetails>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateOrderPaymentStatus: (
    id: number,
    payment_status: PaymentStatusCode,
    cash_received_cents?: number,
    payment_method?: OrderPaymentMethod
  ) =>
    request<OrderWithDetails>(`/api/orders/${id}/payment-status`, {
      method: 'PATCH',
      body: JSON.stringify({ payment_status, cash_received_cents, payment_method }),
    }),

  updateOrderFulfillment: (id: number, fulfillment_status: FulfillmentStatus) =>
    request<OrderWithDetails>(`/api/orders/${id}/fulfillment`, {
      method: 'PATCH',
      body: JSON.stringify({ fulfillment_status }),
    }),

  recordPayment: (payload: {
    family_id: number;
    amount_cents: number;
    method?: PaymentMethod;
    reference?: string;
    notes?: string;
  }) =>
    request<{ payment: Payment; family: FamilyBalanceRow; drawer?: DrawerTriggerResult | null }>(
      '/api/payments',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getWeeklyStatements: (weekStart: string, weekEnd: string) =>
    request<WeeklyStatement[]>(
      `/api/statements/weekly?weekStart=${encodeURIComponent(weekStart)}&weekEnd=${encodeURIComponent(weekEnd)}`
    ),

  setWeeklyDispatch: (payload: {
    family_id: number;
    week_start: string;
    week_end: string;
    sent: boolean;
    notes?: string;
  }) =>
    request<{ id: number; sent: number; sent_at: string | null }>(
      '/api/statements/weekly/dispatch',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  resetWeeklyDispatches: (week_start: string, week_end: string) =>
    request<{ ok: boolean; resetCount: number }>('/api/statements/weekly/reset', {
      method: 'POST',
      body: JSON.stringify({ week_start, week_end }),
    }),

  previewProductsImport: (fileName: string, contentBase64: string) =>
    request<ProductsImportPreview>('/api/import/products/preview', {
      method: 'POST',
      body: JSON.stringify({ fileName, contentBase64 }),
    }),

  confirmProductsImport: (rows: ProductImportRow[]) =>
    request<{ created: number; updated: number }>('/api/import/products/confirm', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),

  previewFamiliesImport: (fileName: string, contentBase64: string) =>
    request<FamiliesImportPreview>('/api/import/families/preview', {
      method: 'POST',
      body: JSON.stringify({ fileName, contentBase64 }),
    }),

  confirmFamiliesImport: (families: FamilyImportGroup[]) =>
    request<{ familiesCreated: number; familiesUpdated: number; studentsAdded: number }>(
      '/api/import/families/confirm',
      {
        method: 'POST',
        body: JSON.stringify({ families }),
      }
    ),

  getDailyReport: (date: string) =>
    request<DailyReport>(`/api/reports/daily?date=${encodeURIComponent(date)}`),

  listAuditLogs: (
    options: number | { scope?: 'day' | 'week' | 'all'; date?: string; limit?: number } = 50
  ) => {
    if (typeof options === 'number') {
      return request<AuditLogEntry[]>(`/api/audit-logs?limit=${options}`);
    }
    const qs = new URLSearchParams();
    if (options.scope) qs.set('scope', options.scope);
    if (options.date) qs.set('date', options.date);
    if (options.limit) qs.set('limit', String(options.limit));
    return request<AuditLogEntry[]>(`/api/audit-logs?${qs.toString()}`);
  },

  createBackup: () =>
    request<{ ok: boolean; file: string }>('/api/backup', {
      method: 'POST',
    }),

  getTunnelStatus: () => request<TunnelStatus>('/api/tunnel/status'),

  startTunnel: () =>
    request<TunnelStatus>('/api/tunnel/start', {
      method: 'POST',
    }),

  stopTunnel: () =>
    request<TunnelStatus>('/api/tunnel/stop', {
      method: 'POST',
    }),

  getWhatsAppStatus: () => request<WhatsAppStatus>('/api/whatsapp/status'),

  connectWhatsApp: () =>
    request<WhatsAppStatus>('/api/whatsapp/connect', {
      method: 'POST',
    }),

  disconnectWhatsApp: (logout: boolean = true) =>
    request<WhatsAppStatus>('/api/whatsapp/disconnect', {
      method: 'POST',
      body: JSON.stringify({ logout }),
    }),

  getWhatsAppBatchStatus: () => request<WhatsAppBatchStatus>('/api/whatsapp/batch/status'),

  startWhatsAppBatch: (payload: {
    week_start: string;
    week_end: string;
    family_ids: number[];
    send_text: boolean;
    send_pdf: boolean;
  }) =>
    request<WhatsAppBatchStatus>('/api/whatsapp/batch/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cancelWhatsAppBatch: () =>
    request<WhatsAppBatchStatus>('/api/whatsapp/batch/cancel', {
      method: 'POST',
    }),

  shutdownSystem: () =>
    request<{ ok: boolean }>('/api/system/shutdown', {
      method: 'POST',
    }),

  getBlankContractPdfUrl: (inline: boolean = false) =>
    `/api/families/blank-contract.pdf${inline ? '?inline=1' : ''}`,

  getFamilyContractPdfUrl: (familyId: number, inline: boolean = false) =>
    `/api/families/${familyId}/contract.pdf${inline ? '?inline=1' : ''}`,

  getWeeklyStatementPdfUrl: (familyId: number, weekStart: string, weekEnd: string) =>
    `/api/statements/weekly/${familyId}.pdf?weekStart=${encodeURIComponent(weekStart)}&weekEnd=${encodeURIComponent(weekEnd)}`,
};
