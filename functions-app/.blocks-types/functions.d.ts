/**
 * Types for Blocks function authors. They are global (`FnHandler`, `FnContext`, ... need no import line; see
 * `globals.ts`). The old `import type ... from '@seliseblocks/client/functions'` still resolves to this file.
 *
 * Function, middleware, lib and init files are TypeScript (`.ts`) and type checked strictly. Migrated code that is not
 * typed yet may start with `// @ts-nocheck` on its first line (no type errors, still scanned and bundled).
 *
 * ```ts
 * const hello: FnHandler = async (input, ctx) => ({ hello: ctx.user?.sub ?? 'guest' });
 * export default hello;
 * ```
 *
 * Platform resources (every call goes through the platform; functions never hold a login):
 *
 * ```ts
 * const orders = ctx.db.collection('orders');
 * const { insertedId } = await orders.insertOne({ item: 'book', at: new Date() });
 * await ctx.db.transaction(async (tx) => { await tx.collection('stock').updateOne({ item: 'book' }, { $inc: { n: -1 } }); });
 * await ctx.cache.increment('views', 1, 3600);
 * await ctx.queue.add('send-mail', { orderId: insertedId }, { idempotencyKey: `mail-${String(insertedId)}` });
 * await ctx.schedule.runAt(Date.now() + 60_000, 'reminder', { orderId: insertedId });
 * await ctx.channels.publish('orders', { id: insertedId });
 * const me = await ctx.blocks.iam.me(); // a ready @seliseblocks/client, called as the caller
 * ```
 *
 * A `websocket` function gets `{ type: 'open' | 'message' | 'close' }` events and `ctx.websocket`:
 *
 * ```ts
 * const chat: FnHandler<FnWebSocketEvent> = async (event, ctx) => {
 *   if (event.type === 'open') await ctx.websocket!.subscribe(`room.${ctx.request.params.room}`);
 *   if (event.type === 'message') await ctx.channels.publish(`room.${ctx.request.params.room}`, { text: event.data });
 * };
 * ```
 */
import type { BlocksClient } from '@seliseblocks/client';
/** Error codes the platform answers with. Functions may use their own codes with `ctx.throwError`. */
export type FnErrorCode = 'FN_NO_KEY' | 'FN_NO_TOKEN' | 'FN_USER_CONTEXT_EXPIRED' | 'FN_BAD_TOKEN' | 'FN_ACCESS_CHANGED' | 'FN_WRONG_TENANT' | 'FN_FORBIDDEN' | 'FN_ORIGIN_NOT_ALLOWED' | 'FN_NOT_FOUND' | 'FN_ROUTE_NOT_FOUND' | 'FN_INVALID_INPUT' | 'FN_BODY_TOO_LARGE' | 'FN_RATE_LIMIT' | 'FN_TENANT_DISABLED' | 'FN_FUNCTION_PAUSED' | 'FN_WEBSOCKETS_OFF' | 'FN_MIDDLEWARE_TIMEOUT' | 'FN_TIMEOUT' | 'FN_RESOURCE_TIMEOUT' | 'FN_RESOURCE_BUSY' | 'FN_RESOURCE_ERROR' | 'FN_CACHE_INVALID' | 'FN_SECRET_NOT_FOUND' | 'FN_SECRET_INVALID' | 'FN_IPC_TOO_LARGE' | 'FN_IPC_UNKNOWN_OP' | 'FN_IPC_BAD_MESSAGE' | 'FN_DB_INVALID' | 'FN_DB_FORBIDDEN' | 'FN_DB_SYSTEM_COLLECTION' | 'FN_DB_UNAVAILABLE' | 'FN_DB_TOO_LARGE' | 'FN_DB_TX_EXPIRED' | 'FN_DB_DUPLICATE_KEY' | 'FN_DB_QUOTA' | 'FN_DB_LIMIT' | 'FN_DB_RATE_LIMIT' | 'FN_DB_UNSAFE_INPUT' | 'FN_CHANNELS_INVALID' | 'FN_QUEUE_INVALID' | 'FN_BLOCKS_INVALID' | 'FN_BLOCKS_UNAVAILABLE' | 'FN_FETCH_INVALID' | 'FN_FETCH_BLOCKED' | 'FN_FETCH_TOO_LARGE' | 'FN_FETCH_FAILED' | 'FN_FETCH_LOOP' | 'FN_SEND_INVALID' | 'FN_SEND_LIMIT' | 'FN_ACCESS_UNAVAILABLE' | 'FN_NOTIFY_INVALID' | 'FN_NOTIFY_LIMIT' | 'FN_NOTIFY_UNKNOWN' | 'FN_NOTIFY_BUILT_IN' | 'FN_NOTIFY_UNAVAILABLE' | 'FN_ERROR';
/** Body of every error answer. */
export interface FnErrorBody {
    code: string;
    message: string;
    /** What the caller can do about it. */
    fix: string;
    requestId: string;
}
/**
 * Function setting `access` (Restricted = `private` functions only; a `signed-in` function needs no rules: any valid token of the
 * project passes, user or client credentials, with the token and access-stamp checks but no role, permission or resource check): which signed-in callers may run it. Checked by the platform for
 * `http` and `websocket` (upgrade) before `before` middleware; a caller that fails gets 403 `FN_FORBIDDEN`.
 * Actions, queue and schedule runs have no caller, so the rules do not apply to them. Empty or missing = any
 * signed-in user. Every private call first refuses a token issued before IAM changed the user's access, disabled the
 * organization or switched the session's organization (401 `FN_ACCESS_CHANGED`, like Blocks services). Roles are read from the `roles` claim and permissions from the `permissions` claim (a JSON array,
 * or one string split on spaces and commas); values match exactly.
 */
