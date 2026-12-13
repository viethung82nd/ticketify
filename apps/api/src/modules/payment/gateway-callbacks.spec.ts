import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { PaymentRateLimiter } from './payment-rate-limiter';
import type { SepayPaymentService } from './sepay/sepay-payment.service';
import { SepayPaymentsController } from './sepay/sepay-payments.controller';

/**
 * What the SePay webhook answers, as seen by SePay. The answer decides whether the
 * gateway calls again: a 500 must stay a 500 (retry), never a "handled" or an API error body that
 * the gateway would read as final. The services' own decisions are tested in their specs.
 */

function response() {
  const res = { status: jest.fn(), json: jest.fn(), end: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

let errors: jest.SpyInstance;
beforeEach(() => {
  errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('POST /payments/sepay/webhook', () => {
  const controller = (webhook: jest.Mock) =>
    new SepayPaymentsController(
      { webhook } as unknown as SepayPaymentService,
      {} as unknown as PaymentRateLimiter,
    );
  const request = (rawBody = Buffer.from('{}')) =>
    ({ rawBody, headers: { 'content-type': 'application/json' } }) as unknown as Request & {
      rawBody: Buffer;
    };

  it('200 {"success": true} once handled, with the raw body and headers passed on', async () => {
    const webhook = jest.fn().mockResolvedValue({ status: 200 });
    const res = response();
    const req = request(Buffer.from('{"id":1}'));
    await controller(webhook).webhook(req, { id: 1 }, res as unknown as Response);
    expect(webhook).toHaveBeenCalledWith({
      body: { id: 1 },
      rawBody: req.rawBody,
      headers: req.headers,
      contentType: 'application/json',
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });

  it('the status the service chose (401, 400, 503) with {"success": false}', async () => {
    for (const status of [401, 400, 503]) {
      const res = response();
      await controller(jest.fn().mockResolvedValue({ status, reason: 'why' })).webhook(
        request(),
        {},
        res as unknown as Response,
      );
      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json).toHaveBeenCalledWith({ success: false, message: 'why' });
    }
  });

  it('an unexpected error is a 500 SePay retries, logged with the transaction id', async () => {
    const res = response();
    await controller(jest.fn().mockRejectedValue(new Error('pool exhausted'))).webhook(
      request(),
      { id: 92704 },
      res as unknown as Response,
    );
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ success: false, message: 'Internal error' });
    expect(errors).toHaveBeenCalledWith(
      'SePay webhook 500 for transaction 92704, nothing written',
      expect.stringContaining('pool exhausted'),
    );
  });

  it('a 500 for a body without an id logs "-"', async () => {
    const res = response();
    await controller(jest.fn().mockRejectedValue(new Error('x'))).webhook(
      request(),
      'garbage',
      res as unknown as Response,
    );
    expect(res.status).toHaveBeenCalledWith(500);
    expect(errors).toHaveBeenCalledWith(
      'SePay webhook 500 for transaction -, nothing written',
      expect.any(String),
    );
  });
});
