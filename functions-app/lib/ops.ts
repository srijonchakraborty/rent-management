/** The operation table: who may do what, and how requests reach it. */
import { addDays, isPeriod, overlaps, shareError } from '@lib/domain';
import type { Charge, Share } from '@lib/domain';
import * as billing from '@lib/billing';
import {
  audit, col, date, denied, fail, idList, insert, integer, list, load, lock, money, newId, nextNumber, object, oneOf, orgToday,
  RentError, required, ROLES, save, scope, STAFF, text
} from '@lib/core';
import type { Call, Doc, Role } from '@lib/core';

type Op = { roles: Role[]; write?: boolean; run: (c: Call) => Promise<unknown> };

const ALL = ROLES;
const ADMIN: Role[] = ['admin'];
const MANAGE: Role[] = ['admin', 'manager'];
const FINANCE: Role[] = ['admin', 'accountant'];
const OFFICE: Role[] = ['admin', 'manager', 'accountant'];

const read = (roles: Role[], run: Op['run']): Op => ({ roles, run });
const write = (roles: Role[], run: Op['run']): Op => ({ roles, write: true, run });

// ---- Simple records ----
const UNIT_STATUS = ['available', 'reserved', 'maintenance', 'inactive'] as const;
const active = (d: Doc): boolean => d.active !== false;

const property = (d: Doc): Doc => ({
  code: required(d, 'code', 30), name: required(d, 'name'), type: oneOf(d, 'type', ['residential', 'commercial', 'mixed'] as const, 'residential'),
  address: required(d, 'address', 500), city: text(d, 'city', 80), district: text(d, 'district', 80), postalCode: text(d, 'postalCode', 20),
  description: text(d, 'description', 1000), active: active(d)
});
const unit = (d: Doc): Doc => ({
  code: required(d, 'code', 30), type: oneOf(d, 'type', ['flat', 'house', 'shop', 'office', 'other'] as const, 'flat'),
  bedrooms: integer(d, 'bedrooms', 0, 50, 0), bathrooms: integer(d, 'bathrooms', 0, 50, 0), area: integer(d, 'area', 0, 1_000_000, 0),
  defaultRent: money(d, 'defaultRent'), description: text(d, 'description', 1000)
});
const person = (d: Doc): Doc => ({
  name: required(d, 'name'), phone: text(d, 'phone', 30), email: text(d, 'email', 200).toLowerCase(), address: text(d, 'address', 500), active: active(d)
});
const tenant = (d: Doc): Doc => ({ ...person(d), emergencyName: text(d, 'emergencyName'), emergencyPhone: text(d, 'emergencyPhone', 30) });

const create = (name: string, fields: (d: Doc) => Doc): Op['run'] => (c) => insert(c, name, fields(c.data));
const update = (name: string, fields: (d: Doc) => Doc): Op['run'] => async (c) => {
  const current = await load(c, name, c.data.id);
  return save(c, name, current, fields({ ...current, ...c.data }));
};

async function unitPlace(c: Call, propertyId: string): Promise<string | null> {
  if (!c.data.floorId) return null;
  const floor = await load(c, 'floors', c.data.floorId);
  if (floor.propertyId !== propertyId) fail('The floor belongs to another property.');
  return floor._id;
}

// ---- Lists ----
const FILTERS: Record<string, string[]> = {
  properties: [], floors: ['propertyId'], units: ['propertyId', 'status'], owners: [], tenants: [], ownerships: ['propertyId', 'targetId'],
  leases: ['propertyId', 'unitId', 'status'], invoices: ['leaseId', 'propertyId', 'status'], payments: ['leaseId', 'propertyId', 'status'],
  expenses: ['propertyId', 'status'], settlements: ['ownerId', 'status'], audit: ['entity', 'entityId']
};
const SEARCH: Record<string, string[]> = {
  properties: ['name', 'code', 'address'], units: ['code'], owners: ['name', 'phone', 'email'], tenants: ['name', 'phone', 'email'],
  leases: ['number', 'unitLabel', 'tenantNames'], invoices: ['number', 'unitLabel', 'tenantNames'], payments: ['number', 'reference', 'unitLabel', 'tenantNames'],
  expenses: ['category', 'description', 'propertyName'], settlements: ['number', 'ownerName'], audit: ['email', 'action']
};
const SORT: Record<string, Record<string, 1 | -1>> = {
  properties: { name: 1 }, floors: { level: 1 }, units: { code: 1 }, owners: { name: 1 }, tenants: { name: 1 }, ownerships: { effectiveFrom: -1 },
  invoices: { issueDate: -1, number: -1 }, payments: { date: -1, number: -1 }, expenses: { date: -1 }, audit: { at: -1 }
};

