export type AccountType = 'FAMILY' | 'INDIVIDUAL';
export type PaymentMethodPref = 'EFECTIVO' | 'TRANSFERENCIA' | 'PREPAGO';
export type FamilyStatus = 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';

export type SchoolLevel =
  | 'PARVULARIA'
  | 'PRIMER_CICLO'
  | 'CUARTO_A_BACHILLERATO'
  | 'PERSONAL';

export type ProductCategory = string;

export interface ProductCategoryRow {
  id: number;
  slug: string;
  name: string;
  sort_order: number;
  product_count?: number;
  created_at: string;
}

export interface TunnelStatus {
  running: boolean;
  url: string | null;
  qrDataUrl: string | null;
  startedAt: string | null;
  cloudflaredAvailable: boolean;
  cloudflaredPath: string | null;
  localUrls: Array<{ label: string; url: string; qrDataUrl: string }>;
  lastError: string | null;
}

export type PaymentStatusCode = '/' | 'P' | 'C';
export type OrderPaymentMethod = 'EFECTIVO' | 'TRANSFERENCIA';

export type OrderType =
  | 'POS_DIRECTO'
  | 'RESERVA_PARVULARIA_1CICLO'
  | 'RESERVA_4_BACHILLERATO';

export type FulfillmentStatus =
  | 'PENDING'
  | 'PREPARING'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentMethod = 'EFECTIVO' | 'TRANSFERENCIA' | 'OTRO';

export interface DrawerTriggerResult {
  triggered: boolean;
  mode: 'DISABLED' | 'PRINTER_SHARE' | 'NETWORK_TCP' | 'SERIAL_PORT';
  target: string;
  message: string;
}

export interface PrinterResult {
  printed: boolean;
  fallbackBrowser: boolean;
  mode: 'DISABLED' | 'PRINTER_SHARE' | 'NETWORK_TCP' | 'SERIAL_PORT';
  target: string;
  message: string;
}

export interface FamilyBalanceRow {
  id: number;
  account_code: string;
  guardian_name: string;
  dui: string | null;
  whatsapp_country_code: string;
  whatsapp: string;
  secondary_phone: string;
  email: string;
  address: string;
  relationship: string;
  account_type: AccountType;
  weekly_limit_cents: number;
  payment_method_pref: PaymentMethodPref;
  payment_day: string;
  credit_start_date: string;
  initial_balance_cents: number;
  contract_signed: number;
  status: FamilyStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  student_count: number;
  credit_consumed_cents: number;
  total_payments_cents: number;
  current_balance_cents: number;
  last_credit_at: string | null;
  last_payment_at: string | null;
}

export interface Student {
  id: number;
  family_id: number;
  student_code?: string | null;
  full_name: string;
  grade: string;
  section: string;
  school_level: SchoolLevel;
  allergies_notes: string;
  active: number;
  created_at: string;
}

export interface StudentSearchResult extends Student {
  account_code: string;
  guardian_name: string;
  whatsapp_country_code: string;
  whatsapp: string;
  account_type: AccountType;
  family_status: FamilyStatus;
  weekly_limit_cents: number;
  current_balance_cents: number;
}

export interface Product {
  id: number;
  code: string;
  name: string;
  category: ProductCategory;
  price_cents: number;
  is_quick_button: number;
  sort_order: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number;
  product_code_snapshot: string;
  product_name_snapshot: string;
  quantity: number;
  unit_price_cents: number;
  subtotal_cents: number;
  notes: string;
}

export interface OrderWithDetails {
  id: number;
  order_number: string;
  family_id: number | null;
  student_id: number | null;
  payment_status: PaymentStatusCode;
  payment_method: OrderPaymentMethod;
  order_type: OrderType;
  fulfillment_status: FulfillmentStatus;
  delivery_time: string | null;
  is_late_order: number;
  cash_received_cents: number | null;
  change_cents: number | null;
  total_cents: number;
  notes: string;
  printed_receipt: number;
  printed_kitchen_ticket: number;
  consumed_at: string;
  created_at: string;
  student_code?: string | null;
  student_name: string | null;
  student_grade: string | null;
  student_section: string | null;
  student_school_level: SchoolLevel | null;
  guardian_name: string | null;
  account_code: string | null;
  items: OrderItem[];
  drawer?: DrawerTriggerResult | null;
  printer?: PrinterResult | null;
}

