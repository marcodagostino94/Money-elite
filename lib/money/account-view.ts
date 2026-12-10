type AccountRow = { id: string; dateISO?: string; amount: number; accounted?: boolean };

export function isFutureAccountMovement(date: string | undefined, today: string): boolean {
  return Boolean(date && date > today);
}

// Rows are effective bank movements, with transfers signed for the viewed account.
// This is presentation only: it never changes accounting or confirmation status.
export function accountView<T extends AccountRow>(
  rows: T[], openingBalance: number, month: string, today: string,
  verifyAccounting = false, nonAccountedOnly = false,
) {
  const sorted = [...rows].sort((a, b) =>
    (b.dateISO ?? "").localeCompare(a.dateISO ?? "") || a.id.localeCompare(b.id));
  const monthly = sorted.filter(row => row.dateISO?.slice(0, 7) === month);
  const pending = sorted.filter(row => row.accounted === false);
  const accounted = monthly.filter(row => row.accounted !== false);
  const visible = verifyAccounting
    ? [...pending, ...(nonAccountedOnly ? [] : accounted)]
    : monthly.filter(row => !nonAccountedOnly || row.accounted === false);
  const [year, monthNumber] = month.split("-").map(Number);
  const endDate = `${month}-${new Date(year, monthNumber, 0).getDate()}`;
  const balanceAt = (date: string) => Math.round((openingBalance + rows
    .filter(row => row.dateISO && row.dateISO <= date)
    .reduce((sum, row) => sum + row.amount, 0)) * 100) / 100;
  return {
    visible, pending, accounted, endDate,
    todayBalance: balanceAt(today),
    endBalance: balanceAt(endDate),
    showEndBalance: rows.some(row => row.dateISO && row.dateISO > today && row.dateISO <= endDate),
  };
}
