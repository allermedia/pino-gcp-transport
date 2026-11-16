import {
  attachTraceIdHandler,
  getLogTrace,
  getSpanId,
  getTraceId,
  getTracingFlags,
  SpanContext,
  createTraceId,
  createSpanId,
  formatTraceparent,
  getTraceIdFromHeader,
  getTraceHeadersAsObject,
  storeTracing,
} from '@aller/pino-gcp-transport/tracing';

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const OTHER_TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const SPAN_ID = '00f067aa0ba902b7';

describe('tracing', () => {
  it('getTraceId returns trace id', async () => {
    await attachTraceIdHandler(() => {
      expect(getTraceId()).to.equal('abc-123');
    }, 'abc-123');
  });

  it('getSpanId returns span id', async () => {
    await attachTraceIdHandler(
      () => {
        expect(getSpanId()).to.equal('span-1');
      },
      'abc-123',
      'span-1'
    );
  });

  it('getTraceId without async context returns nothing', () => {
    expect(getTraceId()).to.be.undefined;
  });

  it('getSpanId without async context returns nothing ', () => {
    expect(getSpanId()).to.be.undefined;
  });

  it('attachTraceIdHandler with throwing handler throws', async () => {
    try {
      await attachTraceIdHandler(
        () => {
          throw new Error('expected');
        },
        'abc-123',
        'span-1'
      );
    } catch (err) {
      // eslint-disable-next-line no-var
      var error = err;
    }

    expect(error).to.match(/expected/);
  });

  it('attachTraceIdHandler with falsy trace id a generated one', async () => {
    await attachTraceIdHandler(
      () => {
        const traceId = getTraceId();
        expect(getTraceId()).to.match(/^[0-9a-f]{32}$/);
        expect(getTraceId()).to.equal(traceId);
      },
      /** @type {any} */ (false),
      'span-1'
    );
  });

  it('getLogTrace without project id returns nothing', () => {
    expect(getLogTrace()).to.be.undefined;
    expect(getLogTrace(/** @type {any} */ ({}))).to.be.undefined;
  });

  it('getLogTrace outside a async trace context nothing', () => {
    expect(getLogTrace('aller-project-id')).to.be.undefined;
  });

  describe('formatTraceparent', () => {
    it('formats traceing arguments to traceparent header value', () => {
      expect(formatTraceparent('traceid')).to.match(/^00-traceid-\w+-00/);
      expect(formatTraceparent('traceid', 'spanid')).to.equal('00-traceid-spanid-00');
      expect(formatTraceparent('traceid', 'spanid', 'tracingflags')).to.equal('00-traceid-spanid-00');
      expect(formatTraceparent('traceid', 'spanid', 1)).to.equal('00-traceid-spanid-01');
      expect(formatTraceparent('traceid', 'spanid', 17)).to.equal('00-traceid-spanid-11');
      expect(formatTraceparent('traceid', 'spanid', '17')).to.equal('00-traceid-spanid-11');
      expect(formatTraceparent('traceid', null, 0)).to.match(/^00-traceid-\w+-00/);
      expect(formatTraceparent(null, 'spanid', 0)).to.match(/^00-\w+-spanid-00/);
    });
  });

  describe('getTraceIdFromHeader', () => {
    it('continues trace from traceparent in a new child span', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` }));

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 1, fromHeader: 'traceparent' });
      expect(tracing.spanId)
        .to.match(/^[0-9a-f]{16}$/)
        .and.not.equal(SPAN_ID);
    });

    it('continues the incoming span when useIncomingSpanId is set', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-01` }), { useIncomingSpanId: true });

      expect(tracing).to.include({ traceId: TRACE_ID, spanId: SPAN_ID, flags: 1 });
    });

    it('picks up tracestate along with traceparent', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`, tracestate: 'congo=t61rcWkgMzE' }));

      expect(tracing).to.have.property('tracestate', 'congo=t61rcWkgMzE');
    });

    it('lowercases traceparent ids', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ traceparent: `00-${TRACE_ID.toUpperCase()}-${SPAN_ID.toUpperCase()}-01` }), {
        useIncomingSpanId: true,
      });

      expect(tracing).to.include({ traceId: TRACE_ID, spanId: SPAN_ID });
    });

    it('accepts a future traceparent version with extra fields', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ traceparent: `01-${TRACE_ID}-${SPAN_ID}-01-what-the-future-holds` }));

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 1 });
    });

    it('uses the first of repeated traceparent headers and combines repeated tracestate headers', () => {
      const tracing = getTraceIdFromHeader(
        fakeRequest({
          traceparent: [`00-${TRACE_ID}-${SPAN_ID}-01`, `00-${OTHER_TRACE_ID}-${SPAN_ID}-00`],
          tracestate: ['congo=t61rcWkgMzE', 'rojo=00f067aa0ba902b7'],
        })
      );

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 1, tracestate: 'congo=t61rcWkgMzE,rojo=00f067aa0ba902b7' });
    });

    it('continues sampled trace from x-cloud-trace-context', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ 'x-cloud-trace-context': `${TRACE_ID}/12345;o=1` }));

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 1, fromHeader: 'x-cloud-trace-context' });
      expect(tracing.spanId).to.match(/^[0-9a-f]{16}$/);
    });

    it('converts decimal x-cloud-trace-context span id to hex when useIncomingSpanId is set', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ 'x-cloud-trace-context': `${TRACE_ID}/12345;o=1` }), { useIncomingSpanId: true });

      expect(tracing).to.include({ traceId: TRACE_ID, spanId: '0000000000003039' });
    });

    it('accepts the op= sampled option sent by v1 of this package', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ 'x-cloud-trace-context': `${TRACE_ID}/12345;op=1` }));

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 1 });
    });

    it('accepts x-cloud-trace-context with trace id only', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ 'x-cloud-trace-context': TRACE_ID }), { useIncomingSpanId: true });

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 0 });
      expect(tracing.spanId).to.match(/^[0-9a-f]{16}$/);
    });

    it('generates a span id when x-cloud-trace-context span id is out of range and useIncomingSpanId is set', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ 'x-cloud-trace-context': `${TRACE_ID}/18446744073709551616;o=1` }), {
        useIncomingSpanId: true,
      });

      expect(tracing).to.include({ traceId: TRACE_ID, flags: 1 });
      expect(tracing.spanId)
        .to.match(/^[0-9a-f]{16}$/)
        .and.not.equal('0000000000000000');
    });

    [
      ['garbage', 'garbage'],
      ['all-zero trace id', `00-00000000000000000000000000000000-${SPAN_ID}-01`],
      ['all-zero parent id', `00-${TRACE_ID}-0000000000000000-01`],
      ['version ff', `ff-${TRACE_ID}-${SPAN_ID}-01`],
      ['short trace id', `00-${TRACE_ID.slice(1)}-${SPAN_ID}-01`],
      ['non-hex trace id', `00-${TRACE_ID.slice(1)}x-${SPAN_ID}-01`],
      ['version 00 with extra fields', `00-${TRACE_ID}-${SPAN_ID}-01-extra`],
      ['non-hex flags', `00-${TRACE_ID}-${SPAN_ID}-zz`],
    ].forEach(([label, traceparent]) => {
      it(`starts a new trace when traceparent has ${label}`, () => {
        const tracing = getTraceIdFromHeader(fakeRequest({ traceparent, tracestate: 'congo=t61rcWkgMzE' }));

        expect(tracing.traceId)
          .to.match(/^[0-9a-f]{32}$/)
          .and.not.equal(TRACE_ID);
        expect(tracing.traceId).to.not.equal('00000000000000000000000000000000');
        expect(tracing.spanId).to.match(/^[0-9a-f]{16}$/);
        expect(tracing).to.have.property('flags', 0);
        expect(tracing).to.not.have.property('tracestate');
      });
    });

    it('falls back to x-cloud-trace-context when traceparent is invalid', () => {
      const tracing = getTraceIdFromHeader(
        fakeRequest({ traceparent: 'garbage', 'x-cloud-trace-context': `${OTHER_TRACE_ID}/12345;o=1`, tracestate: 'congo=t61rcWkgMzE' })
      );

      expect(tracing).to.include({ traceId: OTHER_TRACE_ID, flags: 1, fromHeader: 'x-cloud-trace-context' });
      expect(tracing).to.not.have.property('tracestate');
    });

    it('starts a new trace when x-cloud-trace-context trace id is invalid', () => {
      const tracing = getTraceIdFromHeader(fakeRequest({ 'x-cloud-trace-context': 'traceid/12345;o=1' }));

      expect(tracing.traceId).to.match(/^[0-9a-f]{32}$/);
      expect(tracing).to.have.property('flags', 0);
    });
  });

  describe('getTraceHeadersAsObject', () => {
    it('formats x-cloud-trace-context with decimal span id and sampled option', () => {
      storeTracing({ traceId: TRACE_ID, spanId: '0000000000003039', flags: 1 }, () => {
        expect(getTraceHeadersAsObject()).to.deep.equal({
          'x-cloud-trace-context': `${TRACE_ID}/12345;o=1`,
          traceparent: `00-${TRACE_ID}-0000000000003039-01`,
        });
      });
    });

    it('forwards tracestate', () => {
      storeTracing({ traceId: TRACE_ID, spanId: SPAN_ID, flags: 1, tracestate: 'congo=t61rcWkgMzE' }, () => {
        expect(getTraceHeadersAsObject()).to.have.property('tracestate', 'congo=t61rcWkgMzE');
      });
    });

    it('omits x-cloud-trace-context span id when span id is not hex', () => {
      storeTracing({ traceId: TRACE_ID, spanId: 'span-1', flags: 0 }, () => {
        expect(getTraceHeadersAsObject()).to.have.property('x-cloud-trace-context', `${TRACE_ID};o=0`);
      });
    });
  });

  describe('SpanContext', () => {
    it('runInNewSpanContext(fn, ...args) captures tracing', async () => {
      const res = await new SpanContext('contexttraceid1', undefined, 0).runInNewSpanContext(function track(foo) {
        return new Promise((resolve) => {
          resolve({ foo, traceId: getTraceId(), spanId: getSpanId(), flags: getTracingFlags() });
        });
      }, 'bar');

      expect(res).to.have.property('foo', 'bar');
      expect(res).to.have.property('traceId', 'contexttraceid1');
      expect(res).to.have.property('flags', 0);
      expect(res).to.have.property('spanId').that.is.ok;
    });

    it('runInNewSpanContext with flags = 1 forwards flags', async () => {
      const res = await new SpanContext('contexttraceid1', undefined, 1).runInNewSpanContext(function track(foo) {
        return new Promise((resolve) => {
          resolve({ foo, traceId: getTraceId(), spanId: getSpanId(), flags: getTracingFlags() });
        });
      }, 'bar');

      expect(res).to.have.property('foo', 'bar');
      expect(res).to.have.property('traceId', 'contexttraceid1');
      expect(res).to.have.property('flags', 1);
      expect(res).to.have.property('spanId').that.is.ok;
    });

    it('runInNewSpanContext without flags defaults to 0', async () => {
      const res = await new SpanContext('contexttraceid1').runInNewSpanContext(function track(foo) {
        return new Promise((resolve) => {
          resolve({ foo, traceId: getTraceId(), spanId: getSpanId(), flags: getTracingFlags() });
        });
      }, 'bar');

      expect(res).to.have.property('foo', 'bar');
      expect(res).to.have.property('traceId', 'contexttraceid1');
      expect(res).to.have.property('flags', 0);
      expect(res).to.have.property('spanId').that.is.ok;
    });

    it('new SpanContext() in a sampled trace inherits sampling and tracestate', async () => {
      const res = await new Promise((resolve) =>
        storeTracing({ traceId: TRACE_ID, spanId: SPAN_ID, flags: 1, tracestate: 'congo=t61rcWkgMzE' }, () => {
          resolve(
            new SpanContext().runInNewSpanContext(() => ({
              traceId: getTraceId(),
              flags: getTracingFlags(),
              headers: getTraceHeadersAsObject(),
            }))
          );
        })
      );

      expect(res).to.have.property('traceId', TRACE_ID);
      expect(res).to.have.property('flags', 1);
      expect(res.headers).to.have.property('tracestate', 'congo=t61rcWkgMzE');
    });

    it('attachTraceIdHandler without trace id in a sampled trace inherits sampling', async () => {
      const res = await new Promise((resolve) =>
        storeTracing({ traceId: TRACE_ID, spanId: SPAN_ID, flags: 1 }, () => {
          resolve(attachTraceIdHandler(() => ({ traceId: getTraceId(), flags: getTracingFlags() })));
        })
      );

      expect(res).to.deep.equal({ traceId: TRACE_ID, flags: 1 });
    });

    it('runInTraceContext with throwing handler throws', async () => {
      try {
        await new SpanContext('contexttraceid1').runInNewSpanContext(function track() {
          return new Promise(() => {
            throw new Error('test error');
          });
        }, 'bar');
      } catch (err) {
        // eslint-disable-next-line no-var
        var error = err;
      }

      expect(error.message).to.equal('test error');
    });

    it('runInNewSpanContext in runInNewSpanContext keeps traceId but updates span', async () => {
      const traceId = createTraceId();
      const spanId = createSpanId();

      const res = await new SpanContext(traceId, spanId).runInNewSpanContext(handler, 'bar');

      expect(res).to.have.length(3);

      expect(res[0]).to.have.property('foo', 'bar');
      expect(res[0]).to.have.property('traceId', traceId);
      expect(res[0]).to.have.property('spanId').that.is.ok.and.not.equal(spanId);

      expect(res[1]).to.have.property('foo', 'bar');
      expect(res[1]).to.have.property('traceId', traceId);
      expect(res[1]).to.have.property('spanId').that.is.ok.and.not.equal(res[0].spanId, 'first compared to inner span id');

      expect(res[2]).to.have.property('foo', 'bar');
      expect(res[2]).to.have.property('traceId', traceId);
      expect(res[2]).to.have.property('spanId').that.is.ok.and.equal(res[0].spanId, 'first compared to second span id');

      async function handler(foo1) {
        const tracing = [{ foo: foo1, traceId: getTraceId(), spanId: getSpanId() }];

        await new SpanContext().runInNewSpanContext(function track(foo2) {
          return new Promise((resolve) => {
            tracing.push({ foo: foo2, traceId: getTraceId(), spanId: getSpanId() });
            resolve();
          });
        }, foo1);

        tracing.push({ foo: foo1, traceId: getTraceId(), spanId: getSpanId() });

        return tracing;
      }
    });
  });
});

/**
 * @param {Record<string, string|string[]>} headers
 */
function fakeRequest(headers) {
  return /** @type {any} */ ({ headers });
}
