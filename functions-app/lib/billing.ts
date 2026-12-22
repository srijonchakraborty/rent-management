/** Invoices, payments, expenses and owner settlements. */
import {
  allocate, invoiceStatus, isPeriod, managementFee, monthlyInvoice, ownerPart, ownerPartOfBuilding, ownersOn
} from '@lib/domain';
import type { InvoiceItem, LeaseTerms, OwnershipSet } from '@lib/domain';
import {
  audit, col, date, fail, insert, integer, list, load, lock, money, newId, nextNumber, object, oneOf, required, save, scope, text
} from '@lib/core';
import type { Call, Doc } from '@lib/core';

export const CHARGE_TYPES = ['rent', 'electricity', 'water', 'gas', 'service', 'late_fee', 'other'] as const;
export const METHODS = ['cash', 'bank', 'bkash', 'nagad', 'other'] as const;
const MAX_ROWS = 1000;

const balanceOf = (i: Doc): number => (i.status === 'void' ? 0 : i.total - i.credited - i.paid);

/**
 * The ledger is the source for owner income. 'billed' and 'collected' rows are both kept; the organization's income
 * basis decides which kind a settlement uses. Corrections add a negative row with the original date, so they reach the
 * owners of that date.
 */
async function ledger(c: Call, basis: 'billed' | 'collected', invoice: Doc, amount: number, on: string, paymentId: string | null, note: string): Promise<void> {
  await col(c.db, 'ledger').insertOne({
    _id: newId(), orgId: c.org._id, basis, invoiceId: invoice._id, invoiceNumber: invoice.number, paymentId,
    propertyId: invoice.propertyId, unitId: invoice.unitId, unitLabel: invoice.unitLabel, date: on, amount, note,
    settledFor: [], createdAt: new Date().toISOString()
  });
}

async function issue(c: Call, lease: Doc, fields: Doc): Promise<Doc> {
  const invoice = await insert(c, 'invoices', {
    leaseId: lease._id, leaseNumber: lease.number, propertyId: lease.propertyId, unitId: lease.unitId,
    unitLabel: lease.unitLabel, tenantIds: lease.tenantIds, tenantNames: lease.tenantNames,
    number: await nextNumber(c, 'INV'), credited: 0, credits: [], paid: 0, status: 'issued', ...fields
  });
  await ledger(c, 'billed', invoice, invoice.total, invoice.issueDate, null, 'Invoice issued');
  return invoice;
}

/** Creates one lease's invoice for a month. Returns null when it exists already or the month is not covered. */
export async function invoiceMonth(c: Call, lease: Doc, period: string): Promise<Doc | null> {
  if (await col(c.db, 'invoices').findOne({ orgId: c.org._id, leaseId: lease._id, billingKey: period })) return null;
  const made = monthlyInvoice(lease as unknown as LeaseTerms, period, c.org.prorate !== false);
  if (!made || made.total <= 0) return null;
  return issue(c, lease, { billingKey: period, kind: 'monthly', discount: 0, subtotal: made.total, ...made });
}

/** Safe to run again: the unique index on lease + billing key stops duplicates even when two runs overlap. */
export async function generateMonth(c: Call, period: string, onlyWhenDue: boolean): Promise<{ created: number; skipped: number; failed: number }> {
  if (!isPeriod(period)) fail('period must be YYYY-MM.');
  const result = { created: 0, skipped: 0, failed: 0 };
  const filter = { $and: [{ orgId: c.org._id, status: { $in: ['active', 'terminated', 'expired', 'renewed'] }, startDate: { $lte: `${period}-31` }, endDate: { $gte: `${period}-01` } }, await scope(c, 'leases')] };
  for (let skip = 0; ; skip += 200) {
    const leases = await col(c.ctx.db, 'leases').find(filter, { sort: { _id: 1 }, limit: 200, skip });
    for (const lease of leases) {
      try {
        const due = monthlyInvoice(lease as unknown as LeaseTerms, period, c.org.prorate !== false);
        if (onlyWhenDue && (!due || due.issueDate > c.today)) { result.skipped += 1; continue; }
        const made = await c.ctx.db.transaction((tx) => invoiceMonth({ ...c, db: tx }, lease, period));
        if (made) result.created += 1; else result.skipped += 1;
      } catch (error) {
        if ((error as { code?: string }).code === 'FN_DB_DUPLICATE_KEY') { result.skipped += 1; continue; }
        result.failed += 1;
        c.ctx.log.error('invoice generation failed', { leaseId: lease._id, period, error: String(error) });
      }
    }
    if (leases.length < 200) return result;
  }
}

