// Manage a regular order from the personal link (/abonnement#…).
//
// POST { action, ref, … }  — never GET: mail scanners open links in emails,
// and opening the page must not change anything.
//   get     customer or bakery: the regular order and its next dates
//   update  no longer possible: regular orders were discontinued on
//           2026-12-02 (server/daily.ts ends the remaining ones) → 409
//   end     customer or bakery: stop it for good; the customer gets an email
//
// `ref` is "id.token" (customer) or "b.id.token" (bakery), signed with
// SUBSCRIPTION_SECRET (server/common.ts). A wrong ref looks like a missing one.

import {
  KEY_PREFIX,
  addDays,
  applyCors,
  bakeryInbox,
  clientIp,
  earliestPickup,
  hashed,
  mailFromEnv,
  overLimit,
  redisFromEnv,
  send,
  todayBrussels,
  verifyRef,
  type LinkRole,
  type Req,
  type Res,
} from '../server/common.js'
import { fetchCatalog, isOffered, type Catalog } from '../server/catalog.js'
import { finalListSent } from '../server/day.js'
import { buildSubEnded } from '../server/mails.js'
import {
  dateState,
  endSub,
  isDue,
  loadSub,
  nextDates,
  saveSub,
  type DateState,
  type Subscription,
} from '../server/subscriptions.js'

const LIMITS = {
  perIpPerHour: 60,
}

const DATES_SHOWN = 10

export type SubView = {
  role: LinkRole
  status: Subscription['status']
  weekday: string
  customer: Subscription['customer']
  items: { id: string; name: string; qty: number; offered: boolean }[]
  remarques: string
  firstOrderDate: string
  dates: { date: string; state: DateState; locked: boolean }[]
  leadDays: number
  earliest: string
  endedAt?: string
  endedBy?: Subscription['endedBy']
}

function view(sub: Subscription, role: LinkRole, catalog: Catalog): SubView {
  const today = todayBrussels()
  const earliest = earliestPickup(catalog.leadDays)
  const byId = new Map(catalog.products.map((p) => [p._id, p]))
  return {
    role,
    status: sub.status,
    weekday: sub.weekday,
    customer: sub.customer,
    items: sub.items.map((i) => {
      const p = byId.get(i.id)
      return { id: i.id, name: p?.name ?? i.name, qty: i.qty, offered: !!p && isOffered(p) }
    }),
    remarques: sub.remarques ?? '',
    firstOrderDate: addDays(sub.startDate, -7),
    dates:
      sub.status === 'active'
        ? nextDates(sub, today, DATES_SHOWN).map((date) => ({
            date,
            state: dateState(sub, date, catalog),
            locked: date < earliest,
          }))
        : [],
    leadDays: catalog.leadDays,
    earliest,
    endedAt: sub.endedAt,
    endedBy: sub.endedBy,
  }
}

const fail = (res: Res, status: number, error: string, extra: Record<string, unknown> = {}) =>
  res.status(status).json({ error, ...extra })

export default async function handler(req: Req, res: Res) {
  applyCors(req, res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'POST') return res.status(405).end()

  const body = (req.body ?? {}) as { action?: unknown; ref?: unknown; items?: unknown; skipDates?: unknown; remarques?: unknown }
  const redis = redisFromEnv()
  if (!redis) return fail(res, 503, 'unavailable')

  if (await overLimit(redis, `${KEY_PREFIX}ratelimit:subip:${hashed(clientIp(req))}`, LIMITS.perIpPerHour, 3600)) {
    return fail(res, 429, 'rate_limited')
  }

  const who = verifyRef(body.ref)
  if (!who) return fail(res, 404, 'not_found')

  const [sub, catalog] = await Promise.all([loadSub(redis, who.id), fetchCatalog()])
  if (!sub) return fail(res, 404, 'not_found')
  // Dates, closures and products all come from Sanity: without it, change nothing.
  if (!catalog) return fail(res, 503, 'unavailable')

  const action = body.action
  if (action === 'get') return res.status(200).json(view(sub, who.role, catalog))

  const mail = mailFromEnv()
  if (!mail) return fail(res, 503, 'unavailable')

  if (action === 'update') return fail(res, 409, 'discontinued', { view: view(sub, who.role, catalog) })

  if (action === 'end') {
    if (sub.status !== 'active') return res.status(200).json({ ...view(sub, who.role, catalog), mail: 'none' })
    const today = todayBrussels()
    const earliest = earliestPickup(catalog.leadDays)
    // Dates already closed whose final list the bakery has: they still happen.
    const closed = nextDates(sub, today, 2).filter((d) => d < earliest && isDue(sub, d, catalog))
    const stillPlanned: string[] = []
    for (const d of closed) if (await finalListSent(redis, d)) stillPlanned.push(d)

    const ended = endSub(sub, who.role === 'bakery' ? 'bakery' : 'customer')
    await saveSub(redis, ended)
    console.log('[subscription] ended', sub.id, ended.endedBy)

    const notice = buildSubEnded(ended, ended.endedBy!, stillPlanned)
    const failure = await send(mail.resend, {
      from: mail.fromEmail,
      to: [ended.customer.email],
      replyTo: bakeryInbox(mail, ended.customer.email),
      subject: notice.subject,
      text: notice.text,
      html: notice.html,
      tags: [{ name: 'kind', value: 'subscription' }],
    })
    if (failure) console.warn('[subscription] end mail failed', failure)
    return res.status(200).json({ ...view(ended, who.role, catalog), stillPlanned, mail: failure ? 'failed' : 'sent' })
  }

  return fail(res, 400, 'invalid', { field: 'action' })
}

