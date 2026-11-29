import { haversineMeters } from '../geo'
import { cleanWhitespace, normalizeTextKey } from '../normalize'
import type { CityResolution, RawClubCandidate, RawContactInput } from '../types'

const OVERPASS_MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

interface OverpassElement {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  tags?: Record<string, string>
}

function getElementCoords(el: OverpassElement): { lat: number; lng: number } | null {
  const lat = el.lat ?? el.center?.lat
  const lng = el.lon ?? el.center?.lon
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  return { lat, lng }
}

function extractOsmContacts(tags: Record<string, string>): RawContactInput[] {
  const contacts: RawContactInput[] = []
  const push = (type: RawContactInput['type'], raw?: string, isPrimary = false) => {
    if (raw) {
      for (const part of raw.split(';')) {
        const clean = part.trim()
        if (clean) contacts.push({ type, value: clean, isPrimary })
      }
    }
  }

  push('PHONE', tags.phone ?? tags['contact:phone'], true)
  push('WHATSAPP', tags['contact:whatsapp'] ?? tags.whatsapp, true)
  push('WEBSITE', tags.website ?? tags['contact:website'] ?? tags.url)
  push('INSTAGRAM', tags['contact:instagram'] ?? tags.instagram)
  push('FACEBOOK', tags['contact:facebook'] ?? tags.facebook)
  push('EMAIL', tags.email ?? tags['contact:email'])

  return contacts
}

function buildOsmAddress(tags: Record<string, string>): string | null {
  if (tags['addr:full']) return cleanWhitespace(tags['addr:full'])
  const street = tags['addr:street']
  const num = tags['addr:housenumber']
  if (street && num) return cleanWhitespace(`${street} ${num}`)
  if (street) return cleanWhitespace(street)
  return null
}

function isIndoorOsm(tags: Record<string, string>): boolean | null {
  if (tags.indoor === 'yes' || tags.covered === 'yes' || tags.building === 'yes') return true
  if (tags.indoor === 'no' || tags.covered === 'no') return false
  return null
}

function parseIntTag(val?: string): number | null {
  if (!val) return null
  const n = Number.parseInt(val, 10)
  return Number.isFinite(n) && n > 0 && n < 100 ? n : null
}

