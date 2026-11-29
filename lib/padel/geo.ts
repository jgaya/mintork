import { normalizeTextKey } from './normalize'
import type { BoundingBox, CityResolution, GeoGridCell } from './types'

const GEOREF_ENDPOINT = 'https://apis.datos.gob.ar/georef/api/localidades'
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search'
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

interface GeorefLocalidad {
  id: string
  nombre: string
  centroide: { lat: number; lon: number }
  provincia: { id: string; nombre: string }
  departamento?: { id: string; nombre: string } | null
}

export function encodeGeohash(lat: number, lng: number, precision = 9): string {
  let idx = 0
  let bit = 0
  let evenBit = true
  let hash = ''
  let latMin = -90
  let latMax = 90
  let lonMin = -180
  let lonMax = 180

  while (hash.length < precision) {
    if (evenBit) {
      const mid = (lonMin + lonMax) / 2
      if (lng >= mid) {
        idx = idx * 2 + 1
        lonMin = mid
      } else {
        idx = idx * 2
        lonMax = mid
      }
    } else {
      const mid = (latMin + latMax) / 2
      if (lat >= mid) {
        idx = idx * 2 + 1
        latMin = mid
      } else {
        idx = idx * 2
        latMax = mid
      }
    }
    evenBit = !evenBit
    bit += 1
    if (bit === 5) {
      hash += BASE32[idx]
      bit = 0
      idx = 0
    }
  }

  return hash
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function isWithinBbox(
  lat: number,
  lng: number,
  bbox: BoundingBox,
  marginKm = 8
): boolean {
  const latMargin = marginKm / 111
  const midLatRad = (((bbox.south + bbox.north) / 2) * Math.PI) / 180
  const lngMargin = marginKm / (111 * Math.max(0.2, Math.cos(midLatRad)))

  return (
    lat >= bbox.south - latMargin &&
    lat <= bbox.north + latMargin &&
    lng >= bbox.west - lngMargin &&
    lng <= bbox.east + lngMargin
  )
}

export function buildGeoGrid(
  bbox: BoundingBox,
  cellKm = 3.5,
  maxCells = 12
): GeoGridCell[] {
  const centerLat = (bbox.south + bbox.north) / 2
  const latStepDeg = cellKm / 111
  const lngStepDeg = cellKm / (111 * Math.max(0.2, Math.cos((centerLat * Math.PI) / 180)))

  const latSpan = Math.max(0.01, bbox.north - bbox.south)
  const lngSpan = Math.max(0.01, bbox.east - bbox.west)

  let rows = Math.max(1, Math.ceil(latSpan / latStepDeg))
  let cols = Math.max(1, Math.ceil(lngSpan / lngStepDeg))

  while (rows * cols > maxCells) {
    if (rows >= cols && rows > 1) rows -= 1
    else if (cols > 1) cols -= 1
    else break
  }

  const rowHeight = latSpan / rows
  const colWidth = lngSpan / cols
  const cellHeightKm = rowHeight * 111
  const cellWidthKm = colWidth * 111 * Math.cos((centerLat * Math.PI) / 180)
  const radiusMeters = Math.round(Math.hypot(cellHeightKm / 2, cellWidthKm / 2) * 1000 * 1.15)

  const cells: GeoGridCell[] = []
  let index = 0
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const lat = Number((bbox.south + rowHeight * (r + 0.5)).toFixed(6))
      const lng = Number((bbox.west + colWidth * (c + 0.5)).toFixed(6))
      cells.push({
        index,
        lat,
        lng,
        radiusMeters: Math.max(2000, radiusMeters),
        geohash9: encodeGeohash(lat, lng, 9),
      })
      index += 1
    }
  }

  return cells
}

function parseCityQuery(query: string): { cityName: string; provinceName: string | null } {
  const parts = query
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) {
    throw new Error('Debes indicar una ciudad (ej. "Tres Arroyos, Buenos Aires")')
  }
  return {
    cityName: parts[0],
    provinceName: parts.length > 1 ? parts[1] : null,
  }
}

