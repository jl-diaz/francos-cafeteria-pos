import type Database from 'better-sqlite3';
import {
  createFamilyWithStudents,
  createOrder,
  recordPayment,
  upsertProduct,
} from './repository.js';

export const REAL_CATALOG_CATEGORIES: ReadonlyArray<{
  slug: string;
  name: string;
  sort_order: number;
}> = [
  { slug: 'COMBOS', name: 'Combos', sort_order: 1 },
  { slug: 'DESAYUNO', name: 'Desayuno', sort_order: 2 },
  { slug: 'PUPUSAS', name: 'Pupusas', sort_order: 3 },
  { slug: 'SANDWICH_PANES', name: 'Sándwich y Panes', sort_order: 4 },
  { slug: 'ALMUERZO', name: 'Almuerzo', sort_order: 5 },
  { slug: 'COMIDA_RAPIDA', name: 'Comida rápida', sort_order: 6 },
  { slug: 'BEBIDAS_FRIAS', name: 'Bebidas frías', sort_order: 7 },
  { slug: 'LICUADOS_CAFE', name: 'Licuados / Frozen / Café', sort_order: 8 },
  { slug: 'ANTOJITOS_PAN', name: 'Antojitos y Pan dulce', sort_order: 9 },
  { slug: 'SNACKS_GALLETAS', name: 'Galletas y Snacks', sort_order: 10 },
  { slug: 'DULCES', name: 'Dulces', sort_order: 11 },
  { slug: 'HELADOS', name: 'Helados y Postres', sort_order: 12 },
  { slug: 'OTROS', name: 'Otros', sort_order: 13 },
];

export interface CatalogProductEntry {
  code: string;
  name: string;
  category: string;
  price_cents: number;
  sort_order: number;
}