const listOf = (name: string): Op['run'] => async (c) => {
  const conditions: Doc[] = [{ orgId: c.org._id }, await scope(c, name)];
  for (const key of FILTERS[name] ?? []) if (c.data[key]) conditions.push({ [key]: required(c.data, key, 64) });
  const q = text(c.data, 'q', 100);
  if (q && SEARCH[name]) {
    const pattern = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    conditions.push({ $or: SEARCH[name].map((key) => ({ [key]: { $regex: pattern, $options: 'i' } })) });
  }
  if (name === 'invoices' && c.data.overdue === true) conditions.push({ status: { $in: ['issued', 'partial'] }, dueDate: { $lt: c.today } });
  const page = integer(c.data, 'page', 1, 100_000, 1);
  const pageSize = integer(c.data, 'pageSize', 1, 500, 25);
  const filter = { $and: conditions };
  const items = await col(c.db, name).find(filter, { sort: { ...(SORT[name] ?? { createdAt: -1 }), _id: 1 }, skip: (page - 1) * pageSize, limit: pageSize });
  return { items, totalCount: await col(c.db, name).countDocuments(filter) };
};

// ---- Ownership ----
async function setOwnership(c: Call): Promise<Doc> {
  const kind = oneOf(c.data, 'scope', ['property', 'unit'] as const);
  const target = await load(c, kind === 'unit' ? 'units' : 'properties', c.data.targetId);
  const shares: Share[] = list(c.data, 'shares', 50).map((raw) => {
    const share = object(raw);
    return { ownerId: required(share, 'ownerId', 64), bps: integer(share, 'bps', 1, 10000) };
  });
  const problem = shareError(shares);
  if (problem) fail(problem);
  const owners = await col(c.db, 'owners').find({ orgId: c.org._id, _id: { $in: shares.map((s) => s.ownerId) } });
  if (owners.length !== shares.length) fail('An owner was not found.');
  const effectiveFrom = date(c.data, 'effectiveFrom');
  await lock(c, kind === 'unit' ? 'units' : 'properties', target._id);
  const current = await col(c.db, 'ownerships').findOne({ orgId: c.org._id, scope: kind, targetId: target._id, effectiveTo: null });
  if (current) {
    if (effectiveFrom <= current.effectiveFrom) fail(`The new ownership must start after ${current.effectiveFrom}.`);
    // Settled income keeps the owners it was settled with.
    const settled = await col(c.db, 'ledger').findOne({
      orgId: c.org._id, date: { $gte: effectiveFrom }, 'settledFor.0': { $exists: true },
      ...(kind === 'unit' ? { unitId: target._id } : { propertyId: target._id })
    });
    if (settled) fail('Income after this date is already settled with the current owners. Choose a later date.');
    await save(c, 'ownerships', current, { effectiveTo: addDays(effectiveFrom, -1) }, 'end');
  }
  return insert(c, 'ownerships', {
    scope: kind, targetId: target._id, targetLabel: target.name ?? target.code, propertyId: kind === 'unit' ? target.propertyId : target._id,
    effectiveFrom, effectiveTo: null, shares: shares.map((s) => ({ ...s, ownerName: owners.find((o) => o._id === s.ownerId)?.name ?? '' }))
  });
}

