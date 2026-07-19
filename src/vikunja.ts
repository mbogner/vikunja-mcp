import type { Env } from './env.js';

export class VikunjaError extends Error {
  constructor(public status: number, public body: string, public endpoint: string) {
    super(`Vikunja ${status} on ${endpoint}: ${body.slice(0, 240)}`);
  }
}

type QueryVal = string | number | boolean | string[] | undefined;

export class VikunjaClient {
  constructor(private env: Env, private maxRetries = 3) {}

  get defaults() {
    return { baseUrl: this.env.baseUrl, defaultProjectId: this.env.defaultProjectId };
  }

  async request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    opts: { query?: Record<string, QueryVal>; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(this.env.baseUrl + '/api/v1' + path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) url.searchParams.append(k, String(item));
        } else {
          url.searchParams.set(k, String(v));
        }
      }
    }

    let attempt = 0;
    let lastErr: unknown;
    while (attempt <= this.maxRetries) {
      try {
        const res = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.env.apiToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: opts.body == null ? undefined : JSON.stringify(opts.body),
        });

        if (res.status === 429 || res.status >= 500) {
          if (attempt < this.maxRetries) {
            const retryAfter = Number(res.headers.get('retry-after') ?? '0');
            const delay = retryAfter > 0 ? retryAfter * 1000 : 400 * Math.pow(2, attempt);
            await sleep(delay);
            attempt++;
            continue;
          }
        }

        const text = await res.text();
        if (!res.ok) {
          throw new VikunjaError(res.status, text, `${method} ${path}`);
        }
        if (!text) return undefined as T;
        try {
          return JSON.parse(text) as T;
        } catch {
          return text as unknown as T;
        }
      } catch (e) {
        lastErr = e;
        if (e instanceof VikunjaError) throw e;
        if (attempt >= this.maxRetries) break;
        await sleep(400 * Math.pow(2, attempt));
        attempt++;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const ZERO_TIME = '0001-01-01T00:00:00Z';
export function isZeroTime(s: string | null | undefined): boolean {
  return !s || s === ZERO_TIME || s.startsWith('0001-01-01');
}

export function isoToDay(s: string | null | undefined): string | null {
  if (isZeroTime(s)) return null;
  return s!.slice(0, 10);
}

export function isoToMs(s: string | null | undefined): number | null {
  if (isZeroTime(s)) return null;
  const t = Date.parse(s!);
  return Number.isFinite(t) ? t : null;
}

export function todayLocalDateStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Returns an ISO timestamp anchored at 12:00 UTC on the resolved calendar day.
// We use noon-UTC (not local midnight) so the date survives ±12h timezone
// shifts client- or server-side — both the local owner (Europe/Vienna) and
// the Vikunja server (configured GMT) read back the same calendar day.
export function isoLocalMidnight(dayRef: string): string | null {
  let y: number;
  let m: number;
  let d: number;
  if (dayRef === 'today' || dayRef === 'tomorrow' || dayRef === 'yesterday') {
    const now = new Date();
    if (dayRef === 'tomorrow') now.setDate(now.getDate() + 1);
    if (dayRef === 'yesterday') now.setDate(now.getDate() - 1);
    y = now.getFullYear();
    m = now.getMonth() + 1;
    d = now.getDate();
  } else {
    const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayRef);
    if (!ymd) return null;
    y = Number(ymd[1]);
    m = Number(ymd[2]);
    d = Number(ymd[3]);
  }
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${y}-${mm}-${dd}T12:00:00Z`;
}
