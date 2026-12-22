/** A small in-memory stand-in for ctx.db: only the operators the app uses, unique indexes and rollback. */
type Doc = Record<string, any>;

const get = (doc: Doc, path: string): any =>
  path.split('.').reduce<any>((v, k) => (Array.isArray(v) && !/^\d+$/.test(k) ? v.map((x) => x?.[k]) : v?.[k]), doc);
const same = (a: any, b: any): boolean => (a ?? null) === (b ?? null);
const eq = (v: any, x: any): boolean => (Array.isArray(v) ? v.some((i) => same(i, x)) : same(v, x));

function test(value: any, cond: any): boolean {
  if (cond === null || typeof cond !== 'object') return eq(value, cond);
  return Object.entries(cond).every(([op, x]: [string, any]) => {
    switch (op) {
      case '$in': return x.some((i: any) => eq(value, i));
      case '$nin': return !x.some((i: any) => eq(value, i));
      case '$ne': return !eq(value, x);
      case '$gte': return value != null && value >= x;
      case '$lte': return value != null && value <= x;
      case '$gt': return value != null && value > x;
      case '$lt': return value != null && value < x;
      case '$exists': return (value !== undefined) === x;
      case '$regex': return new RegExp(x, 'i').test(String(value ?? ''));
      case '$options': return true;
      default: throw new Error(`fakeDb: ${op}`);
    }
  });
}
function match(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([k, v]) => {
    if (k === '$and') return v.every((f: Doc) => match(doc, f));
    if (k === '$or') return v.some((f: Doc) => match(doc, f));
    return test(get(doc, k), v);
  });
}
function value(doc: Doc, e: any): any {
  if (typeof e === 'string' && e.startsWith('$')) return get(doc, e.slice(1));
  if (e?.$subtract) return value(doc, e.$subtract[0]) - value(doc, e.$subtract[1]);
  if (e?.$add) return e.$add.reduce((s: number, x: any) => s + value(doc, x), 0);
  return e;
}

export function fakeDb() {
  let data: Record<string, Doc[]> = {};
  const unique: Record<string, string[][]> = {};
  const check = (name: string, doc: Doc) => {
    for (const keys of [['_id'], ...(unique[name] ?? [])]) {
      if ((data[name] ?? []).some((d) => d !== doc && keys.every((k) => same(get(d, k), get(doc, k))))) {
        throw Object.assign(new Error(`duplicate ${name} ${keys}`), { code: 'FN_DB_DUPLICATE_KEY' });
      }
    }
  };
  const apply = (name: string, doc: Doc, u: Doc) => {
    Object.assign(doc, structuredClone(u.$set ?? {}));
    for (const [k, v] of Object.entries(u.$inc ?? {})) doc[k] = (doc[k] ?? 0) + (v as number);
    for (const [k, v] of Object.entries(u.$addToSet ?? {})) if (!doc[k].includes(v)) doc[k].push(v);
    for (const [k, v] of Object.entries(u.$pull ?? {})) doc[k] = doc[k].filter((x: any) => x !== v);
    check(name, doc);
  };
  const collection = (name: string): any => {
    const rows = () => (data[name] ??= []);
    const find = (filter: Doc = {}, o: Doc = {}) => {
      let out = rows().filter((d) => match(d, filter));
      if (o.sort) out = [...out].sort((a, b) => {
        for (const [k, dir] of Object.entries(o.sort) as [string, number][]) {
          if (get(a, k) < get(b, k)) return -dir;
          if (get(a, k) > get(b, k)) return dir;
        }
        return 0;
      });
      return structuredClone(out.slice(o.skip ?? 0, (o.skip ?? 0) + (o.limit ?? 100)));
    };
    const update = (filter: Doc, u: Doc, many: boolean, upsert?: boolean) => {
      const hits = rows().filter((d) => match(d, filter)).slice(0, many ? undefined : 1);
      if (!hits.length && upsert) { const doc = { ...filter }; rows().push(doc); apply(name, doc, u); }
      hits.forEach((d) => apply(name, d, u));
      return { matchedCount: hits.length, modifiedCount: hits.length, upsertedId: null };
    };
    return {
      find: async (f: Doc, o: Doc) => find(f, o),
      findOne: async (f: Doc) => find(f, { limit: 1 })[0] ?? null,
      insertOne: async (d: Doc) => { const doc = structuredClone(d); check(name, doc); rows().push(doc); return { insertedId: d._id }; },
      updateOne: async (f: Doc, u: Doc, o?: Doc) => update(f, u, false, o?.upsert),
      updateMany: async (f: Doc, u: Doc) => update(f, u, true),
      countDocuments: async (f: Doc = {}) => rows().filter((d) => match(d, f)).length,
      aggregate: async ([m, g]: Doc[]) => {
        const groups = new Map<any, Doc>();
        for (const d of rows().filter((r) => match(r, m!.$match))) {
          const id = value(d, g!.$group._id);
          const group = groups.get(id) ?? { _id: id, total: 0, count: 0 };
          group.total += value(d, g!.$group.total.$sum);
          group.count += 1;
          groups.set(id, group);
        }
        return [...groups.values()];
      },
      createIndex: async (keys: Doc, o?: Doc) => { if (o?.unique) (unique[name] ??= []).push(Object.keys(keys)); return name; }
    };
  };
  return {
    collection,
    transaction: async (work: (tx: any) => Promise<any>) => {
      const before = structuredClone(data);
      try { return await work({ collection }); } catch (error) { data = before; throw error; }
    }
  };
}
