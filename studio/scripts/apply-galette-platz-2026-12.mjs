/**
 * Galette neben den Panettone, Schild „De saison“, Best-seller bei Pain gris weg
 * (Wunsch Betreiber, 30.12.2026).
 *
 *   SANITY_WRITE_TOKEN=… node studio/scripts/apply-galette-platz-2026-12.mjs
 *
 * Reihenfolge … Bun 117, Galette 119, Panettone 120, Pizza 130: so stehen Galette
 * und Panettone bei zwei wie bei drei Spalten in derselben Reihe.
 */
const token = process.env.SANITY_WRITE_TOKEN
if (!token) throw new Error('SANITY_WRITE_TOKEN fehlt')

const res = await fetch('https://5f1udd5l.api.sanity.io/v2024-01-01/data/mutate/production?returnIds=true', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    mutations: [
      { patch: { id: 'product-galette-des-rois', set: { sortOrder: 119, badge: 'De saison' } } },
      { patch: { id: 'product-panettone', set: { sortOrder: 120 } } },
      { patch: { id: 'product-pizza', set: { sortOrder: 130 } } },
      { patch: { id: 'product-pain-gris', unset: ['badge'] } },
    ],
  }),
})
console.log(res.status, JSON.stringify(await res.json()))
if (!res.ok) process.exit(1)