export interface FnAccessRules {
    /**
     * The Blocks `[ProtectedEndPoint]` check, same logic as Blocks services (e.g. `fn::orders::create`, 1 to 256
     * characters). Cannot be combined with the other fields. Order: 1. a signed-in caller (401); 2. quota: a
     * `ResourceLimits` row of this resource in the project database with `Limit - Usage <= 0` answers 429
     * `{"isSuccess":false,"errors":{"exceed_limit":"Request limit exceeded."}}`; a project without database routing
     * answers 403 `{"isSuccess":false,"errors":{"tenant_database_unavailable":"Tenant database is not available."}}`;
     * 3. a `Permissions` row (same resource, the token's `org_id`, "default" when empty) that lists one of the
     * token's `roles`, or whose resource is in the token's `permissions` (403 otherwise). An impersonating root admin is
     * checked against the root project's `Permissions`. Read from the database on every call (no cache). When the check
     * cannot be made (platform or database down) the call answers 503 `FN_ACCESS_UNAVAILABLE` and the function does not run.
     * A deploy or rollback refuses a private function whose resource is not in IAM (422 `FN_PERMISSION_MISSING`).
     */
    readonly resource?: string;
    /** Max 50, each max 128 characters. */
    readonly roles?: readonly string[];
    /** Max 50, each max 128 characters. */
    readonly permissions?: readonly string[];
    /** `any` (default): one of the roles; `all`: every role. */
    readonly roleMatch?: 'any' | 'all';
    /** `any` (default): one of the permissions; `all`: every permission. */
    readonly permissionMatch?: 'any' | 'all';
    /** When both lists are set: `or` (default) = either rule passes; `and` = both must pass. */
    readonly combine?: 'or' | 'and';
}
/**
 * The signed-in caller, shaped like Blocks Genesis `BlocksContext` (same fields, camelCase), built from the verified
 * claims of the token. Frozen. Text fields are `''` and lists are `[]` when the token does not carry the claim.
 * Access rules (`FnAccessRules`) were already checked when the run started. The token itself is only in `ctx.token`.
 *
 * Before this shape, `ctx.user` was the raw claims: read them now from `ctx.user.claims` (`ctx.user.sub` still works).
 */
