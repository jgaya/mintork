import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { combinedNameSimilarity, haversineMeters } from './geo'
import { cleanWhitespace, normalizeClubName, normalizeContact, type NormalizedContact } from './normalize'
import type { PadelClubStatusValue, RawClubCandidate } from './types'

export type DedupOutcome = 'new' | 'updated' | 'merged'

const MATCHABLE_CONTACT_TYPES = new Set([
  'PHONE',
  'WHATSAPP',
  'INSTAGRAM',
  'WEBSITE',
  'BOOKING_URL',
])

export function toInputJson(value: unknown): Prisma.InputJsonValue {
  if (value === undefined || value === null) return {}
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

function mergeStatus(
  existing: PadelClubStatusValue,
  incoming: PadelClubStatusValue | undefined,
  sourceName: string
): PadelClubStatusValue {
  if (!incoming || incoming === 'UNVERIFIED') return existing
  if (incoming === 'CLOSED' && sourceName === 'google_maps') return 'CLOSED'
  if (existing === 'ACTIVE') return 'ACTIVE'
  if (incoming === 'ACTIVE') return 'ACTIVE'
  if (existing === 'UNVERIFIED') return incoming
  return existing
}

export async function recalculateClubConfidence(clubId: number): Promise<number> {
  const club = await prisma.padelClub.findUnique({
    where: { id: clubId },
    include: { contacts: true, sources: true },
  })
  if (!club) return 0

  const discoverySources = new Set(
    club.sources.map((s) => s.sourceName).filter((s) => s !== 'web_crawler')
  )

  let score = 0
  if (discoverySources.size >= 3) score += 70
  else if (discoverySources.size === 2) score += 55
  else if (discoverySources.size === 1) score += 30

  if (club.lat !== null && club.lng !== null && club.address) score += 10
  else if (club.lat !== null && club.lng !== null) score += 5

  const hasDirectContact = club.contacts.some((c) =>
    ['PHONE', 'WHATSAPP', 'BOOKING_URL'].includes(c.type)
  )
  if (hasDirectContact) score += 10

  const hasActiveSignal =
    club.sources.some((s) => s.sourceName === 'atc' || s.sourceName === 'web_crawler') ||
    (club.reviewsCount ?? 0) > 0 ||
    club.rating !== null
  if (hasActiveSignal) score += 10

  if (club.status === 'CLOSED') score -= 40
  else if (club.status === 'POSSIBLY_CLOSED') score -= 15

  const clamped = Math.max(0, Math.min(100, score))

  if (clamped !== club.confidenceScore) {
    await prisma.padelClub.update({
      where: { id: club.id },
      data: { confidenceScore: clamped },
    })
  }

  return clamped
}

export async function upsertAndDeduplicateCandidate(
  cityId: number,
  candidate: RawClubCandidate
): Promise<{ clubId: number; outcome: DedupOutcome }> {
  const cleanName = cleanWhitespace(candidate.name)
  const normName = normalizeClubName(cleanName)
  const normalizedContacts = candidate.contacts
    .map((c) => normalizeContact(c))
    .filter((c): c is NormalizedContact => c !== null)

  // 1. Coincidencia exacta por (sourceName, externalId)
  const existingSource = await prisma.padelClubSource.findUnique({
    where: {
      sourceName_externalId: {
        sourceName: candidate.sourceName,
        externalId: candidate.externalId.slice(0, 191),
      },
    },
    include: { club: true },
  })

  let targetClubId: number | null = existingSource?.clubId ?? null
  let outcome: DedupOutcome = existingSource ? 'updated' : 'new'
  let reviewHint: string | null = null

  // 2. Coincidencia exacta por contacto normalizado en la misma ciudad
  if (!targetClubId && normalizedContacts.length > 0) {
    const matchable = normalizedContacts.filter((c) => MATCHABLE_CONTACT_TYPES.has(c.type))
    if (matchable.length > 0) {
      const contactMatch = await prisma.padelClubContact.findFirst({
        where: {
          club: { cityId },
          OR: matchable.map((c) => ({
            type: c.type,
            normalizedValue: c.normalizedValue,
          })),
        },
        select: { clubId: true },
      })
      if (contactMatch) {
        targetClubId = contactMatch.clubId
        outcome = 'merged'
      }
    }
  }

  // 3. Coincidencia geográfica + similitud de nombre en la ciudad
  if (!targetClubId) {
    const cityClubs = await prisma.padelClub.findMany({
      where: { cityId },
      select: {
        id: true,
        canonicalName: true,
        normalizedName: true,
        lat: true,
        lng: true,
      },
    })

    let bestFuzzyMatch: { id: number; name: string; sim: number; dist: number | null } | null = null
    let closestCollision: { id: number; name: string; dist: number; sim: number } | null = null

    for (const existing of cityClubs) {
      const dist =
        candidate.lat != null &&
        candidate.lng != null &&
        existing.lat != null &&
        existing.lng != null
          ? haversineMeters(candidate.lat, candidate.lng, existing.lat, existing.lng)
          : null

      const sim = combinedNameSimilarity(normName || cleanName, existing.normalizedName || existing.canonicalName)
      const containsName =
        Boolean(normName && existing.normalizedName) &&
        (normName.includes(existing.normalizedName) || existing.normalizedName.includes(normName))

      // Regla de fusión fuerte por proximidad (< 100 m)
      if (dist !== null && dist < 100 && (sim >= 0.45 || containsName)) {
        targetClubId = existing.id
        outcome = 'merged'
        break
      }

      // Regla de fusión fuerte por similitud alta en radio cercano (< 2.5 km o sin coords)
      if ((dist === null || dist < 2500) && sim >= 0.85) {
        targetClubId = existing.id
        outcome = 'merged'
        break
      }

      if (dist !== null && dist < 100 && sim < 0.45) {
        if (!closestCollision || dist < closestCollision.dist) {
          closestCollision = { id: existing.id, name: existing.canonicalName, dist, sim }
        }
      }

      if (sim >= 0.6 && sim < 0.85 && (dist === null || dist < 4000)) {
        if (!bestFuzzyMatch || sim > bestFuzzyMatch.sim) {
          bestFuzzyMatch = { id: existing.id, name: existing.canonicalName, sim, dist }
        }
      }
    }

    if (!targetClubId) {
      if (closestCollision) {
        reviewHint = `A ${Math.round(closestCollision.dist)}m de #${closestCollision.id} (${closestCollision.name}) con nombre distinto`
      } else if (bestFuzzyMatch) {
        reviewHint = `Posible duplicado de #${bestFuzzyMatch.id} (${bestFuzzyMatch.name}, similitud ${Math.round(bestFuzzyMatch.sim * 100)}%)`
      }
    }
  }

  // Crear o actualizar entidad maestra
  if (!targetClubId) {
    const created = await prisma.padelClub.create({
      data: {
        cityId,
        canonicalName: cleanName.slice(0, 191),
        normalizedName: (normName || cleanName.toLowerCase()).slice(0, 191),
        address: candidate.address ? cleanWhitespace(candidate.address).slice(0, 191) : null,
        lat: candidate.lat ?? null,
        lng: candidate.lng ?? null,
        status: candidate.status ?? 'UNVERIFIED',
        courtsCount: candidate.courtsCount ?? null,
        indoorCount: candidate.indoorCount ?? null,
        outdoorCount: candidate.outdoorCount ?? null,
        surfaceType: candidate.surfaceType ?? null,
        hasLighting: candidate.hasLighting ?? null,
        openingHoursJson: candidate.openingHoursJson
          ? toInputJson(candidate.openingHoursJson)
          : undefined,
        rating: candidate.rating ?? null,
        reviewsCount: candidate.reviewsCount ?? null,
        needsReview: Boolean(reviewHint),
        reviewNotes: reviewHint,
      },
    })
    targetClubId = created.id
    outcome = 'new'
  } else {
    const current = await prisma.padelClub.findUnique({ where: { id: targetClubId } })
    if (current && !current.verifiedManually) {
      const isAtc = candidate.sourceName === 'atc'
      const updateData: Prisma.PadelClubUpdateInput = {
        status: mergeStatus(current.status, candidate.status, candidate.sourceName),
      }

      if (!current.address && candidate.address) {
        updateData.address = cleanWhitespace(candidate.address).slice(0, 191)
      }
      if (current.lat === null && candidate.lat != null) updateData.lat = candidate.lat
      if (current.lng === null && candidate.lng != null) updateData.lng = candidate.lng

      // Priorizar datos estructurados de ATC o completar faltantes
      if (candidate.courtsCount != null && (isAtc || current.courtsCount === null)) {
        updateData.courtsCount = candidate.courtsCount
      }
      if (candidate.indoorCount != null && (isAtc || current.indoorCount === null)) {
        updateData.indoorCount = candidate.indoorCount
      }
      if (candidate.outdoorCount != null && (isAtc || current.outdoorCount === null)) {
        updateData.outdoorCount = candidate.outdoorCount
      }
      if (candidate.surfaceType && (isAtc || !current.surfaceType)) {
        updateData.surfaceType = candidate.surfaceType
      }
      if (candidate.hasLighting != null && (isAtc || current.hasLighting === null)) {
        updateData.hasLighting = candidate.hasLighting
      }
      if (candidate.openingHoursJson && (!current.openingHoursJson || isAtc)) {
        updateData.openingHoursJson = toInputJson(candidate.openingHoursJson)
      }
      if (candidate.rating != null && (candidate.sourceName === 'google_maps' || current.rating === null)) {
        updateData.rating = candidate.rating
      }
      if (
        candidate.reviewsCount != null &&
        (candidate.sourceName === 'google_maps' || current.reviewsCount === null)
      ) {
        updateData.reviewsCount = candidate.reviewsCount
      }

      // Preferir nombre de Google Maps o ATC sobre nombres genéricos de OSM
      if (
        current.canonicalName.startsWith('Canchas Pádel ') &&
        !cleanName.startsWith('Canchas Pádel ')
      ) {
        updateData.canonicalName = cleanName.slice(0, 191)
        updateData.normalizedName = (normName || cleanName.toLowerCase()).slice(0, 191)
      }

      await prisma.padelClub.update({
        where: { id: current.id },
        data: updateData,
      })
    }
  }

  // Guardar evidencia cruda por fuente
  await prisma.padelClubSource.upsert({
    where: {
      sourceName_externalId: {
        sourceName: candidate.sourceName,
        externalId: candidate.externalId.slice(0, 191),
      },
    },
    update: {
      clubId: targetClubId,
      sourceUrl: candidate.sourceUrl ? candidate.sourceUrl.slice(0, 700) : null,
      rawPayloadJson: toInputJson(candidate.rawPayload),
      fetchedAt: new Date(),
    },
    create: {
      clubId: targetClubId,
      sourceName: candidate.sourceName,
      externalId: candidate.externalId.slice(0, 191),
      sourceUrl: candidate.sourceUrl ? candidate.sourceUrl.slice(0, 700) : null,
      rawPayloadJson: toInputJson(candidate.rawPayload),
    },
  })

  // Guardar contactos normalizados deduplicados
  for (const contact of normalizedContacts) {
    await prisma.padelClubContact.upsert({
      where: {
        clubId_type_normalizedValue: {
          clubId: targetClubId,
          type: contact.type,
          normalizedValue: contact.normalizedValue.slice(0, 191),
        },
      },
      update: {
        value: contact.value.slice(0, 500),
      },
      create: {
        clubId: targetClubId,
        type: contact.type,
        value: contact.value.slice(0, 500),
        normalizedValue: contact.normalizedValue.slice(0, 191),
        sourceName: candidate.sourceName,
        isPrimary: contact.isPrimary,
      },
    })
  }

  await recalculateClubConfidence(targetClubId)

  return { clubId: targetClubId, outcome }
}

/**
 * Tras enriquecer sitios web, detecta si dos clubes de la misma ciudad pasaron a compartir
 * teléfono, WhatsApp o Instagram para marcarlos en revisión manual.
 */
export async function flagCrossClubSharedContacts(cityId: number): Promise<void> {
  const contacts = await prisma.padelClubContact.findMany({
    where: {
      club: { cityId },
      type: { in: ['PHONE', 'WHATSAPP', 'INSTAGRAM'] },
    },
    select: {
      clubId: true,
      type: true,
      normalizedValue: true,
      club: { select: { canonicalName: true, reviewNotes: true } },
    },
  })

  const grouped = new Map<string, Array<{ clubId: number; name: string; notes: string | null }>>()
  for (const c of contacts) {
    const key = `${c.type}:${c.normalizedValue}`
    const list = grouped.get(key) ?? []
    if (!list.some((item) => item.clubId === c.clubId)) {
      list.push({ clubId: c.clubId, name: c.club.canonicalName, notes: c.club.reviewNotes })
    }
    grouped.set(key, list)
  }

  for (const [contactKey, clubs] of grouped.entries()) {
    if (clubs.length < 2) continue
    for (const club of clubs) {
      const others = clubs
        .filter((o) => o.clubId !== club.clubId)
        .map((o) => `#${o.clubId} (${o.name})`)
        .join(', ')
      const note = `Comparte contacto (${contactKey}) con ${others}`
      if (club.notes?.includes(note)) continue
      await prisma.padelClub.update({
        where: { id: club.clubId },
        data: {
          needsReview: true,
          reviewNotes: club.notes ? `${club.notes} | ${note}` : note,
        },
      })
    }
  }
}