// ---- Leases ----
async function leaseFields(c: Call): Promise<Doc> {
  const place = await load(c, 'units', c.data.unitId);
  const building = await load(c, 'properties', place.propertyId);
  const tenantIds = idList(c.data, 'tenantIds', 20);
  if (!tenantIds.length) fail('Choose at least one tenant.');
  const tenants = await col(c.db, 'tenants').find({ orgId: c.org._id, _id: { $in: tenantIds } });
  if (tenants.length !== tenantIds.length) fail('A tenant was not found.');
  const startDate = date(c.data, 'startDate');
  const endDate = date(c.data, 'endDate');
  if (endDate <= startDate) fail('The end date must be after the start date.');
  const charges: Charge[] = list(c.data, 'charges', 20).map((raw) => {
    const charge = object(raw);
    return { type: oneOf(charge, 'type', billing.CHARGE_TYPES), description: required(charge, 'description'), amount: money(charge, 'amount', 1) };
  });
  return {
    unitId: place._id, propertyId: place.propertyId, unitLabel: `${building.name} · ${place.code}`, tenantIds,
    tenantNames: tenants.map((t) => t.name).join(', '), startDate, endDate, monthlyRent: money(c.data, 'monthlyRent', 1),
    billingDay: integer(c.data, 'billingDay', 1, 31, 1), dueDay: integer(c.data, 'dueDay', 1, 31, 10), depositDue: money(c.data, 'depositDue'),
    noticeDays: integer(c.data, 'noticeDays', 0, 365, 30), terms: text(c.data, 'terms', 5000), charges
  };
}

async function draftLease(c: Call): Promise<Doc> {
  const fields = await leaseFields(c);
  if (!c.data.id) return insert(c, 'leases', { number: await nextNumber(c, 'LSE'), ...fields, status: 'draft', adjustments: [], deposits: [], depositHeld: 0 });
  const current = await load(c, 'leases', c.data.id);
  if (current.status !== 'draft') fail('Only draft leases can be edited. Use a rent change, renewal or termination instead.');
  return save(c, 'leases', current, fields);
}

async function activateLease(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.id);
  if (lease.status !== 'draft') fail('Only draft leases can be activated.');
  const place = await load(c, 'units', lease.unitId);
  if (['maintenance', 'inactive'].includes(place.status)) fail('The unit is not available for rent.');
  await lock(c, 'units', place._id);
  const others = await col(c.db, 'leases').find({ orgId: c.org._id, unitId: lease.unitId, status: { $in: ['active', 'renewed', 'terminated', 'expired'] } }, { limit: 1000 });
  const clash = others.find((o) => overlaps(o.startDate, o.endDate, lease.startDate, lease.endDate));
  if (clash) fail(`The unit is already leased in this period (${clash.number}).`, 'LEASE_OVERLAP', 409);
  if (lease.startDate <= c.today && lease.endDate >= c.today) await col(c.db, 'units').updateOne({ _id: place._id, orgId: c.org._id }, { $set: { status: 'occupied' } });
  else if (place.status === 'available') await col(c.db, 'units').updateOne({ _id: place._id, orgId: c.org._id }, { $set: { status: 'reserved' } });
  return save(c, 'leases', lease, { status: 'active', activatedOn: c.today }, 'activate');
}

async function terminateLease(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.id);
  if (lease.status !== 'active') fail('Only active leases can be terminated.');
  const endDate = date(c.data, 'endDate');
  if (endDate < lease.startDate || endDate > lease.endDate) fail('The termination date must be inside the lease period.');
  const billed = await col(c.db, 'invoices').findOne({ orgId: c.org._id, leaseId: lease._id, kind: 'monthly', status: { $ne: 'void' }, periodEnd: { $gt: endDate } });
  if (billed) fail(`Invoice ${billed.number} covers days after this date. Void or credit it first, or choose a later date.`);
  const reason = required(c.data, 'reason');
  if (endDate <= c.today) await freeUnit(c, lease);
  // With a future date the lease stays active until then; the daily job closes it.
  return save(c, 'leases', lease, { endDate, terminationReason: reason, status: endDate <= c.today ? 'terminated' : 'active' }, 'terminate');
}

