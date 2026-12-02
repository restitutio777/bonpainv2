// Once a day, just after midnight in Belgium (api/daily.ts, cron 23:00 UTC,
// Vercel Hobby fires within that hour):
//
//   1. Final list for each pickup day that has just closed for orders.
//   2. Regular orders were discontinued on 2026-12-02 at the bakery's request
//      (customers forgot them or changed them on the day). Every regular order
//      still active is ended here, the customer gets one email, and the bakery
//      one summary with names and contacts. Dates already on a final list
//      still happen and the email says so. Runs after step 1, so a list sent
//      tonight still has them. Once none is left this step does nothing.
//
// Both steps are idempotent, so api/keepalive.ts runs them again at 05:00 UTC
// to catch up on a failed or skipped night.

import type { Redis } from '@upstash/redis'
import {
  KEY_PREFIX,
  addDays,
  bakeryInbox,
  earliestPickup,
  mailFromEnv,
  redisFromEnv,
  send,
  todayBrussels,
  weekdayOf,
  type MailConfig,
} from './common.js'
import { fetchCatalog, isSalesDay, type Catalog } from './catalog.js'
import { buildBakerDigest, dayEntries, finalListKey, finalListSent } from './day.js'
import { buildDiscontinuedSummary, buildSubDiscontinued, type Discontinued } from './mails.js'
import { activeSubs, endSub, isDue, nextDates, saveSub } from './subscriptions.js'

// Resend Free sends 100 mails a day; orders can use up to 80 of them. What is
// left over is ended at the 05:00 catch-up or the next night.
const MAX_ENDED_PER_RUN = 30
// Runs (night, 05:00, next night) a failing customer mail is retried before
// the regular order is ended without it.
const MAX_TRIES = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const MARKER_TTL = 30 * 24 * 3600

export type FinalListStatus = 'sent' | 'empty' | 'already-sent' | 'no-sales-day' | 'failed'
export type MailCount = { sent: number; failed: number; pending: number }
export type DailyReport = {
  today?: string
  finalLists: { date: string; status: FinalListStatus; orders?: number }[]
  /** Regular orders ended tonight (see step 2 above). */
  discontinued: MailCount
  error?: string
}

/** Pickup days that can no longer be ordered for, from tomorrow on (today when orders close the day before). */
export function closedDates(today: string, leadDays: number): string[] {
  if (leadDays <= 1) return [today]
  const dates: string[] = []
  for (let i = 1; i < leadDays; i++) dates.push(addDays(today, i))
  return dates
}

async function finalList(
  redis: Redis,
  mail: MailConfig,
  catalog: Catalog,
  date: string,
  force: boolean
): Promise<{ status: FinalListStatus; orders?: number }> {
  const weekday = weekdayOf(date)
  const marker = finalListKey(date)
  if (!force && !isSalesDay(catalog, weekday)) return { status: 'no-sales-day' }
  if (!force && (await redis.get(marker))) return { status: 'already-sent' }

  const entries = await dayEntries(redis, date, catalog)
  if (entries.length === 0) {
    await redis.set(marker, 'empty', { ex: MARKER_TTL })
    return { status: 'empty' }
  }

  const digest = buildBakerDigest(entries, { jour: weekday, date }, { final: true })
  const failure = await send(mail.resend, {
    from: mail.fromEmail,
    to: [bakeryInbox(mail, entries[0].customer.email)],
    subject: digest.subject,
    text: digest.text,
    html: digest.html,
    tags: [{ name: 'kind', value: 'order' }],
  })
  if (failure) {
    console.error('[daily] final list not sent', date, failure)
    return { status: 'failed', orders: entries.length }
  }
  await redis.set(marker, 'sent', { ex: MARKER_TTL })
  return { status: 'sent', orders: entries.length }
}

/**
 * Ends every regular order that is still active and tells the customer, then
 * sends the bakery one summary.
 *
 * The customer mail goes first: a regular order is only ended once its
 * customer has been told, so a run cut short never leaves anyone uninformed
 * (at worst the next run sends the mail again). Mails are spaced out and
 * retried once, because Resend refuses more than a few requests a second.
 * If the mail still fails, the order stays active and the next run (05:00,
 * next night) tries again; after MAX_TRIES runs it is ended anyway and the
 * summary marks it so the bakery can phone.
 */
