'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { recalculateClubConfidence } from '@/lib/padel/dedup'
import { cleanWhitespace, normalizeClubName, normalizeContact } from '@/lib/padel/normalize'
import { runCityPipeline } from '@/lib/padel/orchestrator'
import type {
  PadelCityDTO,
  PadelClubDTO,
  PadelDirectoryDashboardDTO,
  PadelScrapeRunDTO,
  PadelSourceKey,
  PipelineSummary,
} from '@/lib/padel/types'

function requireEditorRole(role: string) {
  if (role === 'VIEWER') {
    throw new Error('Tu usuario tiene permisos de solo lectura.')
  }
}

export async function getPadelDirectoryDashboard(
  cityId?: number
): Promise<PadelDirectoryDashboardDTO> {
  await requireApiAuth()

  const [citiesRaw, clubsRaw, runsRaw] = await Promise.all([
    prisma.padelCity.findMany({
      orderBy: [{ lastScrapedAt: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { clubs: true } } },
    }),
    prisma.padelClub.findMany({
      where: cityId ? { cityId } : undefined,
      orderBy: [{ confidenceScore: 'desc' }, { canonicalName: 'asc' }],
      include: {
        city: { select: { name: true, province: true } },
        contacts: { orderBy: [{ isPrimary: 'desc' }, { type: 'asc' }] },
        sources: { orderBy: { fetchedAt: 'desc' } },
      },
    }),
    prisma.padelScrapeRun.findMany({
      where: cityId ? { cityId } : undefined,
      orderBy: { startedAt: 'desc' },
      take: 60,
      include: {
        city: { select: { name: true, province: true } },
      },
    }),
  ])

  const cities: PadelCityDTO[] = citiesRaw.map((c) => ({
    id: c.id,
    georefId: c.georefId,
    name: c.name,
    province: c.province,
    department: c.department,
    lat: c.lat,
    lng: c.lng,
    lastScrapedAt: c.lastScrapedAt ? c.lastScrapedAt.toISOString() : null,
    clubsCount: c._count.clubs,
  }))

  const clubs: PadelClubDTO[] = clubsRaw.map((club) => ({
    id: club.id,
    cityId: club.cityId,
    cityName: club.city.name,
    cityProvince: club.city.province,
    canonicalName: club.canonicalName,
    normalizedName: club.normalizedName,
    address: club.address,
    lat: club.lat,
    lng: club.lng,
    status: club.status,
    courtsCount: club.courtsCount,
    indoorCount: club.indoorCount,
    outdoorCount: club.outdoorCount,
    surfaceType: club.surfaceType,
    hasLighting: club.hasLighting,
    rating: club.rating,
    reviewsCount: club.reviewsCount,
    confidenceScore: club.confidenceScore,
    needsReview: club.needsReview,
    reviewNotes: club.reviewNotes,
    verifiedManually: club.verifiedManually,
    contacted: club.contacted,
    contactedAt: club.contactedAt ? club.contactedAt.toISOString() : null,
    outreachStatus: club.outreachStatus,
    outreachNotes: club.outreachNotes,
    contacts: club.contacts.map((ct) => ({
      id: ct.id,
      type: ct.type,
      value: ct.value,
      normalizedValue: ct.normalizedValue,
      sourceName: ct.sourceName,
      isPrimary: ct.isPrimary,
      verifiedAt: ct.verifiedAt ? ct.verifiedAt.toISOString() : null,
    })),
    sources: club.sources.map((src) => ({
      id: src.id,
      sourceName: src.sourceName,
      externalId: src.externalId,
      sourceUrl: src.sourceUrl,
      fetchedAt: src.fetchedAt.toISOString(),
    })),
    updatedAt: club.updatedAt.toISOString(),
  }))

  const runs: PadelScrapeRunDTO[] = runsRaw.map((run) => ({
    id: run.id,
    cityId: run.cityId,
    cityName: run.city.name,
    cityProvince: run.city.province,
    sourceName: run.sourceName,
    status: run.status,
    itemsFound: run.itemsFound,
    itemsNew: run.itemsNew,
    itemsUpdated: run.itemsUpdated,
    itemsMerged: run.itemsMerged,
    errorLog: run.errorLog,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
  }))

  const withDirectContact = clubs.filter((c) =>
    c.contacts.some((ct) => ['PHONE', 'WHATSAPP', 'BOOKING_URL'].includes(ct.type))
  ).length
  const contactedCount = clubs.filter((c) => c.contacted).length
  const interestedOrClosedCount = clubs.filter(
    (c) => c.outreachStatus === 'INTERESTED' || c.outreachStatus === 'SALE_CLOSED'
  ).length

  return {
    cities,
    clubs,
    runs,
    kpis: {
      totalCities: cities.length,
      totalClubs: clubs.length,
      withDirectContact,
      needsReviewCount: clubs.filter((c) => c.needsReview).length,
      verifiedCount: clubs.filter((c) => c.verifiedManually).length,
      contactedCount,
      notContactedCount: clubs.length - contactedCount,
      interestedOrClosedCount,
    },
  }
}

