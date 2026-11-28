import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  type: 'success' | 'error';
  text: string;
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!toast || !ref.current) return;
    gsap.fromTo(
      ref.current,
      { y: -16, opacity: 0, scale: 0.96 },
      { y: 0, opacity: 1, scale: 1, duration: 0.25, ease: 'power2.out' }
    );
    const timer = window.setTimeout(onDismiss, 3800);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const isError = toast.type === 'error';

  return (
    <div className="fixed top-4 right-4 z-[70] max-w-md w-[calc(100%-2rem)]">
      <div
        ref={ref}
        role="status"
        className={`flex items-center gap-3 rounded-2xl px-4 py-3.5 shadow-lg border ${
          isError
            ? 'bg-rose-50 dark:bg-[#2A1519]! border-rose-200 dark:border-rose-700/70! text-rose-900'
            : 'bg-[#EEF6EA] dark:bg-[#1A2916]! border-[#C9DFBF] dark:border-[#477C31]! text-[#1E3317]'
        }`}
      >
        {isError ? (
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
        ) : (
          <CheckCircle2 className="w-5 h-5 text-[#5B9A40] shrink-0" />
        )}
        <p className="text-sm font-medium flex-1">{toast.text}</p>
        <button
          type="button"
          onClick={onDismiss}
          className="p-1 rounded-lg hover:bg-black/5 text-stone-500"
          aria-label="Cerrar notificación"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
