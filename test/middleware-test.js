import { Writable } from 'node:stream';

import express from 'express';
import request from 'supertest';
import nock from 'nock';
import pino from 'pino';

import compose, { middleware, getTraceHeadersAsObject, getLogTrace } from '@aller/pino-gcp-transport';

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

describe('middleware', () => {
  /** @type {express.Application} */
  let app;
  /** @type {pino.Logger} */
  let logger;

  const logMessages = [];
  before(() => {
    const destination = new Writable({
      autoDestroy: true,
      objectMode: true,
      write(chunk, _encoding, callback) {
        logMessages.push(chunk);
        callback();
      },
    });

    logger = pino(
      {
        level: 'trace',
        mixin() {
          return { ...getLogTrace('aller-project-1') };
        },
      },
      compose({ projectId: 'aller-project-1', destination })
    );

    app = express();
    app.use(middleware());

    app.get('/downstream', async (req, res, next) => {
      try {
        logger.debug('foo');
        await fetch('https://example.local', {
          method: 'GET',
          headers: {
            ...getTraceHeadersAsObject(req.query.flags ? Number(req.query.flags) : undefined),
          },
        });
        res.send({});
      } catch (err) {
        next(err);
      }
    });

    app.use('/log/request', (req, res) => {
      logger.info(req);
      res.send({});
    });

    app.get('/log/error', (req, res) => {
      logger.error(new Error(String(req.query.message ?? 'expected')));
      res.send({});
    });

    app.use((err, _req, res, next) => {
      if (!(err instanceof Error)) return next();

      logger.error(err);
      res.status(500).send({ message: err.message });
    });
  });

  after(() => {
    nock.cleanAll();
  });

  describe('trace headers', () => {
    it('request without trace headers forwards new trace headers to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').expect(200);

      const { headers } = await downstreamCall;

      expect(headers).to.have.property('traceparent');
      expect(headers).to.have.property('x-cloud-trace-context');
    });

    it('request with legacy X-Cloud-Trace-Context header forwards trace headers to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('X-Cloud-Trace-Context', `${TRACE_ID}/12345;o=0`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('x-cloud-trace-context')
        .that.match(new RegExp(`^${TRACE_ID}/\\d+;o=0$`));

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`));
    });

    it('request with legacy sampled X-Cloud-Trace-Context header forwards trace headers to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('X-Cloud-Trace-Context', `${TRACE_ID}/12345;o=1`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-01$`));

      expect(headers)
        .to.have.property('x-cloud-trace-context')
        .that.match(new RegExp(`^${TRACE_ID}/\\d+;o=1$`));
    });

    it('request with legacy X-Cloud-Trace-Context without op flags sets sampled option to 0', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('X-Cloud-Trace-Context', `${TRACE_ID}/12345`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('x-cloud-trace-context')
        .that.match(new RegExp(`^${TRACE_ID}/\\d+;o=0$`));

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`));
    });

    it('request with legacy X-Cloud-Trace-Context with malformed flags sets sampled option to 0', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('X-Cloud-Trace-Context', `${TRACE_ID}/12345;pop=malformed`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('x-cloud-trace-context')
        .that.match(new RegExp(`^${TRACE_ID}/\\d+;o=0$`));

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`));
    });

    it('request with legacy X-Cloud-Trace-Context with NaN option sets flags to 0', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('X-Cloud-Trace-Context', `${TRACE_ID}/12345;o=malformed`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('x-cloud-trace-context')
        .that.match(new RegExp(`^${TRACE_ID}/\\d+;o=0$`));

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`));
    });

    it('request with traceparent header forwards trace headers to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-00`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`));
    });

    it('request with traceparent and tracestate forwards tracestate to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app)
        .get('/downstream')
        .set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-01`)
        .set('tracestate', 'congo=t61rcWkgMzE')
        .expect(200);

      const { headers } = await downstreamCall;

      expect(headers).to.have.property('tracestate', 'congo=t61rcWkgMzE');
    });

    it('settings trace flags to 1 forwards trace headers with flags to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-00`).query({ flags: '1' }).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-01$`));
    });

    it('sampled traceparent forwards sampled to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-01`).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-01$`));
    });

    it('settings trace flags to 16 forwards trace headers with flags to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-00`).query({ flags: 17 }).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-11$`));
    });

    it('settings trace flags above 255 uses default trace flags to downstream calls', async () => {
      const downstreamCall = new Promise((resolve) =>
        nock('https://example.local')
          .get('/')
          .reply(function reply() {
            resolve({ headers: this.req.headers });
            return [200, {}];
          })
      );

      await request(app).get('/downstream').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-00`).query({ flags: '256' }).expect(200);

      const { headers } = await downstreamCall;

      expect(headers)
        .to.have.property('traceparent')
        .that.match(new RegExp(`^00-${TRACE_ID}-[0-9a-f]{16}-00$`));
    });
  });

  describe('logging', () => {
    it('logs calls with trace keys', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app).get('/downstream').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-00`).query({ flags: '256' }).expect(200);

      const msg = logMessages.pop();

      expect(msg).to.deep.include({ message: 'foo', 'logging.googleapis.com/trace': `projects/aller-project-1/traces/${TRACE_ID}` });
    });

    it('logs calls with trace keys regardless of trace header casing', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app).get('/downstream').set('TraceParent', `00-${TRACE_ID}-${SPAN_ID}-00`).query({ flags: '256' }).expect(200);

      const msg = logMessages.pop();

      expect(msg).to.deep.include({ message: 'foo', 'logging.googleapis.com/trace': `projects/aller-project-1/traces/${TRACE_ID}` });
    });

    it('logging request maps request to logging httpRequest', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app)
        .get('/log/request')
        .set('x-forwarded-proto', 'https')
        .set('x-forwarded-host', 'aller.local')
        .set('user-agent', 'curl')
        .set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-00`)
        .expect(200);

      const logMsg = logMessages.pop();

      /** @type {import('../types/transformation.js').IHttpRequest} */
      const logReq = logMsg.httpRequest;

      expect(logReq).to.deep.equal({
        requestMethod: 'GET',
        protocol: 'https',
        requestUrl: '/log/request',
        userAgent: 'curl',
      });
    });

    it('logging request maps request method POST to logging httpRequest', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app).post('/log/request').expect(200);

      const logMsg = logMessages.pop();

      /** @type {import('../types/transformation.js').IHttpRequest} */
      const logReq = logMsg.httpRequest;

      expect(logReq).to.have.property('requestMethod', 'POST');
    });

    it('logging request without message composes message from request', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app).post('/log/request').expect(200);

      expect(logMessages.pop()).to.have.property('message', 'POST /log/request');
    });

    it('logging error maps error message to message', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app).get('/log/error').query({ message: 'unexpected' }).expect(200);

      const logMsg = logMessages.pop();

      expect(logMsg).to.have.property('message', 'unexpected');
    });

    it('logging error maps error stack sourceLocation', async () => {
      nock('https://example.local').get('/').reply(200, {});

      await request(app).get('/log/error').query({ message: 'unexpected' }).expect(200);

      const logMsg = logMessages.pop();

      expect(logMsg).to.have.property('logging.googleapis.com/sourceLocation');
      expect(logMsg['logging.googleapis.com/sourceLocation']).to.have.property('file').that.is.ok;
      expect(logMsg['logging.googleapis.com/sourceLocation']).to.have.property('line').that.is.a('number');
    });
  });
  describe('useIncomingSpanId option', () => {
    it('logs and forwards the incoming span id', async () => {
      const optionApp = express();
      optionApp.use(middleware({ useIncomingSpanId: true }));
      optionApp.get('/', (_req, res) => {
        res.send({ log: getLogTrace('aller-project-1'), headers: getTraceHeadersAsObject() });
      });

      const { body } = await request(optionApp).get('/').set('traceparent', `00-${TRACE_ID}-${SPAN_ID}-01`).expect(200);

      expect(body.log).to.have.property('logging.googleapis.com/spanId', SPAN_ID);
      expect(body.headers).to.have.property('traceparent', `00-${TRACE_ID}-${SPAN_ID}-01`);
    });
  });
});
