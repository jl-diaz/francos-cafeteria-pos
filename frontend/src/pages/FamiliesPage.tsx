import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type {
  AccountType,
  FamilyBalanceRow,
  FamilyDetailsResponse,
  FamilyStatus,
  PaymentMethodPref,
  SchoolLevel,
  Student,
} from '../types';
import {
  GRADES_BY_LEVEL,
  RELATIONSHIP_OPTIONS,
  SCHOOL_LEVEL_LABELS,
  SECTION_OPTIONS,
  WHATSAPP_COUNTRY_CODES,
  dollarsToCents,
  formatCents,
  formatDuiInput,
  formatPhoneInput,
  formatWhatsAppNumberDisplay,
  getTodayLocalISO,
} from '../utils/format';
import {
  downloadPdfFromEndpoint,
  printBlankFamilyContract,
  printFamilyContract,
} from '../utils/print';
import { ConfirmModal } from '../components/ConfirmModal';
import { ImportModal } from '../components/ImportModal';
import { Modal } from '../components/Modal';
import { CardsGridSkeleton, LoadMoreBar, PAGE_SIZE } from '../components/Skeleton';

interface DraftStudent {
  student_code: string;
  full_name: string;
  grade: string;
  section: string;
  school_level: SchoolLevel;
  allergies_notes: string;
}

