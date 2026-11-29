import * as cheerio from 'cheerio'
import { prisma } from '@/lib/prisma'
import { cleanWhitespace, normalizeContact } from '../normalize'
import type { RawContactInput } from '../types'

interface CrawlExtractionResult {
  contacts: RawContactInput[]
  courtsCountHint: number | null
  indoorHint: boolean | null
  surfaceHint: string | null
  statusCode: number
}

const AR_PHONE_TEXT_REGEX =
  /(?:\+?54\s*9?\s*)?(?:0?\d{2,4}[\s-]*(?:15)?[\s-]*\d{3,4}[\s-]?\d{4})/g

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g

async function crawlSingleUrl(url: string): Promise<CrawlExtractionResult | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; MintorkPadelDirectory/1.0; +https://mintorksoft.com.ar)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    })

    if (!res.ok) return null
    const contentType = res.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return null
    }

    const html = await res.text()
    const $ = cheerio.load(html)
    const contacts: RawContactInput[] = []

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href')?.trim()
      if (!href) return
      const lower = href.toLowerCase()

      if (lower.startsWith('tel:')) {
        contacts.push({ type: 'PHONE', value: href.slice(4), isPrimary: true })
      } else if (lower.startsWith('mailto:')) {
        contacts.push({ type: 'EMAIL', value: href.slice(7).split('?')[0] })
      } else if (lower.includes('wa.me/') || lower.includes('api.whatsapp.com')) {
        contacts.push({ type: 'WHATSAPP', value: href, isPrimary: true })
      } else if (lower.includes('instagram.com/')) {
        contacts.push({ type: 'INSTAGRAM', value: href })
      } else if (lower.includes('facebook.com/') || lower.includes('fb.com/')) {
        contacts.push({ type: 'FACEBOOK', value: href })
      } else if (
        lower.includes('alquilatucancha.com') ||
        lower.includes('atcsports.io') ||
        lower.includes('playtomic.') ||
        lower.includes('reservocancha') ||
        lower.includes('turnosweb') ||
        lower.includes('easycancha')
      ) {
        contacts.push({ type: 'BOOKING_URL', value: href, isPrimary: true })
      }
    })

    const bodyText = cleanWhitespace($('body').text()).slice(0, 20000)

    for (const phoneMatch of bodyText.match(AR_PHONE_TEXT_REGEX) ?? []) {
      contacts.push({ type: 'PHONE', value: phoneMatch })
    }
    for (const emailMatch of bodyText.match(EMAIL_REGEX) ?? []) {
      contacts.push({ type: 'EMAIL', value: emailMatch })
    }

    // Pistas suaves desde el texto de la web
    let courtsCountHint: number | null = null
    const courtsMatch = bodyText.match(/(\d{1,2})\s+canchas?\s+(?:de\s+)?p[aá]del/i)
    if (courtsMatch) {
      const parsed = Number.parseInt(courtsMatch[1], 10)
      if (parsed > 0 && parsed <= 30) courtsCountHint = parsed
    }

    const lowerBody = bodyText.toLowerCase()
    const indoorHint =
      /techad[ao]s?|indoor|cubiertas?/i.test(lowerBody)
        ? true
        : /descubiertas?|aire libre/i.test(lowerBody)
          ? false
          : null

    let surfaceHint: string | null = null
    if (/blindex|panor[aá]mic[ao]/i.test(lowerBody)) surfaceHint = 'blindex'
    else if (/c[eé]sped sint[eé]tico|sint[eé]tico/i.test(lowerBody)) surfaceHint = 'synthetic'
    else if (/cemento/i.test(lowerBody)) surfaceHint = 'cement'

    return {
      contacts,
      courtsCountHint,
      indoorHint,
      surfaceHint,
      statusCode: res.status,
    }
  } catch {
    return null
  }
}

