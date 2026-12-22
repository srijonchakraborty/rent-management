/** Validation, access scope, audit and numbering shared by every operation. */
import { isDate, MAX_AMOUNT, todayIn } from '@lib/domain';

export type Doc = Record<string, any>;
export type Role = 'admin' | 'manager' | 'accountant' | 'viewer' | 'owner' | 'tenant';
export const ROLES: Role[] = ['admin', 'manager', 'accountant', 'viewer', 'owner', 'tenant'];
export const STAFF: Role[] = ['admin', 'manager', 'accountant', 'viewer'];

export type Call = {
  ctx: FnContext;
  /** The transaction for writes, the plain database for reads. */
  db: FnDbScope;
  org: Doc;
  member: Doc;
  data: Doc;
  today: string;
};

/** A business error. The entry function turns it into an HTTP answer. */
export class RentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
export function fail(message: string, code = 'INVALID', status = 400): never {
  throw new RentError(status, code, message);
}
export const denied = (): never => fail('You do not have access to this.', 'FORBIDDEN', 403);

export const col = (db: FnDbScope, name: string): FnCollection<Doc> => db.collection<Doc>(`rent_${name}`);
export const newId = (): string => crypto.randomUUID();

// ---- Input. Every value is reduced to a checked primitive, so a caller can never send a query operator. ----
export function text(data: Doc, key: string, max = 200): string {
  const value = data[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(`${key} must be text.`);
  const trimmed = (value as string).trim();
  if (trimmed.length > max) fail(`${key} is too long (max ${max}).`);
  return trimmed;
}
export function required(data: Doc, key: string, max = 200): string {
  const value = text(data, key, max);
  if (!value) fail(`${key} is required.`);
  return value;
}
export function integer(data: Doc, key: string, min: number, max: number, fallback?: number): number {
  const value = data[key] ?? fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value as number;
}
export const money = (data: Doc, key: string, min = 0): number => integer(data, key, min, MAX_AMOUNT, min === 0 ? 0 : undefined);
export function date(data: Doc, key: string): string {
  if (!isDate(data[key])) fail(`${key} must be a valid date.`);
  return data[key] as string;
}
export function oneOf<T extends string>(data: Doc, key: string, values: readonly T[], fallback?: T): T {
  const value = data[key] ?? fallback;
  if (!values.includes(value as T)) fail(`${key} must be one of: ${values.join(', ')}.`);
  return value as T;
}
export function list(data: Doc, key: string, max = 100): any[] {
  const value = data[key] ?? [];
  if (!Array.isArray(value) || value.length > max) fail(`${key} must be a list of at most ${max}.`);
  return value as any[];
}
export function idList(data: Doc, key: string, max = 500): string[] {
  const values = list(data, key, max);
  if (values.some((v) => typeof v !== 'string' || !v || v.length > 64)) fail(`${key} contains an invalid id.`);
  return [...new Set(values as string[])];
}
export const object = (value: unknown): Doc =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Doc) : fail('Invalid input.');

// ---- Access scope ----
const NOTHING: Doc = { _id: { $in: [] } };
const BY_PROPERTY = ['floors', 'units', 'leases', 'invoices', 'payments', 'expenses'];

