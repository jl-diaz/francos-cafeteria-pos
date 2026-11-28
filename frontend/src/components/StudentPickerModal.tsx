import { useEffect, useState } from 'react';
import { Search, UserCheck, AlertTriangle } from 'lucide-react';
import { api } from '../api/client';
import type { StudentSearchResult } from '../types';
import { SCHOOL_LEVEL_LABELS, formatCents } from '../utils/format';
import { Modal } from './Modal';

export function StudentPickerModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (student: StudentSearchResult) => void;
}) {
  const [query, setQuery] = useState('');
  const [students, setStudents] = useState<StudentSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setErrorText(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchStudents(query);
        if (!cancelled) setStudents(res);
      } catch (err) {
        if (!cancelled) {
          setErrorText(err instanceof Error ? err.message : 'No se pudo cargar la lista de alumnos.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Seleccionar Alumno o Cuenta"
      subtitle="Busca por código de alumno/carnet, nombre, grado, familia o código (ej. FAM-001)"
      maxWidthClass="max-w-3xl"
    >
      <div className="relative mb-4">
        <Search className="w-5 h-5 text-stone-400 absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Escribir código de alumno, nombre, grado o familia..."
          autoFocus
          className="w-full pl-12 pr-4 py-3.5 rounded-2xl border border-stone-300 text-base focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
        />
      </div>

      {errorText ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-6 text-center text-sm font-medium text-rose-700">
          {errorText}
        </div>
      ) : loading ? (
        <p className="text-center py-8 text-sm text-stone-500">Buscando alumnos...</p>
      ) : students.length === 0 ? (
        <p className="text-center py-8 text-sm text-stone-500">
          No se encontraron alumnos con ese criterio.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[56vh] overflow-y-auto pr-1">
          {students.map((st) => {
            const isPrepaid = st.current_balance_cents < 0;
            const isSuspended = st.family_status === 'SUSPENDED';

            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  onSelect(st);
                  onClose();
                }}
                className={`text-left rounded-2xl border p-4 transition active:scale-[0.98] flex flex-col justify-between gap-2 ${
                  isSuspended
                    ? 'border-rose-200 bg-rose-50/50 hover:bg-rose-50'
                    : 'border-stone-200 bg-white hover:border-[#5B9A40] hover:bg-[#EEF6EA]/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-stone-900 text-base leading-tight">
                      {st.full_name}
                    </p>
                    <p className="text-xs text-stone-600 mt-0.5">
                      {st.grade} {st.section} • {SCHOOL_LEVEL_LABELS[st.school_level]}
                    </p>
                    {st.allergies_notes && (
                      <p className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                        <AlertTriangle className="w-3 h-3 shrink-0" /> Alergia: {st.allergies_notes}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-stone-100 text-stone-700">
                      {st.account_code}
                    </span>
                    {st.student_code && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-[#1E3317] text-white">
                        {st.student_code}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-xs">
                  <span className="text-stone-600 truncate max-w-[55%]">
                    <UserCheck className="w-3.5 h-3.5 inline mr-1 text-stone-400" />
                    {st.guardian_name}
                  </span>
                  {isSuspended ? (
                    <span className="font-bold text-rose-700 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" /> Suspendida
                    </span>
                  ) : isPrepaid ? (
                    <span className="font-bold text-emerald-700">
                      A favor: {formatCents(Math.abs(st.current_balance_cents))}
                    </span>
                  ) : (
                    <span className="font-semibold text-stone-800">
                      Saldo: {formatCents(st.current_balance_cents)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