async function freeUnit(c: Call, lease: Doc): Promise<void> {
  const next = await col(c.db, 'leases').findOne({ orgId: c.org._id, unitId: lease.unitId, status: 'active', _id: { $ne: lease._id } });
  const status = !next ? 'available' : next.startDate <= c.today ? 'occupied' : 'reserved';
  await col(c.db, 'units').updateOne({ _id: lease.unitId, orgId: c.org._id, status: { $in: ['occupied', 'reserved'] } }, { $set: { status } });
}

/** A renewal is a new draft that starts the day after the old lease ends. The old lease stays as history. */
async function renewLease(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.id);
  if (!['active', 'expired'].includes(lease.status)) fail('Only active or expired leases can be renewed.');
  const startDate = addDays(lease.endDate, 1);
  const endDate = date(c.data, 'endDate');
  if (endDate <= startDate) fail('The new end date must be after the current lease ends.');
  const { unitId, propertyId, unitLabel, tenantIds, tenantNames, billingDay, dueDay, depositDue, noticeDays, terms, charges } = lease;
  return insert(c, 'leases', {
    number: await nextNumber(c, 'LSE'), unitId, propertyId, unitLabel, tenantIds, tenantNames, billingDay, dueDay, depositDue, noticeDays, terms, charges,
    startDate, endDate, monthlyRent: money(c.data, 'monthlyRent', 1), status: 'draft', adjustments: [], deposits: [], depositHeld: 0, renewedFrom: lease._id
  });
}

async function changeRent(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.id);
  if (lease.status !== 'active') fail('Only active leases can have a rent change.');
  const from = c.data.from;
  if (!isPeriod(from)) fail('from must be YYYY-MM.');
  if (await col(c.db, 'invoices').findOne({ orgId: c.org._id, leaseId: lease._id, billingKey: { $gte: from, $lt: 'a' } })) fail('That month or a later one is already invoiced.');
  const adjustments = [...(lease.adjustments as Doc[]).filter((a) => a.from !== from), { from, monthlyRent: money(c.data, 'monthlyRent', 1) }];
  return save(c, 'leases', lease, { adjustments }, 'change-rent');
}

async function deposit(c: Call): Promise<Doc> {
  const lease = await load(c, 'leases', c.data.id);
  if (lease.status === 'draft') fail('Activate the lease first.');
  const type = oneOf(c.data, 'type', ['received', 'refunded', 'deducted'] as const);
  const amount = money(c.data, 'amount', 1);
  const depositHeld = lease.depositHeld + (type === 'received' ? amount : -amount);
  if (depositHeld < 0) fail('That is more than the deposit held.');
  const entry = { type, amount, date: date(c.data, 'date'), note: text(c.data, 'note', 500), by: c.member.email };
  return save(c, 'leases', lease, { depositHeld, deposits: [...lease.deposits, entry] }, `deposit-${type}`);
}

/** Closes leases whose end date has passed and marks units whose lease starts today. Run daily per organization. */
export async function rollLeases(c: Call): Promise<void> {
  const ended = await col(c.ctx.db, 'leases').find({ orgId: c.org._id, status: 'active', endDate: { $lt: c.today } }, { limit: 1000 });
  for (const lease of ended) {
    await c.ctx.db.transaction(async (tx) => {
      const inner = { ...c, db: tx };
      await save(inner, 'leases', lease, { status: lease.terminationReason ? 'terminated' : 'expired' }, 'end');
      await freeUnit(inner, lease);
    });
  }
  const started = await col(c.ctx.db, 'leases').find({ orgId: c.org._id, status: 'active', startDate: { $lte: c.today } }, { limit: 1000, projection: { unitId: 1 } });
  await col(c.ctx.db, 'units').updateMany({ orgId: c.org._id, _id: { $in: started.map((l) => l.unitId) }, status: { $in: ['available', 'reserved'] } }, { $set: { status: 'occupied' } });
}