export const REAL_CATALOG_PRODUCTS: ReadonlyArray<CatalogProductEntry> = [
  // --- Almuerzo (17) ---
  { code: '001', name: 'Tomatada y salsas', category: 'ALMUERZO', price_cents: 35, sort_order: 1 },
  { code: '002', name: 'Arroz / casamiento', category: 'ALMUERZO', price_cents: 75, sort_order: 2 },
  // --- Combos de Almuerzo (6) ---
  { code: '003', name: 'Combo rellenos/vegetal', category: 'COMBOS', price_cents: 375, sort_order: 3 },
  { code: '004', name: 'Combo pasta', category: 'COMBOS', price_cents: 375, sort_order: 4 },
  { code: '005', name: 'Combo marisco', category: 'COMBOS', price_cents: 375, sort_order: 5 },
  { code: '006', name: 'Combo cerdo', category: 'COMBOS', price_cents: 375, sort_order: 6 },
  { code: '007', name: 'Combo pollo/pechuga', category: 'COMBOS', price_cents: 375, sort_order: 7 },
  { code: '008', name: 'Combo carne', category: 'COMBOS', price_cents: 375, sort_order: 8 },
  // --- Comida rápida (10) ---
  { code: '009', name: 'Media Torta mexicana', category: 'COMIDA_RAPIDA', price_cents: 250, sort_order: 9 },
  { code: '010', name: 'Burritos carne o pollo', category: 'COMIDA_RAPIDA', price_cents: 350, sort_order: 10 },
  { code: '011', name: 'Tacos C/U', category: 'COMIDA_RAPIDA', price_cents: 125, sort_order: 11 },
  { code: '012', name: 'Gringas', category: 'COMIDA_RAPIDA', price_cents: 350, sort_order: 12 },
  { code: '013', name: 'Deditos de queso mozarella empanizados', category: 'COMIDA_RAPIDA', price_cents: 85, sort_order: 13 },
  { code: '014', name: 'Salchichas empanizadas con queso', category: 'COMIDA_RAPIDA', price_cents: 150, sort_order: 14 },
  { code: '015', name: 'Pizza porción', category: 'COMIDA_RAPIDA', price_cents: 125, sort_order: 15 },
  { code: '016', name: 'Hamburguesa', category: 'COMIDA_RAPIDA', price_cents: 250, sort_order: 16 },
  { code: '017', name: 'Papas fritas', category: 'COMIDA_RAPIDA', price_cents: 125, sort_order: 17 },
  { code: '018', name: 'Hot Dog Sencillo', category: 'COMIDA_RAPIDA', price_cents: 125, sort_order: 18 },
  // --- Ensaladas y Platos Fuertes (Almuerzo) ---
  { code: '019', name: 'Ensalada Cesar', category: 'ALMUERZO', price_cents: 400, sort_order: 19 },
  { code: '020', name: 'Aguacate 1/2 porcion', category: 'ALMUERZO', price_cents: 50, sort_order: 20 },
  { code: '021', name: 'Chirmol', category: 'ALMUERZO', price_cents: 100, sort_order: 21 },
  { code: '022', name: 'Guacamole', category: 'ALMUERZO', price_cents: 100, sort_order: 22 },
  { code: '023', name: 'Ensalada especiales', category: 'ALMUERZO', price_cents: 100, sort_order: 23 },
  { code: '024', name: 'Ensalada fresca', category: 'ALMUERZO', price_cents: 75, sort_order: 24 },
  // --- Sándwich y Panes (Panninis / Pan con ajo) ---
  { code: '025', name: 'Pan con ajo', category: 'SANDWICH_PANES', price_cents: 25, sort_order: 25 },
  { code: '026', name: 'Pan con ajo grande', category: 'SANDWICH_PANES', price_cents: 125, sort_order: 26 },
  { code: '027', name: 'Focaccia', category: 'SANDWICH_PANES', price_cents: 200, sort_order: 27 },
  { code: '028', name: 'Baguete', category: 'SANDWICH_PANES', price_cents: 225, sort_order: 28 },
  { code: '029', name: 'Aplastados, nudos', category: 'SANDWICH_PANES', price_cents: 150, sort_order: 29 },
  { code: '030', name: 'Ciabatta', category: 'SANDWICH_PANES', price_cents: 250, sort_order: 30 },
  { code: '031', name: 'Trenzas', category: 'SANDWICH_PANES', price_cents: 225, sort_order: 31 },
  // --- Almuerzo (continuación) ---
  { code: '032', name: 'Plato especial', category: 'ALMUERZO', price_cents: 650, sort_order: 32 },
  { code: '033', name: 'Pasta en cualquier especialidad', category: 'ALMUERZO', price_cents: 225, sort_order: 33 },
  { code: '034', name: 'Rellenos en cualquier especialidad', category: 'ALMUERZO', price_cents: 225, sort_order: 34 },
  { code: '035', name: 'Mariscos en cualquier especialidad', category: 'ALMUERZO', price_cents: 235, sort_order: 35 },
  { code: '036', name: 'Cerdo en diferente especialidad', category: 'ALMUERZO', price_cents: 235, sort_order: 36 },
  { code: '037', name: 'Pollo en diferente especialidad', category: 'ALMUERZO', price_cents: 235, sort_order: 37 },
  { code: '038', name: 'Carne en diferente especialidad', category: 'ALMUERZO', price_cents: 235, sort_order: 38 },
  { code: '039', name: 'Sopa variedad', category: 'ALMUERZO', price_cents: 375, sort_order: 39 },
  { code: '040', name: 'Tortilla', category: 'ALMUERZO', price_cents: 10, sort_order: 40 },

  // --- Antojitos y Pan dulce (5 + 4 = 9) ---
  { code: '041', name: 'Panes con gallina o pollo', category: 'ANTOJITOS_PAN', price_cents: 350, sort_order: 41 },
  { code: '042', name: 'Yuca frita, salcochada', category: 'ANTOJITOS_PAN', price_cents: 100, sort_order: 42 },
  { code: '043', name: 'Tamales de elote (fritos)', category: 'ANTOJITOS_PAN', price_cents: 75, sort_order: 43 },
  { code: '044', name: 'Tamales variedad', category: 'ANTOJITOS_PAN', price_cents: 50, sort_order: 44 },
  { code: '045', name: 'Pasteles, enchiladas, empanadas, nuegados, tortas de elote', category: 'ANTOJITOS_PAN', price_cents: 50, sort_order: 45 },

  // --- Bebidas (32 Frías + 7 Licuados/Frozen/Café) ---
  { code: '046', name: 'Chocolate, Avena, Leche, Atol', category: 'LICUADOS_CAFE', price_cents: 85, sort_order: 46 },
  { code: '047', name: 'Café con leche / cremora, té', category: 'LICUADOS_CAFE', price_cents: 75, sort_order: 47 },
  { code: '048', name: 'Café', category: 'LICUADOS_CAFE', price_cents: 50, sort_order: 48 },
  { code: '049', name: 'Jugo del valle pequeño', category: 'BEBIDAS_FRIAS', price_cents: 60, sort_order: 49 },
  { code: '050', name: 'Jugo del valle grande', category: 'BEBIDAS_FRIAS', price_cents: 100, sort_order: 50 },
  { code: '051', name: 'Agua Cristal 1L', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 51 },
  { code: '052', name: 'Limonada especial', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 52 },
  { code: '053', name: 'Limonada, horchata, cebada máquina', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 53 },
  { code: '054', name: 'Licuados con leche', category: 'LICUADOS_CAFE', price_cents: 200, sort_order: 54 },
  { code: '055', name: 'Licuados sin leche', category: 'LICUADOS_CAFE', price_cents: 175, sort_order: 55 },
  { code: '056', name: 'Refresco de combo', category: 'BEBIDAS_FRIAS', price_cents: 50, sort_order: 56 },
  { code: '057', name: 'Frozen fruta', category: 'LICUADOS_CAFE', price_cents: 200, sort_order: 57 },
  { code: '058', name: 'Frozen', category: 'LICUADOS_CAFE', price_cents: 225, sort_order: 58 },
  { code: '059', name: 'Jugos naturales variedad 8onz', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 59 },
  { code: '060', name: 'Jugo de naranja natural 8onz', category: 'BEBIDAS_FRIAS', price_cents: 150, sort_order: 60 },
  { code: '061', name: 'Jugo tampico grande', category: 'BEBIDAS_FRIAS', price_cents: 100, sort_order: 61 },
  { code: '062', name: 'Jugo tampico pequeño', category: 'BEBIDAS_FRIAS', price_cents: 75, sort_order: 62 },
  { code: '063', name: 'Aloe', category: 'BEBIDAS_FRIAS', price_cents: 200, sort_order: 63 },
  { code: '064', name: 'Zurf / delipop', category: 'BEBIDAS_FRIAS', price_cents: 60, sort_order: 64 },
  { code: '065', name: 'Frutado / petit pequeño', category: 'BEBIDAS_FRIAS', price_cents: 75, sort_order: 65 },
  { code: '066', name: 'Frutado / petit grande', category: 'BEBIDAS_FRIAS', price_cents: 100, sort_order: 66 },
  { code: '067', name: 'Agua 750ml', category: 'BEBIDAS_FRIAS', price_cents: 100, sort_order: 67 },
  { code: '068', name: 'Jugo de caja', category: 'BEBIDAS_FRIAS', price_cents: 60, sort_order: 68 },
  { code: '069', name: 'Jugo de lata', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 69 },
  { code: '070', name: 'Agua mineral (salutaris)', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 70 },
  { code: '071', name: 'Vita Zero', category: 'BEBIDAS_FRIAS', price_cents: 200, sort_order: 71 },
  { code: '072', name: 'Sueros (electrolic / suerox)', category: 'BEBIDAS_FRIAS', price_cents: 285, sort_order: 72 },
  { code: '073', name: 'Agua 500ml', category: 'BEBIDAS_FRIAS', price_cents: 75, sort_order: 73 },
  { code: '074', name: "Welch's", category: 'BEBIDAS_FRIAS', price_cents: 175, sort_order: 74 },
  { code: '075', name: 'Leche delactomi', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 75 },
  { code: '076', name: 'Super jugo', category: 'BEBIDAS_FRIAS', price_cents: 100, sort_order: 76 },
  { code: '077', name: 'Chocolatina peq', category: 'BEBIDAS_FRIAS', price_cents: 100, sort_order: 77 },
  { code: '078', name: 'Chocolatina grande', category: 'BEBIDAS_FRIAS', price_cents: 125, sort_order: 78 },
  { code: '079', name: 'Sipi caja', category: 'BEBIDAS_FRIAS', price_cents: 60, sort_order: 79 },
  { code: '080', name: 'Sipi botella', category: 'BEBIDAS_FRIAS', price_cents: 70, sort_order: 80 },
  { code: '081', name: 'V 8 botella', category: 'BEBIDAS_FRIAS', price_cents: 200, sort_order: 81 },
  { code: '082', name: 'V 8 caja', category: 'BEBIDAS_FRIAS', price_cents: 75, sort_order: 82 },
  { code: '083', name: 'Jugo de la granja grande', category: 'BEBIDAS_FRIAS', price_cents: 135, sort_order: 83 },
  { code: '084', name: 'Jugo de la granja pequeño', category: 'BEBIDAS_FRIAS', price_cents: 85, sort_order: 84 },

  // --- Combos de Desayuno (5) ---
  { code: '085', name: 'Combo #5 - 3 f q pupusas, chocolate o leche', category: 'COMBOS', price_cents: 225, sort_order: 85 },
  { code: '086', name: 'Combo #4 - Frijol, omelette, lácteo, 2 panes', category: 'COMBOS', price_cents: 225, sort_order: 86 },
  { code: '087', name: 'Combo #3 - Frijoles, huevo, 1/2 plátano, lácteo, 2 panes', category: 'COMBOS', price_cents: 270, sort_order: 87 },
  { code: '088', name: 'Combo #2 - Frijoles, huevos, lácteo, 2 panes', category: 'COMBOS', price_cents: 215, sort_order: 88 },
  { code: '089', name: 'Combo #1 - Frijoles, 1/2 plátano, lácteo, 2 panes', category: 'COMBOS', price_cents: 200, sort_order: 89 },
  // --- Desayuno (20) ---
  { code: '090', name: 'Panes rellenos', category: 'DESAYUNO', price_cents: 50, sort_order: 90 },
  { code: '091', name: 'Dobladitas de jamón o huevo y queso', category: 'DESAYUNO', price_cents: 125, sort_order: 91 },
  { code: '092', name: 'Derretidos', category: 'DESAYUNO', price_cents: 125, sort_order: 92 },
  { code: '093', name: 'Tostadas francesas', category: 'DESAYUNO', price_cents: 125, sort_order: 93 },
  { code: '094', name: 'Burritos desayuno', category: 'DESAYUNO', price_cents: 200, sort_order: 94 },
  { code: '095', name: '1/2 Burritos desayuno', category: 'DESAYUNO', price_cents: 125, sort_order: 95 },
  { code: '096', name: 'Hash browns', category: 'DESAYUNO', price_cents: 85, sort_order: 96 },
  { code: '097', name: 'Waffles', category: 'DESAYUNO', price_cents: 100, sort_order: 97 },
  { code: '098', name: 'Hot cakes', category: 'DESAYUNO', price_cents: 100, sort_order: 98 },
  { code: '099', name: 'Muffin desayuno', category: 'DESAYUNO', price_cents: 150, sort_order: 99 },
  { code: '100', name: 'Cereal', category: 'DESAYUNO', price_cents: 200, sort_order: 100 },
  { code: '101', name: 'Salchicha frita', category: 'DESAYUNO', price_cents: 75, sort_order: 101 },
  { code: '102', name: 'Salchicha entomatada / Chorizo', category: 'DESAYUNO', price_cents: 85, sort_order: 102 },
  { code: '103', name: 'Frijoles molidos/casamiento/guisados', category: 'DESAYUNO', price_cents: 75, sort_order: 103 },
  { code: '104', name: 'Frijoles volteados', category: 'DESAYUNO', price_cents: 100, sort_order: 104 },
  { code: '105', name: 'Huevos con papa / ejote / torta', category: 'DESAYUNO', price_cents: 85, sort_order: 105 },
  { code: '106', name: 'Omelete', category: 'DESAYUNO', price_cents: 100, sort_order: 106 },
  { code: '107', name: 'Huevos picado / jamón / duro / estrellados', category: 'DESAYUNO', price_cents: 75, sort_order: 107 },
  { code: '108', name: 'Queso / crema / requesón', category: 'DESAYUNO', price_cents: 50, sort_order: 108 },
  { code: '109', name: 'Pan árabe vegetariano / pollo', category: 'SANDWICH_PANES', price_cents: 150, sort_order: 109 },
  { code: '110', name: 'Pan árabe queso', category: 'SANDWICH_PANES', price_cents: 125, sort_order: 110 },
  { code: '111', name: 'Pan francés', category: 'SANDWICH_PANES', price_cents: 10, sort_order: 111 },
  { code: '112', name: 'Pan francés grande', category: 'SANDWICH_PANES', price_cents: 15, sort_order: 112 },
  { code: '113', name: 'Plátano asado / horneado / frito en gloria', category: 'DESAYUNO', price_cents: 75, sort_order: 113 },
  // --- Pupusas (5) ---
  { code: '114', name: 'Pupusas especiales', category: 'PUPUSAS', price_cents: 125, sort_order: 114 },
  { code: '115', name: 'Pupusas revueltas', category: 'PUPUSAS', price_cents: 75, sort_order: 115 },
  { code: '116', name: 'Pupusas queso con loroco', category: 'PUPUSAS', price_cents: 75, sort_order: 116 },
  { code: '117', name: 'Pupusas queso', category: 'PUPUSAS', price_cents: 75, sort_order: 117 },
  { code: '118', name: 'Pupusas frijol con queso', category: 'PUPUSAS', price_cents: 50, sort_order: 118 },
  // --- Sándwich y Panes (continuación) ---
  { code: '119', name: "Croissan'dwichs grande", category: 'SANDWICH_PANES', price_cents: 250, sort_order: 119 },
  { code: '120', name: "Croissan'dwichs peq", category: 'SANDWICH_PANES', price_cents: 200, sort_order: 120 },
  { code: '121', name: 'Club sandwichs desayuno', category: 'SANDWICH_PANES', price_cents: 250, sort_order: 121 },
  { code: '122', name: '1/2 Club sandwichs desayuno', category: 'SANDWICH_PANES', price_cents: 125, sort_order: 122 },
  { code: '123', name: 'Club sandwichs', category: 'SANDWICH_PANES', price_cents: 275, sort_order: 123 },
  { code: '124', name: 'Sándwich integrales, vegetariano, atún o pollo', category: 'SANDWICH_PANES', price_cents: 175, sort_order: 124 },
  { code: '125', name: 'Sándwich jamón (sin vegetales)', category: 'SANDWICH_PANES', price_cents: 150, sort_order: 125 },

  // --- Helados y Postres (13) ---
  { code: '126', name: 'Choco bananos', category: 'HELADOS', price_cents: 100, sort_order: 126 },
  { code: '127', name: 'Chocobanano con toppin', category: 'HELADOS', price_cents: 125, sort_order: 127 },
  { code: '128', name: 'Charamuscas', category: 'HELADOS', price_cents: 50, sort_order: 128 },
  { code: '129', name: 'Chocofrutas', category: 'HELADOS', price_cents: 125, sort_order: 129 },
  { code: '130', name: 'Mangoneadas', category: 'HELADOS', price_cents: 50, sort_order: 130 },
  { code: '131', name: 'Gelatina', category: 'HELADOS', price_cents: 75, sort_order: 131 },
  { code: '132', name: 'Flan', category: 'HELADOS', price_cents: 100, sort_order: 132 },
  { code: '133', name: 'Gelito', category: 'HELADOS', price_cents: 60, sort_order: 133 },
  { code: '134', name: 'Roca nieve (boli)', category: 'HELADOS', price_cents: 75, sort_order: 134 },
  { code: '135', name: 'Paletas de leche o crema (Moreliana)', category: 'HELADOS', price_cents: 275, sort_order: 135 },
  { code: '136', name: 'Paletas de fruta (Moreliana)', category: 'HELADOS', price_cents: 250, sort_order: 136 },
  { code: '137', name: 'Paleta sombrillita', category: 'HELADOS', price_cents: 75, sort_order: 137 },
  { code: '138', name: 'Paletas de fruta (de la casa)', category: 'HELADOS', price_cents: 75, sort_order: 138 },

  // --- Otros (2) ---
  { code: '139', name: 'Desechables pequeños', category: 'OTROS', price_cents: 10, sort_order: 139 },
  { code: '140', name: 'Desechables grandes', category: 'OTROS', price_cents: 35, sort_order: 140 },

  // --- Antojitos y Pan dulce (continuación) ---
  { code: '141', name: 'Churritos españoles', category: 'ANTOJITOS_PAN', price_cents: 75, sort_order: 141 },
  { code: '142', name: 'Budin', category: 'ANTOJITOS_PAN', price_cents: 85, sort_order: 142 },
  { code: '143', name: 'Reposteria', category: 'ANTOJITOS_PAN', price_cents: 75, sort_order: 143 },
  { code: '144', name: 'Pan variedad', category: 'ANTOJITOS_PAN', price_cents: 65, sort_order: 144 },

  // --- Dulces (5) ---
  { code: '145', name: 'Halls individual', category: 'DULCES', price_cents: 15, sort_order: 145 },
  { code: '146', name: 'Menthosplus barra', category: 'DULCES', price_cents: 100, sort_order: 146 },
  { code: '147', name: 'Dulces chaos 3 x $0.25', category: 'DULCES', price_cents: 25, sort_order: 147 },
  { code: '148', name: 'Dulces variados', category: 'DULCES', price_cents: 15, sort_order: 148 },
  { code: '149', name: 'Dulces de menta', category: 'DULCES', price_cents: 15, sort_order: 149 },

  // --- Galletas y Snacks (34) ---
  { code: '150', name: 'Chicharra', category: 'SNACKS_GALLETAS', price_cents: 50, sort_order: 150 },
  { code: '151', name: 'Palomita de maiz', category: 'SNACKS_GALLETAS', price_cents: 50, sort_order: 151 },
  { code: '152', name: 'Tostadas de platano / yuca', category: 'SNACKS_GALLETAS', price_cents: 50, sort_order: 152 },
  { code: '153', name: 'Semillas mixtas', category: 'SNACKS_GALLETAS', price_cents: 50, sort_order: 153 },
  { code: '154', name: 'Tostadas, palomitas, chicharras', category: 'SNACKS_GALLETAS', price_cents: 50, sort_order: 154 },
  { code: '155', name: 'Fruta en bolsa', category: 'SNACKS_GALLETAS', price_cents: 50, sort_order: 155 },
  { code: '156', name: 'Coctail de fruta', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 156 },
  { code: '157', name: 'Barritas', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 157 },
  { code: '158', name: 'Pan blancos (Bimbo)', category: 'SNACKS_GALLETAS', price_cents: 15, sort_order: 158 },
  { code: '159', name: 'Canelitas', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 159 },
  { code: '160', name: 'Multigrano', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 160 },
  { code: '161', name: 'Negritos', category: 'SNACKS_GALLETAS', price_cents: 75, sort_order: 161 },
  { code: '162', name: 'Pinguinos', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 162 },
  { code: '163', name: 'Donita', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 163 },
  { code: '164', name: 'Príncipes', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 164 },
  { code: '165', name: 'Sponch', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 165 },
  { code: '166', name: 'Submarino', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 166 },
  { code: '167', name: 'Dalmatas', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 167 },
  { code: '168', name: 'Gansitos', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 168 },
  { code: '169', name: 'Panquesito', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 169 },
  { code: '170', name: 'Bimboletes', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 170 },
  { code: '171', name: 'Roles de canela', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 171 },
  { code: '172', name: 'Lays', category: 'SNACKS_GALLETAS', price_cents: 85, sort_order: 172 },
  { code: '173', name: 'Lays preparada', category: 'SNACKS_GALLETAS', price_cents: 100, sort_order: 173 },
  { code: '174', name: 'Choco chokis', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 174 },
  { code: '175', name: 'Florentina', category: 'SNACKS_GALLETAS', price_cents: 150, sort_order: 175 },
  { code: '176', name: 'Mini choki', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 176 },
  { code: '177', name: 'Mini craket', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 177 },
  { code: '178', name: 'Mamut', category: 'SNACKS_GALLETAS', price_cents: 75, sort_order: 178 },
  { code: '179', name: 'Quaker', category: 'SNACKS_GALLETAS', price_cents: 125, sort_order: 179 },
  { code: '180', name: 'Club extra / social', category: 'SNACKS_GALLETAS', price_cents: 60, sort_order: 180 },
  { code: '181', name: 'Torti trigo', category: 'SNACKS_GALLETAS', price_cents: 60, sort_order: 181 },
  { code: '182', name: 'Chiki', category: 'SNACKS_GALLETAS', price_cents: 60, sort_order: 182 },
  { code: '183', name: 'Galleta oreo', category: 'SNACKS_GALLETAS', price_cents: 60, sort_order: 183 },
];

