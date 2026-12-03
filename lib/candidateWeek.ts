/** Sunday that begins the calendar week containing date, in UTC. */
export function utcSunday(date = new Date()): string {
  const sunday = new Date(date);
  sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay());
  return sunday.toISOString().slice(0, 10);
}

/** Saturday discovery and the immediately following Monday use Saturday's bucket. */
export function scheduledCandidateWeek(date = new Date()): string {
  const saturday = new Date(date);
  saturday.setUTCDate(saturday.getUTCDate() - ((saturday.getUTCDay() + 1) % 7));
  return utcSunday(saturday);
}

export function resolveCandidateWeek(value: unknown, now = new Date()): string | null {
  if (value === undefined) return utcSunday(now);
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value &&
    date.getUTCDay() === 0 ? value : null;
}