export interface FnUser {
    /** Tenant (project) id: the tenant claim (`tenant_id`). */
    readonly tenantId: string;
    /** The `user_id` claim. */
    readonly userId: string;
    /** Roles of the roles claim: one value per item of a JSON array; a single string is one role (not split). */
    readonly roles: readonly string[];
    /** Permissions of the permissions claim, read like `roles`. */
    readonly permissions: readonly string[];
    /** The `org_id` claim. */
    readonly organizationId: string;
    readonly email: string;
    /** The `user_name` claim. */
    readonly userName: string;
    /** The `name` claim. */
    readonly displayName: string;
    /** The `phone` claim. */
    readonly phoneNumber: string;
    /** Always `true`: `ctx.user` is `null` for an anonymous call. */
    readonly isAuthenticated: boolean;
    /** Token expiry as an ISO 8601 UTC string (`exp` as seconds or as a date text); `''` when unreadable. */
    readonly expireOn: string;
    /** The `request_uri` claim. */
    readonly requestUri: string;
    /** Host of the `Origin` header, else of `Referer`; `''` for a call without a browser origin. */
    readonly applicationDomain: string;
    /** The `impersonated` claim is `true`: a root admin acts as this user. */
    readonly impersonated: boolean;
    /** The `original_tenant_id` claim (the root project for an impersonation); this project when absent. */
    readonly originalTenantId: string;
    /** The `impersonation_session_id` claim. */
    readonly impersonationSessionId: string;
    /** The `client_id` claim. */
    readonly clientId: string;
    /** The `sid` claim. */
    readonly sessionId: string;
    /** The subject (`sub`) claim, when the token has one. */
    readonly sub?: string;
    /** All verified claims of the token, read-only, so no claim is lost. */
    readonly claims: Readonly<Record<string, unknown>>;
}
/** The incoming HTTP request, without platform headers (key, authorization, proxy and trace headers). */
export interface FnRequest {
    readonly method: string;
    /** Path after `/api/fn/{functionId}`, or the full declared route path. */
    readonly path: string;
    /** Route parameters (`/orders/:id`). An optional one (`/orders/:id?`) has no key when the caller left it out. */
    readonly params: Readonly<Record<string, string>>;
    readonly query: Readonly<Record<string, string>>;
    readonly headers: Readonly<Record<string, string>>;
    /**
     * The header lines in the order they arrived (names lower case, a repeated header once per line), without the same
     * platform headers. A call that came straight through the platform gateway also keeps the gateway's
     * `x-forwarded-for`, `x-forwarded-proto`, `x-forwarded-host` and `x-request-id` lines here (never a caller's own copy
     * on a call between functions).
     */
    readonly headerLines: ReadonlyArray<readonly [string, string]>;
    /** The query string as sent, without `?` (`''` for none): repeated keys and the exact encoding are kept. */
    readonly rawQuery: string;
    /**
     * The `Idempotency-Key` header, trimmed; undefined when the call has none. A workflow Function step sends
     * `<executionId>:<nodeId>:<itemIndex>`, the same on every try of one step, and retries on 429/502/503: a POST can
     * arrive twice with the same key. Store the key with a unique index and skip a key you already saw. Any caller can
     * set this header, so treat it as the caller's word only, never as proof of who called.
     */
    readonly idempotencyKey?: string;
    readonly ip: string;
    json<T = unknown>(): Promise<T>;
    text(): Promise<string>;
    /** The body bytes exactly as sent (for signatures over binary bodies). */
    arrayBuffer(): Promise<ArrayBuffer>;
    formData(): Promise<FormData>;
}
/** Cookie options for `ctx.response.setCookie`. */
export interface FnCookieOptions {
    maxAge?: number;
    expires?: Date;
    path?: string;
    domain?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
}
/** Response settings. CORS and security headers are owned by the platform and cannot be changed. */
export interface FnResponse {
    /** HTTP status from 200 to 599. */
    setStatus(code: number): FnResponse;
    setHeader(name: string, value: string): FnResponse;
    setCookie(name: string, value: string, options?: FnCookieOptions): FnResponse;
}
/**
 * Structured log. Lines are JSON with tenant, function and request ids; secret-like values are redacted.
 * `debug` lines go to the pod log only; `info`, `warn` and `error` also go to the monitor.
 */