/**
 * Populates the production menu categories and products idempotently when the database has no products yet.
 */
export function seedRealCatalog(db: Database.Database): number {
  const existingProducts = (
    db.prepare('SELECT COUNT(*) AS count FROM products').get() as { count: number }
  ).count;
  if (existingProducts > 0) {
    return existingProducts;
  }

  const tx = db.transaction(() => {
    // Replace generic placeholder categories with the real menu categories when starting from an empty catalog
    const realSlugs = new Set(REAL_CATALOG_CATEGORIES.map((c) => c.slug));
    const existingCats = db
      .prepare('SELECT slug FROM product_categories')
      .all() as Array<{ slug: string }>;
    for (const cat of existingCats) {
      if (!realSlugs.has(cat.slug)) {
        db.prepare('DELETE FROM product_categories WHERE slug = ?').run(cat.slug);
      }
    }

    const upsertCat = db.prepare(`
      INSERT INTO product_categories (slug, name, sort_order)
      VALUES (?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order
    `);
    for (const cat of REAL_CATALOG_CATEGORIES) {
      upsertCat.run(cat.slug, cat.name, cat.sort_order);
    }

    for (const product of REAL_CATALOG_PRODUCTS) {
      upsertProduct(db, product);
    }
  });

  tx();
  return REAL_CATALOG_PRODUCTS.length;
}

