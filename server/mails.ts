// Emails to customers: order confirmation, and the end of regular orders
// (discontinued 2026-12-02). Plain words, the pickup day in every subject (a
// bounce notice only carries the subject, see api/resend-webhook.ts).

import {
  BAKERY_ADDRESS,
  BAKERY_PHONE,
  SUBJECT_PREFIX,
  capitalize,
  escapeHtml,
  formatDayShort,
  formatPickupDate,
  formatTotal,
  hasByWeightLine,
  hasInStoreLine,
  siteUrl,
} from './common.js'
import type { OrderPayload } from './day.js'
import type { Subscription } from './subscriptions.js'

type Mail = { subject: string; text: string; html: string }

const SIGNATURE_TEXT = (jour: string) => [`À ${jour},`, `Benjamin & Nadia`]
const SIGNATURE_HTML = (jour: string) => `<p>À ${escapeHtml(jour)},<br>Benjamin &amp; Nadia</p>`
const WRAP = (inner: string) =>
  `<div style="font-family: -apple-system, system-ui, sans-serif; color: #2D1F14; max-width: 560px; line-height: 1.6;">${inner}</div>`
const MUTED = (s: string) => `<p style="color: #6E4D32; font-size: 14px;">${s}</p>`
const PHONE_HTML = `<a href="tel:+32493210925">${BAKERY_PHONE}</a>`

export function buildCustomerConfirmation(order: OrderPayload): Mail {
  const { customer, pickup, items, total } = order
  const dateFr = formatPickupDate(pickup.date)
  const subject = `${SUBJECT_PREFIX}Votre commande chez Bon Pain Fait Main — retrait ${capitalize(pickup.jour)} ${dateFr}`

  const text = [
    `Bonjour ${customer.prenom},`,
    ``,
    `Merci, on a bien reçu votre commande. Cet e-mail est votre confirmation.`,
    ``,
    `Retrait : ${capitalize(pickup.jour)} ${dateFr}`,
    `Adresse : ${BAKERY_ADDRESS}`,
    ``,
    `Votre commande :`,
    items,
    ``,
    `Total : ${formatTotal(total, hasByWeightLine(items), hasInStoreLine(items))}`,
    ``,
    `Pour modifier ou annuler, répondez simplement à cet email ou appelez le ${BAKERY_PHONE}.`,
    ``,
    ...SIGNATURE_TEXT(pickup.jour),
  ].join('\n')

  const html = WRAP(`
      <p>Bonjour ${escapeHtml(customer.prenom)},</p>
      <p>Merci, on a bien reçu votre commande. Cet e-mail est votre confirmation.</p>
      <p>
        <strong>Retrait</strong><br>
        ${escapeHtml(capitalize(pickup.jour))} ${escapeHtml(dateFr)}<br>
        <span style="color: #6E4D32;">${escapeHtml(BAKERY_ADDRESS)}</span>
      </p>
      <p><strong>Votre commande</strong></p>
      <ul style="padding-left: 1.2em;">${items
        .split('\n')
        .map((l) => `<li style="margin: 4px 0;">${escapeHtml(l)}</li>`)
        .join('')}</ul>
      <p><strong>Total : ${escapeHtml(formatTotal(total, hasByWeightLine(items), hasInStoreLine(items)))}</strong></p>
      ${MUTED(`Pour modifier ou annuler, répondez simplement à cet email ou appelez le ${PHONE_HTML}.`)}
      ${SIGNATURE_HTML(pickup.jour)}
  `)

  return { subject, text, html }
}

/**
 * The regular order has ended. `stillPlanned` are dates whose list the bakery
 * already has (past the order deadline): they still happen unless cancelled
 * by phone, as for any order (CGV art. 7).
 */
export function buildSubEnded(sub: Subscription, by: 'customer' | 'bakery', stillPlanned: string[]): Mail {
  const subject = `${SUBJECT_PREFIX}Votre commande régulière du ${sub.weekday} est arrêtée`
  const planned = stillPlanned.map(formatDayShort).join(', ')
  const first =
    by === 'customer'
      ? `Vous avez arrêté votre commande régulière du ${sub.weekday}. Elle ne sera plus préparée.`
      : `La boulangerie a mis fin à votre commande régulière du ${sub.weekday}. Elle ne sera plus préparée.`
  const plannedLine =
    by === 'customer' && planned
      ? `La commande du ${planned} était déjà transmise à la boulangerie et reste prévue. Pour l'annuler, appelez-nous au ${BAKERY_PHONE}.`
      : null
  const text = [
    `Bonjour ${sub.customer.prenom},`,
    ``,
    first,
    plannedLine,
    ``,
    `Vous pouvez à tout moment passer une nouvelle commande sur ${siteUrl()}.`,
    `Une question ? Répondez à cet e-mail ou appelez le ${BAKERY_PHONE}.`,
    ``,
    `Benjamin & Nadia`,
  ]
    .filter((l) => l !== null)
    .join('\n')

  const html = WRAP(`
      <p>Bonjour ${escapeHtml(sub.customer.prenom)},</p>
      <p>${escapeHtml(first)}</p>
      ${plannedLine ? `<p><strong>${escapeHtml(plannedLine)}</strong></p>` : ''}
      ${MUTED(`Vous pouvez à tout moment passer une nouvelle commande sur <a href="${escapeHtml(siteUrl())}" style="color: #6E4D32;">notre site</a>. Une question ? Répondez à cet e-mail ou appelez le ${PHONE_HTML}.`)}
      <p>Benjamin &amp; Nadia</p>
  `)
  return { subject, text, html }
}

