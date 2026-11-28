import { useState, type FormEvent } from 'react';
import { Delete, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { api, setStoredAdminToken } from '../api/client';
import { Modal } from './Modal';

export function AdminPinModal({
  open,
  isDefaultPin,
  onClose,
  onUnlocked,
  onNotify,
}: {
  open: boolean;
  isDefaultPin: boolean;
  onClose: () => void;
  onUnlocked: (isDefaultPin: boolean) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submitPin(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!pin.trim()) return;
    setSubmitting(true);
    try {
      const res = await api.unlockAdmin(pin.trim());
      setPin('');
      onUnlocked(res.isDefaultPin);
      onNotify('success', 'Modo Administrador desbloqueado.');
      onClose();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'PIN incorrecto.');
      setPin('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setPin('');
        onClose();
      }}
      title="Desbloquear Administrador"
      subtitle="Ingresa el PIN de dueña/administrador para realizar cambios sensibles"
      maxWidthClass="max-w-sm"
      zIndexClass="z-[65]"
    >
      <form onSubmit={submitPin} className="space-y-4">
        {isDefaultPin && (
          <div className="rounded-2xl bg-[#FBF7EB] border border-[#DFCFA3] p-3 text-xs text-[#6E5312]">
            PIN inicial de fábrica: <strong>1234</strong>. Te recomendamos cambiarlo desde{' '}
            <strong>Reportes → Seguridad y PIN</strong>.
          </div>
        )}

        <div className="relative">
          <Lock className="w-5 h-5 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder="••••"
            className="w-full pl-11 pr-4 py-2.5 rounded-2xl border border-stone-300 text-center text-2xl font-bold tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
          />
        </div>

        {/* Touch keypad for PIN */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setPin((p) => (p.length < 8 ? `${p}${d}` : p))}
              className="min-h-[44px] rounded-xl bg-stone-100 hover:bg-stone-200 font-bold text-lg text-stone-900 active:scale-95 transition"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPin('')}
            className="min-h-[44px] rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-semibold text-stone-600"
          >
            Limpiar
          </button>
          <button
            type="button"
            onClick={() => setPin((p) => (p.length < 8 ? `${p}0` : p))}
            className="min-h-[44px] rounded-xl bg-stone-100 hover:bg-stone-200 font-bold text-lg text-stone-900 active:scale-95 transition"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((p) => p.slice(0, -1))}
            className="min-h-[44px] rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 flex items-center justify-center"
            aria-label="Borrar"
          >
            <Delete className="w-5 h-5" />
          </button>
        </div>

        <button
          type="submit"
          disabled={submitting || pin.length < 4}
          className="w-full min-h-[48px] rounded-2xl bg-stone-900 hover:bg-stone-800 disabled:opacity-45 text-white font-semibold text-sm flex items-center justify-center gap-2"
        >
          <ShieldCheck className="w-4 h-4" />
          {submitting ? 'Verificando...' : 'Desbloquear'}
        </button>
      </form>
    </Modal>
  );
}

export function ChangePinForm({
  onPinChanged,
  onNotify,
}: {
  onPinChanged: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{4,8}$/.test(newPin)) {
      onNotify('error', 'El nuevo PIN debe tener entre 4 y 8 dígitos numéricos.');
      return;
    }
    if (newPin !== confirmPin) {
      onNotify('error', 'La confirmación del nuevo PIN no coincide.');
      return;
    }

    setSaving(true);
    try {
      await api.changeAdminPin(currentPin, newPin);
      setStoredAdminToken(null);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      onPinChanged();
      onNotify('success', 'PIN de administrador actualizado. Vuelve a desbloquear con tu nuevo PIN.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'No se pudo cambiar el PIN.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-3"
    >
      <div className="flex items-center gap-2">
        <KeyRound className="w-5 h-5 text-[#9A761D]" />
        <h2 className="font-bold text-stone-900 text-base">Cambiar PIN de Administrador</h2>
      </div>
      <p className="text-xs text-stone-500">
        Por seguridad, debes ingresar tu PIN actual antes de definir uno nuevo (4 a 8 dígitos).
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">PIN Actual *</label>
          <input
            required
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={currentPin}
            onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
            placeholder="••••"
            className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm font-bold tracking-widest"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">Nuevo PIN *</label>
          <input
            required
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
            placeholder="4-8 dígitos"
            className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm font-bold tracking-widest"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-stone-600 mb-1">
            Confirmar Nuevo PIN *
          </label>
          <input
            required
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
            placeholder="Repetir PIN"
            className="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm font-bold tracking-widest"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-50 text-white text-xs font-semibold"
        >
          {saving ? 'Guardando...' : 'Actualizar PIN'}
        </button>
      </div>
    </form>
  );
}
