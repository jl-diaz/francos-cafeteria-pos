import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirmar',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={loading ? () => {} : onCancel}
      title={title}
      maxWidthClass="max-w-md"
      zIndexClass="z-[70]"
    >
      <div className="space-y-4">
        <div
          className={`rounded-2xl border p-3.5 flex items-start gap-3 text-sm ${
            tone === 'danger'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#6E5312]'
          }`}
        >
          <AlertTriangle
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              tone === 'danger' ? 'text-rose-600' : 'text-[#9A761D]'
            }`}
          />
          <p className="leading-relaxed">{message}</p>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="min-h-[42px] px-4 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`min-h-[42px] px-5 rounded-xl text-white text-sm font-semibold transition disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-[#5B9A40] hover:bg-[#477C31]'
            }`}
          >
            {loading ? 'Procesando...' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
