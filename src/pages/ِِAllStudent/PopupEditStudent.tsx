import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FaCamera, FaTrash } from "react-icons/fa";
import { ApiError } from "../../lib/api/client";
import { useHalaqat, useRemoveAvatar, useUpdateStudent, useUploadAvatar } from "../../lib/api/hooks";
import { useToast } from "../../shared/toast/toastContext";
import Avatar from "../../shared/Avatar";
import { ACCEPTED_TYPES, resizeImage } from "../../lib/image/resize";
import { phoneAcceptable } from "../../lib/phone";
import { isValidBirthYear } from "../../lib/birthYear";
import { BirthYearField } from "./BirthYearField";
import type { Student } from "../../lib/api/types";

type EditStudentPopupProps = {
  student: Student;
  onClose: () => void;
};

export function PopupEditStudent({ student, onClose }: EditStudentPopupProps) {
  const { t } = useTranslation();
  const { data: halaqat = [] } = useHalaqat();
  const updateStudent = useUpdateStudent();
  const uploadAvatar = useUploadAvatar();
  const removeAvatar = useRemoveAvatar();
  const { notify } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(student.name);
  const [halaqaId, setHalaqaId] = useState<number | "">(student.halaqaId ?? "");
  const [birthYear, setBirthYear] = useState(String(student.birthYear ?? ""));
  const [studentPhone, setStudentPhone] = useState(student.studentPhone ?? "");
  const [parentPhone, setParentPhone] = useState(student.parentPhone ?? "");

  /**
   * الصورة تُدار محلياً حتى الحفظ:
   * - pendingPhoto: صورة مختارة مصغَّرة، تُرفع عند "حفظ".
   * - clearPhoto: طلب إزالة الصورة الحالية.
   * هكذا يبقى "إلغاء" إلغاءً حقيقياً ولا تتغيّر بيانات الطالب قبل تأكيده.
   */
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);
  const [clearPhoto, setClearPhoto] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [processingPhoto, setProcessingPhoto] = useState(false);

  const shownPhoto = pendingPhoto ?? (clearPhoto ? null : student.avatarUrl);

  const handlePickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError("");
    uploadAvatar.reset();
    removeAvatar.reset();
    setProcessingPhoto(true);

    try {
      // التصغير في المتصفح: صور الهواتف بالميغابايتات وتُعرض هنا بحجم 100px
      setPendingPhoto(await resizeImage(file));
      setClearPhoto(false);
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : t("popupEditStudent.photoFailed"));
    } finally {
      setProcessingPhoto(false);
    }
  };

  /*
   * نفس قاعدة phoneInput على الخادم. وهنا تمسّ أرقاماً محفوظة سلفاً لا
   * مُدخلةً الآن: سجلٌّ قديم فيه رقم لا يطابق النمط يفتح النافذة وزرّ
   * الحفظ معطَّل حتى يُصحَّح الرقم أو يُمسح. مقصود — الحقل يقول ما فيه
   * خطأ بدل أن يُمرَّر الفساد في كل حفظٍ لاحق.
   */
  const studentPhoneOk = phoneAcceptable(studentPhone);
  const parentPhoneOk = phoneAcceptable(parentPhone);
  const phonesOk = studentPhoneOk && parentPhoneOk;

  const saving = updateStudent.isPending || uploadAvatar.isPending || removeAvatar.isPending;
  const busy = processingPhoto || saving;
  const canSave = name.trim() !== "" && phonesOk && isValidBirthYear(birthYear) && !busy;
  const saveError = updateStudent.error ?? uploadAvatar.error ?? removeAvatar.error;
  const status = saveError instanceof ApiError ? saveError.status : undefined;

  const handleSave = async () => {
    if (!canSave) return;

    uploadAvatar.reset();
    removeAvatar.reset();
    try {
      const year = birthYear ? Number(birthYear) : null;
      await updateStudent.mutateAsync({
        id: student.id,
        name: name.trim(),
        halaqa_id: halaqaId === "" ? null : halaqaId,
        ...(year !== student.birthYear && { birth_year: year }),
        student_phone: studentPhone || null,
        parent_phone: parentPhone || null,
      });

      // الصورة بعد بيانات الطالب: فشل رفعها لا يضيّع بقية التعديلات
      if (pendingPhoto) {
        await uploadAvatar.mutateAsync({ id: student.id, data: pendingPhoto });
      } else if (clearPhoto && student.avatarUrl) {
        await removeAvatar.mutateAsync({ id: student.id });
      }
    } catch {
      // React Query exposes the error below. Keep the selection for a retry.
      return;
    }

    notify(t("toast.studentUpdated"));

    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="bg-white dark:bg-dark rounded-2xl w-11/12 max-w-md p-4 sm:p-6 space-y-3 shadow-lg border dark:border-gray-600 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold accent mb-2 text-center">
          {t("popupEditStudent.title")}
        </h2>

        {/* ===== الصورة الشخصية ===== */}
        <div className="flex flex-col items-center gap-2 pb-2">
          <div className="relative">
            <Avatar
              name={name || student.name}
              url={shownPhoto}
              className="size-24"
              textClassName="text-2xl"
            />

            <button
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              aria-label={t("popupEditStudent.changePhoto")}
              className="absolute bottom-0 end-0 flex size-8 items-center justify-center rounded-full
                bg-primary text-white shadow-sm transition hover:bg-primary-dark active:scale-95"
            >
              <FaCamera className="text-xs" />
            </button>
          </div>

          <input
            ref={fileInput}
            type="file"
            accept={ACCEPTED_TYPES}
            className="hidden"
            onChange={(e) => {
              void handlePickPhoto(e.target.files?.[0]);
              // تصفير القيمة: اختيار الملف نفسه مرة أخرى يجب أن يُطلق الحدث
              e.target.value = "";
            }}
          />

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              className="text-xs font-bold text-emerald-600 hover:underline dark:text-emerald-400"
            >
              {shownPhoto ? t("popupEditStudent.changePhoto") : t("popupEditStudent.choosePhoto")}
            </button>

            {shownPhoto && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  uploadAvatar.reset();
                  removeAvatar.reset();
                  setPendingPhoto(null);
                  setClearPhoto(true);
                  setPhotoError("");
                }}
                className="flex items-center gap-1 text-xs font-bold text-red-600 hover:underline dark:text-red-400"
              >
                <FaTrash className="text-[10px]" />
                {t("popupEditStudent.removePhoto")}
              </button>
            )}
          </div>

          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            {t("popupEditStudent.photoHint")}
          </p>

          {photoError && (
            <p className="text-xs font-bold text-red-600 dark:text-red-400">{photoError}</p>
          )}
        </div>

        <InputField label={t("popupEditStudent.name")} value={name} onChange={setName} />

        <BirthYearField value={birthYear} onChange={setBirthYear} />

        {/* الحلقة تُختار من الحلقات الموجودة فعلاً — تعديلها ينقل الطالب */}
        <div>
          <label className="text-base font-semibold mb-1 block text-gray-800 dark:text-gray-100">
            {t("popupEditStudent.halaqa")}
          </label>
          <select
            className={FIELD_CLASS}
            value={halaqaId}
            onChange={(e) => setHalaqaId(e.target.value === "" ? "" : Number(e.target.value))}
          >
            <option value="">{t("popupEditStudent.noHalaqa")}</option>
            {halaqat.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>

        <InputField
          label={t("popupEditStudent.parentPhone")}
          value={parentPhone}
          onChange={setParentPhone}
          type="tel"
          error={parentPhoneOk ? undefined : t("validation.phone")}
        />

        <InputField
          label={t("popupEditStudent.studentPhone")}
          value={studentPhone}
          onChange={setStudentPhone}
          type="tel"
          error={studentPhoneOk ? undefined : t("validation.phone")}
        />

        {saveError && (
          <p role="alert" className="text-sm font-bold text-red-600 dark:text-red-400">
            {status === 401 ? t("popupEditStudent.sessionExpired")
              : status === 403 ? t("popupEditStudent.forbidden")
              : uploadAvatar.error || removeAvatar.error ? t("popupEditStudent.photoSaveFailed")
              : saveError.message || t("state.error")}
          </p>
        )}

        <div className="flex justify-end gap-3 mt-4">
          <button
            onClick={onClose}
            disabled={saving}
            className="btn-secondary"
          >
            {t("popupEditStudent.cancel")}
          </button>
          <button
            onClick={handleSave}
            disabled={!canSave}
            className="btn-primary"
          >
            {uploadAvatar.isPending
              ? t("popupEditStudent.photoUploading")
              : saving
                ? t("popupEditStudent.saving")
                : t("popupEditStudent.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

const FIELD_CLASS = "form-field w-full";

/* ===== Reusable Input Component ===== */
function InputField({
  label,
  value,
  onChange,
  type = "text",
  /** رسالة خطأ تُعرض تحت الحقل؛ الغياب يعني حقلاً سليماً. */
  error,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  type?: string;
  error?: string;
}) {
  return (
    <div>
      <label className="text-base font-semibold mb-1 block text-gray-800 dark:text-gray-100">
        {label}
      </label>
      <input
        type={type}
        className={FIELD_CLASS}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && (
        <p className="mt-1 text-xs font-bold text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}
