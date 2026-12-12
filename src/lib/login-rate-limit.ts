interface LoginAttemptBucket {
  attempts: number;
  windowStartedAt: number;
  lockedUntil: number;
}

const LOGIN_WINDOW_SEC = 15 * 60;
const LOGIN_LOCK_SEC = 15 * 60;
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_BUCKETS = 1000;

const loginBuckets = new Map<string, LoginAttemptBucket>();

function pruneBuckets(nowSec: number) {
  if (loginBuckets.size <= MAX_BUCKETS) return;
  for (const [key, entry] of loginBuckets.entries()) {
    if (nowSec - entry.windowStartedAt >= LOGIN_WINDOW_SEC && entry.lockedUntil <= nowSec) {
      loginBuckets.delete(key);
    }
  }
  while (loginBuckets.size > MAX_BUCKETS) {
    const oldest = loginBuckets.keys().next().value;
    if (!oldest) break;
    loginBuckets.delete(oldest);
  }
}

export function isLoginRateLimited(email: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const key = email.trim().toLowerCase();
  if (!key) return false;
  const entry = loginBuckets.get(key);
  if (!entry) return false;
  if (entry.lockedUntil > nowSec) return true;
  if (nowSec - entry.windowStartedAt >= LOGIN_WINDOW_SEC) {
    loginBuckets.delete(key);
  }
  return false;
}

export function recordLoginFailure(email: string, nowSec = Math.floor(Date.now() / 1000)): void {
  const key = email.trim().toLowerCase();
  if (!key) return;
  pruneBuckets(nowSec);
  const existing = loginBuckets.get(key);
  if (!existing || nowSec - existing.windowStartedAt >= LOGIN_WINDOW_SEC) {
    loginBuckets.set(key, { attempts: 1, windowStartedAt: nowSec, lockedUntil: 0 });
    return;
  }
  const attempts = existing.attempts + 1;
  const lockedUntil = attempts >= MAX_LOGIN_ATTEMPTS ? nowSec + LOGIN_LOCK_SEC : existing.lockedUntil;
  loginBuckets.set(key, {
    attempts,
    windowStartedAt: existing.windowStartedAt,
    lockedUntil,
  });
}

export function clearLoginFailures(email: string): void {
  const key = email.trim().toLowerCase();
  if (key) loginBuckets.delete(key);
}

export function clearLoginRateLimitForTests(): void {
  loginBuckets.clear();
}
