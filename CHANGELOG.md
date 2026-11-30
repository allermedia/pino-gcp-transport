# Changelog

## Unreleased

## v2.1.0 - 2026-11-30

- accept `sonic-boom` 5 as peer dependency, in addition to 4

## v2.0.0 - 2026-11-16

### Breaking

- drop support for Node 18 and 20, Node >=22 is required
- drop the commonjs build, the package is published as ESM only. Commonjs consumers can still `require` it on Node versions that support `require(esm)`, but `compose` is now found on `.default` instead of being the module itself:

```js
const { default: compose, getLogTrace } = require('@aller/pino-gcp-transport');
```

- `x-cloud-trace-context` is now read and written in Google's format `TRACE_ID/SPAN_ID;o=1`, with a decimal span id. Previously the sampled option was read and written as `op=`, so sampling from Google was lost. `op=` from v1 services is still accepted
- invalid `traceparent` and `x-cloud-trace-context` headers are ignored and a new trace is started, as the W3C trace context spec requires. Previously malformed or all-zero ids were logged and forwarded, and a malformed `traceparent` left the request without a trace. Ids are lowercased
- `SpanContext` and `attachTraceIdHandler` without a trace id keep the sampled flag and `tracestate` of the current trace instead of resetting flags to 0

### Features

- forward the `tracestate` header along with `traceparent`, exported as `TRACESTATE_HEADER_KEY`
- `middleware` and `fastifyHook` take an option `useIncomingSpanId` to log and forward the caller's span id instead of starting a new child span

## v1.0.3 - 2026-10-22

- document how to log errors so they get `textPayload` and source location

## v1.0.2 - 2026-09-16

- include CHANGELOG in published package
- add table of contents to README

## v1.0.1 - 2026-07-30

- fix type declarations: optional arguments to `compose`, `attachTraceIdHandler`, `getLogTrace`, and span context functions are now declared optional, and handlers may be synchronous
- type check tests

## v1.0.0 - 2025-11-12

No breaking changes, but it is used in production.

- publish package with github actions

## v0.3.1 - 2025-10-06

- export format traceparent function

## v0.3.0 - 2025-10-06

- allow peer dependency pino-abstract-transport@3
- major bump pino@10

## v0.2.3 - 2025-08-21

- republish

## v0.2.2 - 2025-05-21

- structure timestamp as object with UTC seconds from epoch and fractional seconds as nanoseconds as stated in docs

## v0.1.3 - 2025-05-21

- keeps logged error with properties, unless ignored in ignore keys

## v0.1.2 - 2025-05-02

- map serialized error to source location

## v0.1.1 - 2025-05-02

- add SpanContext class to facilitate executing without request context
- expose function to get tracing context trace flags
- fix readme

## v0.1.0 - 2025-04-24

- support fastify hook

## v0.0.4 - 2025-04-07

- type: make flags optional for `getTraceHeadersAsObject` as well

## v0.0.3 - 2025-04-03

- map error stack to textPayload
- ignore mixed in properties that are null or undefined
- start documenting api

## v0.0.2 - 2025-03-31

- map error stack to source location

## v0.0.1 - 2025-03-29

First version
