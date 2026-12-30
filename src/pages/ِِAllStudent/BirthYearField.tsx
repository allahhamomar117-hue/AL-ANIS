import { useId } from "react";
import { useTranslation } from "react-i18next";
import { isValidBirthYear, normalizeYearDigits } from "../../lib/birthYear";

export function BirthYearField({ value, onChange }: {
  value: string;
  onChange: (year: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const invalid = !isValidBirthYear(value);

  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold mb-1 block text-gray-700 dark:text-gray-300">
        {t("studentProfile.birthYear")}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        maxLength={4}
        dir="ltr"
        placeholder="2014"
        className="form-field w-full"
        value={value}
        onChange={event => onChange(normalizeYearDigits(event.target.value))}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + "-error" : undefined}
      />
      {invalid && (
        <p id={id + "-error"} className="mt-1 text-xs font-bold text-red-600 dark:text-red-400">
          {t("validation.birthYear")}
        </p>
      )}
    </div>
  );
}