/** Metered utilities, late fees and other one-off charges. */
export async function createInvoice(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.leaseId);
  if (lease.status === 'draft') fail('Activate the lease before invoicing it.');
  const items: InvoiceItem[] = list(c.data, 'items', 30).map((raw) => {
    const item = object(raw);
    const quantity = item.quantity ?? 1;
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) fail('quantity must be above 0.');
    const unitPrice = money(item, 'unitPrice', 1);
    const amount = Math.round(quantity * unitPrice);
    return { type: oneOf(item, 'type', CHARGE_TYPES), description: required(item, 'description'), quantity, unitPrice, amount };
  });
  if (!items.length) fail('Add at least one item.');
  const subtotal = items.reduce((sum, i) => sum + i.amount, 0);
  const discount = money(c.data, 'discount');
  if (discount >= subtotal) fail('The discount must be below the subtotal.');
  integer({ total: subtotal }, 'total', 1, 100_000_000_000);
  const issueDate = date(c.data, 'issueDate');
  const dueDate = date(c.data, 'dueDate');
  if (dueDate < issueDate) fail('The due date is before the issue date.');
  return issue(c, lease, {
    billingKey: `manual:${newId()}`, kind: 'manual', periodStart: issueDate, periodEnd: issueDate,
    issueDate, dueDate, items, subtotal, discount, total: subtotal - discount
  });
}

/** Issued invoices are never edited. A credit note lowers what is owed and stays visible. */
export async function creditInvoice(c: Call): Promise<Doc> {
  const invoice = await load(c, 'invoices', c.data.id);
  const amount = money(c.data, 'amount', 1);
  const reason = required(c.data, 'reason');
  if (amount > balanceOf(invoice)) fail('The credit is more than the open balance.');
  const credited = invoice.credited + amount;
  const next = await save(c, 'invoices', invoice, {
    credited, credits: [...invoice.credits, { amount, reason, date: c.today, by: c.member.email }],
    status: invoiceStatus(invoice.total, credited, invoice.paid)
  }, 'credit');
  await ledger(c, 'billed', invoice, -amount, invoice.issueDate, null, `Credit note: ${reason}`);
  return next;
}

export async function voidInvoice(c: Call): Promise<Doc> {
  const invoice = await load(c, 'invoices', c.data.id);
  if (invoice.status === 'void') fail('The invoice is already void.');
  if (invoice.paid > 0) fail('Reverse the payments on this invoice first.');
  const reason = required(c.data, 'reason');
  // The billing key is released so the month can be invoiced again correctly.
  const next = await save(c, 'invoices', invoice, { status: 'void', voidReason: reason, billingKey: `void:${invoice._id}` }, 'void');
  await ledger(c, 'billed', invoice, -(invoice.total - invoice.credited), invoice.issueDate, null, `Void: ${reason}`);
  return next;
}

