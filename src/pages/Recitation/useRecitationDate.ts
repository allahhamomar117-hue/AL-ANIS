import { useSearchParams } from "react-router-dom";
import { todayLocal } from "../../lib/format/date";

function isValidDate(value: string | null): value is string {
  return value !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    todayLocal(new Date(`${value}T00:00:00`)) === value;
}

/** يبقى اليوم المختار مع القائمة والنموذج عند الرجوع أو تحديث الصفحة. */
export function useRecitationDate() {
  const [search, setSearch] = useSearchParams();
  const value = search.get("date");
  const date = isValidDate(value) ? value : todayLocal();

  function setDate(next: string) {
    if (!isValidDate(next)) return;
    const params = new URLSearchParams(search);
    params.set("date", next);
    setSearch(params, { replace: true });
  }

  return { date, setDate };
}
