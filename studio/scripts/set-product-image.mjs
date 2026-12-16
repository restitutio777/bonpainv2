/**
 * Ein Produktbild ersetzen: Datei hochladen, an `product.image` hängen,
 * Alt-Text setzen. Hotspot/Crop werden zurückgesetzt (zentrierter Zuschnitt).
 *
 * Usage:
 *   SANITY_WRITE_TOKEN=xxxxx node studio/scripts/set-product-image.mjs <productId> <datei.jpg> "<alt-text>"
 *
 * Verlauf:
 *   2026-10-12  product-epeautre-sesame, Bild vom Betreiber (Sesamlaib), ersetzt 066
 *   2026-10-12  product-croissant → 182, product-pain-chocolat → 197 (mehrere Stück im Bild, Wunsch Betreiber)
 *   2026-11-15  product-panettone, Bild vom Betreiber (1794x1201), ersetzt panettone.jpg vom 2026-10-11
 *   2026-12-16  product-panettone, Bild vom Betreiber (im Papierform, 1958x1911), per HTTP-API gesetzt
 *               mit Hotspot y=0.42 (sonst schneidet der 4:3-Zuschnitt die Kuppel ab; dieses Skript
 *               setzt den Hotspot zurück). Neues Asset image-ba6f0ad0…-1958x1911-jpg.
 *               Rückweg: altes Asset image-2aaebb098d4aebad9eb21ededf46ea6c1764e8d6-1794x1201-jpg liegt
 *               weiter in Sanity, nur `_ref` zurücksetzen und Hotspot löschen, alter Alt-Text:
 *               "Panettone doré sorti du moule, posé sur du papier cuisson, croûte entaillée en croix et raisins caramélisés"
 *               Kopie lokal: ~/Desktop/Sanity-Websites/_backups/bonpain-produktbilder/
 */
import { createReadStream } from 'node:fs'
import { basename } from 'node:path'
import { createClient } from '@sanity/client'

const token = process.env.SANITY_WRITE_TOKEN
const [id, file, alt] = process.argv.slice(2)
if (!token || !id || !file || !alt) {
  console.error('✗ Usage : node set-product-image.mjs <productId> <fichier> "<alt>" (SANITY_WRITE_TOKEN requis)')
  process.exit(1)
}

const client = createClient({
  projectId: '5f1udd5l',
  dataset: 'production',
  apiVersion: '2024-01-01',
  token,
  useCdn: false,
  perspective: 'published',
})

if (!(await client.fetch('defined(*[_id == $id][0]._id)', { id }))) {
  console.error(`✗ Produit introuvable : ${id}`)
  process.exit(1)
}

const asset = await client.assets.upload('image', createReadStream(file), { filename: basename(file) })

await client
  .patch(id)
  .set({ image: { _type: 'image', asset: { _type: 'reference', _ref: asset._id }, alt } })
  .commit()

console.log(await client.fetch('*[_id == $id][0]{name, "img": image.asset->originalFilename, "size": image.asset->metadata.dimensions{width, height}}', { id }))