export async function enrichCityClubsFromWeb(
  cityId: number,
  onLog?: (msg: string) => void
): Promise<{ visited: number; enrichedClubs: number; newContacts: number }> {
  const clubs = await prisma.padelClub.findMany({
    where: { cityId },
    include: { contacts: true },
  })

  const targets = clubs
    .map((club) => {
      const websites = club.contacts.filter((c) => c.type === 'WEBSITE')
      return { club, websites }
    })
    .filter((t) => t.websites.length > 0)

  if (targets.length === 0) {
    return { visited: 0, enrichedClubs: 0, newContacts: 0 }
  }

  let visited = 0
  let enrichedClubs = 0
  let newContacts = 0

  const CONCURRENCY = 4
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY)
    await Promise.all(
      batch.map(async ({ club, websites }) => {
        const existingKeys = new Set(
          club.contacts.map((c) => `${c.type}:${c.normalizedValue}`)
        )

        let clubAdded = 0
        let bestCourtsHint: number | null = null
        let bestIndoorHint: boolean | null = null
        let bestSurfaceHint: string | null = null
        const crawledUrls: string[] = []

        for (const site of websites.slice(0, 2)) {
          visited += 1
          const res = await crawlSingleUrl(site.value)
          if (!res) continue
          crawledUrls.push(site.value)

          if (res.courtsCountHint && !bestCourtsHint) bestCourtsHint = res.courtsCountHint
          if (res.indoorHint !== null && bestIndoorHint === null) bestIndoorHint = res.indoorHint
          if (res.surfaceHint && !bestSurfaceHint) bestSurfaceHint = res.surfaceHint

          for (const rawContact of res.contacts) {
            const norm = normalizeContact(rawContact)
            if (!norm) continue
            const key = `${norm.type}:${norm.normalizedValue}`
            if (existingKeys.has(key)) continue
            existingKeys.add(key)

            await prisma.padelClubContact.upsert({
              where: {
                clubId_type_normalizedValue: {
                  clubId: club.id,
                  type: norm.type,
                  normalizedValue: norm.normalizedValue,
                },
              },
              update: {},
              create: {
                clubId: club.id,
                type: norm.type,
                value: norm.value,
                normalizedValue: norm.normalizedValue,
                sourceName: 'web_crawler',
                isPrimary: norm.isPrimary,
              },
            })
            clubAdded += 1
            newContacts += 1
          }
        }

        if (crawledUrls.length > 0) {
          await prisma.padelClubSource.upsert({
            where: {
              sourceName_externalId: {
                sourceName: 'web_crawler',
                externalId: `club:${club.id}`,
              },
            },
            update: {
              sourceUrl: crawledUrls[0],
              rawPayloadJson: {
                crawledUrls,
                addedContacts: clubAdded,
                courtsCountHint: bestCourtsHint,
                indoorHint: bestIndoorHint,
                surfaceHint: bestSurfaceHint,
              },
              fetchedAt: new Date(),
            },
            create: {
              clubId: club.id,
              sourceName: 'web_crawler',
              externalId: `club:${club.id}`,
              sourceUrl: crawledUrls[0],
              rawPayloadJson: {
                crawledUrls,
                addedContacts: clubAdded,
                courtsCountHint: bestCourtsHint,
                indoorHint: bestIndoorHint,
                surfaceHint: bestSurfaceHint,
              },
            },
          })

          if (!club.verifiedManually) {
            const updates: {
              courtsCount?: number
              indoorCount?: number
              surfaceType?: string
            } = {}
            if (!club.courtsCount && bestCourtsHint) updates.courtsCount = bestCourtsHint
            if (!club.indoorCount && bestIndoorHint === true && (club.courtsCount ?? bestCourtsHint)) {
              updates.indoorCount = club.courtsCount ?? bestCourtsHint ?? undefined
            }
            if (!club.surfaceType && bestSurfaceHint) updates.surfaceType = bestSurfaceHint

            if (Object.keys(updates).length > 0) {
              await prisma.padelClub.update({
                where: { id: club.id },
                data: updates,
              })
            }
          }

          if (clubAdded > 0) enrichedClubs += 1
        }
      })
    )
  }

  onLog?.(
    `[web_crawler] Visitadas ${visited} URLs -> ${enrichedClubs} clubes enriquecidos (+${newContacts} contactos)`
  )

  return { visited, enrichedClubs, newContacts }
}
