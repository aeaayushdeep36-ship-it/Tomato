import type { AuthActor, Role } from '../types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function hexDecode(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  // Cloudflare Workers provides crypto.subtle.timingSafeEqual; Node/Vitest falls back to XOR loop.
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: BufferSource, y: BufferSource) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return hexEncode(new Uint8Array(digest));
}

function sortKeysDeep(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toJSON();
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = sortKeysDeep(entry);
    }
  }
  return sorted;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

export async function signJwt(
  actor: AuthActor,
  secret: string,
  ttlSec = 86400,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        sub: actor.id,
        role: actor.role,
        iat: nowSec,
        exp: nowSec + ttlSec,
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput)));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

const VALID_ROLES = new Set<Role>(['customer', 'restaurant', 'rider', 'admin']);

export async function verifyJwt(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<AuthActor | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  let header: { alg?: string };
  let payload: { sub?: string; role?: string; exp?: number };
  try {
    header = JSON.parse(decoder.decode(base64UrlDecode(headerB64)));
    payload = JSON.parse(decoder.decode(base64UrlDecode(payloadB64)));
  } catch {
    return null;
  }

  // Pin HS256 strictly to block alg=none or algorithm confusion.
  if (header.alg !== 'HS256') return null;
  if (!payload.sub || !payload.role || !VALID_ROLES.has(payload.role as Role)) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;

  const key = await importHmacKey(secret);
  const expected = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${headerB64}.${payloadB64}`)),
  );
  let actual: Uint8Array;
  try {
    actual = base64UrlDecode(sigB64);
  } catch {
    return null;
  }
  if (!timingSafeBytesEqual(actual, expected)) return null;
  return { id: payload.sub, role: payload.role as Role };
}

export async function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestampSec}.${rawBody}`)),
  );
  return `t=${timestampSec},v1=${hexEncode(sig)}`;
}

export async function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
  maxSkewSec = 300,
): Promise<{ valid: true; timestampSec: number } | { valid: false; reason: string }> {
  if (!signatureHeader) return { valid: false, reason: 'Missing X-Signature header' };

  const fields = new Map<string, string>();
  for (const part of signatureHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    fields.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }

  const tRaw = fields.get('t');
  const v1Hex = fields.get('v1');
  if (!tRaw || !v1Hex || !/^\d+$/.test(tRaw)) {
    return { valid: false, reason: 'Malformed X-Signature header' };
  }

  const timestampSec = Number(tRaw);
  if (Math.abs(nowSec - timestampSec) > maxSkewSec) {
    return { valid: false, reason: 'Webhook timestamp outside allowed skew window' };
  }

  const providedBytes = hexDecode(v1Hex);
  if (!providedBytes) {
    return { valid: false, reason: 'Invalid hex signature' };
  }

  const key = await importHmacKey(secret);
  const expectedBytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestampSec}.${rawBody}`)),
  );

  if (!timingSafeBytesEqual(providedBytes, expectedBytes)) {
    return { valid: false, reason: 'Signature mismatch' };
  }
  return { valid: true, timestampSec };
}
