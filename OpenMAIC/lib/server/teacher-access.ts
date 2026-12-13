import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export function localTeacherRequest(headers: Headers) {
  const host = headers.get('host') || '';
  const forwarded = headers.get('x-forwarded-for') ?? '';
  return (
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) &&
    !headers.has('cf-ray') &&
    !headers.has('cf-connecting-ip') &&
    !headers.has('cf-access-jwt-assertion') &&
    !headers.has('forwarded') &&
    (!headers.has('x-forwarded-host') || headers.get('x-forwarded-host') === host) &&
    ['', '::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(forwarded)
  );
}

export function learnerScope(email: string) {
  return createHash('sha256').update(email).digest('hex').slice(0, 32);
}

const keys = new Map<string, JWTVerifyGetKey>();

export async function verifiedLearner(
  headers: Headers,
  issuer = process.env.TEACHER_ACCESS_ISSUER,
  audience = process.env.TEACHER_ACCESS_AUD,
  testKeys?: JWTVerifyGetKey,
) {
  const token = headers.get('cf-access-jwt-assertion');
  if (
    !token ||
    !issuer ||
    !audience ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)
  )
    return null;
  let resolve = testKeys ?? keys.get(issuer);
  if (!resolve) {
    resolve = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer));
    keys.set(issuer, resolve);
  }
  try {
    const { payload } = await jwtVerify(token, resolve, {
      algorithms: ['RS256'],
      issuer,
      audience,
      requiredClaims: ['exp', 'email', 'sub'],
    });
    if (payload.type !== 'app' || typeof payload.email !== 'string') return null;
    const email = payload.email.trim().toLowerCase();
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
  } catch {
    return null;
  }
}
