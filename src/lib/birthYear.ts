export function normalizeYearDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0));
}

export function isValidBirthYear(value: string): boolean {
  return value === "" || (/^[1-9][0-9]{3}$/.test(value) && Number(value) <= new Date().getFullYear());
}
