import 'dotenv/config';
import crypto from 'crypto';
const configuredSecret=process.env.JWT_SECRET_KEY;
if(process.env.NODE_ENV==='production' && (!configuredSecret || configuredSecret.length<32 || /CHANGE_ME|YOUR_/i.test(configuredSecret))) throw new Error('Production requires a random JWT_SECRET_KEY (32+ characters)');

// Never hardcode real secrets; use env or CSPRNG ephemeral key on boot.
const JWT_SECRET =
  process.env.JWT_SECRET_KEY && process.env.JWT_SECRET_KEY.length >= 32 && !/CHANGE_ME|YOUR_/i.test(process.env.JWT_SECRET_KEY)
    ? process.env.JWT_SECRET_KEY
    : crypto.randomBytes(48).toString('hex');

const JWT_ISSUER = 'twiggy-genie';
const JWT_AUDIENCE = 'twiggy-genie-api';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function unbase64url(input: string): string {
  let str = input.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4 !== 0) str += '=';
  return Buffer.from(str, 'base64').toString('utf8');
}

export interface TokenPayload {
  sub: string;
  email: string;
  is_evaluation: boolean;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export function signToken(userId: string, email: string, isEvaluation: boolean, ttlSeconds = 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: TokenPayload = {
    sub: userId,
    email,
    is_evaluation: isEvaluation,
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    iat: now,
    exp: now + ttlSeconds,
  };
  const body = base64url(JSON.stringify(payload));
  const signature = base64url(
    crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = base64url(
      crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest()
    );
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(unbase64url(body)) as TokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (payload.iss !== JWT_ISSUER || payload.aud !== JWT_AUDIENCE) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (!payload.sub) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sha256Hex(data: unknown): string {
  const canonical = typeof data === 'string' ? data : JSON.stringify(data, Object.keys(data as object).sort());
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function canonicalDigest(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(stableSort(obj))).digest('hex');
}

function stableSort(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSort);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = stableSort((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}
