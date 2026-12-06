import type { Department } from "./api/types";

/**
 * القيمة التي تُرسل إلى الخادم في حقل القسم.
 *
 * تُعيد \`undefined\` لمن لا يملك اختيار الأقسام — أي «لا تُرسل الحقل»؛
 * أما ADMIN وSUPER_ADMIN فيرسلان الاختيارات التي أظهراها النموذج.
 *
 * والفرق بين \`undefined\` و \`null\` هنا فرقٌ في المعنى لا في الشكل:
 * \`undefined\` = «القسم ليس قراري»، و \`null\` = «بلا قسم» صراحةً —
 * وهي قيمة لا يقبلها الخادم إلا من المدير العام.
 */
export function departmentToSend(
  value: Department | "",
  isSuperAdmin: boolean
): Department | null | undefined {
  if (!isSuperAdmin) return undefined;
  return value === "" ? null : value;
}

/**
 * نظيرها لحقل أقسام الحساب (علاقة متعدّد إلى متعدّد منذ الترقية 017).
 *
 * القائمة الفارغة تعني «كل أقسام الجامع»؛ الواجهة تتيحها لمدير النظام
 * وحده، بينما واجهة ADMIN تشترط اختيار قسم واحد على الأقل.
 */
export function departmentsToSend(
  value: Department[],
  canChooseDepartments: boolean
): Department[] | undefined {
  if (!canChooseDepartments) return undefined;
  return value;
}
