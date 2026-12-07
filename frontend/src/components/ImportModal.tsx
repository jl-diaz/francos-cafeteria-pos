import { useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type { FamiliesImportPreview, ProductsImportPreview } from '../types';
import {
  SCHOOL_LEVEL_LABELS,
  downloadCsvTemplate,
  formatCents,
  getCategoryLabel,
} from '../utils/format';
import { Modal } from './Modal';

type ImportMode = 'families' | 'products';

const FAMILIES_TEMPLATE_CSV = [
  'codigo_cuenta,responsable,dui,whatsapp,parentesco,tipo_cuenta,limite_semanal,saldo_inicial,contrato_firmado,codigo_alumno,alumno,grado,seccion,nivel,alergias',
  'FAM-010,Familia Morales,04112233-4,7888-9900,Madre,FAMILY,30.00,0.00,SI,2026-001,Sofía Morales,Parvularia 5,A,PARVULARIA,',
  'FAM-010,Familia Morales,04112233-4,7888-9900,Madre,FAMILY,30.00,0.00,SI,2026-002,Diego Morales,4° Grado,B,CUARTO_A_BACHILLERATO,Sin maní',
  'FAM-011,Carlos Méndez,05112233-1,7111-4455,Padre,INDIVIDUAL,20.00,2.50,NO,2026-003,Camila Méndez,2° Grado,A,PRIMER_CICLO,',
].join('\n');

const PRODUCTS_TEMPLATE_CSV = [
  'codigo,nombre,categoria,precio,boton_rapido,activo',
  '20,Pupusa Ayote con Queso,PUPUSAS_SNACKS,0.75,SI,SI',
  '21,Desayuno Ranchero,DESAYUNOS,2.50,SI,SI',
  '22,Jugo de Naranja Natural,BEBIDAS,0.90,SI,SI',
].join('\n');

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export function ImportModal({
  open,
  mode,
  onClose,
  onImported,
  onRequireAdmin,
  onNotify,
}: {
  open: boolean;
  mode: ImportMode;
  onClose: () => void;
  onImported: () => void;
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [familiesPreview, setFamiliesPreview] = useState<FamiliesImportPreview | null>(null);
  const [productsPreview, setProductsPreview] = useState<ProductsImportPreview | null>(null);

  function resetState() {
    setFamiliesPreview(null);
    setProductsPreview(null);
    setLoading(false);
    setConfirming(false);
  }

  function handleClose() {
    resetState();
    onClose();
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLoading(true);
    setFamiliesPreview(null);
    setProductsPreview(null);

    try {
      const base64 = await fileToBase64(file);
      if (mode === 'families') {
        const preview = await api.previewFamiliesImport(file.name, base64);
        setFamiliesPreview(preview);
      } else {
        const preview = await api.previewProductsImport(file.name, base64);
        setProductsPreview(preview);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al analizar el archivo.');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm() {
    setConfirming(true);
    try {
      if (mode === 'families' && familiesPreview) {
        const res = await api.confirmFamiliesImport(familiesPreview.families);
        onNotify(
          'success',
          `Importación confirmada: ${res.familiesCreated} cuentas nuevas, ${res.familiesUpdated} actualizadas y ${res.studentsAdded} alumnos agregados.`
        );
      } else if (mode === 'products' && productsPreview) {
        const res = await api.confirmProductsImport(productsPreview.rows);
        onNotify(
          'success',
          `Importación confirmada: ${res.created} productos nuevos y ${res.updated} actualizados.`
        );
      }
      resetState();
      onImported();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al confirmar importación.');
    } finally {
      setConfirming(false);
    }
  }

  const hasPreview = Boolean(familiesPreview || productsPreview);

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={
        mode === 'families'
          ? 'Importar Familias y Alumnos (Excel / CSV)'
          : 'Importar Alimentos y Precios (Excel / CSV)'
      }
      subtitle="Paso 1: Sube tu archivo • Paso 2: Revisa todos los datos detectados • Paso 3: Confirma para guardar"
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        {/* Upload + Template bar */}
        <div className="rounded-2xl bg-stone-50 border border-stone-200 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-stone-900 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              Sube un archivo <code>.xlsx</code> o <code>.csv</code>
            </p>
            <p className="text-xs text-stone-600">
              {mode === 'families'
                ? 'Las filas que compartan código o responsable + WhatsApp se agrupan automáticamente en una misma familia.'
                : 'Si un código ya existe en el catálogo, se muestra como "Actualizar" para que lo verifiques antes.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCsvTemplate(
                  mode === 'families'
                    ? 'plantilla-familias-alumnos.csv'
                    : 'plantilla-productos-menu.csv',
                  mode === 'families' ? FAMILIES_TEMPLATE_CSV : PRODUCTS_TEMPLATE_CSV
                )
              }
              className="min-h-[42px] px-3.5 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-stone-800 text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Plantilla CSV
            </button>

            <label className="min-h-[42px] px-4 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-4 h-4" />
              {loading ? 'Analizando...' : hasPreview ? 'Cambiar Archivo' : 'Seleccionar Archivo'}
              <input
                type="file"
                accept=".xlsx,.csv,.txt"
                onChange={handleFileChange}
                disabled={loading || confirming}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {/* Families Preview */}
        {familiesPreview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3">
                <p className="text-[11px] text-stone-500">Filas leídas</p>
                <p className="text-lg font-bold text-stone-900">{familiesPreview.totalRows}</p>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <p className="text-[11px] text-emerald-800">Familias listas</p>
                <p className="text-lg font-bold text-emerald-900">{familiesPreview.familiesCount}</p>
              </div>
              <div className="rounded-xl bg-blue-50 border border-blue-200 p-3">
                <p className="text-[11px] text-blue-800">Alumnos detectados</p>
                <p className="text-lg font-bold text-blue-900">{familiesPreview.studentsCount}</p>
              </div>
              <div
                className={`rounded-xl border p-3 ${
                  familiesPreview.errorCount > 0
                    ? 'bg-rose-50 border-rose-200'
                    : 'bg-stone-50 border-stone-200'
                }`}
              >
                <p className="text-[11px] text-stone-600">Errores / Omitidas</p>
                <p
                  className={`text-lg font-bold ${
                    familiesPreview.errorCount > 0 ? 'text-rose-700' : 'text-stone-800'
                  }`}
                >
                  {familiesPreview.errorCount}
                </p>
              </div>
            </div>

            {familiesPreview.errors.length > 0 && (
              <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 space-y-1 max-h-36 overflow-y-auto">
                <p className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Filas con observaciones (no se importarán):
                </p>
                {familiesPreview.errors.map((err, i) => (
                  <p key={i} className="text-xs text-rose-800">
                    • Fila {err.rowNumber}: {err.message}
                  </p>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-stone-200 overflow-hidden">
              <div className="max-h-72 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-stone-50 border-b border-stone-200 sticky top-0">
                    <tr className="text-stone-600">
                      <th className="py-2.5 px-3">Acción</th>
                      <th className="py-2.5 px-3">Cuenta</th>
                      <th className="py-2.5 px-3">Responsable / WhatsApp</th>
                      <th className="py-2.5 px-3">Límite / Saldo Ini.</th>
                      <th className="py-2.5 px-3">Hijos / Alumnos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {familiesPreview.families.map((fam) => (
                      <tr key={fam.account_code + fam.guardian_name}>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-lg font-bold text-[10px] ${
                              fam.action === 'CREATE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-[#FBF7EB] text-[#846214]'
                            }`}
                          >
                            {fam.action === 'CREATE' ? 'NUEVA' : 'ACTUALIZAR'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-bold text-stone-900">
                          {fam.account_code}
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-semibold text-stone-900">{fam.guardian_name}</p>
                          <p className="text-stone-500">{fam.whatsapp}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <p>Lím: {formatCents(fam.weekly_limit_cents)}</p>
                          <p className="text-stone-500">
                            Ini: {formatCents(fam.initial_balance_cents)}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 space-y-1">
                          {fam.students.map((st, idx) => (
                            <div key={idx} className="text-stone-800">
                              <strong>{st.full_name}</strong> ({st.grade} {st.section}) —{' '}
                              <span className="text-stone-500">
                                {SCHOOL_LEVEL_LABELS[st.school_level]}
                              </span>
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[44px] px-4 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={confirming || familiesPreview.families.length === 0}
                onClick={handleConfirm}
                className="min-h-[44px] px-5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] disabled:opacity-45 text-white text-sm font-semibold flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                {confirming
                  ? 'Importando...'
                  : `Confirmar e Importar (${familiesPreview.familiesCount} familias)`}
              </button>
            </div>
          </div>
        )}

        {/* Products Preview */}
        {productsPreview && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3">
                <p className="text-[11px] text-stone-500">Filas leídas</p>
                <p className="text-lg font-bold text-stone-900">{productsPreview.totalRows}</p>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <p className="text-[11px] text-emerald-800">Productos listos</p>
                <p className="text-lg font-bold text-emerald-900">{productsPreview.validCount}</p>
              </div>
              <div
                className={`rounded-xl border p-3 ${
                  productsPreview.errorCount > 0
                    ? 'bg-rose-50 border-rose-200'
                    : 'bg-stone-50 border-stone-200'
                }`}
              >
                <p className="text-[11px] text-stone-600">Errores / Omitidas</p>
                <p
                  className={`text-lg font-bold ${
                    productsPreview.errorCount > 0 ? 'text-rose-700' : 'text-stone-800'
                  }`}
                >
                  {productsPreview.errorCount}
                </p>
              </div>
            </div>

            {productsPreview.errors.length > 0 && (
              <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 space-y-1 max-h-36 overflow-y-auto">
                <p className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Filas con errores (no se importarán):
                </p>
                {productsPreview.errors.map((err, i) => (
                  <p key={i} className="text-xs text-rose-800">
                    • Fila {err.rowNumber}: {err.message}
                  </p>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-stone-200 overflow-hidden">
              <div className="max-h-72 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-stone-50 border-b border-stone-200 sticky top-0">
                    <tr className="text-stone-600">
                      <th className="py-2.5 px-3">Acción</th>
                      <th className="py-2.5 px-3">Código</th>
                      <th className="py-2.5 px-3">Producto</th>
                      <th className="py-2.5 px-3">Categoría</th>
                      <th className="py-2.5 px-3">Precio</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {productsPreview.rows.map((row) => (
                      <tr key={row.code}>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-lg font-bold text-[10px] ${
                              row.action === 'CREATE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-[#FBF7EB] text-[#846214]'
                            }`}
                          >
                            {row.action === 'CREATE' ? 'NUEVO' : 'ACTUALIZAR'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-bold text-stone-900">{row.code}</td>
                        <td className="py-2 px-3 font-semibold text-stone-900">{row.name}</td>
                        <td className="py-2 px-3 text-stone-600">
                          {getCategoryLabel(row.category)}
                        </td>
                        <td className="py-2 px-3 font-bold text-[#9A761D]">
                          {formatCents(row.price_cents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[44px] px-4 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={confirming || productsPreview.rows.length === 0}
                onClick={handleConfirm}
                className="min-h-[44px] px-5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] disabled:opacity-45 text-white text-sm font-semibold flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                {confirming
                  ? 'Importando...'
                  : `Confirmar e Importar (${productsPreview.validCount} productos)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
