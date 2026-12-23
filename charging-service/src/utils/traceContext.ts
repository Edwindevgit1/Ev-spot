import { AsyncLocalStorage } from "node:async_hooks";

/** What ties the calls of one request together: its id, and the trace the service mesh's proxies record (W3C Trace Context). */
const NAMES = ["x-request-id", "traceparent", "tracestate"] as const;

type Trace = Record<string, string>;
// One for the whole process, however many bundles this file ends up in.
const shared = globalThis as { evspotTrace?: AsyncLocalStorage<Trace> };
const current = (shared.evspotTrace ??= new AsyncLocalStorage<Trace>());

/** Runs the handling of a request, during which traceHeaders() knows which request it is. */
export const withTrace = <T>(headers: Headers, run: () => T): T => current.run(Object.fromEntries(NAMES.flatMap((name) => (headers.has(name) ? [[name, headers.get(name)!]] : []))), run);

/** For a call to another EV Spot service. Empty outside a request, such as in a timer: that call starts a trace of its own. */
export const traceHeaders = (): Trace => current.getStore() ?? {};
