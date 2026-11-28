# Franco's Cafetería y Catering — Sistema POS y Créditos Escolares

Sistema de punto de venta (POS), control de pedidos anticipados y cuentas por cobrar familiares diseñado a la medida para **Franco's Cafetería y Catering** (*Colegio García Flamenco*, San Salvador).

Optimizado para ejecutarse de forma local en un **Mini PC SAT PL4125C (4 GB RAM, 128 GB SSD)** con **Monitor Touch SAT 1053FPH (15")**, impresora térmica **SAT 22T UE (80 mm — USB / Ethernet LAN TCP 9100 + puerto RJ11)** y **Cajón Monedero SAT 119X**.

---

## Índice

1. [Stack Tecnológico](#stack-tecnológico)
2. [Arquitectura de Base de Datos e Indexación (`SQLite`)](#arquitectura-de-base-de-datos-e-indexación-sqlite)
3. [Estructura del Proyecto](#estructura-del-proyecto)
4. [Instalación, Linter, Pruebas y Compilación](#instalación-linter-pruebas-y-compilación)
5. [Variables de Entorno (`.env`)](#variables-de-entorno-env)
6. [Operación Táctil + Teclado y Flujos Principales](#operación-táctil--teclado-y-flujos-principales)
7. [Acceso desde Teléfono (Túnel HTTPS / Wi-Fi) y Envíos de Sábado](#acceso-desde-teléfono-túnel-https--wi-fi-y-envíos-de-sábado)
8. [Roles, Seguridad y Hardware SAT](#roles-seguridad-y-hardware-sat)

---

## Stack Tecnológico

### Frontend (`/frontend`)
- **React 19 + TypeScript + Vite:** Interfaz ligera y compilación estática para bajo consumo de RAM.
- **Tailwind CSS v4:** Diseño responsive y ergonómico para pantalla táctil de 15" (botones grandes, alto contraste y uso ágil sin mouse).
- **Tipografía `Poppins` (`@fontsource/poppins`):** Empaquetada localmente para funcionar al 100% incluso sin conexión a internet.
- **GSAP + Lucide React:** Micro-interacciones fluidas sin *scroll hijacking* (scroll nativo táctil optimizado).

### Backend y Base de Datos (`/backend`)
- **Node.js + Express 5 + TypeScript:** API REST local rápida y de bajo consumo de memoria.
- **SQLite (`better-sqlite3`):** Base de datos embebida en un solo archivo (`backend/data/francos-pos.sqlite`) en modo `WAL`, con soporte de respaldos en caliente (`db.backup()`).
- **Cálculo en centavos enteros (`*_cents`):** Todos los montos, saldos y subtotales se almacenan y calculan en centavos (`INTEGER`) para evitar errores de redondeo decimal.
- **Vitest + Zod:** Validación y pruebas automatizadas de reglas de negocio y base de datos.

---

## Arquitectura de Base de Datos e Indexación (`SQLite`)

Esquema e índices definidos en [`backend/src/db/schema.ts`](backend/src/db/schema.ts):

| Tabla / Vista | Propósito |
| :--- | :--- |
| `families` | Cuentas principales (`FAMILY` o `INDIVIDUAL`), responsable, DUI, WhatsApp, parentesco, límite semanal, preferencia de pago, saldo inicial y estado (`ACTIVE`, `SUSPENDED`, `INACTIVE`). |
| `students` | Alumnos vinculados a una familia (`family_id`), con grado, sección, nivel escolar (`PARVULARIA`, `PRIMER_CICLO`, `CUARTO_A_BACHILLERATO`, `PERSONAL`) y notas de alergias. |
| `product_categories` | Categorías dinámicas de alimentos administrables desde el menú (`DESAYUNOS`, `ALMUERZOS`, `PUPUSAS_SNACKS`, `BEBIDAS`, `COMBOS`, `COMPLEMENTOS` y nuevas personalizadas). |
| `products` | Catálogo por código único (`code`), categoría vinculada a `product_categories`, precio en centavos y orden de botones rápidos. |
| `orders` | Ventas y pedidos con fecha/hora exacta (`consumed_at`), estado de pago (`/` Cancelado contado, `P` Pendiente, `C` Crédito), estado de preparación (`PENDING`, `PREPARING`, `DELIVERED`, `CANCELLED`), tipo (`POS_DIRECTO`, `RESERVA_PARVULARIA_1CICLO`, `RESERVA_4_BACHILLERATO`), hora de entrega y bandera de pedido tardío (`is_late_order`, corte 07:30 a.m.). |
| `order_items` | Detalle inmutable por orden (snapshot de código, nombre y precio unitario al momento de la venta). |
| `payments` | Abonos y prepagos familiares (`EFECTIVO`, `TRANSFERENCIA`, `OTRO`) con referencia y fecha/hora. |
| `weekly_statement_dispatches` | Control de envíos semanales de WhatsApp por familia (`sent`, `sent_at`, snapshot del monto). |
| `audit_logs` | Bitácora de auditoría de desbloqueos PIN, abonos, categorías, túnel móvil, cancelaciones y ajustes. |
| `settings` | Configuración general, modelo térmico SAT 22T UE (80 mm), ajuste del cajón monedero SAT 119X y hash `scrypt` del PIN administrativo (PIN inicial: `1234`). |
| `v_family_balances` | Vista SQL en tiempo real con consumo acumulado, abonos y saldo actual (`initial_balance_cents + credit_consumed_cents - total_payments_cents`). |

### Índices de Rendimiento (`SQLite`)
- `idx_families_status (status, account_code)` y `idx_students_family_active (family_id, active)` para acelerar la vista `v_family_balances`, búsquedas y alertas de mora.
- `idx_product_categories_sort (sort_order, name)` e `idx_products_category_active (category, active, sort_order)` para filtros instantáneos del menú POS.
- `idx_orders_consumed_at (consumed_at DESC, id DESC)`, `idx_orders_fulfillment_consumed (fulfillment_status, consumed_at DESC)`, `idx_orders_credit_consumed (payment_status, fulfillment_status, consumed_at)` e `idx_payments_paid_at (paid_at, family_id)` para filtros de órdenes (`Pendientes`, `En preparación`, `Completadas`), reportes diarios y cierre masivo de sábados.

### Fórmula de Cierre Semanal (Sábados)
$$\text{Total a pagar} = \text{Saldo anterior} + \text{Consumo de la semana} - \text{Abonos de la semana}$$
- Si el resultado es negativo, se reporta automáticamente como **saldo disponible a favor (prepago)**.

---

## Estructura del Proyecto

```text
francos-cafeteria-pos/
├── package.json                 # Scripts raíz del monorepo
├── README.md
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── data/                    # Archivo SQLite local (ignorado en git)
│   ├── backups/                 # Respaldos en caliente (ignorado en git)
│   ├── src/
│   │   ├── index.ts             # Servidor Express, headers de seguridad y SPA estática
│   │   ├── routes/
│   │   │   └── api.ts           # Endpoints REST protegidos por PIN y reglas de crédito
│   │   ├── auth/
│   │   │   └── pinAuth.ts       # Hash scrypt, sesiones Admin y bloqueo por intentos
│   │   ├── hardware/
│   │   │   ├── escposTransport.ts # Transporte ESC/POS compartido (TCP 9100 / USB / COM)
│   │   │   ├── cashDrawer.ts    # Pulso ESC/POS cajón SAT 119X vía SAT 22T UE (RJ11)
│   │   │   └── thermalPrinter.ts # Tickets térmicos minimalistas ESC/POS para SAT 22T UE
│   │   ├── network/
│   │   │   └── tunnelManager.ts # Túnel HTTPS cloudflared y detección de red local
│   │   ├── pdf/
│   │   │   └── pdfGenerator.ts  # Generador PDF offline (Contratos y Cierre Semanal WhatsApp)
│   │   ├── import/
│   │   │   └── excelImporter.ts # Importador Excel (.xlsx) y CSV con vista previa previa
│   │   └── db/
│   │       ├── types.ts         # Interfaces TypeScript del dominio
│   │       ├── schema.ts        # DDL SQLite, índices, vista y settings
│   │       ├── connection.ts    # Apertura de BD y respaldo online
│   │       ├── repository.ts    # Reglas de negocio, cierre semanal bulk y reinicio lunes
│   │       ├── seed.ts          # Datos iniciales de ejemplo
│   │       └── cli.ts           # CLI: init | seed | reset | backup
│   └── tests/
│       ├── db.test.ts           # Suite de pruebas SQLite y reglas de negocio
│       ├── api.test.ts          # Suite de pruebas de integración REST API y seguridad
│       └── import_and_scale.test.ts # Importación Excel/CSV, reinicio lunes y carga 200 familias
└── frontend/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    ├── public/
    │   └── francos-logo.png     # Logo oficial de Franco's Cafetería y Catering
    └── src/
        ├── index.css            # Tailwind v4, paleta Franco's (#5B9A40 / #9A761D) y Poppins local
        ├── main.tsx
        ├── types.ts             # Tipos compartidos del frontend
        ├── api/client.ts        # Cliente HTTP con token Admin automático
        ├── utils/
        │   ├── format.ts        # Formateo de centavos, fechas y plantillas CSV
        │   └── print.ts         # Impresión de contrato de crédito con logo oficial
        ├── components/
        │   ├── AdminPinModal.tsx # Desbloqueo PIN y cambio verificando PIN anterior
        │   ├── BrandLogo.tsx    # Emblema oficial de Franco's en barra lateral y móvil
        │   ├── ConfirmModal.tsx # Confirmaciones táctiles accesibles
        │   ├── ImportModal.tsx  # Subida Excel/CSV con vista previa de confirmación
        │   ├── Modal.tsx        # Diálogo accesible (Escape, aria-modal)
        │   ├── Skeleton.tsx     # Estados de carga Skeleton y paginación progresiva
        │   ├── StudentPickerModal.tsx
        │   └── Toast.tsx
        ├── pages/
        │   ├── PosPage.tsx      # Caja POS táctil, teclado numérico y cajón SAT 119X
        │   ├── OrdersPage.tsx   # Órdenes/reservas por nivel, corte 07:30 y estados
        │   ├── FamiliesPage.tsx # Familias, edición, importación e impresión de contrato
        │   ├── AccountsPage.tsx # Cierre de sábado, copiar WhatsApp y reinicio lunes
        │   ├── ProductsPage.tsx # Catálogo por código e importación masiva
        │   └── ReportsPage.tsx  # Reporte diario, mora, cajón, cambio de PIN y bitácora
        └── App.tsx              # Navegación responsive y estado Admin/Caja
```

---

## Instalación, Linter, Pruebas y Compilación

### 1. Instalar dependencias
```bash
npm --prefix backend install
npm --prefix frontend install
```
*(Si `npm` bloquea scripts nativos de `better-sqlite3` o `esbuild`, aprobarlos con `npm --prefix backend install-scripts approve better-sqlite3 esbuild` y `npm --prefix frontend install-scripts approve esbuild`).*

### 2. Inicializar y poblar la base de datos
```bash
# Crear esquema vacío
npm run db:init

# Poblar con menú, familias y órdenes de ejemplo
npm run db:seed

# Crear respaldo en caliente en backend/backups/
npm run db:backup
```
Para reiniciar la base de datos desde cero en desarrollo:
```bash
npm --prefix backend run db:reset
```

### 3. Ejecutar linter, pruebas y compilación
```bash
# Verificar reglas ESLint en backend y frontend
npm run lint

# Ejecutar pruebas de base de datos, importación, API y seguridad
npm test

# Compilar TypeScript del backend y bundle de producción del frontend
npm run build
```

## Variables de Entorno (`.env`)

Copia `.env.example` a `.env` en la raíz (opcional; valores por defecto seguros para ejecución local):
- `PORT=3000`: Puerto del servidor local (API + SPA compilada).
- `NODE_ENV=production`: Activa la entrega estática de `frontend/dist`.
- `DB_PATH`: Ruta personalizada del archivo SQLite (por defecto `backend/data/francos-pos.sqlite`).
- `BACKUP_DIR`: Carpeta destino para los respaldos en caliente (por defecto `backend/backups/`). Puede apuntar a una carpeta sincronizada de Google Drive / OneDrive para subir copias a la nube automáticamente.
- `TZ=America/El_Salvador`: Zona horaria para cortes de órdenes (`07:30 a.m.`), cierres de sábado y reinicio automático de lunes.
- `CLOUDFLARED_PATH`: Ruta opcional a `cloudflared.exe` para el túnel HTTPS hacia el teléfono.

## Operación Táctil + Teclado y Flujos Principales

- **Modo híbrido (Táctil + Teclado físico):**
  - En el **Monitor Touch SAT 1053FPH (15")** funciona al 100% de forma táctil para cobros rápidos (botones grandes de productos, teclado numérico táctil integrado en **Caja POS** y en **PIN Admin**, billetes rápidos `$1/$5/$10/$20`).
  - Para búsquedas por nombre o altas administrativas (familias, productos, notas) puedes usar **teclado físico USB** o activar el **Teclado Táctil de Windows**, o bien administrarlo cómodamente desde el teléfono.
- **Categorías dinámicas de alimentos:** Desde **Menú → Categorías**, el administrador puede crear nuevas categorías (ej. *Postres*, *Panadería*) o eliminar categorías vacías; aparecen al instante en **Caja POS** y en la importación Excel/CSV.
- **Filtros de órdenes:** En **Órdenes y Reservas** puedes combinar el nivel (`Parvularia / 1° Ciclo`, `4° a Bachillerato`, `Pendientes de Cobro (P)`) con el estado de preparación (`Todos los estados`, `Pendientes`, `En preparación`, `Completadas`, `Canceladas`).

## Acceso desde Teléfono (Túnel HTTPS / Wi-Fi) y Envíos de Sábado

Si el Mini PC de caja solo se dedica al POS (sin abrir el WhatsApp personal de la dueña en esa PC):
1. Entra a **Reportes y Ajustes → Acceso desde Teléfono** con tu **PIN Admin**.
2. Usa una de las dos opciones y escanea el **código QR** con tu teléfono:
   - **Wi-Fi Local:** conecta directo si el celular y el Mini PC comparten el mismo router Wi-Fi sin aislamiento de red.
   - **Túnel HTTPS (`cloudflared`):** pulsa **Crear Túnel HTTPS** para abrir una URL cifrada `https://*.trycloudflare.com` que funciona desde datos móviles 4G/5G o cualquier lugar. *(Instalar una sola vez en el Mini PC con `winget install Cloudflare.cloudflared` o colocando `cloudflared.exe` en `backend/bin/`).*
3. En tu **teléfono**, abre **Cuentas Sábado**, toca **Descargar PDF** (se guarda directo en tu celular) o **Copiar Texto** y envíalo por tu app móvil de WhatsApp; el estado `Enviado ✓` queda guardado en la base del Mini PC. Al terminar, apaga el túnel desde **Apagar Túnel**.

## Roles, Seguridad y Hardware SAT

- **Turno: Caja:** Acceso a **Caja POS**, **Órdenes**, **Cuentas Sábado** (puede generar textos y descargar PDFs semanales de WhatsApp) y consulta de **Familias** con **DUI enmascarado (`****-X`)** y contrato completo bloqueado.
- **Turno: Admin (PIN inicial: `1234`):** Requerido para ver DUI completo, descargar/imprimir **Contratos de Crédito**, crear/editar familias, productos y categorías, registrar abonos, cancelar o revertir órdenes pagadas, abrir el cajón manualmente, encender el túnel móvil, cambiar ajustes o respaldar la base de datos. Al cambiar el PIN en **Reportes y Ajustes** se verifica el PIN anterior y se invalidan las sesiones previas.
- **Hardware Térmico (SAT 22T UE + Cajón SAT 119X) y Producción Local:**
  1. Compila con `npm run build` y asegura la base inicial con `npm run db:init`.
  2. Inicia en producción desde `backend/`:
     ```bash
     $env:NODE_ENV="production"; $env:PORT="3000"; node dist/index.js
     ```
     y abre `http://localhost:3000` en Chrome/Edge (o modo `--kiosk` en la Mini PC SAT PL4125C).
  3. En **Reportes y Ajustes**, selecciona el modo de la impresora **SAT 22T UE** (`PRINTER_SHARE` ej. `\\localhost\SAT22T`, `NETWORK_TCP` ej. `192.168.1.100:9100`, `SERIAL_PORT` ej. `COM3`, o `DISABLED` para impresión del navegador) y prueba el pulso RJ11 del **Cajón SAT 119X**.

### Paquete Portable para USB (Pruebas e Instalación en Mini PC)
Para generar en `release-usb/Francos-Cafeteria-POS/` una carpeta lista para copiar a una memoria USB (incluye `node.exe` portable, dependencias de producción, frontend compilado y lanzadores `.bat`):
```bash
npm run build
npm run package:usb
```
En la PC destino con Windows (sin necesidad de instalar Node.js ni descargar `cloudflared`), sigue este orden:
- `2-Iniciar-POS-Con-Datos-Prueba.bat` para probar el sistema desde la USB con menú y familias de ejemplo.
- `4-Copiar-al-PC-y-Crear-Acceso-Directo.bat` para instalar una copia **limpia** (sin los datos de ejemplo de la USB) en `C:\FrancosPOS` con acceso directo en el Escritorio.
- De ahí en adelante usa siempre el acceso directo del Escritorio (o `1-Iniciar-POS.bat`).

### Levantar entorno de desarrollo
```bash
# Terminal 1: API local (http://localhost:3000)
npm run dev:backend

# Terminal 2: Interfaz React (http://localhost:5173)
npm run dev:frontend
```

---

## Clonar y Ejecutar desde GitHub

El repositorio incluye `.gitignore`, `.gitattributes` (conservando saltos de línea CRLF en los archivos `.bat` para Windows) y carpetas base vacías (`backend/data/.gitkeep`, `backend/backups/.gitkeep`, `backend/bin/.gitkeep`). Las bases SQLite locales, `node_modules/`, `dist/`, `release-usb/`, `.env` y binarios `.exe` quedan excluidos automáticamente.

```bash
git clone https://github.com/jl-diaz/francos-cafeteria-pos.git
cd francos-cafeteria-pos
npm --prefix backend install
npm --prefix frontend install
npm run db:init
npm run db:seed
npm run build
```
