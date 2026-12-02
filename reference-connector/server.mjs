// Sanaa Booking Connector — reference implementation.
//
// A complete, dependency-free example of the connector contract
// (https://getsanaa.com/docs/connector). It keeps everything in memory, so use it to learn
// the contract and to pass the conformance check, then replace the storage
// functions with calls into your own booking system.
//
//   SANAA_CONNECTOR_SECRET=csec_... node server.mjs
//
// What it demonstrates:
//   - verifying the request signature and rejecting stale timestamps
//   - an Idempotency-Key on every state-changing call
//   - conflict handling (HTTP 409) on a taken slot
//   - clean 4xx errors instead of crashes
//   - `test: true` requests use a separate in-memory calendar

import http from 'node:http'
import { createHmac, timingSafeEqual } from 'node:crypto'

const SLOT_MINUTES = 30
const OPEN_HOUR = 9
const CLOSE_HOUR = 17
const TOLERANCE_SECONDS = 300

const SERVICES = [
  { id: 'svc-haircut', name: 'Haircut', duration_minutes: 30, price: 30 },
  { id: 'svc-colour', name: 'Colour', duration_minutes: 90, price: 90 },
]
const STAFF = [{ id: 'staff-1', name: 'Sam' }]

const pad = n => String(n).padStart(2, '0')

