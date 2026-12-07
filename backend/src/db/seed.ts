import type Database from 'better-sqlite3';
import {
  createFamilyWithStudents,
  createOrder,
  recordPayment,
  upsertProduct,
} from './repository.js';
import type { ProductCategory } from './types.js';

const SEED_PRODUCTS: Array<{
  code: string;
  name: string;
  category: ProductCategory;
  price_cents: number;
  sort_order: number;
}> = [
  { code: '01', name: 'Pupusa Frijol con Queso', category: 'PUPUSAS_SNACKS', price_cents: 60, sort_order: 1 },
  { code: '02', name: 'Pupusa Revuelta', category: 'PUPUSAS_SNACKS', price_cents: 65, sort_order: 2 },
  { code: '03', name: 'Pupusa Queso', category: 'PUPUSAS_SNACKS', price_cents: 70, sort_order: 3 },
  { code: '04', name: 'Orden de 2 Pupusas + Curtido', category: 'COMBOS', price_cents: 130, sort_order: 4 },
  { code: '05', name: 'Desayuno Típico (Huevo, Frijol, Plátano)', category: 'DESAYUNOS', price_cents: 225, sort_order: 5 },
  { code: '06', name: 'Pan con Pollo', category: 'DESAYUNOS', price_cents: 175, sort_order: 6 },
  { code: '07', name: 'Sándwich Jamón y Queso', category: 'DESAYUNOS', price_cents: 150, sort_order: 7 },
  { code: '08', name: 'Almuerzo del Día (Pollo Guisado)', category: 'ALMUERZOS', price_cents: 300, sort_order: 8 },
  { code: '09', name: 'Almuerzo Pechuga a la Plancha', category: 'ALMUERZOS', price_cents: 325, sort_order: 9 },
  { code: '10', name: 'Combo #3 (Hamburguesa + Papas + Refresco)', category: 'COMBOS', price_cents: 250, sort_order: 10 },
  { code: '11', name: 'Porción de Arroz / Ensalada Extra', category: 'COMPLEMENTOS', price_cents: 50, sort_order: 11 },
  { code: '12', name: 'Porción de Papas Fritas', category: 'COMPLEMENTOS', price_cents: 100, sort_order: 12 },
  { code: '13', name: 'Agua Pura Botella 600ml', category: 'BEBIDAS', price_cents: 75, sort_order: 13 },
  { code: '14', name: 'Jugo Natural / Horchata', category: 'BEBIDAS', price_cents: 85, sort_order: 14 },
  { code: '15', name: 'Café / Chocolate Caliente', category: 'BEBIDAS', price_cents: 75, sort_order: 15 },
];

/**
 * Populates realistic sample data reflecting Franco's Cafetería y Catering workflows
 * (multi-child families, prepaid individual accounts, and orders).
 */