// ---- Organization and members ----
const orgFields = (d: Doc): Doc => {
  const timezone = text(d, 'timezone', 60) || 'Asia/Dhaka';
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { fail('Unknown timezone.'); }
  return {
    name: required(d, 'name'), address: text(d, 'address', 500), phone: text(d, 'phone', 30), currency: 'BDT', timezone,
    incomeBasis: oneOf(d, 'incomeBasis', ['collected', 'billed'] as const, 'collected'),
    managementFeeBps: integer(d, 'managementFeeBps', 0, 10000, 0), prorate: d.prorate !== false
  };
};

async function updateOrg(c: Call): Promise<Doc> {
  const fields = orgFields({ ...c.org, ...c.data });
  if (fields.incomeBasis !== c.org.incomeBasis && await col(c.db, 'settlements').findOne({ orgId: c.org._id, status: { $ne: 'cancelled' } })) {
    fail('The income basis cannot change after the first settlement, because income could be settled twice.');
  }
  const result = await col(c.db, 'orgs').updateOne({ _id: c.org._id, rev: c.org.rev }, { $set: fields, $inc: { rev: 1 } });
  if (!result.matchedCount) fail('Someone else changed the settings. Reload and try again.', 'CONFLICT', 409);
  await audit(c, 'update', 'orgs', c.org._id, fields);
  return { ...c.org, ...fields };
}

async function saveMember(c: Call): Promise<Doc> {
  const role = oneOf(c.data, 'role', ROLES);
  const propertyIds = role === 'manager' ? idList(c.data, 'propertyIds') : [];
  if (propertyIds.length && (await col(c.db, 'properties').countDocuments({ orgId: c.org._id, _id: { $in: propertyIds } })) !== propertyIds.length) fail('A property was not found.');
  const ownerId = role === 'owner' ? (await load(c, 'owners', c.data.ownerId))._id : null;
  const tenantId = role === 'tenant' ? (await load(c, 'tenants', c.data.tenantId))._id : null;
  const fields: Doc = { role, propertyIds, ownerId, tenantId, active: active(c.data) };
  if (!c.data.id) {
    const email = required(c.data, 'email').toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('Enter a valid email address.');
    if (await col(c.db, 'members').findOne({ orgId: c.org._id, email })) fail('This person is already a member.');
    return insert(c, 'members', { email, userId: null, ...fields });
  }
  const current = await load(c, 'members', c.data.id);
  if (current.role === 'admin' && current.active && (role !== 'admin' || !fields.active)) {
    await col(c.db, 'orgs').updateOne({ _id: c.org._id }, { $inc: { lockRev: 1 } });
    const admins = await col(c.db, 'members').countDocuments({ orgId: c.org._id, role: 'admin', active: true, userId: { $ne: null } });
    if (admins <= 1) fail('The organization needs at least one active admin.');
  }
  return save(c, 'members', current, fields);
}