/** Applies a payment's unused money to the lease's open invoices, oldest due date first. */
async function applyMoney(c: Call, payment: Doc, on: string): Promise<Doc> {
  const open = (await col(c.db, 'invoices').find(
    { orgId: c.org._id, leaseId: payment.leaseId, status: { $in: ['issued', 'partial'] } },
    { sort: { dueDate: 1, number: 1 }, limit: MAX_ROWS }
  ));
  const { allocations, left } = allocate(payment.unallocated, open.map((i) => ({ id: i._id, balance: balanceOf(i) })));
  const added: Doc[] = [];
  for (const allocation of allocations) {
    const invoice = open.find((i) => i._id === allocation.invoiceId) as Doc;
    const paid = invoice.paid + allocation.amount;
    await save(c, 'invoices', invoice, { paid, status: invoiceStatus(invoice.total, invoice.credited, paid) }, 'pay');
    await ledger(c, 'collected', invoice, allocation.amount, on, payment._id, `Payment ${payment.number}`);
    added.push({ ...allocation, invoiceNumber: invoice.number, date: on });
  }
  return save(c, 'payments', payment, { status: 'completed', allocations: [...payment.allocations, ...added], unallocated: left }, 'allocate');
}

/**
 * Cash counts at once. Every other method starts as pending: a reference number alone does not prove the money arrived,
 * so an accountant or admin has to verify it first.
 */
export async function createPayment(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.leaseId);
  if (lease.status === 'draft') fail('Activate the lease before recording payments.');
  const amount = money(c.data, 'amount', 1);
  const method = oneOf(c.data, 'method', METHODS);
  const reference = text(c.data, 'reference', 100);
  const paidOn = date(c.data, 'date');
  if (paidOn > c.today) fail('The payment date is in the future.');
  if (method !== 'cash' && !reference) fail('A transaction reference is required for this method.');
  // The form sends one key per opening, so a double click or a retry cannot record the payment twice.
  const clientKey = required(c.data, 'clientKey', 64);
  const existing = await col(c.db, 'payments').findOne({ orgId: c.org._id, clientKey });
  if (existing) return existing;
  const payment = await insert(c, 'payments', {
    leaseId: lease._id, leaseNumber: lease.number, propertyId: lease.propertyId, unitId: lease.unitId, unitLabel: lease.unitLabel,
    tenantIds: lease.tenantIds, tenantNames: lease.tenantNames, number: await nextNumber(c, 'RCT'), clientKey,
    amount, method, reference, date: paidOn, note: text(c.data, 'note', 500), status: 'pending', allocations: [], unallocated: amount, refunds: []
  });
  return method === 'cash' ? applyMoney(c, payment, paidOn) : payment;
}

export async function verifyPayment(c: Call): Promise<Doc> {
  const payment = await load(c, 'payments', c.data.id);
  if (payment.status !== 'pending') fail('Only pending payments can be verified.');
  await audit(c, 'verify', 'payments', payment._id, { reference: payment.reference });
  return applyMoney(c, payment, payment.date);
}

/** Uses credit that was left over, for example an advance payment, on invoices issued later. */
export async function applyCredit(c: Call): Promise<Doc> {
  const payment = await load(c, 'payments', c.data.id);
  if (payment.status !== 'completed' || payment.unallocated <= 0) fail('This payment has no credit to apply.');
  return applyMoney(c, payment, c.today);
}

/** Payments are never deleted. A reversal reopens the invoices and leaves both entries visible. */
export async function reversePayment(c: Call): Promise<Doc> {
  const payment = await load(c, 'payments', c.data.id);
  if (payment.status === 'reversed') fail('The payment is already reversed.');
  if (payment.refunds.length) fail('A refunded payment cannot be reversed.');
  const reason = required(c.data, 'reason');
  for (const allocation of payment.allocations as Doc[]) {
    const invoice = await col(c.db, 'invoices').findOne({ _id: allocation.invoiceId, orgId: c.org._id });
    if (!invoice) fail('An invoice of this payment is missing.', 'CONFLICT', 409);
    const paid = invoice!.paid - allocation.amount;
    await save(c, 'invoices', invoice!, { paid, status: invoiceStatus(invoice!.total, invoice!.credited, paid) }, 'unpay');
    await ledger(c, 'collected', invoice!, -allocation.amount, allocation.date, payment._id, `Reversal of ${payment.number}: ${reason}`);
  }
  return save(c, 'payments', payment, { status: 'reversed', reverseReason: reason, reversedOn: c.today, unallocated: 0 }, 'reverse');
}

