const arabic = new Intl.Collator("ar");

type NamedStudent = { id: number; name: string };

export function compareStudentNames(a: NamedStudent, b: NamedStudent) {
  return arabic.compare(a.name, b.name) || a.id - b.id;
}

type RosterStudent = NamedStudent & {
  halaqaSortOrder: number;
  halaqa: string;
  halaqaId: number;
};

export function compareStudents(a: RosterStudent, b: RosterStudent) {
  return (
    a.halaqaSortOrder - b.halaqaSortOrder ||
    arabic.compare(a.halaqa, b.halaqa) ||
    a.halaqaId - b.halaqaId ||
    compareStudentNames(a, b)
  );
}

type AttendanceRow = NamedStudent & {
  attendance: number;
  attendedDays: number;
  totalDays: number;
};

export function compareAttendance(a: AttendanceRow, b: AttendanceRow) {
  return (
    b.attendance - a.attendance ||
    b.attendedDays - a.attendedDays ||
    b.totalDays - a.totalDays ||
    compareStudentNames(a, b)
  );
}
