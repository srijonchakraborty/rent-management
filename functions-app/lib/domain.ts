/**
 * Pure business rules. No I/O, so they are unit tested directly.
 * Money is always an integer number of minor units (paisa). Dates are 'YYYY-MM-DD', billing periods 'YYYY-MM'.
 * Ownership and fee percentages are basis points: 10000 = 100%.
 */
export const FULL_SHARE = 10000;
/** 1 billion BDT. Keeps amount * 10000 inside the safe integer range. */
export const MAX_AMOUNT = 100_000_000_000;

export type Share = { ownerId: string; bps: number };
export type OwnershipSet = {
  scope: 'property' | 'unit';
  targetId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  shares: Share[];
};
export type Charge = { type: string; description: string; amount: number };
export type InvoiceItem = { type: string; description: string; quantity: number; unitPrice: number; amount: number };
export type LeaseTerms = {
  startDate: string;
  endDate: string;
  monthlyRent: number;
  billingDay: number;
  dueDay: number;
  charges: Charge[];
  adjustments: { from: string; monthlyRent: number }[];
};

const pad = (n: number): string => String(n).padStart(2, '0');

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isPeriod(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function daysInMonth(period: string): number {
  return new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function nextPeriod(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  return month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`;
}

/** The calendar date in an organization's timezone. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** A day of the month, limited to the length of that month (31 becomes 28 in February). */
export function dayOf(period: string, day: number): string {
  return `${period}-${pad(Math.min(day, daysInMonth(period)))}`;
}

/**
 * Splits an amount by weight so the parts always add up to the exact amount (largest remainder;
 * ties go to the earlier entry). Negative amounts mirror positive ones, so a reversal cancels exactly.
 */
export function splitByWeight(amount: number, weights: number[]): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) return weights.map(() => 0);
  const sign = amount < 0 ? -1 : 1;
  const absolute = Math.abs(amount);
  const parts = weights.map((w, index) => {
    const product = absolute * w;
    return { index, base: Math.floor(product / total), remainder: product % total };
  });
  let left = absolute - parts.reduce((sum, p) => sum + p.base, 0);
  for (const part of [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (left <= 0) break;
    part.base += 1;
    left -= 1;
  }
  return parts.map((p) => (p.base === 0 ? 0 : sign * p.base));
}

/** An empty string means the shares are valid. */
export function shareError(shares: Share[]): string {
  if (!shares.length) return 'Add at least one owner.';
  if (new Set(shares.map((s) => s.ownerId)).size !== shares.length) return 'Each owner can appear only once.';
  if (shares.some((s) => !Number.isInteger(s.bps) || s.bps <= 0)) return 'Every share must be above 0%.';
  if (shares.reduce((sum, s) => sum + s.bps, 0) !== FULL_SHARE) return 'Shares must total exactly 100%.';
  return '';
}

function effective(set: OwnershipSet, date: string): boolean {
  return set.effectiveFrom <= date && (set.effectiveTo === null || set.effectiveTo >= date);
}

/**
 * Who owns a unit on a date. Unit ownership replaces building ownership for that unit; the two are never added
 * together. Without a unit (a building-level amount) only building ownership applies.
 */
export function ownersOn(sets: OwnershipSet[], propertyId: string, unitId: string | null, date: string): Share[] {
  if (unitId) {
    const unit = sets.find((s) => s.scope === 'unit' && s.targetId === unitId && effective(s, date));
    if (unit) return unit.shares;
  }
  return sets.find((s) => s.scope === 'property' && s.targetId === propertyId && effective(s, date))?.shares ?? [];
}

/** One owner's exact part of an amount. */
export function ownerPart(amount: number, shares: Share[], ownerId: string): number {
  const index = shares.findIndex((s) => s.ownerId === ownerId);
  return index < 0 ? 0 : splitByWeight(amount, shares.map((s) => s.bps))[index] ?? 0;
}

/**
 * One owner's part of a building-level expense: by building ownership when it exists, otherwise split equally over the
 * units and then by each unit's ownership.
 */
export function ownerPartOfBuilding(
  amount: number, sets: OwnershipSet[], propertyId: string, unitIds: string[], ownerId: string, date: string
): number {
  const building = ownersOn(sets, propertyId, null, date);
  if (building.length) return ownerPart(amount, building, ownerId);
  const perUnit = splitByWeight(amount, unitIds.map(() => 1));
  return unitIds.reduce(
    (sum, unitId, i) => sum + ownerPart(perUnit[i] ?? 0, ownersOn(sets, propertyId, unitId, date), ownerId), 0
  );
}

export function rentFor(lease: LeaseTerms, period: string): number {
  const applicable = lease.adjustments.filter((a) => a.from <= period).sort((a, b) => a.from.localeCompare(b.from));
  return applicable[applicable.length - 1]?.monthlyRent ?? lease.monthlyRent;
}

export type MonthlyInvoice = {
  periodStart: string; periodEnd: string; issueDate: string; dueDate: string; items: InvoiceItem[]; total: number;
};

/** The invoice of one lease for one month, or null when the lease does not cover that month. */
export function monthlyInvoice(lease: LeaseTerms, period: string, prorate: boolean): MonthlyInvoice | null {
  const monthDays = daysInMonth(period);
  const first = `${period}-01`;
  const last = `${period}-${pad(monthDays)}`;
  const periodStart = lease.startDate > first ? lease.startDate : first;
  const periodEnd = lease.endDate < last ? lease.endDate : last;
  if (periodStart > periodEnd) return null;
  const days = Number(periodEnd.slice(8)) - Number(periodStart.slice(8)) + 1;
  const partial = prorate && days < monthDays;
  const part = (amount: number): number => (partial ? Math.round((amount * days) / monthDays) : amount);
  const line = (type: string, description: string, full: number): InvoiceItem => {
    const amount = part(full);
    return { type, description: partial ? `${description} (${days}/${monthDays} days)` : description, quantity: 1, unitPrice: amount, amount };
  };
  const items = [
    line('rent', 'Rent', rentFor(lease, period)),
    ...lease.charges.map((c) => line(c.type, c.description, c.amount))
  ];
  const billing = dayOf(period, lease.billingDay);
  const issueDate = billing < periodStart ? periodStart : billing;
  const due = lease.dueDay >= lease.billingDay ? dayOf(period, lease.dueDay) : dayOf(nextPeriod(period), lease.dueDay);
  return {
    periodStart, periodEnd, issueDate, dueDate: due < issueDate ? issueDate : due, items,
    total: items.reduce((sum, i) => sum + i.amount, 0)
  };
}

export type OpenInvoice = { id: string; balance: number };

/** Applies money to invoices in the given order (oldest first). What is left over stays as credit. */
export function allocate(amount: number, invoices: OpenInvoice[]): { allocations: { invoiceId: string; amount: number }[]; left: number } {
  const allocations: { invoiceId: string; amount: number }[] = [];
  let left = amount;
  for (const invoice of invoices) {
    if (left <= 0) break;
    const used = Math.min(left, invoice.balance);
    if (used <= 0) continue;
    allocations.push({ invoiceId: invoice.id, amount: used });
    left -= used;
  }
  return { allocations, left };
}

export function invoiceStatus(total: number, credited: number, paid: number): 'issued' | 'partial' | 'paid' {
  if (total - credited - paid <= 0) return 'paid';
  return paid > 0 ? 'partial' : 'issued';
}

/** Fees are charged on positive income only. */
export function managementFee(income: number, feeBps: number): number {
  return income <= 0 ? 0 : Math.round((income * feeBps) / FULL_SHARE);
}

export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}
