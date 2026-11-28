import { setTimeout as delay } from 'node:timers/promises';
import { isRecord } from '@complianx/contracts/report-generation';

const path = '/api/internal/aiki/report-generation';
const maxRetryAfterMs = 30_000;

const permanentCodes = [
  'INVALID_DOCUMENT_OUTPUT',
  'DOCUMENT_VALIDATION_FAILED',
  'READINESS_BLOCKED',
  'PAYWALL',
  'GENERATION_STOPPED',
  'GENERATION_SCOPE_MISMATCH',
  'GENERATION_DEPENDENCY_MISSING',
  'MODEL_CONFIGURATION',
] as const;

export type InternalFailureCode =
  | (typeof permanentCodes)[number]
  | 'INTERNAL_CONTRACT'
  | 'INTERNAL_REQUEST_REJECTED'
  | 'UPSTREAM_RATE_LIMITED';

export type InternalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: InternalFailureCode };

export class TransientInternalError extends Error {
  constructor(status?: number) {
    super(
      status
        ? `Internal generation service returned HTTP ${status}`
        : 'Internal generation service did not respond',
    );
    this.name = 'TransientInternalError';
  }
}

export class InternalReportClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  /** Preserve the timeout and return value of the original V1 task. */
  async generateV1(input: object) {
    const response = await this.request('', input);
    if (!response.ok) {
      const failure: unknown = await response.json().catch(() => null);
      if (isRecord(failure) && failure.code === 'INVALID_DOCUMENT_OUTPUT') {
        throw new Error(
          'The model returned invalid document content. Retry generation after reviewing the inputs.',
        );
      }
      throw new Error(`Report generation API failed with ${response.status}`);
    }
    await response.text();
  }

  async stage<T>(
    stage: string,
    input: { generationId: string },
    accepts: (value: unknown) => value is T,
    timeoutMs: number,
  ): Promise<InternalResult<T>> {
    let response: Response;
    let body: string;
    try {
      response = await this.request(
        `/v2/${stage}`,
        input,
        timeoutMs,
        input.generationId,
      );
      body = await response.text();
    } catch {
      // Request failures can include a lost response after a committed write.
      throw new TransientInternalError();
    }
    const data = parseJson(body);
    if (response.ok)
      return accepts(data)
        ? { ok: true, value: data }
        : { ok: false, code: 'INTERNAL_CONTRACT' };
    const busy =
      response.status === 409 && isRecord(data) && data.code === 'STEP_BUSY';
    const transient =
      (stage === 'generate-section' &&
        response.status === 422 &&
        isRecord(data) &&
        data.code === 'INVALID_DOCUMENT_OUTPUT') ||
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500 ||
      busy;
    if (transient) {
      const wait = retryAfterMs(response.headers.get('retry-after'));
      if (wait > maxRetryAfterMs && response.status === 429)
        return { ok: false, code: 'UPSTREAM_RATE_LIMITED' };
      if (wait > 0)
        await delay(Math.min(busy ? timeoutMs : maxRetryAfterMs, wait));
      throw new TransientInternalError(response.status);
    }
    const code = permanentCodes.find(
      (entry) => isRecord(data) && data.code === entry,
    );
    return { ok: false, code: code ?? 'INTERNAL_REQUEST_REJECTED' };
  }

  private request(
    suffix: string,
    input: object,
    timeoutMs?: number,
    correlationId?: string,
  ) {
    return this.fetcher(new URL(path + suffix, this.baseUrl), {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        ...(correlationId ? { 'x-generation-id': correlationId } : {}),
      },
      body: JSON.stringify(input),
      signal:
        timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs),
    });
  }
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function retryAfterMs(value: string | null) {
  if (!value) return 0;
  const parsed = /^\d+$/.test(value)
    ? Number(value) * 1_000
    : Date.parse(value) - Date.now();
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export function required(key: string) {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

export function workerInternalApi() {
  return new InternalReportClient(
    required('API_INTERNAL_URL'),
    required('AIKI_SERVICE_TOKEN'),
  );
}