async function fetchNominatimBbox(
  name: string,
  province: string
): Promise<BoundingBox | null> {
  try {
    const q = encodeURIComponent(`${name}, ${province}, Argentina`)
    const res = await fetch(`${NOMINATIM_ENDPOINT}?q=${q}&format=json&limit=1`, {
      headers: {
        'User-Agent': 'MintorkPadelDirectory/1.0 (contact@mintorksoft.com.ar)',
        'Accept-Language': 'es-AR,es;q=0.9',
      },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) return null
    const rows = (await res.json()) as Array<{ boundingbox?: [string, string, string, string] }>
    const bb = rows[0]?.boundingbox
    if (!bb || bb.length !== 4) return null
    const south = Number(bb[0])
    const north = Number(bb[1])
    const west = Number(bb[2])
    const east = Number(bb[3])
    if ([south, north, west, east].some((n) => Number.isNaN(n))) return null
    return { south, west, north, east }
  } catch {
    return null
  }
}

export async function resolveCity(cityQuery: string): Promise<CityResolution> {
  const { cityName, provinceName } = parseCityQuery(cityQuery)
  const params = new URLSearchParams({
    nombre: cityName,
    max: '15',
  })
  if (provinceName) {
    params.set('provincia', provinceName)
  }

  const res = await fetch(`${GEOREF_ENDPOINT}?${params.toString()}`, {
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) {
    throw new Error(`Georef AR devolvió HTTP ${res.status} al buscar "${cityQuery}"`)
  }

  const payload = (await res.json()) as { localidades?: GeorefLocalidad[] }
  const localidades = payload.localidades ?? []
  if (localidades.length === 0) {
    throw new Error(`No se encontró la localidad "${cityQuery}" en Georef AR`)
  }

  const targetCityKey = normalizeTextKey(cityName)
  const targetProvKey = provinceName ? normalizeTextKey(provinceName) : null

  const best =
    localidades.find(
      (loc) =>
        normalizeTextKey(loc.nombre) === targetCityKey &&
        (!targetProvKey || normalizeTextKey(loc.provincia.nombre) === targetProvKey)
    ) ??
    localidades.find((loc) => normalizeTextKey(loc.nombre) === targetCityKey) ??
    localidades[0]

  const lat = best.centroide.lat
  const lng = best.centroide.lon
  const nominatimBbox = await fetchNominatimBbox(best.nombre, best.provincia.nombre)

  // Asegurar un bounding box mínimo razonable (~10x10 km) por si Nominatim devuelve un punto
  const bbox: BoundingBox = nominatimBbox
    ? {
        south: Math.min(nominatimBbox.south, lat - 0.035),
        north: Math.max(nominatimBbox.north, lat + 0.035),
        west: Math.min(nominatimBbox.west, lng - 0.045),
        east: Math.max(nominatimBbox.east, lng + 0.045),
      }
    : {
        south: lat - 0.055,
        north: lat + 0.055,
        west: lng - 0.065,
        east: lng + 0.065,
      }

  return {
    georefId: best.id,
    name: best.nombre,
    province: best.provincia.nombre,
    department: best.departamento?.nombre ?? null,
    lat,
    lng,
    bbox,
    grid: buildGeoGrid(bbox, 3.5, 12),
  }
}

export function trigramSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeTextKey(aRaw)
  const b = normalizeTextKey(bRaw)
  if (!a || !b) return 0
  if (a === b) return 1

  const toTrigrams = (str: string): Set<string> => {
    const padded = `  ${str} `
    const set = new Set<string>()
    for (let i = 0; i <= padded.length - 3; i += 1) {
      set.add(padded.slice(i, i + 3))
    }
    return set
  }

  const ta = toTrigrams(a)
  const tb = toTrigrams(b)
  let intersection = 0
  for (const t of ta) {
    if (tb.has(t)) intersection += 1
  }
  const union = ta.size + tb.size - intersection
  return union === 0 ? 0 : intersection / union
}

export function levenshteinSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeTextKey(aRaw)
  const b = normalizeTextKey(bRaw)
  if (!a || !b) return 0
  if (a === b) return 1

  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))

  for (let i = 0; i <= m; i += 1) dp[i][0] = i
  for (let j = 0; j <= n; j += 1) dp[0][j] = j

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      )
    }
  }

  const maxLen = Math.max(m, n)
  return maxLen === 0 ? 1 : 1 - dp[m][n] / maxLen
}

export function combinedNameSimilarity(a: string, b: string): number {
  return Math.max(trigramSimilarity(a, b), levenshteinSimilarity(a, b))
}