export interface FnLog {
    debug(message: string, data?: Record<string, unknown>): void;
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
    error(message: string, data?: Record<string, unknown>): void;
}
/** Tenant cache. Keys up to 256 chars, values JSON up to 512 KB, TTL 1..604800 seconds. */
export interface FnCache {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
    /** Returns true when a key was removed. */
    delete(key: string): Promise<boolean>;
    /** Adds `by` (integer) to a number and returns the new value. A new key gets the TTL; an existing TTL is kept. */
    increment(key: string, by: number, ttlSeconds: number): Promise<number>;
    /** Sets a new TTL. Returns false when the key does not exist. */
    setExpiry(key: string, ttlSeconds: number): Promise<boolean>;
    /** Reads up to 100 keys at once; missing keys are null. */
    getMany<T = unknown>(keys: string[]): Promise<(T | null)[]>;
}
/** Tenant secrets. */
export interface FnSecrets {
    /**
     * Reads a tenant secret. Throws FN_SECRET_NOT_FOUND when it does not exist. `options.id` picks one secret by its id
     * when the project has two secrets with this name (the name must still be allowed).
     */
    get(name: string, options?: FnSecretOptions): Promise<string>;
}
/** Options of `ctx.secrets.get`. */
export interface FnSecretOptions {
    /** Id of the secret (32 hex characters), for a name that two secrets share. */
    id?: string;
}
/** A document of the tenant database. `_id` is an ObjectId unless you set your own. */
export type FnDocument = Record<string, unknown>;
/** An ObjectId (from `ctx.db.newObjectId()`, `ctx.db.toObjectId(hex)` or read from the database). */
export interface FnObjectId {
    toHexString(): string;
}
/** Options of `find`. `limit` defaults to 100 and is capped at 1000. */
export interface FnFindOptions {
    projection?: Record<string, unknown>;
    sort?: Record<string, 1 | -1>;
    limit?: number;
    skip?: number;
}
/** Result of `updateOne` / `updateMany`. */
export interface FnUpdateResult {
    matchedCount: number;
    modifiedCount: number;
    upsertedId: unknown;
}
/** Index keys: field -> 1, -1, 'text', 'hashed' or '2dsphere' (max 8 fields). */
export type FnIndexKeys = Record<string, 1 | -1 | 'text' | 'hashed' | '2dsphere'>;
/**
 * One collection of the tenant database (MongoDB-shaped). Answers are capped at 900 KB. Limits: 500 calls per second
 * per instance (FN_DB_RATE_LIMIT); 200 collections per project (FN_DB_LIMIT); over the project's storage quota
 * (default 512 MB) inserts, updates and createIndex answer FN_DB_QUOTA while reads and deletes still work. A call
 * slower than 1 s writes a hint to the run's log.
 */
export interface FnCollection<T extends FnDocument = FnDocument> {
    find(filter?: FnDocument, options?: FnFindOptions): Promise<T[]>;
    findOne(filter?: FnDocument, options?: Omit<FnFindOptions, 'limit' | 'skip'>): Promise<T | null>;
    insertOne(doc: FnDocument): Promise<{
        insertedId: unknown;
    }>;
    /** Max 1000 documents per call. */
    insertMany(docs: FnDocument[]): Promise<{
        insertedIds: unknown[];
    }>;
    updateOne(filter: FnDocument, update: FnDocument | FnDocument[], options?: {
        upsert?: boolean;
    }): Promise<FnUpdateResult>;
    updateMany(filter: FnDocument, update: FnDocument | FnDocument[], options?: {
        upsert?: boolean;
    }): Promise<FnUpdateResult>;
    deleteOne(filter: FnDocument): Promise<{
        deletedCount: number;
    }>;
    deleteMany(filter: FnDocument): Promise<{
        deletedCount: number;
    }>;
    countDocuments(filter?: FnDocument): Promise<number>;
    /**
     * Aggregation with an allow list of stages. Refused: $out, $merge, $function, $accumulator, $where and
     * stages that read other databases or server state.
     */
    aggregate<R = FnDocument>(pipeline: FnDocument[]): Promise<R[]>;
    /** Creates an index (max 20 per collection; recorded in the project's audit trail). Returns its name. */
    createIndex(keys: FnIndexKeys, options?: {
        name?: string;
        unique?: boolean;
        sparse?: boolean;
        expireAfterSeconds?: number;
    }): Promise<string>;
}
/** Collections, inside or outside a transaction. */
export interface FnDbScope {
    /**
     * Names: letters, digits, `_ . -`, max 120, no `$`. Protected system collections of the project database (IAM such as
     * Users/Roles/Permissions, Secrets, Data schemas and policies, every `Function*` name, `system.*`; any case) answer
     * FN_DB_SYSTEM_COLLECTION.
     */
    collection<T extends FnDocument = FnDocument>(name: string): FnCollection<T>;
}
/** The tenant's database (the project environment's one database; every function can read and write). */
export interface FnDb extends FnDbScope {
    /**
     * Runs `work` in a transaction: committed when it resolves, aborted when it throws or takes longer than
     * 10 s (FN_DB_TX_EXPIRED). Use only `tx` inside, not `ctx.db`.
     */
    transaction<R>(work: (tx: FnDbScope) => Promise<R>): Promise<R>;
    /** The ObjectId with this 24-char hex text. Throws FN_DB_INVALID for other text. */
    toObjectId(hex: string): FnObjectId;
    /**
     * Returns `value` unchanged when it holds no key that starts with `$` and no `__proto__`, `constructor` or `prototype`
     * key, at any depth (arrays too); else throws FN_DB_UNSAFE_INPUT (400). Wrap request input that goes into a filter
     * or update, so a caller cannot send a query operator:
     * ```ts
     * const body = await ctx.request.json<{ name: unknown }>();
     * // Body {"name": {"$ne": null}} would match any customer:
     * await ctx.db.collection('customers').findOne({ name: body.name });
     * // Safe: answers 400 FN_DB_UNSAFE_INPUT for that body.
     * await ctx.db.collection('customers').findOne({ name: ctx.db.safe(body.name) });
     * ```
     */
    safe<T>(value: T): T;
    /** A new ObjectId. */
    newObjectId(): FnObjectId;
}
/** Tenant channels (names: letters, digits, `_ . : -`, max 128; messages JSON, max 64 KB). */
export interface FnChannels {
    publish(channel: string, message: unknown): Promise<void>;
    /** Listens on a channel of this pod until the returned function is called. */
    subscribe(channel: string, listener: (message: unknown) => void): Promise<() => Promise<void>>;
}
/** Options of a queued run. */
export interface FnQueueOptions {
    /** Run later (max 30 days). */
    delaySeconds?: number;
    /** Same key = runs at most once successfully (and is added only once) within 24 h. */
    idempotencyKey?: string;
}
/** What `ctx.queue.add` / `ctx.schedule.runAt` answer. */
export interface FnQueued {
    messageId: string;
    /** True when the idempotency key was already used: nothing new was queued. */
    duplicate: boolean;
}
/**
 * Background runs of any function of this app (no trigger needed; `ctx.trigger.type === 'queue'`). At least once: failed runs retry with backoff
 * (5 runs), then become a failed event (Events tab, kept 7 days). Make handlers safe to run twice, or use an idempotency key.
 */
