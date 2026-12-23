import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import type { Identity } from "../auth/session.ts";
import { CHARGER_KEY_HEADER, INTERNAL_HEADER_PREFIX, REQUEST_ID_HEADER, USER_ID_HEADER, USER_ROLE_HEADER } from "../constants/headers.ts";
import type { Route } from "../routes/routeTable.ts";

/** About one connection, not the request, so never passed on (RFC 9110, 7.6.1). */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

function withoutHopByHop(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  // "Connection: x-foo" makes x-foo one of them too.
  const named = new Set((headers.connection ?? "").split(",").map((s) => s.trim().toLowerCase()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.has(name) && !named.has(name)));
}

export interface Caller {
  requestId: string;
  /** The client's address, as clientAddress() worked it out. */
  address: string;
  identity: Identity | null;
  /** "https" when the outermost trusted proxy said so. */
  protocol: string;
}

/**
 * What a service receives. Everything a client could use to pose as a service, another person or another address is dropped
 * or overwritten; what the gateway itself knows is written last.
 */
export function requestHeaders(incoming: IncomingHttpHeaders, route: Route, target: URL, caller: Caller): OutgoingHttpHeaders {
  const headers = withoutHopByHop(incoming);
  // x-envoy-* are orders to the service mesh's proxy ("retry this three times"), which would take them from this gateway.
  for (const name of Object.keys(headers)) {
    const allowed = name === CHARGER_KEY_HEADER && route.limit === "charger";
    if ((name.startsWith(INTERNAL_HEADER_PREFIX) && !allowed) || name.startsWith("x-forwarded-") || name.startsWith("x-envoy-")) delete headers[name];
  }
  delete headers["forwarded"];
  delete headers["x-real-ip"];
  // Node has already answered "100 Continue" for this connection.
  delete headers["expect"];

  // The service's own name: a service mesh routes by it.
  headers["host"] = target.host;
  // One entry, the client: the services count one proxy in front of them (TRUST_PROXY_HOPS=1), whatever stands before this.
  headers["x-forwarded-for"] = caller.address;
  headers["x-forwarded-proto"] = caller.protocol;
  if (incoming.host) headers["x-forwarded-host"] = incoming.host;
  headers[REQUEST_ID_HEADER] = caller.requestId;
  if (caller.identity) {
    headers[USER_ID_HEADER] = caller.identity.userId;
    headers[USER_ROLE_HEADER] = caller.identity.role;
  }
  return headers;
}

/** What the client receives of a service's answer. CORS and the request id are the gateway's to say. */
export function responseHeaders(incoming: IncomingHttpHeaders): OutgoingHttpHeaders {
  const headers = withoutHopByHop(incoming);
  for (const name of Object.keys(headers)) {
    if (name.startsWith("access-control-") || name.startsWith(INTERNAL_HEADER_PREFIX)) delete headers[name];
  }
  delete headers[REQUEST_ID_HEADER];
  delete headers["server"];
  delete headers["x-powered-by"];
  // Whatever stands in front must not compress a live stream: it would hold the events back until it has enough to pack. The
  // services mean to say so too, but their framework puts the header of their other answers in its place.
  if (isLiveStream(incoming)) headers["cache-control"] = "no-store, no-transform";
  return headers;
}

/** Server-Sent Events: an answer that stays open. */
export const isLiveStream = (incoming: IncomingHttpHeaders): boolean => incoming["content-type"]?.startsWith("text/event-stream") ?? false;