/** Which records of a collection this member may see, on top of the organization filter. */
export async function scope(c: Call, name: string): Promise<Doc> {
  const { role } = c.member;
  if (role === 'admin' || role === 'accountant' || role === 'viewer') return {};
  if (role === 'manager') {
    const ids: string[] = c.member.propertyIds ?? [];
    if (name === 'properties') return { _id: { $in: ids } };
    if (BY_PROPERTY.includes(name)) return { propertyId: { $in: ids } };
    if (name === 'ownerships') return { propertyId: { $in: ids } };
    return name === 'owners' || name === 'tenants' ? {} : NOTHING;
  }
  if (role === 'tenant') {
    if (!c.member.tenantId) return NOTHING;
    return ['leases', 'invoices', 'payments'].includes(name) ? { tenantIds: c.member.tenantId } : NOTHING;
  }
  if (role === 'owner' && c.member.ownerId) {
    const ownerId: string = c.member.ownerId;
    if (name === 'owners') return { _id: ownerId };
    if (name === 'settlements') return { ownerId, status: { $in: ['approved', 'paid'] } };
    if (name === 'ownerships') return { 'shares.ownerId': ownerId };
    const mine = await col(c.db, 'ownerships').find({ orgId: c.org._id, 'shares.ownerId': ownerId, effectiveTo: null }, { limit: 1000 });
    const buildings = mine.filter((s) => s.scope === 'property').map((s) => s.targetId as string);
    const units = mine.filter((s) => s.scope === 'unit').map((s) => s.targetId as string);
    if (name === 'properties') return { _id: { $in: [...new Set(mine.map((s) => s.propertyId as string))] } };
    // A unit with its own ownership no longer belongs to the building owner.
    const separate = (await col(c.db, 'ownerships').find(
      { orgId: c.org._id, scope: 'unit', propertyId: { $in: buildings }, effectiveTo: null }, { limit: 1000 }
    )).map((s) => s.targetId as string);
    const unitKey = name === 'units' ? '_id' : 'unitId';
    if (['units', 'leases', 'invoices', 'payments', 'expenses'].includes(name)) {
      const visible: Doc = { $or: [{ [unitKey]: { $in: units } }, { propertyId: { $in: buildings }, [unitKey]: { $nin: separate } }] };
      return name === 'expenses' ? { $and: [visible, { ownerId: { $in: [null, ownerId] } }] } : visible;
    }
  }
  return NOTHING;
}

/** Reads one record inside the organization and the member's scope. Unknown and forbidden look the same. */
export async function load(c: Call, name: string, id: unknown): Promise<Doc> {
  if (typeof id !== 'string' || !id) fail(`${name}: id is required.`);
  const found = await col(c.db, name).findOne({ $and: [{ _id: id, orgId: c.org._id }, await scope(c, name)] });
  return found ?? fail(`Record not found in ${name}.`, 'NOT_FOUND', 404);
}

// ---- Writes ----
export async function audit(c: Call, action: string, entity: string, entityId: string, details: Doc = {}): Promise<void> {
  await col(c.db, 'audit').insertOne({
    _id: newId(), orgId: c.org._id, at: new Date().toISOString(), userId: c.member.userId ?? 'system',
    email: c.member.email ?? 'system', action, entity, entityId, details
  });
}

export async function insert(c: Call, name: string, fields: Doc): Promise<Doc> {
  const now = new Date().toISOString();
  const doc: Doc = {
    _id: newId(), orgId: c.org._id, ...fields, rev: 1,
    createdAt: now, createdBy: c.member.userId ?? 'system', updatedAt: now, updatedBy: c.member.userId ?? 'system'
  };
  await col(c.db, name).insertOne(doc);
  await audit(c, 'create', name, doc._id, fields);
  return doc;
}

/** Updates a record only if nobody changed it since it was read. */
export async function save(c: Call, name: string, current: Doc, changes: Doc, action = 'update'): Promise<Doc> {
  const set = { ...changes, updatedAt: new Date().toISOString(), updatedBy: c.member.userId ?? 'system' };
  const result = await col(c.db, name).updateOne(
    { _id: current._id, orgId: c.org._id, rev: current.rev }, { $set: set, $inc: { rev: 1 } }
  );
  if (!result.matchedCount) fail('Someone else changed this record. Reload and try again.', 'CONFLICT', 409);
  await audit(c, action, name, current._id, changes);
  return { ...current, ...set, rev: current.rev + 1 };
}

/** Makes concurrent transactions about the same record conflict instead of both succeeding. */
export async function lock(c: Call, name: string, id: string): Promise<void> {
  await col(c.db, name).updateOne({ _id: id, orgId: c.org._id }, { $inc: { lockRev: 1 } });
}

/** The next number of a series, for example INV-2026-00001. Unique per organization and year. */
export async function nextNumber(c: Call, prefix: string): Promise<string> {
  const year = c.today.slice(0, 4);
  const _id = `${c.org._id}:${prefix}:${year}`;
  await col(c.db, 'counters').updateOne({ _id }, { $inc: { value: 1 } }, { upsert: true });
  const counter = await col(c.db, 'counters').findOne({ _id });
  return `${prefix}-${year}-${String(counter?.value ?? 1).padStart(5, '0')}`;
}

export const orgToday = (org: Doc): string => todayIn(org.timezone);