export async function refundPayment(c: Call): Promise<Doc> {
  const payment = await load(c, 'payments', c.data.id);
  const amount = money(c.data, 'amount', 1);
  if (payment.status !== 'completed') fail('Only completed payments can be refunded.');
  if (amount > payment.unallocated) fail('Only unused credit can be refunded.');
  return save(c, 'payments', payment, {
    unallocated: payment.unallocated - amount,
    refunds: [...payment.refunds, { amount, reason: required(c.data, 'reason'), date: c.today, by: c.member.email }]
  }, 'refund');
}

export async function createExpense(c: Call): Promise<Doc> {
  const property = await load(c, 'properties', c.data.propertyId);
  const unit = c.data.unitId ? await load(c, 'units', c.data.unitId) : null;
  if (unit && unit.propertyId !== property._id) fail('The unit belongs to another property.');
  const owner = c.data.ownerId ? await load(c, 'owners', c.data.ownerId) : null;
  const spentOn = date(c.data, 'date');
  if (spentOn > c.today) fail('The expense date is in the future.');
  return insert(c, 'expenses', {
    propertyId: property._id, propertyName: property.name, unitId: unit?._id ?? null, unitLabel: unit?.code ?? '',
    ownerId: owner?._id ?? null, ownerName: owner?.name ?? '', category: required(c.data, 'category', 60),
    description: text(c.data, 'description', 500), amount: money(c.data, 'amount', 1), date: spentOn, status: 'active', settledFor: []
  });
}

export async function voidExpense(c: Call): Promise<Doc> {
  const expense = await load(c, 'expenses', c.data.id);
  if (expense.status !== 'active') fail('The expense is already void.');
  if (expense.settledFor.length) fail('This expense is already part of an owner settlement.');
  return save(c, 'expenses', expense, { status: 'void', voidReason: required(c.data, 'reason') }, 'void');
}

// ---- Settlements ----
type Prepared = { owner: Doc; items: Doc[]; income: number; expenses: number; fee: number; net: number; periodEnd: string };

/**
 * Collects everything up to the end date that this owner has not been settled for. There is no start date on purpose:
 * late entries and corrections for earlier periods are picked up by the next settlement instead of being lost.
 */
async function prepare(c: Call): Promise<Prepared> {
  const owner = await load(c, 'owners', c.data.ownerId);
  const periodEnd = date(c.data, 'periodEnd');
  if (periodEnd > c.today) fail('The end date is in the future.');
  const mine = await col(c.db, 'ownerships').find({ orgId: c.org._id, 'shares.ownerId': owner._id }, { limit: MAX_ROWS });
  const propertyIds = [...new Set(mine.map((s) => s.propertyId as string))];
  const sets = (await col(c.db, 'ownerships').find({ orgId: c.org._id, propertyId: { $in: propertyIds } }, { limit: MAX_ROWS })) as unknown as OwnershipSet[];
  const units = await col(c.db, 'units').find({ orgId: c.org._id, propertyId: { $in: propertyIds } }, { limit: MAX_ROWS, projection: { propertyId: 1 } });
  const open = { orgId: c.org._id, date: { $lte: periodEnd }, settledFor: { $ne: owner._id } };
  const rows = await col(c.db, 'ledger').find({ ...open, basis: c.org.incomeBasis, propertyId: { $in: propertyIds } }, { sort: { date: 1 }, limit: MAX_ROWS });
  const costs = await col(c.db, 'expenses').find(
    { ...open, status: 'active', $or: [{ propertyId: { $in: propertyIds } }, { ownerId: owner._id }] }, { sort: { date: 1 }, limit: MAX_ROWS }
  );
  // Reads are capped by the platform. Stopping is better than settling part of the data.
  if ([mine, sets, units, rows, costs].some((r) => r.length >= MAX_ROWS)) fail('Too many entries for one settlement. Choose an earlier end date.');

  const items: Doc[] = [];
  for (const row of rows) {
    const amount = ownerPart(row.amount, ownersOn(sets, row.propertyId, row.unitId, row.date), owner._id);
    if (amount) items.push({ type: 'income', sourceId: row._id, date: row.date, description: `${row.unitLabel} · ${row.invoiceNumber} · ${row.note}`, amount });
  }
  for (const cost of costs) {
    let amount = 0;
    if (cost.ownerId) amount = cost.ownerId === owner._id ? cost.amount : 0;
    else if (cost.unitId) amount = ownerPart(cost.amount, ownersOn(sets, cost.propertyId, cost.unitId, cost.date), owner._id);
    else {
      const unitIds = units.filter((u) => u.propertyId === cost.propertyId).map((u) => u._id as string).sort();
      amount = ownerPartOfBuilding(cost.amount, sets, cost.propertyId, unitIds, owner._id, cost.date);
    }
    if (amount) items.push({ type: 'expense', sourceId: cost._id, date: cost.date, description: `${cost.propertyName} ${cost.unitLabel} · ${cost.category}`.trim(), amount: -amount });
  }
  const sum = (type: string): number => items.filter((i) => i.type === type).reduce((s, i) => s + i.amount, 0);
  const income = sum('income');
  const expenses = -sum('expense');
  const fee = managementFee(income, c.org.managementFeeBps);
  return { owner, items, income, expenses, fee, net: income - expenses - fee, periodEnd };
}

