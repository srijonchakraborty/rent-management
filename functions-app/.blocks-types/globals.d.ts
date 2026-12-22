/**
 * The author types as global types: function files use `FnHandler`, `FnContext`, `FnUser` ... with no import line.
 * The builder, the lint run and the OS editor load this file next to the workspace; `functions.ts` stays the one
 * place the types are written (the old `import type ... from '@seliseblocks/client/functions'` still resolves to it).
 */
import type * as Sdk from './functions.js';
declare global {
    type FnErrorCode = Sdk.FnErrorCode;
    type FnErrorBody = Sdk.FnErrorBody;
    type FnAccessRules = Sdk.FnAccessRules;
    type FnUser = Sdk.FnUser;
    type FnRequest = Sdk.FnRequest;
    type FnCookieOptions = Sdk.FnCookieOptions;
    type FnResponse = Sdk.FnResponse;
    type FnLog = Sdk.FnLog;
    type FnCache = Sdk.FnCache;
    type FnSecrets = Sdk.FnSecrets;
    type FnSecretOptions = Sdk.FnSecretOptions;
    type FnDocument = Sdk.FnDocument;
    type FnObjectId = Sdk.FnObjectId;
    type FnFindOptions = Sdk.FnFindOptions;
    type FnUpdateResult = Sdk.FnUpdateResult;
    type FnIndexKeys = Sdk.FnIndexKeys;
    type FnCollection<T extends FnDocument = FnDocument> = Sdk.FnCollection<T>;
    type FnDbScope = Sdk.FnDbScope;
    type FnDb = Sdk.FnDb;
    type FnChannels = Sdk.FnChannels;
    type FnQueueOptions = Sdk.FnQueueOptions;
    type FnQueued = Sdk.FnQueued;
    type FnQueue = Sdk.FnQueue;
    type FnSchedule = Sdk.FnSchedule;
    type FnWebSocket = Sdk.FnWebSocket;
    type FnWebSocketEvent = Sdk.FnWebSocketEvent;
    type FnTrigger = Sdk.FnTrigger;
    type FnActionSender = Sdk.FnActionSender;
    type FnAuth = Sdk.FnAuth;
    type FnBlocks = Sdk.FnBlocks;
    type FnResources = Sdk.FnResources;
    type FnWorkflowActions = Sdk.FnWorkflowActions;
    type FnFunctionTargets = Sdk.FnFunctionTargets;
    type FnWorkflowSenders = Sdk.FnWorkflowSenders;
    type FnSent = Sdk.FnSent;
    type FnSend = Sdk.FnSend;
    type FnNotifySubscriptionFilter = Sdk.FnNotifySubscriptionFilter;
    type FnNotifyRequest = Sdk.FnNotifyRequest;
    type FnNotifyResult = Sdk.FnNotifyResult;
    type FnContext = Sdk.FnContext;
    type FnHandler<I = unknown, O = unknown> = Sdk.FnHandler<I, O>;
    type FnNext = Sdk.FnNext;
    type FnBeforeHook<I = unknown> = Sdk.FnBeforeHook<I>;
    type FnAfterHook<I = unknown> = Sdk.FnAfterHook<I>;
    type FnErrorHook<I = unknown> = Sdk.FnErrorHook<I>;
    type FnMiddleware<I = unknown> = Sdk.FnMiddleware<I>;
    type InitHooks = Sdk.InitHooks;
}
export {};