/**
 * Regular orders are discontinued: the nightly run ends every one that is
 * still active and tells the customer. `stillPlanned` as in buildSubEnded;
 * `dropped` is the first date that is no longer prepared — it is still open
 * for a normal order on the day this mail goes out.
 */
export function buildSubDiscontinued(sub: Subscription, stillPlanned: string[], dropped: string | null, leadDays: number): Mail {
  const subject = `${SUBJECT_PREFIX}Votre commande régulière du ${sub.weekday} s'arrête`
  const planned = stillPlanned.map(formatDayShort).join(', ')
  const first = `Nous arrêtons les commandes régulières sur notre site. Votre commande du ${sub.weekday} ne sera plus préparée automatiquement chaque semaine.`
  const plannedLine = planned
    ? `La commande du ${planned} était déjà transmise à la boulangerie : elle reste prévue, vous pouvez venir la chercher comme d'habitude. Pour l'annuler, appelez-nous au ${BAKERY_PHONE}.`
    : null
  const droppedLine = dropped
    ? `À partir du ${formatDayShort(dropped)}, plus rien n'est préparé automatiquement pour vous. Si vous voulez du pain ce jour-là, commandez-le sur notre site (c'est encore possible aujourd'hui) ou appelez-nous.`
    : null
  const next = `Pour la suite, il suffit de commander à chaque fois sur ${siteUrl()}, au moins ${leadDays} jours avant le retrait, ou de nous appeler au ${BAKERY_PHONE}. Vous n'avez rien d'autre à faire.`
  const text = [
    `Bonjour ${sub.customer.prenom},`,
    ``,
    first,
    ``,
    plannedLine,
    plannedLine ? `` : null,
    droppedLine,
    droppedLine ? `` : null,
    next,
    ``,
    `Une question ? Répondez simplement à cet e-mail.`,
    `Merci pour votre fidélité, et à bientôt à l'atelier !`,
    ``,
    `Benjamin & Nadia`,
  ]
    .filter((l) => l !== null)
    .join('\n')

  const html = WRAP(`
      <p>Bonjour ${escapeHtml(sub.customer.prenom)},</p>
      <p>${escapeHtml(first)}</p>
      ${plannedLine ? `<p><strong>${escapeHtml(plannedLine)}</strong></p>` : ''}
      ${droppedLine ? `<p><strong>${escapeHtml(droppedLine)}</strong></p>` : ''}
      <p>Pour la suite, il suffit de commander à chaque fois sur <a href="${escapeHtml(siteUrl())}" style="color: #6E4D32;">notre site</a>, au moins ${leadDays} jours avant le retrait, ou de nous appeler au ${PHONE_HTML}. Vous n'avez rien d'autre à faire.</p>
      ${MUTED('Une question ? Répondez simplement à cet e-mail.')}
      <p>Merci pour votre fidélité, et à bientôt à l'atelier !</p>
      <p>Benjamin &amp; Nadia</p>
  `)
  return { subject, text, html }
}

export type Discontinued = { sub: Subscription; stillPlanned: string[]; mailSent: boolean }

/** For the bakery: who was told that their regular order stops (one mail per nightly run). */
export function buildDiscontinuedSummary(list: Discontinued[]): Mail {
  const n = list.length
  const subject = `${SUBJECT_PREFIX}Commandes régulières arrêtées — ${n} client${n > 1 ? 's' : ''} prévenu${n > 1 ? 's' : ''}`
  const failed = list.filter((d) => !d.mailSent).length
  const who = (d: Discontinued) => `${d.sub.customer.nom} ${d.sub.customer.prenom}`
  const contact = (d: Discontinued) => [d.sub.customer.email, d.sub.customer.tel].filter(Boolean).join(' · ')
  const lines = (d: Discontinued) => [
    `Chaque ${d.sub.weekday} : ${d.sub.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}`,
    d.stillPlanned.length ? `Reste prévue : ${d.stillPlanned.map(formatDayShort).join(', ')}` : null,
    d.mailSent ? null : `⚠ E-mail non envoyé : à prévenir par téléphone`,
  ]
  const intro = `Les commandes régulières sont arrêtées. Ces clients ont reçu un e-mail : leur commande n'est plus préparée automatiquement, ils peuvent commander sur le site ou par téléphone.`
  const text = [
    intro,
    failed ? `Attention : ${failed} e-mail${failed > 1 ? 's' : ''} n'${failed > 1 ? 'ont' : 'a'} pas pu partir, voir ⚠.` : null,
    ``,
    ...list.flatMap((d) => [`${who(d)} — ${contact(d)}`, ...lines(d).filter((l) => l !== null).map((l) => `  ${l}`), ``]),
  ]
    .filter((l) => l !== null)
    .join('\n')

  const html = WRAP(`
      <p>${escapeHtml(intro)}</p>
      ${failed ? `<p><strong>Attention : ${failed} e-mail${failed > 1 ? 's' : ''} n'${failed > 1 ? 'ont' : 'a'} pas pu partir, voir ⚠.</strong></p>` : ''}
      <ul style="padding-left: 1.2em;">${list
        .map(
          (d) =>
            `<li style="margin: 10px 0;"><strong>${escapeHtml(who(d))}</strong> — ${escapeHtml(contact(d))}${lines(d)
              .filter((l): l is string => l !== null)
              .map((l) => `<br>${escapeHtml(l)}`)
              .join('')}</li>`
        )
        .join('')}</ul>
  `)
  return { subject, text, html }
}