export interface FnQueue {
    add(functionId: string, payload?: unknown, options?: FnQueueOptions): Promise<FnQueued>;
}
/** One-off schedules. Cron schedules are declared in the function config (`schedules`). */
export interface FnSchedule {
    /** Runs `functionId` (any function of this app) at `time` (max 30 days ahead). */
    runAt(time: Date | number | string, functionId: string, payload?: unknown, options?: {
        idempotencyKey?: string;
    }): Promise<FnQueued>;
}
/** The WebSocket of a `websocket` trigger run. */
export interface FnWebSocket {
    readonly id: string;
    /** Sends text, or JSON for objects (max 64 KB). */
    send(data: string | object): void;
    close(code?: number, reason?: string): void;
    /** Relays messages of a tenant channel to this socket (max 20 channels per socket). */
    subscribe(channel: string): Promise<void>;
    unsubscribe(channel: string): Promise<void>;
}
/** Input of a `websocket` function. */
export type FnWebSocketEvent = {
    type: 'open';
} | {
    type: 'message';
    data: string;
} | {
    type: 'close';
    code: number;
};
/**
 * What started the run. The input differs per type:
 * - `action`: an Action from Blocks (a Blocks action, or a `fn.*` action with the Function switch on):
 *   `{ id, action, time, organizationId, data }`.
 * - `send`: `ctx.send.function.<id>(data)` from this app: the `data` object as it was sent.
 * - `queue` / `schedule`: the payload given to `ctx.queue.add` / `ctx.schedule.runAt` or the schedule's `payload`.
 *
 * Background runs (`action`, `send`, `queue`, `schedule`):
 * - Their input and `sender` are untrusted: anyone who can send the action, or any code of this app, chose them.
 *   Check the shape and values before you use them.
 * - The function's `access` rules (roles, permissions) are not checked for them: they apply to http and websocket
 *   calls only. Check `sender` yourself when it matters who sent an Action.
 * - No order is guaranteed, not even for items of one function. A sleeping project starts first: the delay can be up to
 *   the platform's sleep/wake check interval plus a cold start.
 */
