import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  LogOut,
  MessageCircle,
  MessageSquareText,
  QrCode,
  RefreshCw,
  Send,
  StopCircle,
  XCircle,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type {
  WeeklyStatement,
  WhatsAppBatchStatus,
  WhatsAppStatus,
} from '../types';
import { formatWhatsAppNumberDisplay } from '../utils/format';
import { Modal } from './Modal';

function formatDurationSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s} s`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${mins} min ${rem} s` : `${mins} min`;
}

export function WhatsAppBatchModal({
  open,
  onClose,
  selectedStatements,
  weekStart,
  weekEnd,
  activeBatch,
  onBatchUpdated,
  onRequireAdmin,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  selectedStatements: WeeklyStatement[];
  weekStart: string;
  weekEnd: string;
  activeBatch: WhatsAppBatchStatus | null;
  onBatchUpdated: (batch: WhatsAppBatchStatus) => void;
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [waStatus, setWaStatus] = useState<WhatsAppStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [startingSend, setStartingSend] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const [sendText, setSendText] = useState(true);
  const [sendPdf, setSendPdf] = useState(true);
  const [showPreSendConfig, setShowPreSendConfig] = useState(true);

  const fetchStatus = useCallback(async () => {
    try {
      const status = await api.getWhatsAppStatus();
      setWaStatus(status);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
    }
  }, [onRequireAdmin]);

  useEffect(() => {
    if (!open) return;
    setLoadingStatus(true);
    void fetchStatus().finally(() => setLoadingStatus(false));

    if (activeBatch?.status === 'RUNNING') {
      setShowPreSendConfig(false);
    } else {
      setShowPreSendConfig(true);
    }
  }, [open, fetchStatus, activeBatch?.status]);

  // Auto-poll QR / connection status while waiting for scan
  useEffect(() => {
    if (!open) return;
    if (waStatus?.state !== 'CONNECTING' && waStatus?.state !== 'QR_READY') return;

    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [open, waStatus?.state, fetchStatus]);

  async function handleConnect() {
    setConnecting(true);
    try {
      const status = await api.connectWhatsApp();
      setWaStatus(status);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify(
        'error',
        err instanceof Error ? err.message : 'No se pudo iniciar la conexión de WhatsApp.'
      );
    } finally {
      setConnecting(false);
    }
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      const status = await api.disconnectWhatsApp(true);
      setWaStatus(status);
      onNotify('success', 'Sesión de WhatsApp desvinculada.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'No se pudo desvincular WhatsApp.'
      );
    } finally {
      setDisconnecting(false);
    }
  }

  async function launchBatch(familyIds: number[]) {
    if (familyIds.length === 0) return;
    if (!sendText && !sendPdf) {
      onNotify('error', 'Selecciona al menos una opción: enviar texto, PDF o ambos.');
      return;
    }

    setStartingSend(true);
    try {
      const batch = await api.startWhatsAppBatch({
        week_start: weekStart,
        week_end: weekEnd,
        family_ids: familyIds,
        send_text: sendText,
        send_pdf: sendPdf,
      });
      setShowPreSendConfig(false);
      onBatchUpdated(batch);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify(
        'error',
        err instanceof Error ? err.message : 'No se pudo iniciar el envío por WhatsApp.'
      );
    } finally {
      setStartingSend(false);
    }
  }

  async function handleCancelBatch() {
    setCancelling(true);
    try {
      const batch = await api.cancelWhatsAppBatch();
      onBatchUpdated(batch);
      onNotify('error', 'Deteniendo envío después del mensaje actual...');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'No se pudo detener el envío.'
      );
    } finally {
      setCancelling(false);
    }
  }

  const isRunning = activeBatch?.status === 'RUNNING';
  const isFinished =
    !showPreSendConfig &&
    activeBatch &&
    (activeBatch.status === 'COMPLETED' || activeBatch.status === 'CANCELLED');

  const progressPct =
    activeBatch && activeBatch.total > 0
      ? Math.round((activeBatch.processedCount / activeBatch.total) * 100)
      : 0;

  const retryableIds =
    activeBatch?.items
      .filter((it) => it.status === 'FAILED' || it.status === 'SKIPPED')
      .map((it) => it.familyId) ?? [];

  const estimatedTotalSec = selectedStatements.length * 9;

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeOnBackdrop={!isRunning}
      title="Envío Automático por WhatsApp"
      subtitle={`Semana del ${weekStart} al ${weekEnd}`}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* 1. LOADING / SENDING SCREEN */}
        {isRunning && activeBatch && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] p-4 flex items-start gap-3">
              <Loader2 className="w-6 h-6 text-[#5B9A40] animate-spin shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 space-y-1">
                <p className="font-bold text-sm text-[#1E3317]">
                  Ejecutando envío automático por WhatsApp...
                </p>
                <p className="text-xs text-[#35522B]">
                  Por favor no cierres el servidor del POS. Se aplica una pausa de seguridad de 6 a 12 segundos entre cada familia para evitar bloqueos.
                </p>
                {activeBatch.currentFamilyName && (
                  <p className="text-xs font-semibold text-[#1E3317] pt-1">
                    Enviando ahora: <span className="underline">{activeBatch.currentFamilyName}</span>
                  </p>
                )}
              </div>
            </div>

            {/* Progress Bar & Counters */}
            <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                <span className="text-stone-700">
                  Progreso: {activeBatch.processedCount} de {activeBatch.total} ({progressPct}%)
                </span>
                <span className="text-stone-500 inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  Restante aprox.: {formatDurationSeconds(activeBatch.estimatedRemainingSec)}
                </span>
              </div>

              <div className="h-3 w-full rounded-full bg-stone-100 overflow-hidden">
                <div
                  className="h-full bg-[#5B9A40] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="rounded-xl bg-[#EEF6EA] border border-[#C9DFBF] p-2">
                  <p className="text-[11px] text-[#35522B]">Enviados ✓</p>
                  <p className="text-lg font-bold text-[#1E3317]">{activeBatch.sentCount}</p>
                </div>
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-2">
                  <p className="text-[11px] text-rose-700">Fallidos</p>
                  <p className="text-lg font-bold text-rose-800">{activeBatch.failedCount}</p>
                </div>
                <div className="rounded-xl bg-stone-50 border border-stone-200 p-2">
                  <p className="text-[11px] text-stone-600">En espera</p>
                  <p className="text-lg font-bold text-stone-900">
                    {Math.max(0, activeBatch.total - activeBatch.processedCount)}
                  </p>
                </div>
              </div>
            </div>

            {/* Per-family live status list */}
            <div className="rounded-2xl border border-stone-200 divide-y divide-stone-100 max-h-60 overflow-y-auto">
              {activeBatch.items.map((item) => (
                <div
                  key={item.familyId}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-stone-900 truncate">
                      {item.accountCode} — {item.guardianName}
                    </p>
                    <p className="text-stone-500">{item.phoneDisplay}</p>
                    {item.error && <p className="text-rose-600 mt-0.5">{item.error}</p>}
                  </div>
                  <div className="shrink-0">
                    {item.status === 'SENT' && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EEF6EA] text-[#1E3317] font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#5B9A40]" /> Enviado
                      </span>
                    )}
                    {item.status === 'SENDING' && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FBF7EB] text-[#846214] font-bold">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Enviando...
                      </span>
                    )}
                    {item.status === 'PENDING' && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 text-stone-600 font-semibold">
                        En espera
                      </span>
                    )}
                    {(item.status === 'FAILED' || item.status === 'SKIPPED') && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-bold">
                        <XCircle className="w-3.5 h-3.5" /> Pendiente
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl border border-stone-200 text-stone-700 text-xs font-semibold hover:bg-stone-50"
              >
                Minimizar (seguir viendo progreso)
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelBatch}
                className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <StopCircle className="w-4 h-4" />
                {cancelling ? 'Deteniendo...' : 'Detener envío'}
              </button>
            </div>
          </div>
        )}

        {/* 2. COMPLETION SUMMARY SCREEN */}
        {isFinished && activeBatch && (
          <div className="space-y-4">
            <div
              className={`rounded-2xl border p-4 flex items-start gap-3 ${
                activeBatch.failedCount === 0 &&
                activeBatch.skippedCount === 0 &&
                activeBatch.status === 'COMPLETED'
                  ? 'bg-[#EEF6EA] border-[#C9DFBF] text-[#1E3317]'
                  : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#6E5312]'
              }`}
            >
              {activeBatch.failedCount === 0 &&
              activeBatch.skippedCount === 0 &&
              activeBatch.status === 'COMPLETED' ? (
                <CheckCircle2 className="w-6 h-6 text-[#5B9A40] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-6 h-6 text-[#9A761D] shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <p className="font-bold text-sm">
                  {activeBatch.status === 'CANCELLED'
                    ? 'Envío detenido manualmente'
                    : activeBatch.failedCount === 0
                      ? '¡Envío por WhatsApp terminado con éxito!'
                      : 'Envío terminado con algunas cuentas pendientes'}
                </p>
                <p className="text-xs">
                  <strong>{activeBatch.sentCount}</strong> estados de cuenta fueron enviados y marcados como{' '}
                  <strong>Enviado ✓</strong>.{' '}
                  {activeBatch.failedCount + activeBatch.skippedCount > 0 && (
                    <>
                      <strong>{activeBatch.failedCount + activeBatch.skippedCount}</strong> permanecieron como{' '}
                      <strong>Pendiente de envío</strong>.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-stone-200 divide-y divide-stone-100 max-h-64 overflow-y-auto">
              {activeBatch.items.map((item) => (
                <div
                  key={item.familyId}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-stone-900 truncate">
                      {item.accountCode} — {item.guardianName}
                    </p>
                    <p className="text-stone-500">{item.phoneDisplay}</p>
                    {item.error && <p className="text-rose-600 mt-0.5">{item.error}</p>}
                  </div>
                  <div className="shrink-0">
                    {item.status === 'SENT' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EEF6EA] text-[#1E3317] font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#5B9A40]" /> Completado
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FBF7EB] text-[#846214] border border-[#DFCFA3] font-bold">
                        Pendiente
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {retryableIds.length > 0 && waStatus?.connected && (
                <button
                  type="button"
                  disabled={startingSend}
                  onClick={() => launchBatch(retryableIds)}
                  className="min-h-[42px] px-4 rounded-xl bg-[#FBF7EB] hover:bg-[#F5ECD2] border border-[#DFCFA3] text-[#6E5312] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reintentar pendientes ({retryableIds.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowPreSendConfig(true);
                  onClose();
                }}
                className="min-h-[42px] px-5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold"
              >
                Listo, cerrar
              </button>
            </div>
          </div>
        )}

        {/* 3. CONNECTION / PRE-SEND CONFIG SCREEN */}
        {!isRunning && !isFinished && (
          <>
            {loadingStatus && !waStatus ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-stone-500 text-sm">
                <Loader2 className="w-6 h-6 animate-spin text-[#5B9A40]" />
                <span>Verificando conexión de WhatsApp...</span>
              </div>
            ) : !waStatus?.connected ? (
              <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <QrCode className="w-6 h-6 text-[#5B9A40] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h3 className="font-bold text-sm text-stone-900">
                      Vincular WhatsApp de Franco's Cafetería
                    </h3>
                    <p className="text-xs text-stone-600">
                      Escanea el código QR una sola vez con el WhatsApp que envía los reportes (Dispositivos vinculados → Vincular dispositivo).
                    </p>
                  </div>
                </div>

                {waStatus?.lastError && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                    {waStatus.lastError}
                  </div>
                )}

                {waStatus?.qrDataUrl ? (
                  <div className="flex flex-col items-center gap-3 py-2">
                    <img
                      src={waStatus.qrDataUrl}
                      alt="Código QR de WhatsApp"
                      className="w-56 h-56 rounded-2xl bg-white p-2 border border-stone-200 shadow-sm"
                    />
                    <span className="text-xs text-stone-600 flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#5B9A40]" />
                      Esperando que escanees el código QR desde tu celular...
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={connecting || waStatus?.state === 'CONNECTING'}
                      onClick={handleConnect}
                      className="min-h-[44px] px-5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
                    >
                      {connecting || waStatus?.state === 'CONNECTING' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <QrCode className="w-4 h-4" />
                      )}
                      {connecting || waStatus?.state === 'CONNECTING'
                        ? 'Generando código QR...'
                        : 'Conectar WhatsApp (Mostrar QR)'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Connected Device Badge */}
                <div className="rounded-2xl bg-[#EEF6EA] border border-[#C9DFBF] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 text-xs">
                    <MessageCircle className="w-5 h-5 text-[#5B9A40]" />
                    <div>
                      <p className="font-bold text-[#1E3317]">
                        WhatsApp conectado {waStatus.name ? `(${waStatus.name})` : ''}
                      </p>
                      <p className="text-[#35522B]">
                        Número vinculado: {waStatus.phone || 'Sesión activa'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={disconnecting}
                    onClick={handleDisconnect}
                    className="px-3 py-1.5 rounded-xl bg-white border border-[#C9DFBF] text-[#1E3317] text-xs font-semibold hover:bg-stone-50 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {disconnecting ? 'Desconectando...' : 'Cambiar teléfono'}
                  </button>
                </div>

                {/* Format Options: Text and/or PDF */}
                <div className="rounded-2xl border border-stone-200 p-4 space-y-3">
                  <p className="text-xs font-bold text-stone-800">
                    ¿Qué deseas enviar a las {selectedStatements.length} familias seleccionadas?
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label
                      className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                        sendText
                          ? 'bg-[#EEF6EA]/70 border-[#5B9A40] text-[#1E3317]'
                          : 'bg-white border-stone-200 text-stone-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={sendText}
                        onChange={(e) => setSendText(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#5B9A40]"
                      />
                      <div className="text-xs">
                        <p className="font-bold flex items-center gap-1.5">
                          <MessageSquareText className="w-3.5 h-3.5" /> Mensaje de texto
                        </p>
                        <p className="text-[11px] opacity-80">
                          Resumen detallado por alumno y total a pagar.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                        sendPdf
                          ? 'bg-[#FBF7EB] border-[#9A761D] text-[#6E5312]'
                          : 'bg-white border-stone-200 text-stone-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={sendPdf}
                        onChange={(e) => setSendPdf(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#5B9A40]"
                      />
                      <div className="text-xs">
                        <p className="font-bold flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5" /> Estado de cuenta PDF
                        </p>
                        <p className="text-[11px] opacity-80">
                          Archivo PDF formal con el desglose completo.
                        </p>
                      </div>
                    </label>
                  </div>

                  {!sendText && !sendPdf && (
                    <p className="text-xs text-rose-600 font-semibold">
                      Debes marcar al menos una opción (Texto, PDF o ambos).
                    </p>
                  )}
                </div>

                {/* Selected Families Preview */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-stone-700">
                      Destinatarios seleccionados ({selectedStatements.length})
                    </span>
                    <span className="text-stone-500">
                      Tiempo estimado (con pausa segura): ~{formatDurationSeconds(estimatedTotalSec)}
                    </span>
                  </div>
                  <div className="rounded-2xl border border-stone-200 divide-y divide-stone-100 max-h-48 overflow-y-auto">
                    {selectedStatements.map((stmt) => (
                      <div
                        key={stmt.family.id}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-stone-900 truncate">
                          {stmt.family.account_code} — {stmt.family.guardian_name}
                        </span>
                        <span className="text-stone-600 font-mono shrink-0">
                          {formatWhatsAppNumberDisplay(
                            stmt.family.whatsapp,
                            stmt.family.whatsapp_country_code
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 rounded-xl border border-stone-200 text-stone-700 text-sm font-semibold hover:bg-stone-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={
                      startingSend ||
                      selectedStatements.length === 0 ||
                      (!sendText && !sendPdf)
                    }
                    onClick={() => launchBatch(selectedStatements.map((s) => s.family.id))}
                    className="min-h-[44px] px-5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
                  >
                    {startingSend ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    {startingSend
                      ? 'Iniciando envío...'
                      : `Iniciar envío (${selectedStatements.length})`}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
