/**
 * Galette des rois anlegen + Urlaubsbanner 11.01.–26.01.2027 (Mail Benjamin, 30.12.2026).
 *
 *   SANITY_WRITE_TOKEN=… node studio/scripts/apply-galette-vacances-2026-12.mjs <foto.jpg> [--apply]
 *
 * Ohne --apply nur Anzeige. Schreibt direkt veröffentlicht.
 * - Preis unbekannt → 0 = „Prix en magasin“, trotzdem bestellbar (Regel vom 30.10.2026).
 * - Allergene nach dem Foto (Mandelfüllung) vorsorglich deklariert, von Benjamin nicht bestätigt.
 * - Hotspot oben, sonst schneidet der 4:3-Zuschnitt die Krone ab.
 * - disableOrdering bleibt false: das Feld sperrt das Formular sofort, nicht erst ab
 *   startDate. Die Urlaubstage fallen über die Daten aus der Terminauswahl.
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const token = process.env.SANITY_WRITE_TOKEN
const file = process.argv[2]
const apply = process.argv.includes('--apply')
if (!file || (apply && !token)) {
  console.error('✗ Usage : node apply-galette-vacances-2026-12.mjs <foto.jpg> [--apply]')
  process.exit(1)
}

const API = 'https://5f1udd5l.api.sanity.io/v2024-01-01'
const auth = { Authorization: `Bearer ${token}` }
async function call(path, init) {
  const res = await fetch(API + path, init)
  const body = await res.json()
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(body)}`)
  return body
}

const product = {
  _id: 'product-galette-des-rois',
  _type: 'product',
  name: 'Galette des rois',
  slug: { _type: 'slug', current: 'galette-des-rois' },
  category: 'tart',
  description: "La galette de l'Épiphanie : pâte feuilletée bien dorée, garniture aux amandes.",
  allergens: 'gluten (froment) · lait · œufs · fruits à coque (amandes)',
  price: 0,
  priceUnit: 'piece',
  availability: 'all',
  isActive: true,
  orderInForm: true,
  isSeasonal: true,
  seasonEnd: '2027-01-31',
  hasModal: false,
  sortOrder: 6,
}

const vacation = {
  isActive: true,
  startDate: '2027-01-11',
  endDate: '2027-01-26',
  messageFr: 'Fermé pour vacances du 11 au 26 janvier inclus.',
  messageDe: 'Urlaub vom 11. bis 26. Januar.',
  disableOrdering: false,
}

console.log(product, vacation)
if (!apply) {
  console.log('Probelauf, nichts geschrieben (--apply).')
  process.exit(0)
}

const { document: asset } = await call(
  `/assets/images/production?filename=${encodeURIComponent(basename(file))}`,
  { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: readFileSync(file) }
)
product.image = {
  _type: 'image',
  asset: { _type: 'reference', _ref: asset._id },
  hotspot: { _type: 'sanity.imageHotspot', x: 0.5, y: 0.4, width: 1, height: 0.8 },
  alt: 'Galette des rois dorée, entamée, garniture aux amandes visible, avec une couronne dorée',
}

const result = await call('/data/mutate/production?returnIds=true', {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    mutations: [{ create: product }, { patch: { id: 'vacationBanner', set: vacation } }],
  }),
})
console.log('✓', asset._id, JSON.stringify(result.results))
