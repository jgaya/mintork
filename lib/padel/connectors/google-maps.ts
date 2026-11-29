import fs from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { isWithinBbox } from '../geo'
import { cleanWhitespace } from '../normalize'
import type {
  CityResolution,
  PadelClubStatusValue,
  RawClubCandidate,
  RawContactInput,
} from '../types'

const BROWSER_CANDIDATE_PATHS = [
  process.env.CHROME_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter((p): p is string => Boolean(p))

export function resolveBrowserExecutable(): string | null {
  for (const candidate of BROWSER_CANDIDATE_PATHS) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

function parseCoordsFromMapsUrl(url: string): { lat: number; lng: number } | null {
  const exactMatch = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
  if (exactMatch) {
    return { lat: Number(exactMatch[1]), lng: Number(exactMatch[2]) }
  }
  const viewportMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (viewportMatch) {
    return { lat: Number(viewportMatch[1]), lng: Number(viewportMatch[2]) }
  }
  return null
}

function extractPlaceExternalId(url: string): string {
  const cidMatch = url.match(/0x[0-9a-f]+:0x[0-9a-f]+/i)
  if (cidMatch) return cidMatch[0].toLowerCase()
  const placeMatch = url.match(/\/maps\/place\/([^/?]+)/)
  if (placeMatch) return decodeURIComponent(placeMatch[1]).slice(0, 180)
  return url.slice(0, 180)
}

async function dismissConsentIfPresent(page: Page): Promise<void> {
  try {
    const consentBtn = page
      .locator(
        'button:has-text("Aceptar todo"), button:has-text("Accept all"), button:has-text("Rechazar todo"), button:has-text("Reject all")'
      )
      .first()
    if (await consentBtn.isVisible({ timeout: 2000 })) {
      await consentBtn.click()
      await page.waitForTimeout(1000)
    }
  } catch {
    // Sin diálogo de consentimiento
  }
}

async function isBlockedByAntiBot(page: Page): Promise<boolean> {
  const url = page.url().toLowerCase()
  if (url.includes('/sorry/') || url.includes('consent.google.com/m?')) {
    return true
  }
  try {
    const bodyText = (await page.locator('body').innerText({ timeout: 2000 })).toLowerCase()
    return (
      bodyText.includes('unusual traffic') ||
      bodyText.includes('tráfico inusual') ||
      bodyText.includes('no soy un robot') ||
      bodyText.includes("i'm not a robot")
    )
  } catch {
    return false
  }
}

export async function fetchGoogleMapsCandidates(
  city: CityResolution,
  options: { maxResults?: number; onLog?: (msg: string) => void } = {}
): Promise<{ candidates: RawClubCandidate[]; warning: string | null }> {
  const executablePath = resolveBrowserExecutable()
  if (!executablePath) {
    return {
      candidates: [],
      warning:
        'No se encontró Chrome/Edge local para Playwright. Definí CHROME_EXECUTABLE_PATH si querés habilitar Google Maps.',
    }
  }

  const maxResults = options.maxResults ?? 40
  const queries = [
    `canchas de padel ${city.name} ${city.province}`,
    `club de padel ${city.name} ${city.province}`,
  ]

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
  })

  const placeUrls = new Map<string, string>()
  const candidates: RawClubCandidate[] = []
  let warning: string | null = null

  try {
    const context = await browser.newContext({
      locale: 'es-AR',
      viewport: { width: 1280, height: 900 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    })
    const page = await context.newPage()

    for (const q of queries) {
      if (placeUrls.size >= maxResults) break

      const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(q)}/@${city.lat},${city.lng},13z?hl=es-419`
      options.onLog?.(`[google_maps] Buscando: ${q}`)
      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 })
      await page.waitForTimeout(2000)
      await dismissConsentIfPresent(page)

      if (await isBlockedByAntiBot(page)) {
        warning = 'Google Maps mostró verificación anti-bot; conector detenido limpiamente.'
        break
      }

      // Si Google redirigió directamente a una ficha única
      if (page.url().includes('/maps/place/')) {
        const cleanUrl = page.url().split('&entry=')[0]
        placeUrls.set(extractPlaceExternalId(cleanUrl), cleanUrl)
        continue
      }

      const feed = page.locator('[role="feed"]').first()
      const hasFeed = await feed.isVisible({ timeout: 5000 }).catch(() => false)
      if (!hasFeed) continue

      let stagnantRounds = 0
      let prevCount = 0

      for (let step = 0; step < 12; step += 1) {
        const links = await page
          .locator('a[href*="/maps/place/"]')
          .evaluateAll((els) =>
            els.map((el) => (el as HTMLAnchorElement).href).filter(Boolean)
          )

        for (const href of links) {
          const extId = extractPlaceExternalId(href)
          if (!placeUrls.has(extId)) {
            placeUrls.set(extId, href)
          }
          if (placeUrls.size >= maxResults) break
        }

        if (placeUrls.size >= maxResults) break
        if (placeUrls.size === prevCount) stagnantRounds += 1
        else stagnantRounds = 0
        prevCount = placeUrls.size
        if (stagnantRounds >= 3) break

        await feed.evaluate((el) => {
          el.scrollBy(0, el.scrollHeight)
        })
        await page.waitForTimeout(1300)
      }
    }

    const entries = Array.from(placeUrls.entries()).slice(0, maxResults)
    options.onLog?.(`[google_maps] Extrayendo ${entries.length} fichas...`)

    for (const [extId, url] of entries) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
        await page.waitForSelector('h1', { timeout: 6000 }).catch(() => null)
        await page.waitForTimeout(900)

        if (await isBlockedByAntiBot(page)) {
          warning = 'Google Maps activó control anti-bot durante la lectura de fichas.'
          break
        }

        const extracted = await page.evaluate(() => {
          const title = document.querySelector('h1')?.textContent?.trim() ?? ''
          const category =
            document.querySelector('button[jsaction*="category"]')?.textContent?.trim() ?? null
          const addressBtn = document.querySelector('button[data-item-id="address"]')
          const address =
            addressBtn?.getAttribute('aria-label')?.replace(/^Dirección:\s*/i, '').trim() ??
            addressBtn?.textContent?.trim() ??
            null

          const phoneBtn = document.querySelector('button[data-item-id^="phone:"]')
          const phone =
            phoneBtn?.getAttribute('aria-label')?.replace(/^Teléfono:\s*/i, '').trim() ??
            phoneBtn?.textContent?.trim() ??
            null

          const websiteLink = document.querySelector('a[data-item-id="authority"]')
          const website = websiteLink?.getAttribute('href') ?? null

          const ratingEl = document.querySelector('div.F7nice span[aria-hidden="true"]')
          const rating = ratingEl?.textContent ? Number(ratingEl.textContent.replace(',', '.')) : null

          const reviewsBtn = document.querySelector('div.F7nice span[aria-label*="reseña"], div.F7nice span[aria-label*="review"]')
          const reviewsText = reviewsBtn?.getAttribute('aria-label') ?? ''
          const reviewsMatch = reviewsText.replace(/[.,]/g, '').match(/\d+/)
          const reviewsCount = reviewsMatch ? Number(reviewsMatch[0]) : null

          const bodyText = document.body.innerText
          const permanentlyClosed = /cerrado permanentemente|permanently closed/i.test(bodyText)
          const temporarilyClosed = /cerrado temporalmente|temporarily closed/i.test(bodyText)

          return {
            title,
            category,
            address,
            phone,
            website,
            rating: Number.isFinite(rating) ? rating : null,
            reviewsCount: Number.isFinite(reviewsCount) ? reviewsCount : null,
            permanentlyClosed,
            temporarilyClosed,
          }
        })

        if (!extracted.title || extracted.title.toLowerCase() === 'resultados') continue

        const coords = parseCoordsFromMapsUrl(page.url()) ?? parseCoordsFromMapsUrl(url)
        if (coords && !isWithinBbox(coords.lat, coords.lng, city.bbox, 15)) {
          continue
        }

        const contacts: RawContactInput[] = []
        if (extracted.phone) {
          contacts.push({ type: 'PHONE', value: extracted.phone, isPrimary: true })
        }
        if (extracted.website) {
          contacts.push({ type: 'WEBSITE', value: extracted.website, isPrimary: true })
        }

        const status: PadelClubStatusValue = extracted.permanentlyClosed
          ? 'CLOSED'
          : extracted.temporarilyClosed
            ? 'POSSIBLY_CLOSED'
            : 'ACTIVE'

        candidates.push({
          sourceName: 'google_maps',
          externalId: extId,
          sourceUrl: url,
          name: cleanWhitespace(extracted.title),
          category: extracted.category,
          address: extracted.address ? cleanWhitespace(extracted.address) : null,
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          status,
          rating: extracted.rating,
          reviewsCount: extracted.reviewsCount,
          contacts,
          rawPayload: { url: page.url(), ...extracted, coords },
        })
      } catch {
        // Ignorar ficha puntual con timeout y continuar
      }
    }
  } finally {
    await browser.close()
  }

  return { candidates, warning }
}
