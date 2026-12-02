/**
 * Sanaa TypeScript SDK: a thin, dependency-free client for the Sanaa API, plus webhook signature verification.
 * Works in Node 18+, Deno, Bun, Cloudflare Workers and browsers (use a test key, never a live key, in a browser).
 *
 *   import { Sanaa } from './index'
 *   const sanaa = new Sanaa({ apiKey: process.env.SANAA_KEY! })
 *   const tenant = await sanaa.tenants.create({ external_id: 'customer_1042', booking_backend: 'sandbox' })
 *   await sanaa.tenants.provision(tenant.id)
 */

export type Environment = 'test' | 'live'
export type BookingBackend = 'partner' | 'native' | 'sandbox'
export type Tone = 'warm_casual' | 'professional_formal' | 'upbeat_energetic'
export type WebhookEventType =
  | 'call.started' | 'call.ended' | 'booking.created' | 'booking.rescheduled' | 'booking.cancelled'
  | 'transfer.requested' | 'waitlist.added' | 'tenant.provisioned'

export interface Tenant { id: string; external_id: string | null; environment: Environment; booking_backend: BookingBackend; status: string; active?: boolean; phone_number?: string | null; created?: boolean }
export interface TenantDetail extends Tenant { business: { name: string | null; timezone: string | null }; config: { tone: Tone; transfer_number: string; after_hours_booking: boolean; waitlist_enabled: boolean; waitlist_offer_alt_date: boolean } }
export interface CreateTenantInput { external_id: string; booking_backend?: BookingBackend; business?: NativeBusiness; transfer_number?: string; tone?: Tone }
export interface TenantSettings { tone?: Tone; transfer_number?: string; after_hours_booking?: boolean; waitlist_enabled?: boolean; waitlist_offer_alt_date?: boolean }
export type DayHours = { open: string; close: string } | { closed: true }
export interface NativeBusiness {
  business_name: string; timezone: string; hours: Record<string, DayHours>
  services: { id?: string; name: string; duration_minutes: number; price?: number; description?: string }[]
  staff: { id?: string; name: string; hours?: Record<string, DayHours> | null; service_ids?: string[] | null }[]
  faqs?: { question: string; answer: string }[]
  policies?: { cancellation_cutoff_minutes?: number; min_booking_lead_minutes?: number; store_policy?: string }
}
export interface Connector { baseUrl: string; timeoutMs: number; enabled: boolean; lastTestedAt: string | null; lastTestPassed: boolean | null; secret?: string }
export interface WebhookEndpoint { id: string; url: string; events: string[]; enabled?: boolean; created_at?: string; secret?: string }
export interface WebhookDelivery { id: string; endpoint_id: string; event_id: string; event_type: string; status: 'pending' | 'sending' | 'delivered' | 'failed'; attempts: number; last_status_code: number | null; last_error: string | null; next_attempt_at: string | null; delivered_at: string | null; created_at: string }
export interface Call { id: string; tenant_id: string; external_id: string | null; direction: string; status: string | null; duration_seconds: number | null; billable_minutes: number | null; outcome: string | null; summary: string | null; started_at: string | null; ended_at: string | null; transcript?: string | null; transcript_complete?: boolean }
export interface Page<T> { data: T[]; has_more?: boolean; next_cursor?: string | null }
export interface Usage { from: string; to: string; totals: { kind: string; unit: string; quantity: number }[]; by_tenant: { tenant_id: string; external_id: string | null; usage: { kind: string; quantity: number }[] }[] }
export interface NumberResult { tenant_id: string; phone_number: string; status: 'active'; already_assigned: boolean; mode: 'new' | 'forward'; forwarding_instructions?: string }
export interface WebhookEvent<T = Record<string, unknown>> { id: string; type: WebhookEventType; api_version: string; created: number; data: T }

export class SanaaError extends Error {
  constructor(public readonly status: number, public readonly type: string, message: string, public readonly requestId: string | null) {
    super(message)
    this.name = 'SanaaError'
  }
}

export interface SanaaOptions {
  apiKey: string
  /** Default https://api.getsanaa.com */
  baseUrl?: string
  /** Use your own fetch (tests, proxies). Default: the global fetch. */
  fetch?: typeof fetch
  /** Milliseconds before a request is abandoned. Default 30000. */
  timeoutMs?: number
}

export class Sanaa {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(private readonly options: SanaaOptions) {
    if (!options.apiKey || !/^sk_(test|live)_/.test(options.apiKey)) throw new Error('apiKey must be a Sanaa key starting with sk_test_ or sk_live_')
    this.baseUrl = (options.baseUrl ?? 'https://api.getsanaa.com').replace(/\/$/, '')
    this.fetchImpl = options.fetch ?? fetch
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  /** test or live, from the key. */
  get environment(): Environment { return this.options.apiKey.startsWith('sk_live_') ? 'live' : 'test' }