export async function previewSettlement(c: Call): Promise<Doc> {
  const { owner, ...rest } = await prepare(c);
  return { ownerId: owner._id, ownerName: owner.name, basis: c.org.incomeBasis, ...rest };
}

export async function createSettlement(c: Call): Promise<Doc> {
  const { owner, ...rest } = await prepare(c);
  if (rest.net <= 0) fail('Nothing is payable to this owner yet. The amounts carry forward to the next settlement.');
  await lock(c, 'owners', owner._id);
  const settlement = await insert(c, 'settlements', {
    number: await nextNumber(c, 'SET'), ownerId: owner._id, ownerName: owner.name, basis: c.org.incomeBasis,
    feeBps: c.org.managementFeeBps, status: 'draft', ...rest
  });
  for (const [type, name] of [['income', 'ledger'], ['expense', 'expenses']] as const) {
    const ids = rest.items.filter((i) => i.type === type).map((i) => i.sourceId);
    if (!ids.length) continue;
    const marked = await col(c.db, name).updateMany(
      { _id: { $in: ids }, orgId: c.org._id, settledFor: { $ne: owner._id } }, { $addToSet: { settledFor: owner._id } }
    );
    if (marked.matchedCount !== ids.length) fail('Some entries were just settled elsewhere. Try again.', 'CONFLICT', 409);
  }
  return settlement;
}

export async function moveSettlement(c: Call): Promise<Doc> {
  const settlement = await load(c, 'settlements', c.data.id);
  const to = oneOf(c.data, 'status', ['approved', 'paid', 'cancelled'] as const);
  const from: Doc = { approved: ['draft'], paid: ['approved'], cancelled: ['draft', 'approved'] };
  if (!from[to].includes(settlement.status)) fail(`A ${settlement.status} settlement cannot become ${to}.`);
  const changes: Doc = { status: to, [`${to}By`]: c.member.email, [`${to}On`]: c.today };
  if (to === 'paid') changes.paymentReference = required(c.data, 'reference', 100);
  if (to === 'cancelled') {
    for (const [type, name] of [['income', 'ledger'], ['expense', 'expenses']] as const) {
      const ids = (settlement.items as Doc[]).filter((i) => i.type === type).map((i) => i.sourceId);
      if (ids.length) await col(c.db, name).updateMany({ _id: { $in: ids }, orgId: c.org._id }, { $pull: { settledFor: settlement.ownerId } });
    }
  }
  return save(c, 'settlements', settlement, changes, to);
}