async function queryOverpassWithFailover(query: string): Promise<OverpassElement[]> {
  const errors: string[] = []
  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'MintorkPadelDirectory/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(25000),
      })

      if (!res.ok) {
        errors.push(`${endpoint}: HTTP ${res.status}`)
        continue
      }

      const data = (await res.json()) as { elements?: OverpassElement[] }
      return data.elements ?? []
    } catch (err) {
      errors.push(`${endpoint}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  throw new Error(`Todos los mirrors de Overpass fallaron (${errors.join(' | ')})`)
}

export async function fetchOsmCandidates(city: CityResolution): Promise<{
  candidates: RawClubCandidate[]
  warning: string | null
}> {
  const s = (city.bbox.south - 0.015).toFixed(5)
  const w = (city.bbox.west - 0.015).toFixed(5)
  const n = (city.bbox.north + 0.015).toFixed(5)
  const e = (city.bbox.east + 0.015).toFixed(5)

  const query = `[out:json][timeout:25];(nwr["sport"="padel"](${s},${w},${n},${e});nwr["leisure"~"sports_centre|pitch|club|stadium"]["name"~"padel|pádel|paddle",i](${s},${w},${n},${e}););out center tags;`

  const elements = await queryOverpassWithFailover(query)

  const namedVenues: Array<{ el: OverpassElement; lat: number; lng: number; tags: Record<string, string> }> = []
  const unnamedPitches: Array<{ el: OverpassElement; lat: number; lng: number; tags: Record<string, string> }> = []

  for (const el of elements) {
    const coords = getElementCoords(el)
    const tags = el.tags ?? {}
    if (!coords) continue

    const isPadelSport = normalizeTextKey(tags.sport ?? '').includes('padel')
    const hasName = Boolean(tags.name?.trim())
    const nameHasPadel = /padel|pádel|paddle/i.test(tags.name ?? '')

    if (!isPadelSport && !nameHasPadel) continue

    if (hasName) {
      namedVenues.push({ el, lat: coords.lat, lng: coords.lng, tags })
    } else if (tags.leisure === 'pitch' || isPadelSport) {
      unnamedPitches.push({ el, lat: coords.lat, lng: coords.lng, tags })
    }
  }

  // Agrupar pistas sin nombre cercanas (< 85 m) a clubes nombrados
  const assignedPitchIds = new Set<string>()
  const pitchCountsByVenue = new Map<
    string,
    { count: number; indoor: number; outdoor: number; surfaces: string[]; lit: boolean | null }
  >()

  for (const venue of namedVenues) {
    const venueKey = `${venue.el.type}/${venue.el.id}`
    const stats = { count: 0, indoor: 0, outdoor: 0, surfaces: [] as string[], lit: null as boolean | null }

    for (const pitch of unnamedPitches) {
      const pitchKey = `${pitch.el.type}/${pitch.el.id}`
      if (assignedPitchIds.has(pitchKey)) continue
      if (haversineMeters(venue.lat, venue.lng, pitch.lat, pitch.lng) <= 85) {
        assignedPitchIds.add(pitchKey)
        stats.count += 1
        const indoor = isIndoorOsm(pitch.tags)
        if (indoor === true) stats.indoor += 1
        else if (indoor === false) stats.outdoor += 1
        if (pitch.tags.surface) stats.surfaces.push(pitch.tags.surface)
        if (pitch.tags.lit === 'yes') stats.lit = true
      }
    }

    if (stats.count > 0) pitchCountsByVenue.set(venueKey, stats)
  }

  const candidates: RawClubCandidate[] = namedVenues.map(({ el, lat, lng, tags }) => {
    const extId = `${el.type}/${el.id}`
    const pitchStats = pitchCountsByVenue.get(extId)
    const tagCourts = parseIntTag(tags.courts ?? tags.pitches)
    const courtsCount = tagCourts ?? (pitchStats ? pitchStats.count : null)
    const indoorFlag = isIndoorOsm(tags)

    return {
      sourceName: 'osm',
      externalId: extId,
      sourceUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      name: cleanWhitespace(tags.name),
      category: tags.leisure ?? tags.club ?? 'padel',
      description: tags.description ?? null,
      address: buildOsmAddress(tags),
      lat,
      lng,
      status: tags.disused === 'yes' || tags.abandoned === 'yes' ? 'CLOSED' : 'ACTIVE',
      courtsCount,
      indoorCount:
        pitchStats && pitchStats.indoor > 0
          ? pitchStats.indoor
          : indoorFlag === true && courtsCount
            ? courtsCount
            : null,
      outdoorCount:
        pitchStats && pitchStats.outdoor > 0
          ? pitchStats.outdoor
          : indoorFlag === false && courtsCount
            ? courtsCount
            : null,
      surfaceType: tags.surface ?? pitchStats?.surfaces[0] ?? null,
      hasLighting: tags.lit === 'yes' ? true : pitchStats?.lit ?? null,
      openingHoursJson: tags.opening_hours ? { raw: tags.opening_hours } : undefined,
      contacts: extractOsmContacts(tags),
      rawPayload: el,
    }
  })

  // Agrupar pistas huérfanas sin nombre cercano (< 70 m entre sí) como complejos sin identificar
  const remainingPitches = unnamedPitches.filter(
    (p) => !assignedPitchIds.has(`${p.el.type}/${p.el.id}`)
  )
  const clustered = new Set<string>()

  for (const seed of remainingPitches) {
    const seedKey = `${seed.el.type}/${seed.el.id}`
    if (clustered.has(seedKey)) continue
    const group = [seed]
    clustered.add(seedKey)

    for (const other of remainingPitches) {
      const otherKey = `${other.el.type}/${other.el.id}`
      if (clustered.has(otherKey)) continue
      if (haversineMeters(seed.lat, seed.lng, other.lat, other.lng) <= 70) {
        group.push(other)
        clustered.add(otherKey)
      }
    }

    const indoorCount = group.filter((g) => isIndoorOsm(g.tags) === true).length
    const outdoorCount = group.filter((g) => isIndoorOsm(g.tags) === false).length
    const addr = group.map((g) => buildOsmAddress(g.tags)).find(Boolean) ?? null
    const surface = group.map((g) => g.tags.surface).find(Boolean) ?? null

    candidates.push({
      sourceName: 'osm',
      externalId: seedKey,
      sourceUrl: `https://www.openstreetmap.org/${seed.el.type}/${seed.el.id}`,
      name: addr ? `Canchas Pádel ${addr}` : `Canchas Pádel OSM #${seed.el.id}`,
      category: 'pitch',
      address: addr,
      lat: seed.lat,
      lng: seed.lng,
      status: 'UNVERIFIED',
      courtsCount: group.length,
      indoorCount: indoorCount > 0 ? indoorCount : null,
      outdoorCount: outdoorCount > 0 ? outdoorCount : null,
      surfaceType: surface,
      hasLighting: group.some((g) => g.tags.lit === 'yes') ? true : null,
      contacts: group.flatMap((g) => extractOsmContacts(g.tags)),
      rawPayload: group.map((g) => g.el),
    })
  }

  return { candidates, warning: null }
}