export async function discontinueSubs(
  redis: Redis,
  mail: MailConfig,
  catalog: Catalog,
  today: string,
  opts: { gapMs?: number; retryMs?: number; budgetMs?: number } = {}
): Promise<MailCount> {
  const gapMs = opts.gapMs ?? 600
  const retryMs = opts.retryMs ?? 2000
  const deadline = Date.now() + (opts.budgetMs ?? 35_000)
  const result = { sent: 0, failed: 0, pending: 0 }
  const subs = await activeSubs(redis)
  const done: Discontinued[] = []
  const earliest = earliestPickup(catalog.leadDays)
  let first = true
  for (const sub of subs) {
    if (done.length >= MAX_ENDED_PER_RUN || Date.now() > deadline) {
      result.pending++
      continue
    }
    // Dates past the order deadline whose final list the bakery has: they still happen.
    const stillPlanned: string[] = []
    for (const d of nextDates(sub, today, 2)) {
      if (d < earliest && isDue(sub, d, catalog) && (await finalListSent(redis, d))) stillPlanned.push(d)
    }
    // The first date that will no longer be prepared (still open for a normal order today).
    const dropped = nextDates(sub, earliest, 26).find((d) => isDue(sub, d, catalog)) ?? null
    const notice = buildSubDiscontinued(sub, stillPlanned, dropped, catalog.leadDays)
    const message = {
      from: mail.fromEmail,
      to: [sub.customer.email],
      replyTo: bakeryInbox(mail, sub.customer.email),
      subject: notice.subject,
      text: notice.text,
      html: notice.html,
      tags: [{ name: 'kind', value: 'subscription' }],
    }
    if (!first) await sleep(gapMs)
    first = false
    let failure = await send(mail.resend, message)
    if (failure) {
      await sleep(retryMs)
      failure = await send(mail.resend, message)
    }
    if (failure) {
      console.error('[daily] discontinue mail failed', sub.id, failure)
      result.failed++
      const triesKey = `${KEY_PREFIX}discontinue:tries:${sub.id}`
      const tries = await redis.incr(triesKey)
      await redis.expire(triesKey, MARKER_TTL)
      if (tries < MAX_TRIES) continue
    } else {
      result.sent++
    }
    await saveSub(redis, endSub(sub, 'bakery'))
    console.log('[daily] regular order discontinued', sub.id, failure ? 'without mail' : 'mail sent')
    done.push({ sub, stillPlanned, mailSent: !failure })
  }
  if (done.length > 0) {
    const summary = buildDiscontinuedSummary(done)
    const message = {
      from: mail.fromEmail,
      to: [bakeryInbox(mail, done[0].sub.customer.email)],
      subject: summary.subject,
      text: summary.text,
      html: summary.html,
      tags: [{ name: 'kind', value: 'order' }],
    }
    await sleep(gapMs)
    let failure = await send(mail.resend, message)
    if (failure) {
      await sleep(retryMs)
      failure = await send(mail.resend, message)
    }
    // The orders are ended either way; the log keeps who, for the operator.
    if (failure) {
      console.error(
        '[daily] discontinue summary failed',
        failure,
        JSON.stringify(done.map((d) => ({ id: d.sub.id, email: d.sub.customer.email, mail: d.mailSent })))
      )
    }
  }
  return result
}

export async function runDaily(opts: { onlyDate?: string } = {}): Promise<DailyReport> {
  const report: DailyReport = {
    finalLists: [],
    discontinued: { sent: 0, failed: 0, pending: 0 },
  }
  const redis = redisFromEnv()
  const mail = mailFromEnv()
  if (!redis || !mail) return { ...report, error: 'not_configured' }

  // Without Sanity there are no closures or prices: better to wait for the
  // 05:00 catch-up than to send a wrong final list.
  const catalog = await fetchCatalog()
  if (!catalog) return { ...report, error: 'catalog_unavailable' }

  const today = todayBrussels()
  report.today = today
  const dates = opts.onlyDate ? [opts.onlyDate] : closedDates(today, catalog.leadDays)
  for (const date of dates) {
    try {
      report.finalLists.push({ date, ...(await finalList(redis, mail, catalog, date, !!opts.onlyDate)) })
    } catch (e) {
      console.error('[daily] final list error', date, e)
      report.finalLists.push({ date, status: 'failed' })
    }
  }
  // A final list that failed tonight is retried at 05:00 and must still find
  // its regular orders: end them only once every list went out.
  try {
    if (!report.finalLists.some((f) => f.status === 'failed')) {
      report.discontinued = await discontinueSubs(redis, mail, catalog, today)
    }
  } catch (e) {
    console.error('[daily] discontinue error', e)
    report.error = 'discontinue_failed'
  }
  if (report.finalLists.some((f) => f.status === 'failed')) report.error = report.error ?? 'final_list_failed'
  return report
}
