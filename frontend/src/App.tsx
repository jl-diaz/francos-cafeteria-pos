import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  BarChart3,
  ClipboardList,
  Coffee,
  KeyRound,
  Lock,
  Moon,
  Package,
  Power,
  Sun,
  Users,
  Wallet,
} from 'lucide-react';
import { api } from './api/client';
import { AdminPinModal } from './components/AdminPinModal';
import { BrandLogo } from './components/BrandLogo';
import { ConfirmModal } from './components/ConfirmModal';
import { ToastBanner, type ToastMessage } from './components/Toast';
import { AccountsPage } from './pages/AccountsPage';
import { FamiliesPage } from './pages/FamiliesPage';
import { OrdersPage } from './pages/OrdersPage';
import { PosPage } from './pages/PosPage';
import { ProductsPage } from './pages/ProductsPage';
import { ReportsPage } from './pages/ReportsPage';

type NavTab = 'pos' | 'orders' | 'families' | 'accounts' | 'products' | 'reports';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: typeof Coffee;
}> = [
  { id: 'pos', label: 'Caja POS', shortLabel: 'Caja', icon: Coffee },
  { id: 'orders', label: 'Órdenes', shortLabel: 'Órdenes', icon: ClipboardList },
  { id: 'families', label: 'Familias', shortLabel: 'Familias', icon: Users },
  { id: 'accounts', label: 'Cuentas y Sábados', shortLabel: 'Sábados', icon: Wallet },
  { id: 'products', label: 'Productos', shortLabel: 'Menú', icon: Package },
  { id: 'reports', label: 'Reportes', shortLabel: 'Reportes', icon: BarChart3 },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('pos');
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [isDefaultPin, setIsDefaultPin] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [exitingApp, setExitingApp] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('francos_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('francos_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ id: Date.now(), type, text });
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await api.authStatus();
      setAdminUnlocked(status.unlocked);
      setIsDefaultPin(status.isDefaultPin);
    } catch {
      // Ignore if starting up
    }
  }, []);

  useEffect(() => {
    api
      .getSettings()
      .then(setSettings)
      .catch(() => {
        notify('error', 'No se pudo cargar la configuración del servidor.');
      });
    refreshAuthStatus();
  }, [refreshAuthStatus, notify]);

  useEffect(() => {
    if (!contentRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(
      contentRef.current,
      { opacity: 0, y: 8 },
      {
        opacity: 1,
        y: 0,
        duration: 0.18,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      }
    );
  }, [activeTab]);

  async function handleToggleAdminLock() {
    if (adminUnlocked) {
      await api.lockAdmin();
      setAdminUnlocked(false);
      notify('success', 'Modo Administrador bloqueado (Modo Caja seguro).');
    } else {
      setPinModalOpen(true);
    }
  }

  async function handleShutdownPos() {
    setExitingApp(true);
    try {
      await api.shutdownSystem();
      window.close();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'No se pudo cerrar el servidor local.');
    } finally {
      setExitingApp(false);
      setConfirmExitOpen(false);
    }
  }

  return (
    <div className="w-full min-h-screen bg-[#F6F8F4] text-[#1D2419] flex flex-col md:flex-row">
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

      <ConfirmModal
        open={confirmExitOpen}
        onCancel={() => setConfirmExitOpen(false)}
        onConfirm={handleShutdownPos}
        title="Cerrar Franco's Cafetería POS"
        message="Se cerrará la pantalla del sistema y se apagará el servidor local (incluido el túnel móvil si está activo)."
        confirmLabel="Sí, cerrar POS"
        tone="danger"
        loading={exitingApp}
      />

      <AdminPinModal
        open={pinModalOpen}
        isDefaultPin={isDefaultPin}
        onClose={() => setPinModalOpen(false)}
        onUnlocked={(defaultFlag) => {
          setAdminUnlocked(true);
          setIsDefaultPin(defaultFlag);
        }}
        onNotify={notify}
      />

      {/* Desktop / 15" Touch Sidebar */}
      <aside className="hidden md:flex md:w-20 xl:w-56 shrink-0 flex-col justify-between bg-white border-r border-[#DCE5D8] p-2.5 xl:p-4 sticky top-0 h-screen">
        <div className="space-y-5">
          <div className="flex items-center justify-center xl:justify-start gap-2.5 px-1 pt-1">
            <BrandLogo compact className="xl:w-14 xl:h-10" />
            <div className="hidden xl:block min-w-0">
              <p className="font-bold text-sm text-[#1E3317] truncate tracking-tight">
                {settings.business_name || "Franco's Cafetería"}
              </p>
              <p className="text-[11px] text-[#9A761D] font-medium truncate">
                {settings.school_name || 'Colegio García Flamenco'}
              </p>
            </div>
          </div>

          <nav className="space-y-1.5">
            {NAV_ITEMS.map(({ id, label, shortLabel, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`w-full min-h-[50px] px-2 xl:px-3 py-1.5 rounded-2xl flex flex-col xl:flex-row items-center justify-center xl:justify-start gap-1 xl:gap-3 font-semibold transition active:scale-[0.98] ${
                    active
                      ? 'bg-[#5B9A40] text-white shadow-sm'
                      : 'text-stone-600 hover:bg-[#EEF6EA] hover:text-[#1E3317]'
                  }`}
                  title={label}
                >
                  <Icon className={`w-5 h-5 shrink-0 ${active ? 'text-[#FBF7EB]' : ''}`} />
                  <span className="xl:hidden text-[10px] leading-none">{shortLabel}</span>
                  <span className="hidden xl:inline text-sm truncate">{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full min-h-[42px] px-2 xl:px-3 py-1.5 rounded-xl flex flex-col xl:flex-row items-center justify-center xl:justify-between gap-1 xl:gap-2 font-semibold border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 transition active:scale-[0.98]"
            title={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            aria-label={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          >
            <div className="flex items-center gap-2">
              {darkMode ? (
                <Sun className="w-4 h-4 text-[#E9C35C] shrink-0" />
              ) : (
                <Moon className="w-4 h-4 text-stone-600 shrink-0" />
              )}
              <span className="hidden xl:inline text-xs">
                {darkMode ? 'Modo Claro' : 'Modo Oscuro'}
              </span>
            </div>
            <span className="xl:hidden text-[10px] leading-none">
              {darkMode ? 'Claro' : 'Oscuro'}
            </span>
            <span className="hidden xl:inline text-[11px] font-medium text-stone-500">
              {darkMode ? 'Día' : 'Noche'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleToggleAdminLock}
            className={`w-full min-h-[46px] px-2 xl:px-3 py-1.5 rounded-xl flex flex-col xl:flex-row items-center justify-center xl:justify-between gap-1 xl:gap-2 font-semibold border transition active:scale-[0.98] ${
              adminUnlocked
                ? 'bg-[#1E3317] border-[#1E3317] text-white hover:bg-[#2A4520]'
                : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#6E5312] hover:bg-[#F5ECD2]'
            }`}
            title={adminUnlocked ? 'Cerrar sesión Admin' : 'Ingresar PIN Admin'}
          >
            <div className="flex items-center gap-2">
              {adminUnlocked ? (
                <span className="w-2 h-2 rounded-full bg-[#8CE06C] shrink-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-[#9A761D] shrink-0" />
              )}
              <span className="hidden xl:inline text-xs">
                {adminUnlocked ? 'Turno: Admin' : 'Turno: Caja'}
              </span>
            </div>
            <span className="xl:hidden text-[10px] leading-none">
              {adminUnlocked ? 'Salir' : 'PIN'}
            </span>
            <span
              className={`hidden xl:inline text-[11px] font-medium ${
                adminUnlocked ? 'text-[#D6B152]' : 'text-[#9A761D]'
              }`}
            >
              {adminUnlocked ? 'Bloquear' : 'Acceso'}
            </span>
          </button>

          <div className="hidden xl:block rounded-xl bg-[#EEF6EA]/70 border border-[#C9DFBF] p-3 text-[11px] text-[#35522B]">
            <p className="font-semibold text-[#1E3317]">
              Impresora: {settings.printer_model || 'SAT 22T UE'} ({settings.printer_width_mm || '80'} mm)
            </p>
            <p className="mt-0.5">Corte Parvularia: {settings.parvularia_cutoff_time || '07:30'}</p>
            {isDefaultPin && (
              <button
                type="button"
                onClick={() => setActiveTab('reports')}
                className="mt-1 text-[#9A761D] font-semibold underline text-left"
              >
                Cambiar PIN inicial (1234)
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setConfirmExitOpen(true)}
            className="w-full min-h-[40px] px-2 xl:px-3 py-1.5 rounded-xl flex flex-col xl:flex-row items-center justify-center xl:justify-between gap-1 xl:gap-2 font-semibold border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 transition active:scale-[0.98]"
            title="Cerrar aplicación y apagar servidor"
          >
            <div className="flex items-center gap-2">
              <Power className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline text-xs">Cerrar POS</span>
            </div>
            <span className="xl:hidden text-[10px] leading-none">Salir</span>
            <span className="hidden xl:inline text-[11px] font-medium text-rose-700/80">
              Apagar
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="md:hidden bg-white border-b border-[#DCE5D8] px-3.5 py-2 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo compact />
          <div className="min-w-0">
            <p className="font-bold text-sm text-[#1E3317] leading-tight truncate tracking-tight">
              Franco&apos;s Cafetería
            </p>
            <p className="text-[11px] text-[#9A761D] font-medium leading-tight truncate">
              {settings.school_name || 'Colegio García Flamenco'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="p-2 rounded-lg border border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100 transition"
            title={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            aria-label={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-[#E9C35C]" />
            ) : (
              <Moon className="w-4 h-4 text-stone-600" />
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleAdminLock}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 shrink-0 transition ${
            adminUnlocked
              ? 'bg-[#1E3317] border-[#1E3317] text-white'
              : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#6E5312]'
          }`}
          title={adminUnlocked ? 'Bloquear Administrador' : 'Desbloquear con PIN'}
        >
          {adminUnlocked ? (
            <>
              <span className="w-2 h-2 rounded-full bg-[#8CE06C]" />
              <span>Admin</span>
            </>
          ) : (
            <>
              <KeyRound className="w-3.5 h-3.5 text-[#9A761D]" />
              <span>PIN</span>
            </>
          )}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full p-3 sm:p-4 pb-24 md:pb-4 min-w-0">
        <div ref={contentRef} className="w-full h-full max-w-[1600px] mx-auto">
          {activeTab === 'pos' && (
            <PosPage
              settings={settings}
              adminUnlocked={adminUnlocked}
              onRequireAdmin={() => setPinModalOpen(true)}
              onNotify={notify}
            />
          )}
          {activeTab === 'orders' && (
            <OrdersPage
              settings={settings}
              onRequireAdmin={() => setPinModalOpen(true)}
              onNotify={notify}
            />
          )}
          {activeTab === 'families' && (
            <FamiliesPage
              settings={settings}
              adminUnlocked={adminUnlocked}
              onRequireAdmin={() => setPinModalOpen(true)}
              onNotify={notify}
            />
          )}
          {activeTab === 'accounts' && (
            <AccountsPage
              onRequireAdmin={() => setPinModalOpen(true)}
              onNotify={notify}
            />
          )}
          {activeTab === 'products' && (
            <ProductsPage
              onRequireAdmin={() => setPinModalOpen(true)}
              onNotify={notify}
            />
          )}
          {activeTab === 'reports' && (
            <ReportsPage
              settings={settings}
              adminUnlocked={adminUnlocked}
              onRequireAdmin={() => setPinModalOpen(true)}
              onPinChanged={refreshAuthStatus}
              onSettingsUpdated={setSettings}
              onNotify={notify}
            />
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#DCE5D8] grid grid-cols-6 px-1 py-1.5">
        {NAV_ITEMS.map(({ id, shortLabel, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[10px] font-semibold ${
                active ? 'text-[#477C31] bg-[#EEF6EA]' : 'text-stone-500'
              }`}
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span>{shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