// ---- Reports ----
async function total(c: Call, name: string, match: Doc, value: unknown, by: unknown = null): Promise<Doc[]> {
  return col(c.db, name).aggregate<Doc>([
    { $match: { $and: [{ orgId: c.org._id }, match] } }, { $group: { _id: by, total: { $sum: value }, count: { $sum: 1 } } }
  ]);
}
const BALANCE = { $subtract: ['$total', { $add: ['$credited', '$paid'] }] };
const OPEN = { status: { $in: ['issued', 'partial'] } };

export async function dashboard(c: Call): Promise<Doc> {
  const month = { $gte: `${c.today.slice(0, 7)}-01`, $lte: `${c.today.slice(0, 7)}-31` };
  const seen = async (name: string, match: Doc = {}): Promise<Doc> => ({ $and: [match, await scope(c, name)] });
  const first = (rows: Doc[]): Doc => rows[0] ?? { total: 0, count: 0 };
  const units = await total(c, 'units', await seen('units', { status: { $ne: 'inactive' } }), 1, '$status');
  const leases = await col(c.db, 'leases').find(
    { $and: [{ orgId: c.org._id, status: 'active', endDate: { $lte: addMonths(c.today, 2) } }, await scope(c, 'leases')] },
    { sort: { endDate: 1 }, limit: 10, projection: { number: 1, unitLabel: 1, tenantNames: 1, endDate: 1 } }
  );
  return {
    properties: first(await total(c, 'properties', await seen('properties', { active: true }), 1)).count,
    units: Object.fromEntries(units.map((u) => [u._id, u.count])),
    billed: first(await total(c, 'invoices', await seen('invoices', { issueDate: month, status: { $ne: 'void' } }), { $subtract: ['$total', '$credited'] })).total,
    collected: first(await total(c, 'payments', await seen('payments', { date: month, status: 'completed' }), '$amount')).total,
    outstanding: first(await total(c, 'invoices', await seen('invoices', OPEN), BALANCE)),
    overdue: first(await total(c, 'invoices', await seen('invoices', { ...OPEN, dueDate: { $lt: c.today } }), BALANCE)),
    expenses: first(await total(c, 'expenses', await seen('expenses', { date: month, status: 'active' }), '$amount')).total,
    pendingPayments: first(await total(c, 'payments', await seen('payments', { status: 'pending' }), '$amount')),
    pendingSettlements: first(await total(c, 'settlements', await seen('settlements', { status: { $in: ['draft', 'approved'] } }), '$net')),
    expiringLeases: leases
  };
}

function addMonths(day: string, months: number): string {
  const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return `${d.toISOString().slice(0, 7)}-31`;
}

export async function propertyReport(c: Call): Promise<Doc[]> {
  const from = date(c.data, 'from');
  const to = date(c.data, 'to');
  if (to < from) fail('The end date is before the start date.');
  const range = { date: { $gte: from, $lte: to } };
  const visible = await col(c.db, 'properties').find({ $and: [{ orgId: c.org._id }, await scope(c, 'properties')] }, { sort: { name: 1 }, limit: MAX_ROWS });
  const propertyId = { $in: visible.map((p) => p._id) };
  const [billed, collected, expenses, outstanding] = [
    await total(c, 'ledger', { ...range, propertyId, basis: 'billed' }, '$amount', '$propertyId'),
    await total(c, 'ledger', { ...range, propertyId, basis: 'collected' }, '$amount', '$propertyId'),
    await total(c, 'expenses', { ...range, propertyId, status: 'active' }, '$amount', '$propertyId'),
    await total(c, 'invoices', { ...OPEN, propertyId }, BALANCE, '$propertyId')
  ];
  const pick = (rows: Doc[], id: string): number => rows.find((r) => r._id === id)?.total ?? 0;
  return visible.map((p) => ({
    _id: p._id, name: p.name, billed: pick(billed, p._id), collected: pick(collected, p._id),
    expenses: pick(expenses, p._id), outstanding: pick(outstanding, p._id), net: pick(collected, p._id) - pick(expenses, p._id)
  }));
}