export function seedDatabase(db: Database.Database): {
  productsCount: number;
  familiesCount: number;
  studentsCount: number;
} {
  const existingProducts = (
    db.prepare('SELECT COUNT(*) AS count FROM products').get() as { count: number }
  ).count;

  if (existingProducts > 0) {
    const existingFamilies = (
      db.prepare('SELECT COUNT(*) AS count FROM families').get() as { count: number }
    ).count;
    const existingStudents = (
      db.prepare('SELECT COUNT(*) AS count FROM students').get() as { count: number }
    ).count;
    return {
      productsCount: existingProducts,
      familiesCount: existingFamilies,
      studentsCount: existingStudents,
    };
  }

  for (const product of SEED_PRODUCTS) {
    upsertProduct(db, product);
  }

  // 1. Multi-child family (e.g. 3 siblings across Parvularia, 1° Ciclo, and 4°+ Bachillerato)
  const esquivel = createFamilyWithStudents(db, {
    account_code: 'FAM-001',
    guardian_name: 'Familia Esquivel',
    dui: '04128945-2',
    whatsapp: '7890-1234',
    relationship: 'Madre',
    account_type: 'FAMILY',
    weekly_limit_cents: 3500,
    payment_method_pref: 'TRANSFERENCIA',
    initial_balance_cents: 450, // $4.50 saldo anterior
    contract_signed: true,
    students: [
      {
        full_name: 'Sophie Esquivel',
        grade: 'Parvularia 5',
        section: 'A',
        school_level: 'PARVULARIA',
      },
      {
        full_name: 'José Manuel Esquivel',
        grade: '3° Grado',
        section: 'B',
        school_level: 'PRIMER_CICLO',
      },
      {
        full_name: 'Sebastián Esquivel',
        grade: '8° Grado',
        section: 'A',
        school_level: 'CUARTO_A_BACHILLERATO',
      },
    ],
  });

  // 2. Family with regular weekly consumption
  const maye = createFamilyWithStudents(db, {
    account_code: 'FAM-002',
    guardian_name: 'Familia Maye',
    dui: '03214567-8',
    whatsapp: '7123-4567',
    relationship: 'Padre',
    account_type: 'FAMILY',
    weekly_limit_cents: 2500,
    payment_method_pref: 'EFECTIVO',
    initial_balance_cents: 0,
    contract_signed: true,
    students: [
      {
        full_name: 'Valeria Maye',
        grade: '2° Grado',
        section: 'A',
        school_level: 'PRIMER_CICLO',
      },
      {
        full_name: 'Mateo Maye',
        grade: '6° Grado',
        section: 'B',
        school_level: 'CUARTO_A_BACHILLERATO',
      },
    ],
  });

  // 3. Individual prepaid account (saldo a favor)
  const jesson = createFamilyWithStudents(db, {
    account_code: 'FAM-003',
    guardian_name: 'Jesson Bonilla',
    dui: '05671234-0',
    whatsapp: '7456-7890',
    relationship: 'Encargado',
    account_type: 'INDIVIDUAL',
    weekly_limit_cents: 2000,
    payment_method_pref: 'PREPAGO',
    initial_balance_cents: 0,
    contract_signed: true,
    students: [
      {
        full_name: 'Jesson Bonilla Jr.',
        grade: '1° Bachillerato',
        section: 'A',
        school_level: 'CUARTO_A_BACHILLERATO',
      },
    ],
  });

  // Prepago de $20.00 para Jesson Bonilla
  recordPayment(db, {
    family_id: jesson.family.id,
    amount_cents: 2000,
    method: 'TRANSFERENCIA',
    reference: 'TRANSF-9910',
    notes: 'Prepago semanal',
    paid_at: '2026-11-23 07:10:00',
  });

  // Órdenes de ejemplo
  createOrder(db, {
    student_id: esquivel.students[0].id,
    payment_status: 'C',
    order_type: 'RESERVA_PARVULARIA_1CICLO',
    fulfillment_status: 'DELIVERED',
    delivery_time: '09:15',
    consumed_at: '2026-11-23 07:20:00',
    items: [
      { code: '01', quantity: 2 },
      { code: '14', quantity: 1 },
    ],
  });

  createOrder(db, {
    student_id: esquivel.students[2].id,
    payment_status: 'C',
    order_type: 'RESERVA_4_BACHILLERATO',
    fulfillment_status: 'DELIVERED',
    consumed_at: '2026-11-23 12:05:00',
    items: [
      { code: '08', quantity: 1 },
      { code: '13', quantity: 1 },
    ],
  });

  createOrder(db, {
    student_id: maye.students[0].id,
    payment_status: 'P',
    order_type: 'RESERVA_PARVULARIA_1CICLO',
    fulfillment_status: 'PENDING',
    delivery_time: '09:30',
    consumed_at: '2026-11-24 07:25:00',
    items: [
      { code: '07', quantity: 1 },
      { code: '14', quantity: 1 },
    ],
  });

  createOrder(db, {
    student_id: jesson.students[0].id,
    payment_status: 'C',
    order_type: 'POS_DIRECTO',
    fulfillment_status: 'DELIVERED',
    consumed_at: '2026-11-24 09:45:00',
    items: [{ code: '10', quantity: 1 }],
  });

  const productsCount = (
    db.prepare('SELECT COUNT(*) AS count FROM products').get() as { count: number }
  ).count;
  const familiesCount = (
    db.prepare('SELECT COUNT(*) AS count FROM families').get() as { count: number }
  ).count;
  const studentsCount = (
    db.prepare('SELECT COUNT(*) AS count FROM students').get() as { count: number }
  ).count;

  return { productsCount, familiesCount, studentsCount };
}