const OPS: Record<string, Op> = {
  'orgs.update': write(ADMIN, updateOrg),
  'members.list': read(ADMIN, async (c) => ({ items: await col(c.db, 'members').find({ orgId: c.org._id }, { sort: { email: 1 }, limit: 1000 }) })),
  'members.save': write(ADMIN, saveMember),
  'audit.list': read(ADMIN, listOf('audit')),

  'properties.list': read([...STAFF, 'owner'], listOf('properties')),
  'properties.create': write(ADMIN, create('properties', property)),
  'properties.update': write(MANAGE, update('properties', property)),
  'floors.list': read(STAFF, listOf('floors')),
  'floors.create': write(MANAGE, async (c) => insert(c, 'floors', {
    propertyId: (await load(c, 'properties', c.data.propertyId))._id, name: required(c.data, 'name', 60), level: integer(c.data, 'level', -10, 200, 0)
  })),
  'units.list': read([...STAFF, 'owner'], listOf('units')),
  'units.create': write(MANAGE, async (c) => {
    const building = await load(c, 'properties', c.data.propertyId);
    return insert(c, 'units', { propertyId: building._id, propertyName: building.name, floorId: await unitPlace(c, building._id), ...unit(c.data), status: 'available' });
  }),
  'units.update': write(MANAGE, async (c) => {
    const current = await load(c, 'units', c.data.id);
    const changes = { ...unit({ ...current, ...c.data }), floorId: 'floorId' in c.data ? await unitPlace(c, current.propertyId) : current.floorId } as Doc;
    if (c.data.status && c.data.status !== current.status) {
      if (current.status === 'occupied') fail('The unit is occupied. End its lease first.');
      changes.status = oneOf(c.data, 'status', UNIT_STATUS);
    }
    return save(c, 'units', current, changes);
  }),
  'owners.list': read([...STAFF, 'owner'], listOf('owners')),
  'owners.create': write(FINANCE, create('owners', person)),
  'owners.update': write(FINANCE, update('owners', person)),
  'ownerships.list': read([...STAFF, 'owner'], listOf('ownerships')),
  'ownerships.set': write(ADMIN, setOwnership),
  'tenants.list': read(STAFF, listOf('tenants')),
  'tenants.create': write(MANAGE, create('tenants', tenant)),
  'tenants.update': write(MANAGE, update('tenants', tenant)),

  'leases.list': read(ALL, listOf('leases')),
  'leases.save': write(MANAGE, draftLease),
  'leases.activate': write(MANAGE, activateLease),
  'leases.terminate': write(MANAGE, terminateLease),
  'leases.renew': write(MANAGE, renewLease),
  'leases.changeRent': write(MANAGE, changeRent),
  'leases.deposit': write(OFFICE, deposit),

  'invoices.list': read(ALL, listOf('invoices')),
  'invoices.create': write(OFFICE, billing.createInvoice),
  // Runs its own transaction per lease, so it is not wrapped in one here.
  'invoices.generate': read(OFFICE, (c) => billing.generateMonth(c, String(c.data.period ?? ''), false)),
  'invoices.credit': write(FINANCE, billing.creditInvoice),
  'invoices.void': write(FINANCE, billing.voidInvoice),
  'payments.list': read(ALL, listOf('payments')),
  'payments.create': write(OFFICE, billing.createPayment),
  'payments.verify': write(FINANCE, billing.verifyPayment),
  'payments.applyCredit': write(FINANCE, billing.applyCredit),
  'payments.reverse': write(FINANCE, billing.reversePayment),
  'payments.refund': write(FINANCE, billing.refundPayment),
  'expenses.list': read([...STAFF, 'owner'], listOf('expenses')),
  'expenses.create': write(OFFICE, billing.createExpense),
  'expenses.void': write(FINANCE, billing.voidExpense),
  'settlements.list': read(['admin', 'accountant', 'viewer', 'owner'], listOf('settlements')),
  'settlements.preview': read(FINANCE, billing.previewSettlement),
  'settlements.create': write(FINANCE, billing.createSettlement),
  // Accountants prepare settlements, admins approve and pay them.
  'settlements.move': write(ADMIN, billing.moveSettlement),
  'reports.dashboard': read(ALL, billing.dashboard),
  'reports.properties': read(STAFF, billing.propertyReport)
};

async function identity(ctx: FnContext): Promise<{ userId: string; email: string }> {
  const userId = ctx.user?.userId || ctx.user?.sub || '';
  if (!userId) fail('Sign in first.', 'UNAUTHENTICATED', 401);
  let email = ctx.user?.email ?? '';
  if (!email) email = String(((await ctx.blocks.iam.me()) as { email?: unknown } | undefined)?.email ?? '');
  return { userId, email: email.trim().toLowerCase() };
}

async function myOrgs(ctx: FnContext): Promise<Doc[]> {
  const me = await identity(ctx);
  // An invitation is stored by email and is tied to the account the first time that person signs in.
  if (me.email) await col(ctx.db, 'members').updateMany({ email: me.email, userId: null, active: true }, { $set: { userId: me.userId } });
  const members = await col(ctx.db, 'members').find({ userId: me.userId, active: true }, { limit: 200 });
  const orgs = await col(ctx.db, 'orgs').find({ _id: { $in: members.map((m) => m.orgId) } }, { sort: { name: 1 }, limit: 200 });
  return orgs.map((o) => ({ ...o, role: members.find((m) => m.orgId === o._id)?.role, today: orgToday(o) }));
}