const runScrapeSchema = z.object({
  cityQuery: z.string().trim().min(2, 'Indicá una ciudad válida').max(120),
  sources: z.array(z.enum(['osm', 'atc', 'google_maps'])).min(1, 'Seleccioná al menos una fuente'),
  runCrawler: z.boolean().default(true),
  maxMapsResults: z.number().int().min(5).max(120).optional(),
})

export async function runCityScrapeAction(
  input: z.infer<typeof runScrapeSchema>
): Promise<{ success: boolean; summary?: PipelineSummary; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)

    const parsed = runScrapeSchema.parse(input)
    const summary = await runCityPipeline({
      cityQuery: parsed.cityQuery,
      sources: parsed.sources as Array<Exclude<PadelSourceKey, 'web_crawler'>>,
      runCrawler: parsed.runCrawler,
      maxMapsResults: parsed.maxMapsResults ?? 40,
    })

    revalidatePath('/dashboard/padel-clubs')
    return { success: true, summary }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error ejecutando el barrido',
    }
  }
}

const updateClubSchema = z.object({
  id: z.number().int().positive(),
  canonicalName: z.string().trim().min(2).max(191),
  address: z.string().trim().max(191).nullable().optional(),
  status: z.enum(['ACTIVE', 'POSSIBLY_CLOSED', 'CLOSED', 'UNVERIFIED']),
  courtsCount: z.number().int().min(0).max(50).nullable().optional(),
  indoorCount: z.number().int().min(0).max(50).nullable().optional(),
  outdoorCount: z.number().int().min(0).max(50).nullable().optional(),
  surfaceType: z.string().trim().max(64).nullable().optional(),
  hasLighting: z.boolean().nullable().optional(),
  needsReview: z.boolean().optional(),
  reviewNotes: z.string().trim().max(1000).nullable().optional(),
  verifiedManually: z.boolean().optional(),
})

export async function updatePadelClubAction(
  input: z.infer<typeof updateClubSchema>
): Promise<{ success: boolean; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)
    const data = updateClubSchema.parse(input)

    const cleanName = cleanWhitespace(data.canonicalName)
    await prisma.padelClub.update({
      where: { id: data.id },
      data: {
        canonicalName: cleanName,
        normalizedName: normalizeClubName(cleanName) || cleanName.toLowerCase(),
        address: data.address ? cleanWhitespace(data.address) : null,
        status: data.status,
        courtsCount: data.courtsCount ?? null,
        indoorCount: data.indoorCount ?? null,
        outdoorCount: data.outdoorCount ?? null,
        surfaceType: data.surfaceType || null,
        hasLighting: data.hasLighting ?? null,
        needsReview: data.needsReview ?? false,
        reviewNotes: data.reviewNotes || null,
        verifiedManually: data.verifiedManually ?? true,
      },
    })

    await recalculateClubConfidence(data.id)
    revalidatePath('/dashboard/padel-clubs')
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo actualizar el club',
    }
  }
}

const addContactSchema = z.object({
  clubId: z.number().int().positive(),
  type: z.enum(['PHONE', 'WHATSAPP', 'INSTAGRAM', 'FACEBOOK', 'WEBSITE', 'EMAIL', 'BOOKING_URL']),
  value: z.string().trim().min(2).max(500),
  isPrimary: z.boolean().optional(),
})

export async function addPadelContactAction(
  input: z.infer<typeof addContactSchema>
): Promise<{ success: boolean; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)
    const parsed = addContactSchema.parse(input)

    const normalized = normalizeContact({
      type: parsed.type,
      value: parsed.value,
      isPrimary: parsed.isPrimary ?? true,
    })

    if (!normalized) {
      return { success: false, error: 'El formato del contacto no es válido' }
    }

    await prisma.padelClubContact.upsert({
      where: {
        clubId_type_normalizedValue: {
          clubId: parsed.clubId,
          type: normalized.type,
          normalizedValue: normalized.normalizedValue,
        },
      },
      update: {
        value: normalized.value,
        isPrimary: normalized.isPrimary,
        verifiedAt: new Date(),
      },
      create: {
        clubId: parsed.clubId,
        type: normalized.type,
        value: normalized.value,
        normalizedValue: normalized.normalizedValue,
        sourceName: 'manual',
        isPrimary: normalized.isPrimary,
        verifiedAt: new Date(),
      },
    })

    await recalculateClubConfidence(parsed.clubId)
    revalidatePath('/dashboard/padel-clubs')
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo agregar el contacto',
    }
  }
}

export async function deletePadelContactAction(
  contactId: number
): Promise<{ success: boolean; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)

    const existing = await prisma.padelClubContact.findUnique({
      where: { id: contactId },
      select: { clubId: true },
    })
    if (!existing) return { success: false, error: 'Contacto no encontrado' }

    await prisma.padelClubContact.delete({ where: { id: contactId } })
    await recalculateClubConfidence(existing.clubId)
    revalidatePath('/dashboard/padel-clubs')
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo eliminar el contacto',
    }
  }
}