export interface FnTrigger {
    type: 'http' | 'action' | 'send' | 'queue' | 'schedule' | 'websocket';
    /** Inbox entry id (action, send, queue, schedule). */
    messageId?: string;
    /** 0 on the first run, +1 per retry. */
    attempt?: number;
    /**
     * Who sent the Action (`action` runs from Blocks only; not for `send` or queue items). Identity facts as Blocks
     * received them, no token. Untrusted input like the data: never treat it as a signed-in caller. Not set when a
     * failed event is run again from the Events view (`events replay`): a failed event keeps no sender identity.
     */
    sender?: FnActionSender;
}
/** The Blocks context of an Action's sender, as Blocks received it. Strings are empty when not known. */
export interface FnActionSender {
    readonly tenantId: string;
    readonly userId: string;
    readonly organizationId: string;
    readonly roles: readonly string[];
    readonly permissions: readonly string[];
    readonly email: string;
    readonly isAuthenticated: boolean;
    readonly impersonated: boolean;
    readonly applicationDomain: string;
}
/** Role and permission checks against the caller's token. */
export interface FnAuth {
    /** The roles in the caller's token (the tenant's roles claim). Empty without a token. */
    readonly roles: readonly string[];
    /** The permissions in the caller's token (the tenant's permissions claim). Empty without a token. */
    readonly permissions: readonly string[];
    /** True when the token's roles claim has `role` (exact, case-sensitive). `false` without token. */
    hasRole(role: string): boolean;
    /** True when the token's permissions claim has `permission` (exact, case-sensitive). `false` without token. */
    hasPermission(permission: string): boolean;
}
/** Resources shared by request handlers and init hooks. */
export interface FnResources {
    readonly tenantId: string;
    /** Non-secret settings of the tenant (read-only). */
    readonly config: Readonly<Record<string, string>>;
    readonly log: FnLog;
    readonly cache: FnCache;
    readonly secrets: FnSecrets;
    readonly db: FnDb;
    readonly channels: FnChannels;
    readonly queue: FnQueue;
    readonly schedule: FnSchedule;
}
/**
 * Workflow actions this app may send: filled by the generated `blocks-actions.d.ts` from `.blocks/actions.json`
 * (action name -> payload). Empty without declared actions.
 */
export interface FnWorkflowActions {
}
/** Functions this app may start with `ctx.send.function` (every function of the app); generated like above. */
export interface FnFunctionTargets {
}
type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void ? I : never;
/** `'order.created'` with payload P becomes `{ order: { created(data: P): Promise<FnSent> } }`. */
type DottedSender<K extends string, P> = K extends `${infer Head}.${infer Rest}` ? {
    readonly [H in Head]: DottedSender<Rest, P>;
} : {
    readonly [N in K]: (data: P) => Promise<FnSent>;
};
/** The workflow actions as nested objects, so the editor lists them with a dot. */
type FnActionName = Extract<keyof FnWorkflowActions, string>;
export type FnWorkflowSenders = UnionToIntersection<{
    [K in FnActionName]: DottedSender<K, FnWorkflowActions[K]>;
}[FnActionName]>;
/** What a send returns once the platform accepted it (the workflow or function runs later, in the background). */
export interface FnSent {
    /** Id of the event (the receiver skips repeats of it). */
    eventId: string;
}
/**
 * Starts workflows and functions of this app in the background. `await` waits until the send was accepted, not until
 * the work ran or finished.
 *
 * `ctx.send.workflow.<name>(data)`: starts workflows.
 * - Declare the action once in `.blocks/actions.json` (name and fields). A deploy registers the Blocks action
 *   `fn.<name>`; a workflow uses it as its trigger.
 * - Flow: your function -> pod -> Function BE checks -> Blocks bus -> the workflow starts.
 * - `await` = accepted by the Function BE, the workflow is not finished.
 *
 * `ctx.send.function.<functionId>(data)`: starts another function of this app.
 * - Any function of this app can be the target (no trigger needed). It sees `ctx.trigger.type === 'send'` and gets `data` as its
 *   input (an Action from Blocks has `ctx.trigger.type === 'action'` and the `{ id, action, time, organizationId, data }` input).
 * - Flow: your function -> tenant Redis queue -> the target runs in the background as a new run.
 * - `await` = queued, the target is not finished. No order between sends is guaranteed.
 *
 * A `fn.*` action follows the switches an admin set for it on the Actions page: Workflow (workflows start), Function
 * (functions that list `fn.<name>` in their actions run, like for any Blocks action) and Webhook (the project's
 * webhooks for it get the event).
 *
 * Checks by the platform:
 * - the name must be declared in this deployed version (a wrong name or field is a type error and the deploy stops);
 * - data is a JSON object, at most 64 KB;
 * - 20 sends per second per project, 100 per run, 5 hops (a send from a run that a send started counts one more);
 * - a deploy that removes an action a published workflow uses is stopped (FN_DEPLOY_ACTION_IN_USE).
 * A refused send throws FN_SEND_INVALID or FN_SEND_LIMIT (catch it with try/catch); an uncaught one ends the run
 * with that error, stored with the run.
 *
 * Which one: a workflow for a business process with steps, approvals or other services (`ctx.send.workflow`); another
 * function for code of this app that should run on its own (`ctx.send.function`); `ctx.queue.add` for a retried job
 * of this same function with delay or an idempotency key.
 *
 * ```ts
 * // .blocks/actions.json: [{ "name": "order.created", "payload": { "orderId": "string" } }]
 * await ctx.send.workflow.order.created({ orderId });
 * await ctx.send.function.notify({ userId });
 * ```
 */
