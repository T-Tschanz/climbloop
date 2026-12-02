/** Preserve valid zero progress; malformed device state falls back safely. */
export function parsePlanProgress(raw: string | null): number {
  if (raw === null || !raw.trim()) return 2;
  const value = Number(raw);
  return Number.isInteger(value) ? Math.min(5, Math.max(0, value)) : 2;
}

/** Refreshing one account preserves filters; changing account or region resets them. */
export function explorerIdentity(source: string, riotId: string, region: string): string {
  return JSON.stringify([source, riotId, region]);
}

export function displayEvidence(value: number | null, unit = "", signed = false): string {
  return value === null ? "Unavailable" : `${signed && value > 0 ? "+" : ""}${value}${unit}`;
}
