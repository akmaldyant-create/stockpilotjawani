/** Percobaan total, termasuk panggilan pertama. Satu retry saja. */
export const PRISMA_MAX_ATTEMPTS = 2;

const RETRY_BASE_MS = 200;

const RETRYABLE_CODES = new Set(["P1001", "P1017", "ECONNREFUSED", "ECONNRESET"]);

const NON_RETRYABLE_CODES = new Set(["P1002", "P1008", "P2024", "P2028"]);

function readCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const record = error as { code?: unknown; errorCode?: unknown };
  if (typeof record.code === "string") return record.code;
  if (typeof record.errorCode === "string") return record.errorCode;
  return "";
}

function readMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

function matchesConnectionFailure(error: unknown): boolean {
  const code = readCode(error);
  if (RETRYABLE_CODES.has(code)) return true;
  const message = readMessage(error);
  return (
    /ECONNREFUSED/i.test(message) ||
    /ECONNRESET/i.test(message) ||
    /connection refused/i.test(message) ||
    /connection reset/i.test(message) ||
    /can't reach database server/i.test(message) ||
    /server (?:has )?closed the connection/i.test(message) ||
    /connection terminated unexpectedly/i.test(message)
  );
}

function isTimeoutOrPoolError(error: unknown): boolean {
  const code = readCode(error);
  if (NON_RETRYABLE_CODES.has(code)) return true;
  const message = readMessage(error);
  return /timeout|timed out/i.test(message) || /\bpool\b/i.test(message);
}

/**
 * Hanya putus koneksi yang boleh diulang (P1001/P1017/ECONNREFUSED/reset).
 * Timeout statement dan connection pool tidak diulang — itu yang memperparah beban saat DB lambat.
 */
export function isRetryableConnectionError(error: unknown, depth = 0): boolean {
  if (!error || depth > 3) return false;
  if (RETRYABLE_CODES.has(readCode(error))) return true;
  if (isTimeoutOrPoolError(error)) return false;
  if (matchesConnectionFailure(error)) return true;
  if (typeof error === "object" && "cause" in error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause && cause !== error) return isRetryableConnectionError(cause, depth + 1);
  }
  return false;
}

/** Backoff eksponensial + jitter penuh di rentang [base, base * 2). */
export function connectionRetryDelayMs(failedAttempt: number, random: () => number = Math.random): number {
  const exponential = RETRY_BASE_MS * 2 ** Math.max(0, failedAttempt - 1);
  const jitter = Math.floor(random() * exponential);
  return exponential + jitter;
}

type RetryOptions = {
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
};

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function withConnectionRetry<T>(operation: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? PRISMA_MAX_ATTEMPTS;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isRetryableConnectionError(error)) throw error;
      await sleep(connectionRetryDelayMs(attempt, random));
    }
  }

  throw lastError;
}