export function FamiliesPage({
  settings,
  adminUnlocked,
  onRequireAdmin,
  onNotify,
}: {
  settings: Record<string, string>;
  adminUnlocked: boolean;
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [families, setFamilies] = useState<FamilyBalanceRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedFamily, setSelectedFamily] = useState<FamilyDetailsResponse | null>(null);
  const [editingFamily, setEditingFamily] = useState<FamilyBalanceRow | null>(null);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [submittingForm, setSubmittingForm] = useState(false);
  const [confirmStatusFamily, setConfirmStatusFamily] = useState<FamilyBalanceRow | null>(null);
  const [togglingStatusId, setTogglingStatusId] = useState<number | null>(null);
  const [confirmDeleteFamily, setConfirmDeleteFamily] = useState<FamilyBalanceRow | null>(null);
  const [deletingFamilyId, setDeletingFamilyId] = useState<number | null>(null);

  // Create form state
  const [guardianName, setGuardianName] = useState('');
  const [dui, setDui] = useState('');
  const [whatsappCountryCode, setWhatsappCountryCode] = useState('503');
  const [whatsapp, setWhatsapp] = useState('');
  const [secondaryPhone, setSecondaryPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [relationship, setRelationship] = useState('Madre');
  const [accountType, setAccountType] = useState<AccountType>('FAMILY');
  const [weeklyLimit, setWeeklyLimit] = useState('25.00');
  const [paymentPref, setPaymentPref] = useState<PaymentMethodPref>('EFECTIVO');
  const [paymentDay, setPaymentDay] = useState('Sábado');
  const [creditStartDate, setCreditStartDate] = useState(() => getTodayLocalISO());
  const [initialBalance, setInitialBalance] = useState('0.00');
  const [contractSigned, setContractSigned] = useState(false);
  const [draftStudents, setDraftStudents] = useState<DraftStudent[]>([
    {
      student_code: '',
      full_name: '',
      grade: GRADES_BY_LEVEL.PRIMER_CICLO[0],
      section: 'A',
      school_level: 'PRIMER_CICLO',
      allergies_notes: '',
    },
  ]);

  // Edit Family form state
  const [editFamName, setEditFamName] = useState('');
  const [editFamDui, setEditFamDui] = useState('');
  const [editFamWhatsappCountryCode, setEditFamWhatsappCountryCode] = useState('503');
  const [editFamWhatsapp, setEditFamWhatsapp] = useState('');
  const [editFamSecondaryPhone, setEditFamSecondaryPhone] = useState('');
  const [editFamEmail, setEditFamEmail] = useState('');
  const [editFamAddress, setEditFamAddress] = useState('');
  const [editFamRelationship, setEditFamRelationship] = useState('');
  const [editFamType, setEditFamType] = useState<AccountType>('FAMILY');
  const [editFamLimit, setEditFamLimit] = useState('0.00');
  const [editFamPref, setEditFamPref] = useState<PaymentMethodPref>('EFECTIVO');
  const [editFamPaymentDay, setEditFamPaymentDay] = useState('Sábado');
  const [editFamCreditStartDate, setEditFamCreditStartDate] = useState('');
  const [editFamInitialBalance, setEditFamInitialBalance] = useState('0.00');
  const [editFamContractSigned, setEditFamContractSigned] = useState(false);
  const [editFamStatus, setEditFamStatus] = useState<FamilyStatus>('ACTIVE');
  const [editFamNotes, setEditFamNotes] = useState('');
  const [downloadingContract, setDownloadingContract] = useState(false);

  // Add student to existing family state
  const [newStudentCode, setNewStudentCode] = useState('');
  const [newStudentName, setNewStudentName] = useState('');
  const [newStudentGrade, setNewStudentGrade] = useState(GRADES_BY_LEVEL.PRIMER_CICLO[0]);
  const [newStudentSection, setNewStudentSection] = useState('A');
  const [newStudentLevel, setNewStudentLevel] = useState<SchoolLevel>('PRIMER_CICLO');
  const [newStudentAllergies, setNewStudentAllergies] = useState('');

  // Edit Student form state
  const [editStuCode, setEditStuCode] = useState('');
  const [editStuName, setEditStuName] = useState('');
  const [editStuGrade, setEditStuGrade] = useState('');
  const [editStuSection, setEditStuSection] = useState('');
  const [editStuLevel, setEditStuLevel] = useState<SchoolLevel>('PRIMER_CICLO');
  const [editStuAllergies, setEditStuAllergies] = useState('');
  const [editStuActive, setEditStuActive] = useState(true);

  const loadFamilies = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listFamilies(search);
      setFamilies(data);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al cargar familias.');
    } finally {
      setLoading(false);
    }
  }, [search, onNotify]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    const timer = window.setTimeout(loadFamilies, 150);
    return () => window.clearTimeout(timer);
  }, [loadFamilies]);

  const visibleFamilies = families.slice(0, visibleCount);

  const selectedFamilyIdRef = useRef<number | null>(null);
  useEffect(() => {
    selectedFamilyIdRef.current = selectedFamily?.family.id ?? null;
  }, [selectedFamily]);

  const prevAdminUnlockedRef = useRef(adminUnlocked);
  useEffect(() => {
    const justUnlocked = adminUnlocked && !prevAdminUnlockedRef.current;
    prevAdminUnlockedRef.current = adminUnlocked;
    if (justUnlocked) {
      loadFamilies();
      if (selectedFamilyIdRef.current) {
        api.getFamilyDetails(selectedFamilyIdRef.current).then(setSelectedFamily).catch(() => {});
      }
    }
  }, [adminUnlocked, loadFamilies]);

  function handleApiError(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
      onRequireAdmin();
    }
    onNotify('error', err instanceof Error ? err.message : fallback);
  }

  async function openDetails(familyId: number) {
    try {
      const details = await api.getFamilyDetails(familyId);
      setSelectedFamily(details);
    } catch (err) {
      handleApiError(err, 'Error al abrir la ficha.');
    }
  }

  function openEditFamilyModal(fam: FamilyBalanceRow) {
    setEditingFamily(fam);
    setEditFamName(fam.guardian_name);
    setEditFamDui(fam.dui || '');
    setEditFamWhatsappCountryCode(fam.whatsapp_country_code || '503');
    setEditFamWhatsapp(fam.whatsapp);
    setEditFamSecondaryPhone(fam.secondary_phone || '');
    setEditFamEmail(fam.email || '');
    setEditFamAddress(fam.address || '');
    setEditFamRelationship(fam.relationship);
    setEditFamType(fam.account_type);
    setEditFamLimit((fam.weekly_limit_cents / 100).toFixed(2));
    setEditFamPref(fam.payment_method_pref);
    setEditFamPaymentDay(fam.payment_day || 'Sábado');
    setEditFamCreditStartDate(fam.credit_start_date || getTodayLocalISO());
    setEditFamInitialBalance((fam.initial_balance_cents / 100).toFixed(2));
    setEditFamContractSigned(fam.contract_signed === 1);
    setEditFamStatus(fam.status);
    setEditFamNotes(fam.notes || '');
  }

  async function handleDownloadBlankContractPdf() {
    setDownloadingContract(true);
    try {
      await downloadPdfFromEndpoint(
        api.getBlankContractPdfUrl(),
        'Formato-Registro-Credito-En-Blanco.pdf'
      );
      onNotify('success', 'Formato de registro en blanco (PDF) descargado.');
    } catch (err) {
      handleApiError(err, 'No se pudo descargar el formato en blanco.');
    } finally {
      setDownloadingContract(false);
    }
  }

  async function handleDownloadContractPdf(fam: FamilyBalanceRow) {
    setDownloadingContract(true);
    try {
      const safeCode = fam.account_code.replace(/[^a-zA-Z0-9_-]/g, '');
      await downloadPdfFromEndpoint(
        api.getFamilyContractPdfUrl(fam.id),
        `Contrato-${safeCode}.pdf`
      );
      onNotify('success', `PDF del contrato (${fam.account_code}) descargado.`);
    } catch (err) {
      handleApiError(err, 'No se pudo descargar el PDF del contrato.');
    } finally {
      setDownloadingContract(false);
    }
  }

  function openEditStudentModal(st: Student) {
    setEditingStudent(st);
    setEditStuCode(st.student_code || '');
    setEditStuName(st.full_name);
    setEditStuGrade(st.grade);
    setEditStuSection(st.section || '');
    setEditStuLevel(st.school_level);
    setEditStuAllergies(st.allergies_notes || '');
    setEditStuActive(st.active === 1);
  }

  async function handleCreateFamily(e: FormEvent) {
    e.preventDefault();
    if (submittingForm) return;
    const cleanCountryCode = whatsappCountryCode.replace(/\D/g, '') || '503';
    const whatsappDigits = whatsapp.replace(/\D/g, '');
    const minDigits = cleanCountryCode === '503' ? 8 : 7;
    if (whatsappDigits.length < minDigits) {
      onNotify(
        'error',
        `Ingresa un número de WhatsApp válido (mínimo ${minDigits} dígitos).`
      );
      return;
    }
    const trimmedDui = dui.trim();
    if (trimmedDui && !/^\d{8}-\d$/.test(trimmedDui)) {
      onNotify('error', 'El DUI debe tener el formato 00000000-0 (9 dígitos).');
      return;
    }

    const scopedStudents =
      accountType === 'INDIVIDUAL' ? [draftStudents[0]] : draftStudents;

    const normalizedStudents = scopedStudents
      .map((s) => ({
        ...s,
        grade: s.school_level === 'PERSONAL' ? 'Docente / Personal' : s.grade.trim(),
        section: s.school_level === 'PERSONAL' ? '' : s.section,
      }))
      .filter(
        (s) => s.full_name.trim() && (s.school_level === 'PERSONAL' || s.grade.trim())
      );

    if (normalizedStudents.length === 0) {
      onNotify('error', 'Agrega al menos un alumno o titular con su nombre completo.');
      return;
    }

    setSubmittingForm(true);
    try {
      await api.createFamily({
        guardian_name: guardianName,
        dui: trimmedDui || null,
        whatsapp_country_code: cleanCountryCode,
        whatsapp,
        secondary_phone: secondaryPhone.trim(),
        email: email.trim(),
        address: address.trim(),
        relationship,
        account_type: accountType,
        weekly_limit_cents: dollarsToCents(weeklyLimit),
        payment_method_pref: paymentPref,
        payment_day: paymentDay.trim() || 'Sábado',
        credit_start_date: creditStartDate || getTodayLocalISO(),
        initial_balance_cents: dollarsToCents(initialBalance),
        contract_signed: contractSigned,
        students: normalizedStudents,
      });

      onNotify('success', `Cuenta "${guardianName}" creada correctamente.`);
      setCreateOpen(false);
      setGuardianName('');
      setDui('');
      setWhatsappCountryCode('503');
      setWhatsapp('');
      setSecondaryPhone('');
      setEmail('');
      setAddress('');
      setRelationship('Madre');
      setAccountType('FAMILY');
      setWeeklyLimit('25.00');
      setPaymentPref('EFECTIVO');
      setPaymentDay('Sábado');
      setCreditStartDate(getTodayLocalISO());
      setInitialBalance('0.00');
      setContractSigned(false);
      setDraftStudents([
        {
          student_code: '',
          full_name: '',
          grade: GRADES_BY_LEVEL.PRIMER_CICLO[0],
          section: 'A',
          school_level: 'PRIMER_CICLO',
          allergies_notes: '',
        },
      ]);
      loadFamilies();
    } catch (err) {
      handleApiError(err, 'Error al registrar familia.');
    } finally {
      setSubmittingForm(false);
    }
  }

  async function handleSaveEditFamily(e: FormEvent) {
    e.preventDefault();
    if (!editingFamily || submittingForm) return;
    const cleanEditCountryCode = editFamWhatsappCountryCode.replace(/\D/g, '') || '503';
    const whatsappDigits = editFamWhatsapp.replace(/\D/g, '');
    const minDigits = cleanEditCountryCode === '503' ? 8 : 7;
    if (whatsappDigits.length < minDigits) {
      onNotify(
        'error',
        `Ingresa un número de WhatsApp válido (mínimo ${minDigits} dígitos).`
      );
      return;
    }
    const trimmedDui = editFamDui.trim();
    const isMaskedDui = /^\*{4}-\d$/.test(trimmedDui);
    if (trimmedDui && !isMaskedDui && !/^\d{8}-\d$/.test(trimmedDui)) {
      onNotify('error', 'El DUI debe tener el formato 00000000-0 (9 dígitos).');
      return;
    }

    setSubmittingForm(true);
    try {
      await api.updateFamily(editingFamily.id, {
        guardian_name: editFamName,
        ...(isMaskedDui ? {} : { dui: trimmedDui || null }),
        whatsapp_country_code: cleanEditCountryCode,
        whatsapp: editFamWhatsapp,
        secondary_phone: editFamSecondaryPhone.trim(),
        email: editFamEmail.trim(),
        address: editFamAddress.trim(),
        relationship: editFamRelationship,
        account_type: editFamType,
        weekly_limit_cents: Math.max(0, dollarsToCents(editFamLimit)),
        payment_method_pref: editFamPref,
        payment_day: editFamPaymentDay.trim() || 'Sábado',
        credit_start_date: editFamCreditStartDate || undefined,
        initial_balance_cents: dollarsToCents(editFamInitialBalance),
        contract_signed: editFamContractSigned,
        status: editFamStatus,
        notes: editFamNotes,
      });
      onNotify('success', `Cuenta ${editingFamily.account_code} actualizada.`);
      const updatedId = editingFamily.id;
      setEditingFamily(null);
      await loadFamilies();
      if (selectedFamily?.family.id === updatedId) {
        openDetails(updatedId);
      }
    } catch (err) {
      handleApiError(err, 'Error al editar familia.');
    } finally {
      setSubmittingForm(false);
    }
  }

  async function handleSaveEditStudent(e: FormEvent) {
    e.preventDefault();
    if (!editingStudent || submittingForm) return;
    setSubmittingForm(true);
    try {
      await api.updateStudent(editingStudent.id, {
        student_code: editStuCode.trim().toUpperCase() || null,
        full_name: editStuName,
        grade: editStuLevel === 'PERSONAL' ? 'Docente / Personal' : editStuGrade,
        section: editStuLevel === 'PERSONAL' ? '' : editStuSection,
        school_level: editStuLevel,
        allergies_notes: editStuAllergies,
        active: editStuActive,
      });
      onNotify('success', `Titular/Alumno "${editStuName}" actualizado.`);
      const famId = editingStudent.family_id;
      setEditingStudent(null);
      await loadFamilies();
      if (selectedFamily?.family.id === famId) {
        openDetails(famId);
      }
    } catch (err) {
      handleApiError(err, 'Error al editar alumno.');
    } finally {
      setSubmittingForm(false);
    }
  }

  async function handleToggleStatus(family: FamilyBalanceRow) {
    const nextStatus = family.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setTogglingStatusId(family.id);
    try {
      await api.updateFamily(family.id, { status: nextStatus });
      onNotify(
        'success',
        nextStatus === 'SUSPENDED'
          ? `Cuenta ${family.account_code} suspendida.`
          : `Cuenta ${family.account_code} reactivada.`
      );
      await loadFamilies();
      if (selectedFamily?.family.id === family.id) {
        openDetails(family.id);
      }
    } catch (err) {
      handleApiError(err, 'Error al cambiar estado.');
    } finally {
      setTogglingStatusId(null);
    }
  }

  async function handleToggleContract(family: FamilyBalanceRow) {
    try {
      await api.updateFamily(family.id, { contract_signed: family.contract_signed === 0 });
      onNotify('success', 'Estado de contrato actualizado.');
      await loadFamilies();
      if (selectedFamily?.family.id === family.id) {
        openDetails(family.id);
      }
    } catch (err) {
      handleApiError(err, 'Error al actualizar contrato.');
    }
  }

  async function handleDeleteFamily(family: FamilyBalanceRow) {
    setDeletingFamilyId(family.id);
    try {
      await api.deleteFamily(family.id);
      onNotify('success', `Cuenta ${family.account_code} (${family.guardian_name}) eliminada.`);
      if (selectedFamily?.family.id === family.id) {
        setSelectedFamily(null);
      }
      await loadFamilies();
    } catch (err) {
      handleApiError(err, 'No se pudo eliminar la familia.');
    } finally {
      setDeletingFamilyId(null);
    }
  }

  async function handleAddStudent(e: FormEvent) {
    e.preventDefault();
    if (!selectedFamily || submittingForm) return;
    setSubmittingForm(true);
    try {
      await api.addStudentToFamily(selectedFamily.family.id, {
        student_code: newStudentCode.trim().toUpperCase() || null,
        full_name: newStudentName,
        grade: newStudentLevel === 'PERSONAL' ? 'Docente / Personal' : newStudentGrade,
        section: newStudentLevel === 'PERSONAL' ? '' : newStudentSection,
        school_level: newStudentLevel,
        allergies_notes: newStudentAllergies,
      });
      setNewStudentCode('');
      setNewStudentName('');
      setNewStudentGrade(GRADES_BY_LEVEL[newStudentLevel][0] || '');
      setNewStudentAllergies('');
      onNotify('success', 'Alumno agregado a la familia.');
      openDetails(selectedFamily.family.id);
      loadFamilies();
    } catch (err) {
      handleApiError(err, 'Error al agregar alumno.');
    } finally {
      setSubmittingForm(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">Familias, Alumnos y Contratos</h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Cuentas familiares e individuales ({families.length} registradas), edición completa y ficha de crédito
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => printBlankFamilyContract(settings)}
            className="min-h-[46px] px-4 rounded-2xl bg-[#FBF7EB] hover:bg-[#F5ECD2] border border-[#DFCFA3] text-[#6E5312] text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm"
            title="Imprimir formato en blanco para llenar a mano y firmar al momento"
          >
            <Printer className="w-4 h-4 text-[#9A761D]" /> Formato en Blanco
          </button>
          <button
            type="button"
            disabled={downloadingContract}
            onClick={handleDownloadBlankContractPdf}
            className="min-h-[46px] px-3.5 rounded-2xl bg-white hover:bg-stone-100 border border-stone-200 text-stone-800 text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm disabled:opacity-50"
            title="Descargar PDF en blanco para llenar a mano"
          >
            <Download className="w-4 h-4" /> PDF en Blanco
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="min-h-[46px] px-4 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" /> Importar Excel / CSV
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="min-h-[46px] px-4 rounded-2xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm"
          >
            <Plus className="w-4 h-4" /> Nueva Cuenta / Familia
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-5 h-5 text-stone-400 absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por responsable, alumno, WhatsApp o código (FAM-001)..."
          className="w-full min-h-[48px] pl-12 pr-4 rounded-2xl bg-white border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
        />
      </div>

      {/* Cards Grid */}
      {loading ? (
        <CardsGridSkeleton count={6} />
      ) : families.length === 0 ? (
        <div className="rounded-3xl bg-white border border-stone-200 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-stone-600">
            {search
              ? `No se encontraron cuentas para "${search}".`
              : 'Aún no hay cuentas familiares registradas.'}
          </p>
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="min-h-[38px] px-4 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-semibold text-stone-700"
            >
              Limpiar búsqueda
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleFamilies.map((fam) => {
            const isPrepaid = fam.current_balance_cents < 0;
            const isSuspended = fam.status === 'SUSPENDED';

            return (
              <div
                key={fam.id}
                className={`rounded-3xl bg-white border p-4 shadow-sm flex flex-col justify-between gap-3 ${
                  isSuspended ? 'border-rose-200 bg-rose-50/20' : 'border-stone-200'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-stone-900 text-white text-[11px] font-bold">
                          {fam.account_code}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-stone-100 text-stone-600">
                          {fam.account_type === 'FAMILY' ? 'Familiar' : 'Individual'}
                        </span>
                      </div>
                      <h3 className="font-bold text-stone-900 text-base mt-1.5">
                        {fam.guardian_name}
                      </h3>
                      <p className="text-xs text-stone-500">
                        WhatsApp: {formatWhatsAppNumberDisplay(fam.whatsapp, fam.whatsapp_country_code)} •{' '}
                        {fam.student_count}{' '}
                        {fam.student_count === 1 ? 'alumno' : 'alumnos'}
                      </p>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold ${
                        isSuspended
                          ? 'bg-rose-100 text-rose-800'
                          : fam.status === 'INACTIVE'
                            ? 'bg-stone-200 text-stone-700'
                            : 'bg-[#EEF6EA] text-[#477C31]'
                      }`}
                    >
                      {isSuspended ? 'Suspendida' : fam.status === 'INACTIVE' ? 'Inactiva' : 'Activa'}
                    </span>
                  </div>

                  <div className="rounded-2xl bg-stone-50 border border-stone-100 p-3 flex items-center justify-between">
                    <div>
                      <p className="text-[11px] text-stone-500">
                        {isPrepaid ? 'Saldo a favor (Prepago)' : 'Saldo pendiente'}
                      </p>
                      <p
                        className={`text-lg font-bold ${
                          isPrepaid
                            ? 'text-[#477C31]'
                            : fam.current_balance_cents > 0
                              ? 'text-[#9A761D]'
                              : 'text-stone-800'
                        }`}
                      >
                        {formatCents(Math.abs(fam.current_balance_cents))}
                      </p>
                    </div>
                    <div className="text-right text-xs text-stone-500">
                      <p>
                        Límite:{' '}
                        <strong>
                          {fam.weekly_limit_cents > 0
                            ? formatCents(fam.weekly_limit_cents)
                            : 'N/D'}
                        </strong>
                      </p>
                      <p className="mt-0.5">
                        Contrato:{' '}
                        <strong className={fam.contract_signed ? 'text-[#477C31]' : 'text-[#9A761D]'}>
                          {fam.contract_signed ? 'Firmado' : 'Pendiente'}
                        </strong>
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openDetails(fam.id)}
                    className="flex-1 min-h-[42px] rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Users className="w-3.5 h-3.5" /> Ficha / Hijos
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditFamilyModal(fam)}
                    className="min-h-[42px] px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold flex items-center justify-center gap-1"
                    title="Editar datos de la familia"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Editar
                  </button>
                  <button
                    type="button"
                    disabled={togglingStatusId === fam.id}
                    onClick={() => setConfirmStatusFamily(fam)}
                    className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-50 ${
                      isSuspended
                        ? 'bg-[#EEF6EA] text-[#477C31] hover:bg-[#DFECD8]'
                        : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                    }`}
                    title={isSuspended ? 'Reactivar crédito' : 'Suspender crédito'}
                  >
                    {isSuspended ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : (
                      <ShieldAlert className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
          </div>
          <LoadMoreBar
            shownCount={visibleFamilies.length}
            totalCount={families.length}
            itemLabel="familias"
            onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
          />
        </>
      )}

      {/* Create Family Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Registrar Cuenta Familiar o Individual"
        subtitle="Vincula uno o varios hijos bajo una misma cuenta de crédito escolar"
        maxWidthClass="max-w-3xl"
        closeOnBackdrop={false}
      >
        <form onSubmit={handleCreateFamily} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Nombre del Padre / Responsable *
              </label>
              <input
                required
                type="text"
                value={guardianName}
                onChange={(e) => setGuardianName(e.target.value)}
                placeholder="Ej. Familia Hernández"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                WhatsApp (para reporte sábado) *
              </label>
              <div className="flex gap-2">
                <select
                  aria-label="País del número de WhatsApp"
                  value={
                    WHATSAPP_COUNTRY_CODES.some((c) => c.code === whatsappCountryCode)
                      ? whatsappCountryCode
                      : 'OTHER'
                  }
                  onChange={(e) => {
                    const nextCode = e.target.value === 'OTHER' ? '' : e.target.value;
                    setWhatsappCountryCode(nextCode);
                    setWhatsapp((prev) => formatPhoneInput(prev, nextCode || 'OTHER'));
                  }}
                  className="w-[46%] px-2.5 py-2.5 rounded-xl border border-stone-300 text-xs bg-white font-medium"
                >
                  {WHATSAPP_COUNTRY_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                  <option value="OTHER">Otro país (+código)</option>
                </select>
                {!WHATSAPP_COUNTRY_CODES.some((c) => c.code === whatsappCountryCode) && (
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={whatsappCountryCode}
                    onChange={(e) =>
                      setWhatsappCountryCode(e.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    placeholder="503"
                    aria-label="Código numérico de país"
                    className="w-16 px-2.5 py-2.5 rounded-xl border border-stone-300 text-sm text-center font-semibold"
                  />
                )}
                <input
                  required
                  type="tel"
                  inputMode="tel"
                  maxLength={16}
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(formatPhoneInput(e.target.value, whatsappCountryCode))}
                  placeholder={whatsappCountryCode === '503' ? 'Ej. 7890-1234' : 'Número local'}
                  className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Otro teléfono
              </label>
              <input
                type="tel"
                inputMode="tel"
                maxLength={16}
                value={secondaryPhone}
                onChange={(e) => setSecondaryPhone(formatPhoneInput(e.target.value))}
                placeholder="Opcional (ej. 2222-3333)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Correo electrónico
              </label>
              <input
                type="email"
                maxLength={120}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="correo@ejemplo.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">DUI</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={10}
                value={dui}
                onChange={(e) => setDui(formatDuiInput(e.target.value))}
                placeholder="00000000-0"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Dirección
              </label>
              <input
                type="text"
                maxLength={250}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Colonia, calle, pasaje, casa..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Parentesco</label>
              <select
                value={relationship}
                onChange={(e) => {
                  const nextRel = e.target.value;
                  setRelationship(nextRel);
                  if (nextRel === 'Cuenta Propia (Docente / Personal)') {
                    setAccountType('INDIVIDUAL');
                    setDraftStudents((prev) =>
                      prev.length <= 1
                        ? [
                            {
                              student_code: prev[0]?.student_code || '',
                              full_name: prev[0]?.full_name || guardianName,
                              grade: 'Docente / Personal',
                              section: '',
                              school_level: 'PERSONAL',
                              allergies_notes: prev[0]?.allergies_notes || '',
                            },
                          ]
                        : prev
                    );
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                {RELATIONSHIP_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Tipo de Cuenta
              </label>
              <select
                value={accountType}
                onChange={(e) => {
                  const nextType = e.target.value as AccountType;
                  setAccountType(nextType);
                  if (nextType === 'INDIVIDUAL') {
                    setDraftStudents((prev) => [prev[0]]);
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                <option value="FAMILY">Grupo Familiar (Varios hijos)</option>
                <option value="INDIVIDUAL">Individual (1 alumno / personal)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Forma de Pago Preferida
              </label>
              <select
                value={paymentPref}
                onChange={(e) => setPaymentPref(e.target.value as PaymentMethodPref)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                <option value="EFECTIVO">Efectivo</option>
                <option value="TRANSFERENCIA">Transferencia Bancaria</option>
                <option value="PREPAGO">Prepago (Saldo a favor)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Día de Pago
              </label>
              <select
                value={paymentDay === 'Sábado' || paymentDay === 'Lunes' ? paymentDay : 'Otro'}
                onChange={(e) => {
                  const v = e.target.value;
                  setPaymentDay(v === 'Otro' ? '' : v);
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                <option value="Sábado">Sábado</option>
                <option value="Lunes">Lunes</option>
                <option value="Otro">Otro</option>
              </select>
              {paymentDay !== 'Sábado' && paymentDay !== 'Lunes' && (
                <input
                  type="text"
                  maxLength={40}
                  value={paymentDay}
                  onChange={(e) => setPaymentDay(e.target.value)}
                  placeholder="Especifica el día de pago..."
                  className="mt-1.5 w-full px-3.5 py-2 rounded-xl border border-stone-300 text-xs"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Fecha de Inicio del Crédito
              </label>
              <input
                type="date"
                value={creditStartDate}
                onChange={(e) => setCreditStartDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Límite Semanal Sugerido ($)
              </label>
              <input
                type="number"
                step="0.50"
                min="0"
                value={weeklyLimit}
                onChange={(e) => setWeeklyLimit(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Saldo Inicial Arrastrado ($)
              </label>
              <input
                type="number"
                step="0.05"
                value={initialBalance}
                onChange={(e) => setInitialBalance(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
            <input
              type="checkbox"
              checked={contractSigned}
              onChange={(e) => setContractSigned(e.target.checked)}
              className="w-4 h-4 accent-[#5B9A40]"
            />
            Contrato físico ya firmado
          </label>

          {/* Students Section */}
          <div className="border-t border-stone-200 pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-stone-900 text-sm">
                {accountType === 'INDIVIDUAL'
                  ? 'Titular / Alumno de la Cuenta Individual'
                  : 'Hijos / Alumnos Vinculados'}
              </h3>
              {accountType === 'FAMILY' ? (
                <button
                  type="button"
                  onClick={() =>
                    setDraftStudents((prev) => [
                      ...prev,
                      {
                        student_code: '',
                        full_name: '',
                        grade: GRADES_BY_LEVEL.PRIMER_CICLO[0],
                        section: 'A',
                        school_level: 'PRIMER_CICLO',
                        allergies_notes: '',
                      },
                    ])
                  }
                  className="px-3 py-1.5 rounded-xl bg-[#EEF6EA] hover:bg-[#DFECD8] text-[#1E3317] border border-[#C6DEC0] text-xs font-semibold flex items-center gap-1 transition"
                >
                  <UserPlus className="w-3.5 h-3.5" /> Agregar otro hijo
                </button>
              ) : (
                <span className="text-[11px] font-medium text-stone-500">
                  Máximo 1 persona en cuenta individual
                </span>
              )}
            </div>

            {(accountType === 'INDIVIDUAL' ? [draftStudents[0]] : draftStudents).map((st, idx) => {
              const isPersonal = st.school_level === 'PERSONAL';
              const levelGrades = GRADES_BY_LEVEL[st.school_level] || [];

              return (
                <div
                  key={idx}
                  className="rounded-2xl bg-stone-50 border border-stone-200 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                >
                  <input
                    type="text"
                    maxLength={32}
                    placeholder="Código institucional (opcional)"
                    value={st.student_code}
                    onChange={(e) =>
                      setDraftStudents((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, student_code: e.target.value.toUpperCase() } : row
                        )
                      )
                    }
                    className="sm:col-span-2 px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs font-mono uppercase"
                  />
                  <input
                    required
                    type="text"
                    placeholder={
                      isPersonal
                        ? 'Nombre completo del docente / personal *'
                        : 'Nombre completo del alumno *'
                    }
                    value={st.full_name}
                    onChange={(e) =>
                      setDraftStudents((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, full_name: e.target.value } : row))
                      )
                    }
                    className="sm:col-span-3 px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs"
                  />

                  <select
                    value={st.school_level}
                    onChange={(e) => {
                      const nextLevel = e.target.value as SchoolLevel;
                      const nextGrades = GRADES_BY_LEVEL[nextLevel] || [];
                      setDraftStudents((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                school_level: nextLevel,
                                grade: nextLevel === 'PERSONAL' ? 'Docente / Personal' : (nextGrades[0] || ''),
                                section: nextLevel === 'PERSONAL' ? '' : (row.section || 'A'),
                              }
                            : row
                        )
                      );
                    }}
                    className="sm:col-span-2 px-2.5 py-2 rounded-xl border border-stone-300 bg-white text-xs"
                  >
                    {Object.entries(SCHOOL_LEVEL_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>

                  {isPersonal ? (
                    <div className="sm:col-span-4 px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 text-xs text-stone-600 font-medium">
                      Sin grado ni sección (Personal / Docente)
                    </div>
                  ) : (
                    <>
                      <select
                        required
                        value={st.grade}
                        onChange={(e) =>
                          setDraftStudents((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, grade: e.target.value } : row))
                          )
                        }
                        className="sm:col-span-3 px-2.5 py-2 rounded-xl border border-stone-300 bg-white text-xs"
                      >
                        {levelGrades.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>

                      <select
                        value={st.section}
                        onChange={(e) =>
                          setDraftStudents((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, section: e.target.value } : row))
                          )
                        }
                        className="sm:col-span-1 px-2 py-2 rounded-xl border border-stone-300 bg-white text-xs text-center"
                      >
                        {SECTION_OPTIONS.map((sec) => (
                          <option key={sec} value={sec}>
                            {sec}
                          </option>
                        ))}
                      </select>
                    </>
                  )}

                  {accountType === 'FAMILY' && draftStudents.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftStudents((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="sm:col-span-1 p-2 text-rose-600 hover:bg-rose-50 rounded-xl flex justify-center"
                      title="Quitar fila"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2.5 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submittingForm}
              className="px-5 py-2.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold transition disabled:opacity-50"
            >
              {submittingForm ? 'Guardando...' : 'Guardar Cuenta Familiar'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Family Details & Contract Print Modal */}
      <Modal
        open={Boolean(selectedFamily)}
        onClose={() => {
          if (!editingFamily && !editingStudent) {
            setSelectedFamily(null);
          }
        }}
        title={
          selectedFamily
            ? `${selectedFamily.family.guardian_name} (${selectedFamily.family.account_code})`
            : ''
        }
        subtitle={
          selectedFamily
            ? `WhatsApp: ${formatWhatsAppNumberDisplay(selectedFamily.family.whatsapp, selectedFamily.family.whatsapp_country_code)} • DUI: ${selectedFamily.family.dui || 'No registrado'}`
            : ''
        }
        maxWidthClass="max-w-3xl"
      >
        {selectedFamily && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-stone-50 border border-stone-200 p-4">
              <div>
                <p className="text-xs text-stone-500">Saldo Actual</p>
                <p className="text-2xl font-bold text-stone-900">
                  {selectedFamily.family.current_balance_cents < 0
                    ? `A favor ${formatCents(Math.abs(selectedFamily.family.current_balance_cents))}`
                    : formatCents(selectedFamily.family.current_balance_cents)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openEditFamilyModal(selectedFamily.family)}
                  className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 hover:bg-stone-100 text-stone-800 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Edit3 className="w-4 h-4" /> Editar Familia
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleContract(selectedFamily.family)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border ${
                    selectedFamily.family.contract_signed
                      ? 'bg-[#EEF6EA] border-[#C9DFBF] text-[#1E3317]'
                      : 'bg-[#FBF7EB] border-[#DFCFA3] text-[#846214]'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  {selectedFamily.family.contract_signed
                    ? 'Contrato Firmado'
                    : 'Marcar Firmado'}
                </button>
                <button
                  type="button"
                  disabled={downloadingContract}
                  onClick={() => handleDownloadContractPdf(selectedFamily.family)}
                  className="px-4 py-2 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  {downloadingContract ? 'Descargando...' : 'Descargar PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!adminUnlocked) {
                      onRequireAdmin();
                      onNotify('error', 'Desbloquea el PIN de administrador para imprimir el contrato completo.');
                      return;
                    }
                    printFamilyContract(
                      selectedFamily.family,
                      selectedFamily.students.filter((s) => s.active === 1),
                      settings
                    );
                  }}
                  className="px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" /> Imprimir
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!adminUnlocked) {
                      onRequireAdmin();
                      onNotify('error', 'Desbloquea el PIN de administrador para eliminar una familia.');
                      return;
                    }
                    setConfirmDeleteFamily(selectedFamily.family);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" /> Eliminar
                </button>
              </div>
            </div>

            {/* Family Metadata & Notes */}
            <div className="rounded-2xl bg-white border border-stone-200 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-stone-700">
              <div>
                <span className="text-stone-500 font-semibold">Otro teléfono:</span>{' '}
                {selectedFamily.family.secondary_phone || 'N/D'}
              </div>
              <div>
                <span className="text-stone-500 font-semibold">Correo:</span>{' '}
                {selectedFamily.family.email || 'N/D'}
              </div>
              <div className="sm:col-span-2">
                <span className="text-stone-500 font-semibold">Dirección:</span>{' '}
                {selectedFamily.family.address || 'N/D'}
              </div>
              <div>
                <span className="text-stone-500 font-semibold">Día de pago:</span>{' '}
                {selectedFamily.family.payment_day || 'Sábado'}
              </div>
              <div>
                <span className="text-stone-500 font-semibold">Inicio de crédito:</span>{' '}
                {selectedFamily.family.credit_start_date || selectedFamily.family.created_at.slice(0, 10)}
              </div>
            </div>

            {selectedFamily.family.notes && (
              <div className="rounded-2xl bg-[#FBF7EB] border border-[#DFCFA3] px-3.5 py-2.5 text-xs text-[#6E5312]">
                <strong>Notas de la cuenta:</strong> {selectedFamily.family.notes}
              </div>
            )}

            {/* Students list + edit + quick add */}
            <div className="space-y-2.5">
              <h3 className="font-bold text-sm text-stone-900">Alumnos Vinculados</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {selectedFamily.students.map((st) => (
                  <div
                    key={st.id}
                    className={`rounded-2xl border p-3 flex items-center justify-between gap-2 ${
                      st.active ? 'border-stone-200 bg-white' : 'border-stone-200 bg-stone-100 opacity-60'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-stone-900 truncate">
                        {st.student_code && (
                          <span className="mr-1.5 px-1.5 py-0.5 rounded-md bg-[#1E3317] text-white text-[10px] font-bold">
                            {st.student_code}
                          </span>
                        )}
                        {st.full_name} {!st.active && '(Inactivo)'}
                      </p>
                      <p className="text-xs text-stone-500">
                        {st.grade} {st.section} • {SCHOOL_LEVEL_LABELS[st.school_level]}
                      </p>
                      {st.allergies_notes && (
                        <p className="text-[11px] text-rose-700 mt-0.5">
                          Alergia: {st.allergies_notes}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditStudentModal(st)}
                      className="px-2.5 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold shrink-0 flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Editar
                    </button>
                  </div>
                ))}
              </div>

              {selectedFamily.family.account_type === 'INDIVIDUAL' &&
              selectedFamily.students.filter((s) => s.active === 1).length >= 1 ? (
                <div className="rounded-2xl bg-stone-50 border border-stone-200 px-3.5 py-2.5 text-xs text-stone-600">
                  Cuenta <strong>Individual</strong> (máximo 1 titular/alumno). Si necesitas vincular hermanos, edita la cuenta a <strong>Grupo Familiar</strong>.
                </div>
              ) : (
                <form
                  onSubmit={handleAddStudent}
                  className="rounded-2xl bg-stone-50 border border-stone-200 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2"
                >
                  <input
                    required
                    type="text"
                    placeholder={
                      newStudentLevel === 'PERSONAL'
                        ? 'Nombre del docente / personal...'
                        : 'Agregar alumno a esta familia...'
                    }
                    value={newStudentName}
                    onChange={(e) => setNewStudentName(e.target.value)}
                    className="sm:col-span-4 px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs"
                  />
                  <select
                    value={newStudentLevel}
                    onChange={(e) => {
                      const nextLevel = e.target.value as SchoolLevel;
                      const nextGrades = GRADES_BY_LEVEL[nextLevel] || [];
                      setNewStudentLevel(nextLevel);
                      setNewStudentGrade(
                        nextLevel === 'PERSONAL' ? 'Docente / Personal' : (nextGrades[0] || '')
                      );
                      setNewStudentSection(nextLevel === 'PERSONAL' ? '' : (newStudentSection || 'A'));
                    }}
                    className="sm:col-span-3 px-2 py-2 rounded-xl border border-stone-300 bg-white text-xs"
                  >
                    {Object.entries(SCHOOL_LEVEL_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {newStudentLevel === 'PERSONAL' ? (
                    <div className="sm:col-span-3 px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 text-[11px] text-stone-600 flex items-center">
                      Sin grado ni sección
                    </div>
                  ) : (
                    <>
                      <select
                        required
                        value={newStudentGrade}
                        onChange={(e) => setNewStudentGrade(e.target.value)}
                        className="sm:col-span-2 px-2 py-2 rounded-xl border border-stone-300 bg-white text-xs"
                      >
                        {(GRADES_BY_LEVEL[newStudentLevel] || []).map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                      <select
                        value={newStudentSection}
                        onChange={(e) => setNewStudentSection(e.target.value)}
                        className="sm:col-span-1 px-2 py-2 rounded-xl border border-stone-300 bg-white text-xs text-center"
                      >
                        {SECTION_OPTIONS.map((sec) => (
                          <option key={sec} value={sec}>
                            {sec}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <button
                    type="submit"
                    disabled={submittingForm}
                    className="sm:col-span-2 py-2 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-xs font-semibold transition disabled:opacity-50"
                  >
                    {submittingForm ? 'Agregando...' : '+ Agregar'}
                  </button>
                  <input
                    type="text"
                    maxLength={32}
                    placeholder="Código institucional (opcional)..."
                    value={newStudentCode}
                    onChange={(e) => setNewStudentCode(e.target.value.toUpperCase())}
                    className="sm:col-span-4 px-3 py-1.5 rounded-xl border border-stone-200 bg-white text-xs font-mono uppercase"
                  />
                  <input
                    type="text"
                    placeholder="Alergias / observaciones (opcional)"
                    value={newStudentAllergies}
                    onChange={(e) => setNewStudentAllergies(e.target.value)}
                    className="sm:col-span-8 px-3 py-1.5 rounded-xl border border-stone-200 bg-white text-xs"
                  />
                </form>
              )}
            </div>

            {/* Recent payments */}
            {selectedFamily.payments.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-bold text-sm text-stone-900">Últimos Abonos / Prepagos</h3>
                <div className="space-y-1.5">
                  {selectedFamily.payments.slice(0, 5).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between text-xs rounded-xl bg-[#EEF6EA]/70 border border-[#C9DFBF] px-3 py-2"
                    >
                      <span>
                        {p.paid_at.slice(0, 16)} • {p.method}
                        {p.reference ? ` (${p.reference})` : ''}
                        {p.notes ? ` — ${p.notes}` : ''}
                      </span>
                      <span className="font-bold text-[#477C31]">
                        +{formatCents(p.amount_cents)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Edit Family Modal (renders above Details modal via z-[60]) */}
      <Modal
        open={Boolean(editingFamily)}
        onClose={() => setEditingFamily(null)}
        title={
          editingFamily
            ? `Editar Cuenta ${editingFamily.account_code}`
            : ''
        }
        subtitle="Cambiar estos datos requiere PIN de administrador"
        maxWidthClass="max-w-2xl"
        zIndexClass="z-[60]"
        closeOnBackdrop={false}
      >
        {editingFamily && (
          <form onSubmit={handleSaveEditFamily} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Responsable *
                </label>
                <input
                  required
                  type="text"
                  value={editFamName}
                  onChange={(e) => setEditFamName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  WhatsApp *
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label="País del número de WhatsApp"
                    value={
                      WHATSAPP_COUNTRY_CODES.some((c) => c.code === editFamWhatsappCountryCode)
                        ? editFamWhatsappCountryCode
                        : 'OTHER'
                    }
                    onChange={(e) => {
                      const nextCode = e.target.value === 'OTHER' ? '' : e.target.value;
                      setEditFamWhatsappCountryCode(nextCode);
                      setEditFamWhatsapp((prev) => formatPhoneInput(prev, nextCode || 'OTHER'));
                    }}
                    className="w-[46%] px-2.5 py-2.5 rounded-xl border border-stone-300 text-xs bg-white font-medium"
                  >
                    {WHATSAPP_COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                    <option value="OTHER">Otro país (+código)</option>
                  </select>
                  {!WHATSAPP_COUNTRY_CODES.some((c) => c.code === editFamWhatsappCountryCode) && (
                    <input
                      required
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={editFamWhatsappCountryCode}
                      onChange={(e) =>
                        setEditFamWhatsappCountryCode(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="503"
                      aria-label="Código numérico de país"
                      className="w-16 px-2.5 py-2.5 rounded-xl border border-stone-300 text-sm text-center font-semibold"
                    />
                  )}
                  <input
                    required
                    type="tel"
                    inputMode="tel"
                    maxLength={16}
                    value={editFamWhatsapp}
                    onChange={(e) =>
                      setEditFamWhatsapp(formatPhoneInput(e.target.value, editFamWhatsappCountryCode))
                    }
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Otro teléfono
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={16}
                  value={editFamSecondaryPhone}
                  onChange={(e) => setEditFamSecondaryPhone(formatPhoneInput(e.target.value))}
                  placeholder="Opcional"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  maxLength={120}
                  value={editFamEmail}
                  onChange={(e) => setEditFamEmail(e.target.value)}
                  placeholder="correo@ejemplo.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">DUI</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  value={editFamDui}
                  onChange={(e) => setEditFamDui(formatDuiInput(e.target.value))}
                  placeholder="00000000-0"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Dirección
                </label>
                <input
                  type="text"
                  maxLength={250}
                  value={editFamAddress}
                  onChange={(e) => setEditFamAddress(e.target.value)}
                  placeholder="Dirección del responsable..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Parentesco
                </label>
                <select
                  value={editFamRelationship}
                  onChange={(e) => setEditFamRelationship(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  {!RELATIONSHIP_OPTIONS.includes(editFamRelationship) && editFamRelationship && (
                    <option value={editFamRelationship}>{editFamRelationship}</option>
                  )}
                  {RELATIONSHIP_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Tipo de Cuenta
                </label>
                <select
                  value={editFamType}
                  onChange={(e) => setEditFamType(e.target.value as AccountType)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="FAMILY">Grupo Familiar</option>
                  <option value="INDIVIDUAL">Individual</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Estado</label>
                <select
                  value={editFamStatus}
                  onChange={(e) => setEditFamStatus(e.target.value as FamilyStatus)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="ACTIVE">Activa</option>
                  <option value="SUSPENDED">Suspendida por mora</option>
                  <option value="INACTIVE">Inactiva</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Límite Semanal ($)
                </label>
                <input
                  type="number"
                  step="0.50"
                  min="0"
                  value={editFamLimit}
                  onChange={(e) => setEditFamLimit(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Saldo Inicial Arrastrado ($)
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={editFamInitialBalance}
                  onChange={(e) => setEditFamInitialBalance(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Pago Preferido
                </label>
                <select
                  value={editFamPref}
                  onChange={(e) => setEditFamPref(e.target.value as PaymentMethodPref)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                  <option value="PREPAGO">Prepago</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Día de Pago
                </label>
                <select
                  value={editFamPaymentDay === 'Sábado' || editFamPaymentDay === 'Lunes' ? editFamPaymentDay : 'Otro'}
                  onChange={(e) => {
                    const v = e.target.value;
                    setEditFamPaymentDay(v === 'Otro' ? '' : v);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                >
                  <option value="Sábado">Sábado</option>
                  <option value="Lunes">Lunes</option>
                  <option value="Otro">Otro</option>
                </select>
                {editFamPaymentDay !== 'Sábado' && editFamPaymentDay !== 'Lunes' && (
                  <input
                    type="text"
                    maxLength={40}
                    value={editFamPaymentDay}
                    onChange={(e) => setEditFamPaymentDay(e.target.value)}
                    placeholder="Especifica el día..."
                    className="mt-1.5 w-full px-3.5 py-2 rounded-xl border border-stone-300 text-xs"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Inicio de Crédito
                </label>
                <input
                  type="date"
                  value={editFamCreditStartDate}
                  onChange={(e) => setEditFamCreditStartDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Notas</label>
                <input
                  type="text"
                  value={editFamNotes}
                  onChange={(e) => setEditFamNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
              <input
                type="checkbox"
                checked={editFamContractSigned}
                onChange={(e) => setEditFamContractSigned(e.target.checked)}
                className="w-4 h-4 accent-[#5B9A40]"
              />
              Contrato físico ya firmado
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingFamily(null)}
                className="px-4 py-2.5 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submittingForm}
                className="px-5 py-2.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold transition disabled:opacity-50"
              >
                {submittingForm ? 'Guardando...' : 'Guardar Cambios'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Student Modal (renders above Details modal via z-[60]) */}
      <Modal
        open={Boolean(editingStudent)}
        onClose={() => setEditingStudent(null)}
        title={editingStudent ? `Editar Alumno — ${editingStudent.full_name}` : ''}
        maxWidthClass="max-w-lg"
        zIndexClass="z-[60]"
        closeOnBackdrop={false}
      >
        {editingStudent && (
          <form onSubmit={handleSaveEditStudent} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Código Institucional / Carnet
                </label>
                <input
                  type="text"
                  maxLength={32}
                  value={editStuCode}
                  onChange={(e) => setEditStuCode(e.target.value.toUpperCase())}
                  placeholder="Ej. EST-001"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-mono uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nombre Completo *
                </label>
                <input
                  required
                  type="text"
                  value={editStuName}
                  onChange={(e) => setEditStuName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Nivel Escolar
              </label>
              <select
                value={editStuLevel}
                onChange={(e) => {
                  const nextLevel = e.target.value as SchoolLevel;
                  const nextGrades = GRADES_BY_LEVEL[nextLevel] || [];
                  setEditStuLevel(nextLevel);
                  if (nextLevel === 'PERSONAL') {
                    setEditStuGrade('Docente / Personal');
                    setEditStuSection('');
                  } else if (!nextGrades.includes(editStuGrade)) {
                    setEditStuGrade(nextGrades[0] || '');
                    setEditStuSection(editStuSection || 'A');
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                {Object.entries(SCHOOL_LEVEL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {editStuLevel === 'PERSONAL' ? (
              <div className="rounded-xl bg-stone-50 border border-stone-200 px-3.5 py-2.5 text-xs text-stone-600">
                Cuenta de docente / personal: no requiere grado ni sección.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Grado *</label>
                  <select
                    required
                    value={editStuGrade}
                    onChange={(e) => setEditStuGrade(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                  >
                    {!(GRADES_BY_LEVEL[editStuLevel] || []).includes(editStuGrade) && editStuGrade && (
                      <option value={editStuGrade}>{editStuGrade}</option>
                    )}
                    {(GRADES_BY_LEVEL[editStuLevel] || []).map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Sección</label>
                  <select
                    value={editStuSection}
                    onChange={(e) => setEditStuSection(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
                  >
                    {!SECTION_OPTIONS.includes(editStuSection) && editStuSection && (
                      <option value={editStuSection}>{editStuSection}</option>
                    )}
                    {SECTION_OPTIONS.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Alergias / Notas alimentarias
              </label>
              <input
                type="text"
                value={editStuAllergies}
                onChange={(e) => setEditStuAllergies(e.target.value)}
                placeholder="Ej. Alérgico al maní"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
              <input
                type="checkbox"
                checked={editStuActive}
                onChange={(e) => setEditStuActive(e.target.checked)}
                className="w-4 h-4 accent-[#5B9A40]"
              />
              Alumno activo en caja
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="px-4 py-2.5 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submittingForm}
                className="px-5 py-2.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold transition disabled:opacity-50"
              >
                {submittingForm ? 'Guardando...' : 'Guardar Alumno'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ImportModal
        open={importOpen}
        mode="families"
        onClose={() => setImportOpen(false)}
        onImported={loadFamilies}
        onRequireAdmin={onRequireAdmin}
        onNotify={onNotify}
      />

      <ConfirmModal
        open={Boolean(confirmStatusFamily)}
        onCancel={() => setConfirmStatusFamily(null)}
        onConfirm={async () => {
          if (!confirmStatusFamily) return;
          const fam = confirmStatusFamily;
          try {
            await handleToggleStatus(fam);
          } finally {
            setConfirmStatusFamily(null);
          }
        }}
        title={
          confirmStatusFamily?.status === 'SUSPENDED'
            ? 'Reactivar crédito familiar'
            : 'Suspender crédito familiar'
        }
        message={
          confirmStatusFamily
            ? confirmStatusFamily.status === 'SUSPENDED'
              ? `¿Deseas reactivar el crédito para ${confirmStatusFamily.guardian_name} (${confirmStatusFamily.account_code})?`
              : `¿Seguro que deseas suspender el crédito de ${confirmStatusFamily.guardian_name} (${confirmStatusFamily.account_code})? Esta acción requiere PIN Admin.`
            : ''
        }
        confirmLabel={
          confirmStatusFamily?.status === 'SUSPENDED' ? 'Sí, reactivar' : 'Sí, suspender crédito'
        }
        tone={confirmStatusFamily?.status === 'SUSPENDED' ? 'primary' : 'danger'}
        loading={Boolean(confirmStatusFamily && togglingStatusId === confirmStatusFamily.id)}
      />

      <ConfirmModal
        open={Boolean(confirmDeleteFamily)}
        onCancel={() => setConfirmDeleteFamily(null)}
        onConfirm={async () => {
          if (!confirmDeleteFamily) return;
          const fam = confirmDeleteFamily;
          try {
            await handleDeleteFamily(fam);
          } finally {
            setConfirmDeleteFamily(null);
          }
        }}
        title="Eliminar cuenta familiar"
        message={
          confirmDeleteFamily
            ? `¿Seguro que deseas eliminar la cuenta ${confirmDeleteFamily.account_code} (${confirmDeleteFamily.guardian_name}) y sus alumnos vinculados? Solo es posible si no tiene órdenes ni abonos registrados.`
            : ''
        }
        confirmLabel="Sí, eliminar familia"
        tone="danger"
        loading={Boolean(confirmDeleteFamily && deletingFamilyId === confirmDeleteFamily.id)}
      />
    </div>
  );
}
