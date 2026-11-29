import { encodeGeohash, isWithinBbox } from '../geo'
import { cleanWhitespace, normalizeTextKey } from '../normalize'
import type { CityResolution, RawClubCandidate, RawContactInput } from '../types'

const ATC_AVAILABILITY_ENDPOINT = 'https://alquilatucancha.com/api/v3/availability/sportclubs'

interface AtcCourt {
  id?: string
  name?: string
  has_lighting?: boolean
  is_roofed?: boolean
  sport_ids?: string[]
  surface_type?: string
}

interface AtcSportClub {
  id: string
  name: string
  state?: string
  phone?: string | null
  permalink?: string
  location?: {
    name?: string
    lat?: number
    lng?: number
    zone?: {
      name?: string
      country?: { code?: string }
    }
  }
  rating?: { stars?: number; count?: number }
  sport_ids?: string[]
  amenities?: Array<{ id?: string; name?: string }>
  business_hours?: unknown
  courts?: Record<string, AtcCourt>
}

function summarizeAtcCourts(courtsObj?: Record<string, AtcCourt>) {
  const courts = Object.values(courtsObj ?? {}).filter(
    (c) => !c.sport_ids || c.sport_ids.length === 0 || c.sport_ids.includes('7')
  )
  if (courts.length === 0) {
    return {
      courtsCount: null,
      indoorCount: null,
      outdoorCount: null,
      surfaceType: null,
      hasLighting: null,
    }
  }

  let indoor = 0
  let outdoor = 0
  let hasLighting: boolean | null = null
  const surfaceCounts = new Map<string, number>()

  for (const c of courts) {
    if (c.is_roofed === true) indoor += 1
    else if (c.is_roofed === false) outdoor += 1
    if (c.has_lighting === true) hasLighting = true
    if (c.surface_type) {
      surfaceCounts.set(c.surface_type, (surfaceCounts.get(c.surface_type) ?? 0) + 1)
    }
  }

  const topSurface =
    Array.from(surfaceCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null

  return {
    courtsCount: courts.length,
    indoorCount: indoor > 0 || outdoor > 0 ? indoor : null,
    outdoorCount: indoor > 0 || outdoor > 0 ? outdoor : null,
    surfaceType: topSurface,
    hasLighting,
  }
}

function belongsToCity(club: AtcSportClub, city: CityResolution): boolean {
  const lat = club.location?.lat
  const lng = club.location?.lng
  const zoneKey = normalizeTextKey(club.location?.zone?.name ?? '')
  const cityKey = normalizeTextKey(city.name)

  if (zoneKey && (zoneKey === cityKey || zoneKey.includes(cityKey) || cityKey.includes(zoneKey))) {
    return true
  }

  if (typeof lat === 'number' && typeof lng === 'number') {
    return isWithinBbox(lat, lng, city.bbox, 10)
  }

  return false
}

export async function fetchAtcCandidates(city: CityResolution): Promise<{
  candidates: RawClubCandidate[]
  warning: string | null
}> {
  // Usar mañana a las 18:00 para asegurar disponibilidad y listado de canchas
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const dateTime = `${tomorrow.toISOString().slice(0, 10)}T18:00:00`

  const geohashes = Array.from(
    new Set([encodeGeohash(city.lat, city.lng, 9), ...city.grid.map((c) => c.geohash9)])
  ).slice(0, 6)

  const seenClubs = new Map<string, AtcSportClub>()
  const errors: string[] = []

  for (const gh of geohashes) {
    try {
      const url = `${ATC_AVAILABILITY_ENDPOINT}?geohash_9=${gh}&date_time=${encodeURIComponent(dateTime)}&sport_id=7`
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'MintorkPadelDirectory/1.0',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12000),
      })
      if (!res.ok) {
        errors.push(`gh=${gh}: HTTP ${res.status}`)
        continue
      }
      const data = (await res.json()) as { sportclubs?: AtcSportClub[] }
      for (const club of data.sportclubs ?? []) {
        if (!club?.id) continue
        if (!belongsToCity(club, city)) continue
        if (!seenClubs.has(club.id)) {
          seenClubs.set(club.id, club)
        }
      }
    } catch (err) {
      errors.push(`gh=${gh}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (seenClubs.size === 0 && errors.length === geohashes.length) {
    throw new Error(`ATC falló en todos los cuadrantes (${errors.join(' | ')})`)
  }

  const candidates: RawClubCandidate[] = Array.from(seenClubs.values()).map((club) => {
    const courtSummary = summarizeAtcCourts(club.courts)
    const bookingUrl = club.permalink
      ? `https://alquilatucancha.com/sportclub/${club.permalink}`
      : null

    const contacts: RawContactInput[] = []
    if (club.phone) {
      contacts.push({ type: 'PHONE', value: club.phone, isPrimary: true })
    }
    if (bookingUrl) {
      contacts.push({ type: 'BOOKING_URL', value: bookingUrl, isPrimary: true })
    }

    return {
      sourceName: 'atc',
      externalId: String(club.id),
      sourceUrl: bookingUrl,
      name: cleanWhitespace(club.name),
      category: 'padel_booking_platform',
      address: club.location?.name ? cleanWhitespace(club.location.name) : null,
      lat: club.location?.lat ?? null,
      lng: club.location?.lng ?? null,
      status: club.state === 'online' ? 'ACTIVE' : 'UNVERIFIED',
      courtsCount: courtSummary.courtsCount,
      indoorCount: courtSummary.indoorCount,
      outdoorCount: courtSummary.outdoorCount,
      surfaceType: courtSummary.surfaceType,
      hasLighting: courtSummary.hasLighting,
      openingHoursJson: club.business_hours ?? undefined,
      rating: typeof club.rating?.stars === 'number' ? club.rating.stars : null,
      reviewsCount: typeof club.rating?.count === 'number' ? club.rating.count : null,
      contacts,
      rawPayload: club,
    }
  })

  return {
    candidates,
    warning: errors.length > 0 ? errors.join(' | ') : null,
  }
}