export interface FnSend {
    /** `ctx.send.workflow.order.created({ orderId })` sends the declared action `fn.order.created`; workflows start on it. */
    readonly workflow: FnWorkflowSenders;
    /** `ctx.send.function.notify({ userId })` queues the function `notify` (any function of this app); it runs as a new run. */
    readonly function: {
        readonly [F in keyof FnFunctionTargets]: (data: FnFunctionTargets[F]) => Promise<FnSent>;
    };
}
/** A Genesis `SubscriptionFilter`: carried with the notification so a client page can match it; it does not pick receivers. */
export interface FnNotifySubscriptionFilter {
    context?: string;
    actionName?: string;
    value?: string;
}
/**
 * One Blocks notification. The fields are the Genesis `NotificationRequest` ones; the tenant's notification
 * configuration named `name` decides who receives it and on which channels.
 */
export interface FnNotifyRequest {
    /** Name of a notification configuration of this project (Secrets & Configs, Notification, Add notification). */
    name: string;
    /** The users the event is about (record owner, affected user): used by "Affected users only" and "Also notify the users named by the sending service". At most 500. */
    namedUserIds?: string[];
    /** The send's organization (a function sends without a user token, so this is the organization used). */
    organizationId?: string;
    /** Event data: any object (sent as JSON) or a JSON string. At most 256 KB as JSON text. */
    payload?: unknown;
    /** Carried with the notification so a client page can match it; does not choose receivers. */
    subscriptionFilters?: FnNotifySubscriptionFilter[];
    responseKey?: string;
    responseValue?: string;
}
/** `accepted`: Blocks took the notification (receivers and channels are worked out after this). `reason: 'disabled'`: the project turned the configuration off, nothing was sent. */
export interface FnNotifyResult {
    accepted: boolean;
    reason?: 'disabled';
}
/**
 * `ctx.blocks`: a ready `@seliseblocks/client` plus `baseUrl`, the platform's Blocks API base URL (one value per
 * environment; projects are told apart by the `x-blocks-key` header = `ctx.tenantId`). Use `baseUrl` to give another
 * Blocks client package the same API:
 *
 * ```ts
 * import { createBlocksClient } from '@seliseblocks/client'; // or another Blocks client you installed
 * if (!ctx.blocks.baseUrl) ctx.throwError(503, 'NO_BLOCKS_API', 'The Blocks API is not set up here.');
 * const blocks = createBlocksClient({ apiUrl: ctx.blocks.baseUrl, xBlocksKey: ctx.tenantId, accessToken: ctx.token });
 * ```
 *
 * Calls to `baseUrl` with `Authorization: Bearer ${ctx.token}` work in every run type: in a background run the
 * platform puts the user's token in place of the run key, on this host only.
 */
