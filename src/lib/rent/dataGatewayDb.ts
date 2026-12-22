import { blocksClient } from "../blocks/client";

type Doc = Record<string, any>;
type RentRecordRow = {
  ItemId?: string;
  itemId?: string;
  col?: string;
  docId?: string;
  orgId?: string;
  payload?: string;
};
type Entry = { itemId: string; doc: Doc };

const get = (doc: Doc, path: string): any =>
  path.split(".").reduce<any>((v, k) => (Array.isArray(v) && !/^\d+$/.test(k) ? v.map((x) => x?.[k]) : v?.[k]), doc);
const same = (a: any, b: any): boolean => (a ?? null) === (b ?? null);
const eq = (v: any, x: any): boolean => (Array.isArray(v) ? v.some((i) => same(i, x)) : same(v, x));

function test(value: any, cond: any): boolean {
  if (cond === null || typeof cond !== "object") return eq(value, cond);
  return Object.entries(cond).every(([op, x]: [string, any]) => {
    switch (op) {
      case "$in": return x.some((i: any) => eq(value, i));
      case "$nin": return !x.some((i: any) => eq(value, i));
      case "$ne": return !eq(value, x);
      case "$gte": return value != null && value >= x;
      case "$lte": return value != null && value <= x;
      case "$gt": return value != null && value > x;
      case "$lt": return value != null && value < x;
      case "$exists": return (value !== undefined) === x;
      case "$regex": return new RegExp(x, "i").test(String(value ?? ""));
      case "$options": return true;
      default: throw new Error(`dataGatewayDb: unsupported operator ${op}`);
    }
  });
}

function match(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([k, v]) => {
    if (k === "$and") return v.every((f: Doc) => match(doc, f));
    if (k === "$or") return v.some((f: Doc) => match(doc, f));
    return test(get(doc, k), v);
  });
}

function exprValue(doc: Doc, e: any): any {
  if (typeof e === "string" && e.startsWith("$")) return get(doc, e.slice(1));
  if (e?.$subtract) return exprValue(doc, e.$subtract[0]) - exprValue(doc, e.$subtract[1]);
  if (e?.$add) return e.$add.reduce((s: number, x: any) => s + exprValue(doc, x), 0);
  return e;
}

function extractItems(res: unknown): { items: RentRecordRow[]; totalCount: number } {
  const r = res as any;
  const gw = r?.data?.getRentRecords ?? r?.data;
  const items: RentRecordRow[] = gw?.items ?? r?.items ?? [];
  const totalCount: number = gw?.totalCount ?? r?.totalCount ?? items.length;
  return { items, totalCount };
}

function extractItemId(res: unknown): string {
  const r = res as any;
  const id =
    r?.data?.insertRentRecord?.itemId ??
    r?.data?.itemId ??
    r?.itemId ??
    r?.ItemId ??
    "";
  return String(id);
}