const mergeClubsSchema = z.object({
  keepClubId: z.number().int().positive(),
  mergeClubId: z.number().int().positive(),
})

export async function mergePadelClubsAction(
  input: z.infer<typeof mergeClubsSchema>
): Promise<{ success: boolean; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)
    const { keepClubId, mergeClubId } = mergeClubsSchema.parse(input)

    if (keepClubId === mergeClubId) {
      return { success: false, error: 'No podés fusionar un club consigo mismo' }
    }

    await prisma.$transaction(async (tx) => {
      const [keep, merge] = await Promise.all([
        tx.padelClub.findUnique({
          where: { id: keepClubId },
          include: { contacts: true, sources: true },
        }),
        tx.padelClub.findUnique({
          where: { id: mergeClubId },
          include: { contacts: true, sources: true },
        }),
      ])

      if (!keep || !merge) {
        throw new Error('Alguno de los clubes seleccionados no existe')
      }

      const existingContactKeys = new Set(
        keep.contacts.map((c) => `${c.type}:${c.normalizedValue}`)
      )

      for (const ct of merge.contacts) {
        const key = `${ct.type}:${ct.normalizedValue}`
        if (existingContactKeys.has(key)) {
          await tx.padelClubContact.delete({ where: { id: ct.id } })
        } else {
          existingContactKeys.add(key)
          await tx.padelClubContact.update({
            where: { id: ct.id },
            data: { clubId: keepClubId },
          })
        }
      }

      for (const src of merge.sources) {
        await tx.padelClubSource.update({
          where: { id: src.id },
          data: { clubId: keepClubId },
        })
      }

      const mergedNotes = [keep.outreachNotes, merge.outreachNotes]
        .filter((v): v is string => Boolean(v && v.trim()))
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .join('\n---\n')

      await tx.padelClub.update({
        where: { id: keepClubId },
        data: {
          address: keep.address ?? merge.address,
          lat: keep.lat ?? merge.lat,
          lng: keep.lng ?? merge.lng,
          courtsCount: keep.courtsCount ?? merge.courtsCount,
          indoorCount: keep.indoorCount ?? merge.indoorCount,
          outdoorCount: keep.outdoorCount ?? merge.outdoorCount,
          surfaceType: keep.surfaceType ?? merge.surfaceType,
          hasLighting: keep.hasLighting ?? merge.hasLighting,
          rating: keep.rating ?? merge.rating,
          reviewsCount: keep.reviewsCount ?? merge.reviewsCount,
          contacted: keep.contacted || merge.contacted,
          contactedAt: keep.contactedAt ?? merge.contactedAt,
          outreachStatus: keep.outreachStatus ?? merge.outreachStatus,
          outreachNotes: mergedNotes || null,
          needsReview: false,
          reviewNotes: null,
        },
      })

      await tx.padelClub.delete({ where: { id: mergeClubId } })
    })

    await recalculateClubConfidence(keepClubId)
    revalidatePath('/dashboard/padel-clubs')
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'No se pudieron fusionar los clubes',
    }
  }
}

const updateOutreachSchema = z.object({
  id: z.number().int().positive(),
  contacted: z.boolean(),
  outreachStatus: z
    .enum(['NO_RESPONSE', 'NOT_INTERESTED', 'HAS_OTHER_SYSTEM', 'INTERESTED', 'SALE_CLOSED'])
    .nullable()
    .optional(),
  outreachNotes: z.string().trim().max(4000).nullable().optional(),
})

export async function updatePadelOutreachAction(
  input: z.infer<typeof updateOutreachSchema>
): Promise<{ success: boolean; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)
    const parsed = updateOutreachSchema.parse(input)

    const existing = await prisma.padelClub.findUnique({
      where: { id: parsed.id },
      select: { id: true, contactedAt: true },
    })
    if (!existing) {
      return { success: false, error: 'Club no encontrado' }
    }

    const effectiveStatus = parsed.outreachStatus ?? null
    const effectiveContacted = effectiveStatus !== null ? true : parsed.contacted

    await prisma.padelClub.update({
      where: { id: parsed.id },
      data: {
        contacted: effectiveContacted,
        contactedAt: effectiveContacted ? (existing.contactedAt ?? new Date()) : null,
        outreachStatus: effectiveContacted ? effectiveStatus : null,
        outreachNotes: parsed.outreachNotes || null,
      },
    })

    revalidatePath('/dashboard/padel-clubs')
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo guardar el seguimiento',
    }
  }
}

export async function deletePadelClubAction(
  id: number
): Promise<{ success: boolean; error?: string }> {
  try {
    const session = await requireApiAuth()
    requireEditorRole(session.role)

    await prisma.padelClub.delete({ where: { id } })
    revalidatePath('/dashboard/padel-clubs')
    return { success: true }
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'No se pudo eliminar el club',
    }
  }
}