export type FnBlocks = BlocksClient & {
    /** The Blocks API base URL (no trailing slash), read-only; undefined when this platform has none set up. */
    readonly baseUrl: string | undefined;
};
/** Context of one function run. */
export interface FnContext extends FnResources {
    readonly requestId: string;
    readonly functionId: string;
    readonly request: FnRequest;
    readonly response: FnResponse;
    /**
     * The signed-in caller (see `FnUser`), or null when the call has no token. In a background run (action, send, queue,
     * schedule): the user or client its event was sent for, read from the event's delegation grant only; just ids, no
     * roles, permissions or email (ask Blocks with `ctx.blocks`, which calls as that user); null when there is none.
     */
    readonly user: FnUser | null;
    /**
     * The token of the user the run acts for; one rule in every run type. HTTP and WebSocket runs: the caller's raw
     * token (already verified), e.g. to call another API as the caller; undefined for a root admin impersonating the
     * project unless the function setting `allowImpersonatedToken` is true. Background runs (action, send, queue) with
     * a user: a run key (`fnrun.…`, random, made for this run only) that works only for Blocks API calls of this run
     * (`ctx.blocks`, or `fetch` to the project's Blocks API with `Authorization: Bearer <key>`): the platform puts the
     * user's token in on the way out and strips the key from calls anywhere else; it stops working when the run ends.
     * Undefined without a user (schedules, items without one, public calls without a token). Never log or store it.
     */
    readonly token: string | undefined;
    readonly auth: FnAuth;
    readonly trigger: FnTrigger;
    /**
     * A ready `@seliseblocks/client` for this project's Blocks APIs, called as the user of `ctx.token` (same rule): an
     * HTTP run as its caller, a background run with a user as that user (its run key; the platform puts the user's
     * token in, asked only when a call needs it; an ended user context fails that call with FN_USER_CONTEXT_EXPIRED).
     * Runs without a user call without a token. Without a Blocks API on the platform its calls fail with
     * FN_BLOCKS_UNAVAILABLE. `ctx.blocks.baseUrl` is the API's base URL for other client packages (see `FnBlocks`).
     */
    readonly blocks: FnBlocks;
    /** The socket of a `websocket` run, else null. */
    readonly websocket: FnWebSocket | null;
    /** Values of this run, shared by middleware and the function (e.g. a start time set in `before`, read in `after`). */
    readonly state: Record<string, unknown>;
    /** Starts workflows (declared actions) and functions of this app in the background; see `FnSend`. */
    readonly send: FnSend;
    /**
     * Sends one Blocks notification with the project's notification configuration `name` (create it first in Secrets &
     * Configs, Notification). Built-in configurations cannot be sent from functions. A disabled configuration answers
     * `{ accepted: false, reason: 'disabled' }` and sends nothing. Throws FN_NOTIFY_INVALID (bad fields, or Blocks
     * refused it), FN_NOTIFY_UNKNOWN (no such configuration), FN_NOTIFY_BUILT_IN, FN_NOTIFY_LIMIT (50 per second per
     * instance) or FN_NOTIFY_UNAVAILABLE (Blocks could not be reached; try again later).
     * ```ts
     * await ctx.notify({ name: 'order-shipped', namedUserIds: [order.ownerId], payload: { orderId: order.id } });
     * ```
     */
    notify(request: FnNotifyRequest): Promise<FnNotifyResult>;
    /** Ends the run with an error answer `{ code, message, fix, requestId }`. */
    throwError(status: number, code: string, message: string, fix?: string): never;
}
/** A function. The default export of a function file. Return a value (JSON) or a `Response`. */
export type FnHandler<I = unknown, O = unknown> = (input: I, ctx: FnContext) => O | Promise<O>;
/** Goes on to the next middleware (or the function). `next(newInput)` replaces the input. Call it at most once. */
export type FnNext = (input?: unknown) => void;
/**
 * `before` runs in `order` after platform auth. Call `next()` to go on; return without calling it to answer
 * right away (the return value is the answer, the function does not run).
 */
export type FnBeforeHook<I = unknown> = (input: I, ctx: FnContext, next: FnNext) => unknown;
/** `after` (HTTP only) runs in reverse order with the result. Return a new result to replace it, or nothing to keep it. */
export type FnAfterHook<I = unknown> = (result: unknown, input: I, ctx: FnContext) => unknown;
/**
 * `error` runs when the function or a later middleware throws. Return an answer to recover; return nothing
 * (or throw) to pass the error on. The caller then gets the standard `{ code, message, fix, requestId }` answer.
 */
export type FnErrorHook<I = unknown> = (error: unknown, input: I, ctx: FnContext) => unknown;
/**
 * A middleware: the default export of a middleware file. The config's `phases` says which hooks run;
 * a listed phase without its hook stops the pod at start.
 *
 * ```ts
 * import type { FnMiddleware } from '@seliseblocks/client/functions';
 * const audit: FnMiddleware = {
 *   before: (_input, ctx, next) => { ctx.state.started = Date.now(); next(); },
 *   after: (_result, _input, ctx) => { ctx.response.setHeader('x-ms', String(Date.now() - Number(ctx.state.started))); },
 *   error: (error, _input, ctx) => { ctx.log.error('failed', { error: String(error) }); },
 * };
 * export default audit;
 * ```
 */
export interface FnMiddleware<I = unknown> {
    before?: FnBeforeHook<I>;
    after?: FnAfterHook<I>;
    error?: FnErrorHook<I>;
}
/** Init hooks (default export of the app's init file). */
export interface InitHooks {
    /** Runs once before the pod reports ready. A throw stops the pod. */
    onStart?(ctx: FnResources): void | Promise<void>;
    /** Runs once on shutdown, after in-flight requests finished (with a time limit). */
    onStop?(ctx: FnResources): void | Promise<void>;
}
export {};