export function createDataGatewayDb() {
  const records = blocksClient.data.collection<RentRecordRow>("RentRecord", {
    fields: ["col", "docId", "orgId", "payload"]
  });

  let store: Record<string, Entry[]> = {};
  const unique: Record<string, string[][]> = {};
  let loaded = false;
  let loading: Promise<void> | null = null;

  async function ensureLoaded(): Promise<void> {
    if (loaded) return;
    if (loading) return loading;
    loading = (async () => {
      const next: Record<string, Entry[]> = {};
      const pageSize = 500;
      for (let pageNo = 1; ; pageNo += 1) {
        const res = await records.list({ pageNo, pageSize });
        const { items, totalCount } = extractItems(res);
        for (const row of items) {
          const itemId = String(row.ItemId ?? row.itemId ?? "");
          if (!row.col || !row.payload) continue;
          try {
            const doc = JSON.parse(row.payload) as Doc;
            (next[row.col] ??= []).push({ itemId, doc });
          } catch {
            // Skip malformed rows rather than crashing the whole load.
          }
        }
        if (items.length < pageSize || pageNo * pageSize >= totalCount) break;
      }
      store = next;
      loaded = true;
    })().finally(() => {
      loading = null;
    });
    return loading;
  }

  const checkUnique = (name: string, doc: Doc, self?: Entry) => {
    for (const keys of [["_id"], ...(unique[name] ?? [])]) {
      if ((store[name] ?? []).some((e) => e !== self && keys.every((k) => same(get(e.doc, k), get(doc, k))))) {
        throw Object.assign(new Error(`duplicate ${name} ${keys}`), { code: "FN_DB_DUPLICATE_KEY" });
      }
    }
  };

  const applyUpdate = (name: string, entry: Entry, u: Doc) => {
    Object.assign(entry.doc, structuredClone(u.$set ?? {}));
    for (const [k, v] of Object.entries(u.$inc ?? {})) entry.doc[k] = (entry.doc[k] ?? 0) + (v as number);
    for (const [k, v] of Object.entries(u.$addToSet ?? {})) {
      if (!Array.isArray(entry.doc[k])) entry.doc[k] = [];
      if (!entry.doc[k].includes(v)) entry.doc[k].push(v);
    }
    for (const [k, v] of Object.entries(u.$pull ?? {})) {
      if (Array.isArray(entry.doc[k])) entry.doc[k] = entry.doc[k].filter((x: any) => x !== v);
    }
    checkUnique(name, entry.doc, entry);
  };

  async function persistInsert(name: string, doc: Doc): Promise<Entry> {
    const res = await records.create({
      col: name,
      docId: String(doc._id ?? ""),
      orgId: String(doc.orgId ?? ""),
      payload: JSON.stringify(doc)
    });
    const entry: Entry = { itemId: extractItemId(res), doc };
    (store[name] ??= []).push(entry);
    return entry;
  }

  async function persistUpdate(name: string, entry: Entry): Promise<void> {
    if (!entry.itemId) return;
    await records.update(entry.itemId, {
      col: name,
      docId: String(entry.doc._id ?? ""),
      orgId: String(entry.doc.orgId ?? ""),
      payload: JSON.stringify(entry.doc)
    });
  }

  const collection = (name: string): any => {
    const rows = () => (store[name] ??= []);

    const findSync = (filter: Doc = {}, o: Doc = {}) => {
      let out = rows().map((e) => e.doc).filter((d) => match(d, filter));
      if (o.sort) {
        out = [...out].sort((a, b) => {
          for (const [k, dir] of Object.entries(o.sort) as [string, number][]) {
            if (get(a, k) < get(b, k)) return -dir;
            if (get(a, k) > get(b, k)) return dir;
          }
          return 0;
        });
      }
      return structuredClone(out.slice(o.skip ?? 0, (o.skip ?? 0) + (o.limit ?? 100)));
    };

    const runUpdate = async (filter: Doc, u: Doc, many: boolean, upsert?: boolean) => {
      await ensureLoaded();
      const hits = rows().filter((e) => match(e.doc, filter)).slice(0, many ? undefined : 1);
      if (!hits.length && upsert) {
        const doc: Doc = { ...filter };
        const temp: Entry = { itemId: "", doc };
        applyUpdate(name, temp, u);
        await persistInsert(name, temp.doc);
        return { matchedCount: 0, modifiedCount: 0, upsertedId: temp.doc._id ?? null };
      }
      for (const hit of hits) {
        applyUpdate(name, hit, u);
        await persistUpdate(name, hit);
      }
      return { matchedCount: hits.length, modifiedCount: hits.length, upsertedId: null };
    };

    return {
      find: async (f: Doc, o: Doc) => {
        await ensureLoaded();
        return findSync(f, o);
      },
      findOne: async (f: Doc) => {
        await ensureLoaded();
        return findSync(f, { limit: 1 })[0] ?? null;
      },
      insertOne: async (d: Doc) => {
        await ensureLoaded();
        const doc = structuredClone(d);
        checkUnique(name, doc);
        await persistInsert(name, doc);
        return { insertedId: doc._id };
      },
      updateOne: async (f: Doc, u: Doc, o?: Doc) => runUpdate(f, u, false, o?.upsert),
      updateMany: async (f: Doc, u: Doc) => runUpdate(f, u, true),
      countDocuments: async (f: Doc = {}) => {
        await ensureLoaded();
        return rows().filter((e) => match(e.doc, f)).length;
      },
      aggregate: async ([m, g]: Doc[]) => {
        await ensureLoaded();
        const groups = new Map<any, Doc>();
        for (const e of rows()) {
          if (!match(e.doc, m!.$match)) continue;
          const id = exprValue(e.doc, g!.$group._id);
          const group = groups.get(id) ?? { _id: id, total: 0, count: 0 };
          group.total += exprValue(e.doc, g!.$group.total.$sum);
          group.count += 1;
          groups.set(id, group);
        }
        return [...groups.values()];
      },
      createIndex: async (keys: Doc, o?: Doc) => {
        if (o?.unique) (unique[name] ??= []).push(Object.keys(keys));
        return name;
      }
    };
  };

  return {
    collection,
    reset: () => {
      store = {};
      loaded = false;
    },
    transaction: async (work: (tx: any) => Promise<any>) => {
      await ensureLoaded();
      return work({ collection });
    }
  };
}