function spoken(iso) {
  const d = new Date(iso)
  const h = d.getUTCHours()
  const m = d.getUTCMinutes()
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${m ? ':' + pad(m) : ''} ${h >= 12 ? 'PM' : 'AM'}`
}

export function verifySignature(secret, rawBody, signature, timestamp, nowSeconds) {
  if (!signature || !timestamp) return false
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > TOLERANCE_SECONDS) return false
  const expected = Buffer.from('v1=' + createHmac('sha256', secret).update(`${ts}.${rawBody}`, 'utf8').digest('hex'))
  const received = Buffer.from(signature)
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export function createReferenceConnector({ secret, now = () => Date.now() }) {
  // One in-memory calendar per mode: test requests never touch the live one.
  const calendars = { live: { bookings: [], holds: [], waitlist: [], idem: new Map(), n: 1 }, test: { bookings: [], holds: [], waitlist: [], idem: new Map(), n: 1 } }

  const taken = (cal, startsAt) => cal.bookings.some(b => b.status === 'confirmed' && b.starts_at === startsAt)

  function handle(op, args, cal) {
    switch (op) {
      case 'business-profile':
        return [200, {
          business_name: 'Reference Studio', timezone: 'UTC', services: SERVICES, staff: STAFF,
          hours: Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map(d => [d, { open: '09:00', close: '17:00' }]).concat([['saturday', { closed: true }], ['sunday', { closed: true }]])),
          policies: { cancellation_cutoff_minutes: 1440 },
        }]
      case 'services':
        return [200, { services: SERVICES }]
      case 'check-availability': {
        const date = String(args.date ?? '')
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [400, { error: 'date must be YYYY-MM-DD', spoken: 'Which date would you like?' }]
        const slots = []
        for (let h = OPEN_HOUR; h < CLOSE_HOUR; h++) for (const m of [0, 30]) {
          const starts = `${date}T${pad(h)}:${pad(m)}:00.000Z`
          if (taken(cal, starts) || new Date(starts).getTime() < now()) continue
          slots.push({ starts_at: starts, ends_at: new Date(new Date(starts).getTime() + SLOT_MINUTES * 60000).toISOString(), staff_id: STAFF[0].id, staff_name: STAFF[0].name, spoken_time: spoken(starts) })
        }
        return [200, { available: slots.length > 0, slots, date }]
      }
      case 'hold-slot':
        if (!args.starts_at) return [400, { error: 'starts_at is required' }]
        if (taken(cal, args.starts_at)) return [409, { spoken: 'Sorry, that time was just taken.' }]
        return [200, { success: true, hold_seconds: 180 }]
      case 'book': {
        if (!args.starts_at || !args.customer_name || !args.customer_phone) return [400, { error: 'starts_at, customer_name and customer_phone are required' }]
        if (taken(cal, args.starts_at)) return [409, { spoken: 'Sorry, that time is no longer available.' }]
        const id = `bk-${cal.n++}`
        cal.bookings.push({ id, starts_at: args.starts_at, name: args.customer_name, phone: args.customer_phone, status: 'confirmed' })
        return [200, { success: true, booking_id: id, spoken: `You're booked for ${spoken(args.starts_at)}.` }]
      }
      case 'find-booking': {
        const found = cal.bookings.filter(b => b.status === 'confirmed' && ((args.booking_id && b.id === args.booking_id) || (args.caller_phone && b.phone === args.caller_phone)))
        return [200, { found: found.length > 0, bookings: found.map(b => ({ id: b.id, starts_at: b.starts_at, status: b.status })) }]
      }
      case 'cancel-booking': {
        const b = cal.bookings.find(x => x.id === args.booking_id && x.status === 'confirmed')
        if (!b) return [404, { spoken: "I couldn't find that appointment." }]
        b.status = 'cancelled'
        return [200, { success: true }]
      }
      case 'reschedule-booking': {
        const b = cal.bookings.find(x => x.id === args.booking_id && x.status === 'confirmed')
        if (!b) return [404, {}]
        if (!args.new_starts_at) return [400, { error: 'new_starts_at is required' }]
        if (taken(cal, args.new_starts_at)) return [409, {}]
        b.starts_at = args.new_starts_at
        return [200, { success: true, booking_id: b.id, new_starts_at: b.starts_at }]
      }
      case 'customer-history': {
        const mine = cal.bookings.filter(b => b.phone === args.caller_phone)
        return [200, mine.length ? { found: true, customer_name: mine[0].name, total_visits: mine.length } : { found: false }]
      }
      case 'upsell-suggestions':
        return [200, { suggestions: [] }]
      case 'add-to-waitlist':
        if (!args.name || !args.phone) return [400, { error: 'name and phone are required' }]
        cal.waitlist.push({ name: args.name, phone: args.phone })
        return [200, { success: true }]
      default:
        return [404, { error: 'unknown operation' }]
    }
  }

  return http.createServer((req, res) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
      const raw = Buffer.concat(chunks).toString('utf8')

      // 1. Always verify the signature over the exact raw body, before anything else.
      if (!verifySignature(secret, raw, req.headers['sanaa-signature'], req.headers['sanaa-timestamp'], Math.floor(now() / 1000))) {
        return send(401, { error: 'invalid signature' })
      }
      let envelope
      try { envelope = JSON.parse(raw) } catch { return send(400, { error: 'invalid JSON' }) }
      const op = decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\/+/, '').split('/').pop() ?? '')
      if (req.method !== 'POST' || envelope.operation !== op) return send(400, { error: 'operation mismatch' })

      const cal = envelope.test ? calendars.test : calendars.live
      const key = req.headers['idempotency-key']

      // 2. State-changing calls: the same Idempotency-Key must return the same answer, never repeat the change.
      if (key && cal.idem.has(key)) {
        const [status, body] = cal.idem.get(key)
        return send(status, body)
      }
      const [status, body] = handle(op, envelope.args ?? {}, cal)
      if (key && status === 200) cal.idem.set(key, [status, body])
      send(status, body)
    })
  })
}

// Run directly: node server.mjs
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('server.mjs')) {
  const secret = process.env.SANAA_CONNECTOR_SECRET
  if (!secret) { console.error('Set SANAA_CONNECTOR_SECRET to the secret Sanaa gave you.'); process.exit(1) }
  const port = Number(process.env.PORT ?? 8787)
  createReferenceConnector({ secret }).listen(port, () => console.log(`Reference connector listening on http://localhost:${port}`))
}
