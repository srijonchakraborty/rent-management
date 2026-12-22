import { beforeEach, describe, expect, it, vi } from 'vitest';
import { monthlyInvoice, ownersOn, splitByWeight, shareError } from '@lib/domain';
import type { LeaseTerms, OwnershipSet } from '@lib/domain';
import { dispatch, ensureIndexes, rollLeases } from '@lib/ops';
import { generateMonth } from '@lib/billing';
import { fakeDb } from './fakeDb';

type Doc = Record<string, any>;
const lease: LeaseTerms = { startDate: '2026-01-01', endDate: '2026-12-31', monthlyRent: 1500000, billingDay: 1, dueDay: 10, charges: [], adjustments: [] };

describe('rules', () => {
  it('splits money without losing a paisa, and reversals mirror exactly', () => {
    expect(splitByWeight(100, [1, 1, 1])).toEqual([34, 33, 33]);
    for (const amount of [1, 99, 1000001, 1750000]) {
      const parts = splitByWeight(amount, [5000, 3000, 2000]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(amount);
      expect(splitByWeight(-amount, [5000, 3000, 2000]).map((v) => v + 0)).toEqual(parts.map((v) => (v ? -v : 0)));
    }
  });
  it('requires shares of exactly 100%', () => {
    expect(shareError([{ ownerId: 'a', bps: 5000 }, { ownerId: 'b', bps: 4999 }])).toMatch(/100%/);
    expect(shareError([{ ownerId: 'a', bps: 5000 }, { ownerId: 'a', bps: 5000 }])).toMatch(/once/);
    expect(shareError([{ ownerId: 'a', bps: 10000 }])).toBe('');
  });
  it('uses unit ownership instead of building ownership, by date', () => {
    const sets: OwnershipSet[] = [
      { scope: 'property', targetId: 'p', effectiveFrom: '2026-01-01', effectiveTo: null, shares: [{ ownerId: 'a', bps: 10000 }] },
      { scope: 'unit', targetId: 'u', effectiveFrom: '2026-06-01', effectiveTo: null, shares: [{ ownerId: 'b', bps: 10000 }] }
    ];
    expect(ownersOn(sets, 'p', 'u', '2026-05-31')[0]?.ownerId).toBe('a');
    expect(ownersOn(sets, 'p', 'u', '2026-06-01').map((s) => s.ownerId)).toEqual(['b']);
  });
  it('prorates part months, applies rent changes and handles short months', () => {
    expect(monthlyInvoice({ ...lease, startDate: '2026-04-16' }, '2026-04', true)?.total).toBe(750000);
    expect(monthlyInvoice({ ...lease, startDate: '2026-04-16' }, '2026-04', false)?.total).toBe(1500000);
    expect(monthlyInvoice(lease, '2027-01', true)).toBeNull();
    expect(monthlyInvoice({ ...lease, adjustments: [{ from: '2026-07', monthlyRent: 1600000 }] }, '2026-07', true)?.total).toBe(1600000);
    expect(monthlyInvoice({ ...lease, billingDay: 31, dueDay: 5 }, '2026-02', true)).toMatchObject({ issueDate: '2026-02-28', dueDate: '2026-03-05' });
  });
});

describe('api', () => {
  let db: any;
  let orgId: string;
  const context = (user: string): any => ({
    db, user: { userId: user, email: `${user}@x.com` }, log: { info() {}, error() {}, warn() {} }
  });
  const as = (user: string, org = orgId) => (op: string, data: Doc = {}): Promise<any> => dispatch({ op, orgId: org, data }, context(user));
  let admin: ReturnType<typeof as>;

  async function rented(shares?: Doc[]) {
    const p = await admin('properties.create', { code: 'P1', name: 'Building', address: 'Dhaka' });
    const u = await admin('units.create', { propertyId: p._id, code: 'A1' });
    const a = await admin('owners.create', { name: 'Owner A' });
    const b = await admin('owners.create', { name: 'Owner B' });
    await admin('ownerships.set', {
      scope: 'property', targetId: p._id, effectiveFrom: '2026-01-01', shares: shares ?? [{ ownerId: a._id, bps: 6000 }, { ownerId: b._id, bps: 4000 }]
    });
    const t = await admin('tenants.create', { name: 'Tenant' });
    const draft = await admin('leases.save', { unitId: u._id, tenantIds: [t._id], startDate: '2026-01-01', endDate: '2026-12-31', monthlyRent: 1500000 });
    const l = await admin('leases.activate', { id: draft._id });
    return { p, u, a, b, t, l };
  }
  const pay = (leaseId: string, amount: number, extra: Doc = {}) =>
    admin('payments.create', { leaseId, amount, method: 'cash', date: '2026-06-15', clientKey: crypto.randomUUID(), ...extra });

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T06:00:00Z'), toFake: ['Date'] });
    db = fakeDb();
    await ensureIndexes(db);
    orgId = ((await dispatch({ op: 'orgs.create', data: { name: 'Org', managementFeeBps: 1000 } }, context('admin'))) as Doc)._id;
    admin = as('admin');
  });

  it('keeps organizations apart', async () => {
    const { p } = await rented();
    const other = ((await dispatch({ op: 'orgs.create', data: { name: 'Other' } }, context('eve'))) as Doc)._id;
    await expect(as('eve')('properties.list')).rejects.toMatchObject({ status: 403 });
    expect((await as('eve', other)('properties.list')).items).toHaveLength(0);
    await expect(as('eve', other)('properties.update', { id: p._id, name: 'Mine' })).rejects.toMatchObject({ status: 404 });
    await expect(as('eve', other)('units.create', { propertyId: p._id, code: 'X' })).rejects.toMatchObject({ status: 404 });
  });

  it('limits managers, owners and tenants to their own records', async () => {
    const { p, a, t, l } = await rented();
    const p2 = await admin('properties.create', { code: 'P2', name: 'Second', address: 'Dhaka' });
    await admin('invoices.generate', { period: '2026-06' });
    await admin('members.save', { email: 'mgr@x.com', role: 'manager', propertyIds: [p2._id] });
    await admin('members.save', { email: 'own@x.com', role: 'owner', ownerId: a._id });
    await admin('members.save', { email: 'ten@x.com', role: 'tenant', tenantId: t._id });
    for (const user of ['mgr', 'own', 'ten']) await dispatch({ op: 'orgs.mine' }, context(user));
    expect((await as('mgr')('properties.list')).items.map((x: Doc) => x._id)).toEqual([p2._id]);
    expect((await as('mgr')('invoices.list')).items).toHaveLength(0);
    await expect(as('mgr')('payments.create', { leaseId: l._id })).rejects.toMatchObject({ status: 404 });
    await expect(as('mgr')('settlements.list')).rejects.toMatchObject({ status: 403 });
    expect((await as('own')('properties.list')).items.map((x: Doc) => x._id)).toEqual([p._id]);
    expect((await as('own')('invoices.list')).items).toHaveLength(1);
    await expect(as('own')('tenants.list')).rejects.toMatchObject({ status: 403 });
    expect((await as('ten')('invoices.list')).items).toHaveLength(1);
    await expect(as('ten')('payments.verify', { id: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(as('ten')('properties.list')).rejects.toMatchObject({ status: 403 });
  });

  it('rejects query operators in input', async () => {
    await expect(admin('invoices.list', { status: { $ne: 'x' } })).rejects.toMatchObject({ status: 400 });
    await expect(admin('leases.activate', { id: { $ne: null } })).rejects.toMatchObject({ status: 400 });
  });

  it('refuses overlapping leases', async () => {
    const { u, t } = await rented();
    const second = await admin('leases.save', { unitId: u._id, tenantIds: [t._id], startDate: '2026-12-31', endDate: '2027-12-30', monthlyRent: 100 });
    await expect(admin('leases.activate', { id: second._id })).rejects.toMatchObject({ code: 'LEASE_OVERLAP' });
  });

  it('never invoices a month twice, but allows it again after a void', async () => {
    await rented();
    expect(await admin('invoices.generate', { period: '2026-06' })).toMatchObject({ created: 1 });
    expect(await admin('invoices.generate', { period: '2026-06' })).toMatchObject({ created: 0, skipped: 1 });
    const [invoice] = (await admin('invoices.list')).items;
    await admin('invoices.void', { id: invoice._id, reason: 'wrong' });
    expect(await admin('invoices.generate', { period: '2026-06' })).toMatchObject({ created: 1 });
  });

  it('pays the oldest invoice first, keeps credit, and reverses cleanly', async () => {
    const { l } = await rented();
    await admin('invoices.generate', { period: '2026-05' });
    await admin('invoices.generate', { period: '2026-06' });
    const first = await pay(l._id, 2000000);
    expect(first.allocations.map((x: Doc) => x.amount)).toEqual([1500000, 500000]);
    const second = await pay(l._id, 1200000);
    expect(second.unallocated).toBe(200000);
    await admin('payments.refund', { id: second._id, amount: 50000, reason: 'asked' });
    await admin('invoices.generate', { period: '2026-07' });
    expect((await admin('payments.applyCredit', { id: second._id })).unallocated).toBe(0);
    await admin('payments.reverse', { id: first._id, reason: 'bounced' });
    const june = (await admin('invoices.list')).items.find((i: Doc) => i.billingKey === '2026-06');
    expect(june).toMatchObject({ paid: 1000000, status: 'partial' });
    await expect(admin('payments.reverse', { id: first._id, reason: 'again' })).rejects.toMatchObject({ status: 400 });
  });

  it('records a repeated submit once and holds unverified transfers', async () => {
    const { l } = await rented();
    await admin('invoices.generate', { period: '2026-06' });
    const key = { method: 'bkash', reference: 'TX1', clientKey: 'k1' };
    const one = await pay(l._id, 1500000, key);
    expect((await pay(l._id, 1500000, key))._id).toBe(one._id);
    expect((await admin('invoices.list')).items[0].paid).toBe(0);
    await admin('payments.verify', { id: one._id });
    expect((await admin('invoices.list')).items[0].status).toBe('paid');
  });

  it('settles collected income once, with fee and expenses', async () => {
    const { p, a, l } = await rented();
    await admin('invoices.generate', { period: '2026-06' });
    await expect(admin('settlements.create', { ownerId: a._id, periodEnd: '2026-06-15' })).rejects.toMatchObject({ status: 400 });
    const payment = await pay(l._id, 1000000);
    await admin('expenses.create', { propertyId: p._id, category: 'Repair', amount: 100000, date: '2026-06-10' });
    const s = await admin('settlements.create', { ownerId: a._id, periodEnd: '2026-06-15' });
    expect(s).toMatchObject({ income: 600000, expenses: 60000, fee: 60000, net: 480000 });
    expect(await admin('settlements.preview', { ownerId: a._id, periodEnd: '2026-06-15' })).toMatchObject({ income: 0, net: 0 });
    // A later reversal reaches the owner through the next settlement.
    await admin('payments.reverse', { id: payment._id, reason: 'bounced' });
    expect(await admin('settlements.preview', { ownerId: a._id, periodEnd: '2026-06-15' })).toMatchObject({ income: -600000 });
    await admin('settlements.move', { id: s._id, status: 'cancelled' });
    expect(await admin('settlements.preview', { ownerId: a._id, periodEnd: '2026-06-15' })).toMatchObject({ income: 0, expenses: 60000 });
  });

  it('keeps ownership history and the last admin', async () => {
    const { p, b } = await rented();
    const change = (effectiveFrom: string) => admin('ownerships.set', { scope: 'property', targetId: p._id, effectiveFrom, shares: [{ ownerId: b._id, bps: 10000 }] });
    await expect(change('2025-12-01')).rejects.toMatchObject({ status: 400 });
    await change('2026-07-01');
    const history = (await admin('ownerships.list')).items;
    expect(history.map((h: Doc) => h.effectiveTo)).toEqual([null, '2026-06-30']);
    const [me] = (await admin('members.list')).items;
    await expect(admin('members.save', { id: me._id, role: 'viewer' })).rejects.toMatchObject({ status: 400 });
  });

  it('daily job expires leases, frees the unit and waits for the billing day', async () => {
    const { l } = await rented();
    const org = await db.collection('rent_orgs').findOne({ _id: orgId });
    const job = (today: string): any => ({ ctx: context('system'), db, org, member: { role: 'admin' }, data: {}, today });
    await admin('leases.changeRent', { id: l._id, from: '2026-08', monthlyRent: 1600000 });
    expect(await generateMonth(job('2026-06-15'), '2026-07', true)).toMatchObject({ created: 0 });
    expect(await generateMonth(job('2026-07-01'), '2026-07', true)).toMatchObject({ created: 1 });
    await rollLeases(job('2027-01-01'));
    expect((await admin('leases.list')).items[0].status).toBe('expired');
    expect((await admin('units.list')).items[0].status).toBe('available');
  });

  it('answers the dashboard and property report', async () => {
    const { l } = await rented();
    await admin('invoices.generate', { period: '2026-06' });
    await pay(l._id, 500000);
    expect(await admin('reports.dashboard')).toMatchObject({ billed: 1500000, collected: 500000, outstanding: { total: 1000000 }, units: { occupied: 1 } });
    expect((await admin('reports.properties', { from: '2026-06-01', to: '2026-06-30' }))[0]).toMatchObject({ billed: 1500000, collected: 500000, net: 500000 });
  });
});