  private async request<T>(method: string, path: string, opts: { body?: unknown; query?: Record<string, string | number | undefined> } = {}): Promise<T> {
    const q = Object.entries(opts.query ?? {}).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
    const res = await this.fetchImpl(`${this.baseUrl}${path}${q ? `?${q}` : ''}`, {
      method,
      headers: { authorization: `Bearer ${this.options.apiKey}`, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const json = await res.json().catch(() => ({})) as { error?: { type?: string; message?: string; request_id?: string } }
    if (!res.ok) throw new SanaaError(res.status, json.error?.type ?? 'error', json.error?.message ?? `Request failed with ${res.status}`, json.error?.request_id ?? res.headers.get('Sanaa-Request-Id'))
    return json as T
  }

  readonly tenants = {
    list: () => this.request<{ data: Tenant[] }>('GET', '/api/v1/tenants'),
    /** Sending the same external_id again returns the existing tenant. */
    create: (input: CreateTenantInput) => this.request<Tenant>('POST', '/api/v1/tenants', { body: input }),
    get: (id: string) => this.request<TenantDetail>('GET', `/api/v1/tenants/${encodeURIComponent(id)}`),
    /** Settings take effect after provision(). */
    update: (id: string, settings: TenantSettings) => this.request<{ tenant: TenantDetail; needs_provision: boolean }>('PATCH', `/api/v1/tenants/${encodeURIComponent(id)}`, { body: settings }),
    /** Creates or refreshes the receptionist. Safe to repeat. */
    provision: (id: string) => this.request<{ id: string; status: string; ready: boolean }>('POST', `/api/v1/tenants/${encodeURIComponent(id)}/provision`, { body: {} }),
    /** Live keys and live tenants only. Limited per organization. */
    assignNumber: (id: string, input: { mode?: 'new' | 'forward'; area_code?: string; state?: string } = {}) => this.request<NumberResult>('POST', `/api/v1/tenants/${encodeURIComponent(id)}/number`, { body: input }),
  }

  readonly numbers = {
    search: (input: { area_code?: string; state?: string } = {}) => this.request<{ data: { phone_number: string }[] }>('GET', '/api/v1/numbers/search', { query: input }),
  }

  readonly connector = {
    get: () => this.request<Connector>('GET', '/api/v1/connector'),
    /** The signing secret is in the response only when it is created or rotated. */
    set: (input: { base_url: string; timeout_ms?: number; rotate_secret?: boolean }) => this.request<Connector>('PUT', '/api/v1/connector', { body: input }),
    test: () => this.request<{ passed: boolean; failedRequired: number; warnings: number; steps: { id: string; title: string; required: boolean; passed: boolean; detail: string }[] }>('POST', '/api/v1/connector/test'),
  }

  readonly webhooks = {
    list: () => this.request<{ data: WebhookEndpoint[] }>('GET', '/api/v1/webhook_endpoints'),
    /** The signing secret is returned once. */
    create: (input: { url: string; events: (WebhookEventType | '*')[] }) => this.request<WebhookEndpoint & { secret: string }>('POST', '/api/v1/webhook_endpoints', { body: input }),
    delete: (id: string) => this.request<{ deleted: boolean }>('DELETE', `/api/v1/webhook_endpoints/${encodeURIComponent(id)}`),
    deliveries: (query: { status?: WebhookDelivery['status']; endpoint_id?: string; limit?: number } = {}) => this.request<{ data: WebhookDelivery[] }>('GET', '/api/v1/webhook_deliveries', { query }),
    replay: (deliveryId: string) => this.request<{ queued: boolean }>('POST', `/api/v1/webhook_deliveries/${encodeURIComponent(deliveryId)}/replay`),
  }

  readonly calls = {
    list: (query: { tenant_id?: string; limit?: number; starting_after?: string } = {}) => this.request<Page<Call>>('GET', '/api/v1/calls', { query }),
    /** The transcript needs a key with the calls:transcripts scope. */
    get: (id: string) => this.request<Call>('GET', `/api/v1/calls/${encodeURIComponent(id)}`),
    /** Every call, following the cursor. */
    async *all(this: { list: (q: { tenant_id?: string; limit?: number; starting_after?: string }) => Promise<Page<Call>> }, query: { tenant_id?: string } = {}): AsyncGenerator<Call> {
      let cursor: string | undefined
      do {
        const page = await this.list({ ...query, limit: 100, starting_after: cursor })
        for (const c of page.data) yield c
        cursor = page.has_more ? page.next_cursor ?? undefined : undefined
      } while (cursor)
    },
  }

  readonly usage = {
    get: (range: { from: string; to: string }) => this.request<Usage>('GET', '/api/v1/usage', { query: range }),
  }
}

// ── Webhook verification ─────────────────────────────────────────────────

const enc = new TextEncoder()
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')

/**
 * Checks a webhook delivery. Pass the RAW request body (not parsed JSON), the Sanaa-Signature and Sanaa-Timestamp headers,
 * and your endpoint's secret. Returns the parsed event, or throws. Uses the Web Crypto API, so it works everywhere.
 */
export async function verifyWebhook(rawBody: string, signature: string | null, timestamp: string | null, secret: string, opts: { toleranceSeconds?: number; nowSeconds?: number } = {}): Promise<WebhookEvent> {
  if (!signature || !timestamp) throw new Error('Missing Sanaa-Signature or Sanaa-Timestamp')
  const ts = Number(timestamp)
  if (!Number.isInteger(ts)) throw new Error('Malformed Sanaa-Timestamp')
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000)
  if (Math.abs(now - ts) > (opts.toleranceSeconds ?? 300)) throw new Error('Timestamp outside the allowed window')
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expected = `v1=${hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${ts}.${rawBody}`)))}`
  // Constant-time comparison.
  let diff = expected.length ^ signature.length
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (signature.charCodeAt(i) || 0)
  if (diff !== 0) throw new Error('Signature does not match')
  return JSON.parse(rawBody) as WebhookEvent
}
