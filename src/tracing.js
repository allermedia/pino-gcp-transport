import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

import { TRACE_ID_KEY, SPAN_ID_KEY, SAMPLED_TRACE_KEY } from './constants.js';

const store = new AsyncLocalStorage();

/** Recommended trace header in format "00-traceid-spanid-01" */
export const TRACEPARENT_HEADER_KEY = 'traceparent';

/** Vendor specific trace state, forwarded as is along with traceparent */
export const TRACESTATE_HEADER_KEY = 'tracestate';

/** Legacy header in format "traceid/decimalspanid;o=1" */
export const X_HEADER_KEY = 'x-cloud-trace-context';

export const TRACING_FLAGS_KEY = 'tracingFlags';

const TRACESTATE_KEY = 'tracestate';
const TRACEPARENT_PATTERN = /^([0-9a-f]{2})-((?!0{32})[0-9a-f]{32})-((?!0{16})[0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/;
const X_HEADER_PATTERN = /^((?!0{32})[0-9a-f]{32})(?:\/([^;]*))?(?:;(.*))?$/;
const MAX_SPAN_ID = 2n ** 64n - 1n;

/**
 * @typedef {object} TracingOptions
 * @property {boolean} [useIncomingSpanId] log and forward the caller's span id instead of starting a new child span, defaults to false
 */

export function getTraceId() {
  return store.getStore()?.get(TRACE_ID_KEY);
}

export function getSpanId() {
  return store.getStore()?.get(SPAN_ID_KEY);
}

export function getTracingFlags() {
  return store.getStore()?.get(TRACING_FLAGS_KEY);
}

/**
 * Get trace headers to forward downstream
 * @param {number} [flags] 1 = trace is sampled seems to be the only flag that is supported
 */
export function getTraceHeaders(flags) {
  const flagn = normalizeTracingFlags(flags ?? getTracingFlags());
  /** @type {Map<string, string>} */
  const headers = new Map();

  const traceId = getTraceId();
  if (traceId) {
    const spanId = getSpanId();
    const decimalSpanId = /^[0-9a-f]{1,16}$/i.test(spanId) ? `/${BigInt(`0x${spanId}`)}` : '';
    headers.set(X_HEADER_KEY, `${traceId}${decimalSpanId};o=${flagn & 1}`);
    headers.set(TRACEPARENT_HEADER_KEY, formatTraceparent(traceId, spanId, flagn));

    const tracestate = store.getStore().get(TRACESTATE_KEY);
    if (tracestate) headers.set(TRACESTATE_HEADER_KEY, tracestate);
  }

  return headers;
}

/**
 * Get trace headers as object
 * @param {number} [flags] optional trace flags
 * @returns {Record<string, string>}
 */
export function getTraceHeadersAsObject(flags) {
  return Object.fromEntries(getTraceHeaders(flags));
}

/**
 * Get tracing for logger suitable for mixin
 * @param {string} [projectId] google project id required to build the logging trace id key
 * @returns {Record<string, any>|undefined} object with trace logging parameters
 */
export function getLogTrace(projectId) {
  if (typeof projectId !== 'string') return;

  const traceId = store.getStore()?.get(TRACE_ID_KEY);
  if (!traceId) return;

  return {
    [TRACE_ID_KEY]: `projects/${projectId.trim()}/traces/${traceId}`,
    [SPAN_ID_KEY]: store.getStore().get(SPAN_ID_KEY),
    [SAMPLED_TRACE_KEY]: (store.getStore().get(TRACING_FLAGS_KEY) & 1) === 1,
  };
}

/**
 * Get request tracing from incoming trace headers, starts a new trace if no valid trace header is present
 * @param {import('express').Request|import('fastify').FastifyRequest} req
 * @param {TracingOptions} [options]
 * @returns {{traceId: string, spanId: string, flags: number, tracestate?: string, fromHeader: string, headerValue?: string}}
 */
export function getTraceIdFromHeader(req, { useIncomingSpanId = false } = {}) {
  const incoming = parseTraceparent(req.headers) ?? parseXCloudTraceContext(req.headers);
  if (!incoming) return { traceId: createTraceId(), spanId: createSpanId(), flags: 0, fromHeader: X_HEADER_KEY };

  const { parentSpanId, ...tracing } = incoming;
  return { ...tracing, spanId: (useIncomingSpanId && parentSpanId) || createSpanId() };
}

/**
 * Create express tracing middleware
 * @param {TracingOptions} [options]
 */
export function middleware(options) {
  /**
   * Express middleware to extract trace header
   * @param {import('express').Request} req
   * @param {import('express').Response} _res
   * @param {import('express').NextFunction} next
   */
  return function tracingMiddleware(req, _res, next) {
    storeTracing(getTraceIdFromHeader(req, options), next);
  };
}

/**
 * Create fastify hook
 * @param {TracingOptions} [options]
 */
export function fastifyHook(options) {
  /**
   * Fastify middleware to extract trace header
   * @param {import('fastify').FastifyRequest} request
   * @param {import('fastify').FastifyReply} _reply
   * @param {import('fastify').DoneFuncWithErrOrRes} done
   */
  return function tracingMiddleware(request, _reply, done) {
    storeTracing(getTraceIdFromHeader(request, options), done);
  };
}

/**
 * Store tracing information
 * @param {{traceId:string, spanId:string, flags?:number, tracestate?:string}} tracing
 * @param {CallableFunction} callback
 */
export function storeTracing({ traceId, spanId, flags = 0, tracestate }, callback) {
  store.run(new Map(), () => {
    store.getStore().set(TRACE_ID_KEY, traceId);
    store.getStore().set(SPAN_ID_KEY, spanId);
    store.getStore().set(TRACING_FLAGS_KEY, flags);
    if (tracestate) store.getStore().set(TRACESTATE_KEY, tracestate);
    callback();
  });
}

/**
 * Attach trace and span id handler
 * @param {(...args:any[]) => any} handler
 * @param {string} [traceId] parent trace id, current or generated if omitted
 * @param {string} [spanId] parent span id, generated if omitted
 * @param {number} [flags] tracing flags, current trace flags if trace id is omitted, otherwise 0
 */
export function attachTraceIdHandler(handler, traceId, spanId, flags) {
  return new SpanContext(traceId, spanId, flags).runInCurrentSpanContext(handler);
}

/**
 * Create span context
 */
export class SpanContext {
  /**
   * @param {string} [traceId] parent trace id if any, continues the current trace if omitted
   * @param {string} [spanId] parent span id if any
   * @param {number} [flags] 1 = sampled, current trace flags if trace id is omitted, otherwise 0
   */
  constructor(traceId, spanId, flags) {
    /** @type {string|undefined} */
    this.tracestate = undefined;
    if (traceId) {
      this.traceId = traceId;
      this.spanId = spanId;
      this.flags = flags ?? 0;
    } else if ((this.traceId = getTraceId())) {
      this.flags = flags ?? getTracingFlags();
      this.tracestate = store.getStore().get(TRACESTATE_KEY);
    } else {
      this.traceId = createTraceId();
      this.flags = flags ?? 0;
    }
  }
  /**
   * Run function in new span context
   * @param {(...args:any[]) => any} fn
   * @param  {...any} args arguments passed to handler
   */
  runInNewSpanContext(fn, ...args) {
    // @ts-ignore
    const child = new this.constructor(this.traceId, createSpanId(), this.flags);
    child.tracestate = this.tracestate;
    return child.runInCurrentSpanContext(fn, ...args);
  }
  /**
   * Run function in current span context
   * @param {(...args:any[]) => any} fn
   * @param  {...any} args arguments passed to handler
   */
  runInCurrentSpanContext(fn, ...args) {
    let spanId;
    if (!(spanId = this.spanId)) {
      this.spanId = spanId = createSpanId();
    }

    return new Promise((resolve, reject) => {
      // @ts-ignore
      storeTracing({ traceId: this.traceId, spanId, flags: this.flags, tracestate: this.tracestate }, async () => {
        try {
          const res = await fn(...args);
          resolve(res);
        } catch (err) {
          reject(err);
        }
      });
    });
  }
}

/**
 * Create new trace id
 * @returns 16 random bytes as hex
 */
export function createTraceId() {
  return randomBytes(16).toString('hex');
}

/**
 * Create new span id
 * @returns 8 random bytes as hex string
 */
export function createSpanId() {
  return randomBytes(8).toString('hex');
}

/**
 * Format traceparent header value
 * @param {string} [traceId] parent trace ID
 * @param {string} [spanId] parent span ID
 * @param {number|string} [flags] flags as number
 * @returns "00-traceid-spanid-hex(flags)"
 */
export function formatTraceparent(traceId, spanId, flags = 0) {
  return `00-${traceId || createTraceId()}-${spanId || createSpanId()}-${Number(normalizeTracingFlags(flags)).toString(16).padStart(2, '0')}`;
}

/**
 * @param {import('node:http').IncomingHttpHeaders} headers
 * @returns {{traceId: string, parentSpanId: string, flags: number, tracestate?: string, fromHeader: string, headerValue: string}|undefined} undefined if traceparent is missing or invalid
 */
function parseTraceparent(headers) {
  const headerValue = firstHeaderValue(headers[TRACEPARENT_HEADER_KEY]);
  const match = headerValue && TRACEPARENT_PATTERN.exec(headerValue);
  if (!match) return;

  const [, version, traceId, parentSpanId, flags, rest] = match;
  if (version === 'ff' || (version === '00' && rest)) return;

  const tracestateValue = headers[TRACESTATE_HEADER_KEY];
  const tracestate = (Array.isArray(tracestateValue) ? tracestateValue.join(',') : tracestateValue)?.trim();

  return {
    traceId,
    parentSpanId,
    flags: parseInt(flags, 16),
    ...(tracestate && { tracestate }),
    fromHeader: TRACEPARENT_HEADER_KEY,
    headerValue,
  };
}

/**
 * @param {import('node:http').IncomingHttpHeaders} headers
 * @returns {{traceId: string, parentSpanId?: string, flags: number, fromHeader: string, headerValue: string}|undefined} undefined if x-cloud-trace-context is missing or its trace id is invalid
 */
function parseXCloudTraceContext(headers) {
  const headerValue = firstHeaderValue(headers[X_HEADER_KEY]);
  const match = headerValue && X_HEADER_PATTERN.exec(headerValue);
  if (!match) return;

  const [, traceId, decimalSpanId, options] = match;
  const spanId = decimalSpanId && /^\d{1,20}$/.test(decimalSpanId) ? BigInt(decimalSpanId) : 0n;

  return {
    traceId,
    parentSpanId: spanId > 0n && spanId <= MAX_SPAN_ID ? spanId.toString(16).padStart(16, '0') : undefined,
    // v1 of this package sent the sampled option as op= instead of o=
    flags: /^op?=1$/.test(options?.trim() ?? '') ? 1 : 0,
    fromHeader: X_HEADER_KEY,
    headerValue,
  };
}

/**
 * @param {string|string[]|undefined} value
 * @returns {string|undefined} first lowercased value of a possibly repeated header
 */
function firstHeaderValue(value) {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') return;
  return first.split(',')[0].trim().toLowerCase();
}

/**
 * @param {number|string} [flags] numeric tracing flags
 */
function normalizeTracingFlags(flags) {
  let flagn = Number(flags);
  if (isNaN(flagn) || flagn > 255 || flagn < 0) {
    flagn = 0;
  }
  return flagn;
}