async function createOrg(ctx: FnContext, data: Doc): Promise<Doc> {
  const me = await identity(ctx);
  if (!me.email) fail('Your account has no email address.');
  const org: Doc = { _id: newId(), ...orgFields(data), rev: 1, createdAt: new Date().toISOString(), createdBy: me.userId };
  await ctx.db.transaction(async (tx) => {
    await col(tx, 'orgs').insertOne(org);
    const c: Call = { ctx, db: tx, org, member: me, data, today: orgToday(org) };
    await audit(c, 'create', 'orgs', org._id, { name: org.name });
    await insert(c, 'members', { email: me.email, userId: me.userId, role: 'admin', propertyIds: [], ownerId: null, tenantId: null, active: true });
  });
  return { ...org, role: 'admin', today: orgToday(org) };
}

/** Every request passes here: sign-in, membership of the organization, role, then the member's scope inside the operation. */
export async function dispatch(input: unknown, ctx: FnContext): Promise<unknown> {
  const request = object(input);
  const data = request.data === undefined ? {} : object(request.data);
  const name = required(request, 'op', 60);
  if (name === 'orgs.mine') return myOrgs(ctx);
  if (name === 'orgs.create') return createOrg(ctx, data);
  const op = Object.hasOwn(OPS, name) ? OPS[name] : undefined;
  if (!op) return fail('Unknown operation.', 'UNKNOWN_OP', 404);
  const { userId } = await identity(ctx);
  const orgId = required(request, 'orgId', 64);
  const member = await col(ctx.db, 'members').findOne({ orgId, userId, active: true });
  if (!member || !op.roles.includes(member.role)) return denied();
  const org = await col(ctx.db, 'orgs').findOne({ _id: orgId });
  if (!org) return denied();
  const call: Call = { ctx, db: ctx.db, org, member, data, today: orgToday(org) };
  return op.write ? ctx.db.transaction((tx) => op.run({ ...call, db: tx })) : op.run(call);
}

export { RentError };

/** Unique indexes back the rules that must hold even when two requests arrive together. */
export async function ensureIndexes(db: FnDb): Promise<void> {
  await col(db, 'members').createIndex({ orgId: 1, email: 1 }, { unique: true });
  await col(db, 'members').createIndex({ userId: 1 });
  await col(db, 'properties').createIndex({ orgId: 1, code: 1 }, { unique: true });
  await col(db, 'units').createIndex({ orgId: 1, propertyId: 1, code: 1 }, { unique: true });
  await col(db, 'invoices').createIndex({ orgId: 1, leaseId: 1, billingKey: 1 }, { unique: true });
  await col(db, 'invoices').createIndex({ orgId: 1, number: 1 }, { unique: true });
  await col(db, 'invoices').createIndex({ orgId: 1, status: 1, dueDate: 1 });
  await col(db, 'payments').createIndex({ orgId: 1, clientKey: 1 }, { unique: true });
  await col(db, 'payments').createIndex({ orgId: 1, number: 1 }, { unique: true });
  await col(db, 'payments').createIndex({ orgId: 1, date: -1 });
  await col(db, 'leases').createIndex({ orgId: 1, number: 1 }, { unique: true });
  await col(db, 'leases').createIndex({ orgId: 1, unitId: 1, status: 1 });
  await col(db, 'ownerships').createIndex({ orgId: 1, targetId: 1, effectiveFrom: 1 }, { unique: true });
  await col(db, 'ledger').createIndex({ orgId: 1, propertyId: 1, date: 1 });
  await col(db, 'expenses').createIndex({ orgId: 1, propertyId: 1, date: 1 });
  await col(db, 'settlements').createIndex({ orgId: 1, number: 1 }, { unique: true });
  await col(db, 'audit').createIndex({ orgId: 1, at: -1 });
  // A transaction cannot always create a collection, so the rest get one through a plain index.
  for (const name of ['orgs', 'floors', 'owners', 'tenants', 'counters']) await col(db, name).createIndex({ orgId: 1 });
}
