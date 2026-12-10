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

export interface Family {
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
}

export interface FamilyBalanceRow extends Family {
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
  student_code: string | null;
  full_name: string;
  grade: string;
  section: string;
  school_level: SchoolLevel;
  allergies_notes: string;
  active: number;
  created_at: string;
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

export interface Order {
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

export interface WeeklyStatementDispatch {
  id: number;
  family_id: number;
  week_start: string;
  week_end: string;
  sent: number;
  sent_at: string | null;
  total_due_cents_snapshot: number;
  notes: string;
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
  students_breakdown: WeeklyStatementStudentGroup[];
  daily_breakdown: WeeklyStatementDayGroup[];
  payments: Payment[];
}
