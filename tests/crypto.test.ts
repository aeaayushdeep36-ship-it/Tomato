import { describe, expect, it } from 'vitest';
import { signJwt, signWebhookPayload, verifyJwt, verifyWebhookSignature } from '../src/lib/crypto.ts';

describe('JWT & HMAC-SHA256 Webhook Crypto', () => {
  const secret = 'test_jwt_secret';
  const webhookSecret = 'whsec_aiopen_r2_test';

  it('signs and verifies HS256 JWTs and rejects tampered or alg=none tokens', async () => {
    const token = await signJwt({ id: 'cust_1', role: 'customer' }, secret, 3600, 1_700_000_000);
    const actor = await verifyJwt(token, secret, 1_700_000_100);
    expect(actor).toEqual({ id: 'cust_1', role: 'customer' });

    // Expired token rejected
    expect(await verifyJwt(token, secret, 1_700_004_000)).toBeNull();

    // Wrong secret rejected
    expect(await verifyJwt(token, 'wrong_secret', 1_700_000_100)).toBeNull();

    // alg=none attack rejected
    const noneHeader = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const parts = token.split('.');
    expect(await verifyJwt(`${noneHeader}.${parts[1]}.`, secret, 1_700_000_100)).toBeNull();
  });

  it('verifies valid webhook signature and rejects forged or stale replay signatures', async () => {
    const body = JSON.stringify({
      id: 'wh_1',
      type: 'payment.succeeded',
      data: { order_id: 'ord_1', amount: 350 },
    });
    const nowSec = 1_735_080_000;
    const header = await signWebhookPayload(body, webhookSecret, nowSec);

    const ok = await verifyWebhookSignature(body, header, webhookSecret, nowSec + 10);
    expect(ok).toEqual({ valid: true, timestampSec: nowSec });

    // Tampered payload rejected
    const tampered = await verifyWebhookSignature(body + ' ', header, webhookSecret, nowSec + 10);
    expect(tampered.valid).toBe(false);

    // Stale timestamp (>300s skew) rejected
    const stale = await verifyWebhookSignature(body, header, webhookSecret, nowSec + 301);
    expect(stale.valid).toBe(false);

    // Wrong secret rejected
    const wrong = await verifyWebhookSignature(body, header, 'wrong_secret', nowSec + 10);
    expect(wrong.valid).toBe(false);
  });
});