export interface Payment {
  id: number;
  family_id: number;
  amount_cents: number;
  method: PaymentMethod;
  reference: string;
  notes: string;
  paid_at: string;
  created_at: string;
}

export interface FamilyDetailsResponse {
  family: FamilyBalanceRow;
  students: Student[];
  payments: Payment[];
  orders: OrderWithDetails[];
}

export interface WeeklyStatementOrder {
  order_id: number;
  order_number: string;
  consumed_at: string;
  total_cents: number;
  items: OrderItem[];
}

export interface WeeklyStatementStudentGroup {
  student_id: number;
  student_name: string;
  grade: string;
  section: string;
  subtotal_cents: number;
  orders: WeeklyStatementOrder[];
}

export interface WeeklyStatementDayGroup {
  date: string;
  total_cents: number;
  students: WeeklyStatementStudentGroup[];
}

export interface WeeklyStatement {
  family: FamilyBalanceRow;
  week_start: string;
  week_end: string;
  previous_balance_cents: number;
  week_consumption_cents: number;
  subtotal_with_previous_cents: number;
  week_payments_cents: number;
  total_due_cents: number;
  available_credit_cents: number;
  dispatched: boolean;
  dispatched_at: string | null;
  whatsapp_text: string;
  students_breakdown: WeeklyStatementStudentGroup[];
  daily_breakdown: WeeklyStatementDayGroup[];
  payments: Payment[];
}

export interface DailyReport {
  date: string;
  cash_sales_cents: number;
  credit_sales_cents: number;
  pending_sales_cents: number;
  total_sales_cents: number;
  payments_collected_cents: number;
  orders_count: number;
  cancelled_count: number;
  top_products: Array<{
    product_code: string;
    product_name: string;
    quantity_sold: number;
    revenue_cents: number;
  }>;
}

export interface AuditLogEntry {
  id: number;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: string;
  created_at: string;
}

export interface ImportRowIssue {
  rowNumber: number;
  message: string;
}

export interface ProductImportRow {
  rowNumber: number;
  code: string;
  name: string;
  category: ProductCategory;
  price_cents: number;
  is_quick_button: boolean;
  active: boolean;
  action: 'CREATE' | 'UPDATE';
}

export interface ProductsImportPreview {
  fileName: string;
  totalRows: number;
  validCount: number;
  errorCount: number;
  errors: ImportRowIssue[];
  rows: ProductImportRow[];
}

export interface FamilyStudentImportItem {
  rowNumber: number;
  full_name: string;
  grade: string;
  section: string;
  school_level: SchoolLevel;
  allergies_notes: string;
}

export interface FamilyImportGroup {
  account_code: string;
  guardian_name: string;
  dui: string | null;
  whatsapp_country_code: string;
  whatsapp: string;
  relationship: string;
  account_type: AccountType;
  weekly_limit_cents: number;
  payment_method_pref: PaymentMethodPref;
  initial_balance_cents: number;
  contract_signed: boolean;
  action: 'CREATE' | 'UPDATE';
  existingFamilyId?: number;
  students: FamilyStudentImportItem[];
}

export interface FamiliesImportPreview {
  fileName: string;
  totalRows: number;
  familiesCount: number;
  studentsCount: number;
  errorCount: number;
  errors: ImportRowIssue[];
  families: FamilyImportGroup[];
}

export type WhatsAppConnState = 'DISCONNECTED' | 'CONNECTING' | 'QR_READY' | 'CONNECTED';

export interface WhatsAppStatus {
  state: WhatsAppConnState;
  connected: boolean;
  phone: string | null;
  name: string | null;
  qrDataUrl: string | null;
  lastError: string | null;
  hasSavedSession: boolean;
}

export type WhatsAppBatchItemStatus = 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export interface WhatsAppBatchItem {
  familyId: number;
  accountCode: string;
  guardianName: string;
  phoneDisplay: string;
  status: WhatsAppBatchItemStatus;
  attempts: number;
  error: string | null;
  sentAt: string | null;
}

export interface WhatsAppBatchStatus {
  batchId: string | null;
  status: 'IDLE' | 'RUNNING' | 'COMPLETED' | 'CANCELLED';
  weekStart: string | null;
  weekEnd: string | null;
  sendText: boolean;
  sendPdf: boolean;
  total: number;
  processedCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  currentFamilyId: number | null;
  currentFamilyName: string | null;
  estimatedRemainingSec: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  items: WhatsAppBatchItem[];
}