/**
 * Populates sample families, students, prepaids, and orders on top of the real catalog for demo/testing mode.
 */
export function seedDemoDataWithRealCatalog(db: Database.Database): {
  productsCount: number;
  familiesCount: number;
  studentsCount: number;
} {
  const productsCount = seedRealCatalog(db);
  const existingFamilies = (
    db.prepare('SELECT COUNT(*) AS count FROM families').get() as { count: number }
  ).count;

  if (existingFamilies > 0) {
    const existingStudents = (
      db.prepare('SELECT COUNT(*) AS count FROM students').get() as { count: number }
    ).count;
    return { productsCount, familiesCount: existingFamilies, studentsCount: existingStudents };
  }

  const esquivel = createFamilyWithStudents(db, {
    account_code: 'FAM-001',
    guardian_name: 'Familia Esquivel',
    dui: '04128945-2',
    whatsapp_country_code: '503',
    whatsapp: '7890-1234',
    relationship: 'Madre',
    account_type: 'FAMILY',
    weekly_limit_cents: 3500,
    payment_method_pref: 'TRANSFERENCIA',
    initial_balance_cents: 450,
    contract_signed: true,
    students: [
      { full_name: 'Sophie Esquivel', grade: 'Parvularia 5', section: 'A', school_level: 'PARVULARIA' },
      { full_name: 'José Manuel Esquivel', grade: '3° Grado', section: 'B', school_level: 'PRIMER_CICLO' },
      { full_name: 'Sebastián Esquivel', grade: '8° Grado', section: 'A', school_level: 'CUARTO_A_BACHILLERATO' },
    ],
  });

  const maye = createFamilyWithStudents(db, {
    account_code: 'FAM-002',
    guardian_name: 'Familia Maye',
    dui: '02984311-8',
    whatsapp_country_code: '503',
    whatsapp: '7123-4567',
    relationship: 'Padre',
    account_type: 'FAMILY',
    weekly_limit_cents: 2500,
    payment_method_pref: 'EFECTIVO',
    initial_balance_cents: 0,
    contract_signed: true,
    students: [
      { full_name: 'Mateo Maye', grade: '2° Grado', section: 'A', school_level: 'PRIMER_CICLO' },
      { full_name: 'Camila Maye', grade: '6° Grado', section: 'B', school_level: 'CUARTO_A_BACHILLERATO' },
    ],
  });

  const jesson = createFamilyWithStudents(db, {
    account_code: 'FAM-003',
    guardian_name: 'Jesson Bonilla',
    dui: '05239104-6',
    whatsapp_country_code: '503',
    whatsapp: '7456-7890',
    relationship: 'Titular',
    account_type: 'INDIVIDUAL',
    weekly_limit_cents: 2000,
    payment_method_pref: 'PREPAGO',
    initial_balance_cents: 0,
    contract_signed: true,
    students: [
      { full_name: 'Jesson Bonilla Jr.', grade: '1° Bachillerato', section: 'A', school_level: 'CUARTO_A_BACHILLERATO' },
    ],
  });

  recordPayment(db, {
    family_id: jesson.family.id,
    amount_cents: 2000,
    method: 'TRANSFERENCIA',
    reference: 'TRANSF-9910',
    notes: 'Prepago semanal',
    paid_at: '2026-11-23 07:10:00',
  });

  createOrder(db, {
    student_id: esquivel.students[0].id,
    payment_status: 'C',
    order_type: 'RESERVA_PARVULARIA_1CICLO',
    fulfillment_status: 'DELIVERED',
    delivery_time: '09:15',
    consumed_at: '2026-11-23 07:20:00',
    items: [
      { code: '118', quantity: 2 },
      { code: '053', quantity: 1 },
    ],
  });

  createOrder(db, {
    student_id: esquivel.students[2].id,
    payment_status: 'C',
    order_type: 'RESERVA_4_BACHILLERATO',
    fulfillment_status: 'DELIVERED',
    consumed_at: '2026-11-23 12:05:00',
    items: [
      { code: '007', quantity: 1 },
      { code: '073', quantity: 1 },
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
      { code: '125', quantity: 1 },
      { code: '053', quantity: 1 },
    ],
  });

  createOrder(db, {
    student_id: jesson.students[0].id,
    payment_status: 'C',
    order_type: 'POS_DIRECTO',
    fulfillment_status: 'DELIVERED',
    consumed_at: '2026-11-24 09:45:00',
    items: [{ code: '016', quantity: 1 }],
  });

  const familiesCount = (
    db.prepare('SELECT COUNT(*) AS count FROM families').get() as { count: number }
  ).count;
  const studentsCount = (
    db.prepare('SELECT COUNT(*) AS count FROM students').get() as { count: number }
  ).count;

  return { productsCount, familiesCount, studentsCount };
}
