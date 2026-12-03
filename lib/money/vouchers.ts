// Stessa fonte del saldo euro, anche per movimenti senza voucher_count.
export function remainingVouchers(balance: number, unitValue: number | null): number {
  const unit = unitValue != null && Number.isFinite(unitValue) && unitValue > 0 ? unitValue : 8;
  return Math.round((Math.round(balance * 100) / Math.round(unit * 100)) * 100) / 100;
}
export function voucherLabel(balance: number, unitValue: number | null): string {
  return `${remainingVouchers(balance, unitValue).toLocaleString("it-IT", { maximumFractionDigits: 2 })} buoni disponibili`;
}
