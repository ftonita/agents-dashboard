export function withinPeriod(timestamp, period, now) {
  if (period === 'all') return true;
  const age = now - Date.parse(timestamp);
  return Number.isFinite(age) && age >= 0 && age <= Number(period) * 60000;
}
