import parsePhoneNumberFromString from 'libphonenumber-js/max'
import type { PadelContactTypeValue, RawContactInput } from './types'

const CLUB_NAME_STOPWORDS = new Set([
  'club',
  'complejo',
  'padel',
  'paddle',
  'cancha',
  'canchas',
  'de',
  'del',
  'el',
  'la',
  'los',
  'las',
  'sport',
  'sports',
  'center',
  'centro',
  'arena',
  'indoor',
  'outdoor',
])

const LINK_AGGREGATOR_HOSTS = new Set([
  'linktr.ee',
  'beacons.ai',
  'taplink.cc',
  'bio.site',
  'linkr.bio',
  'atom.bio',
  'hoo.be',
  'msha.ke',
  'campsite.bio',
])

const FALSE_POSITIVE_KEYWORDS = [
  'indumentaria',
  'pro shop',
  'proshop',
  'venta de paletas',
  'tienda de padel',
  'tienda de pádel',
  'reparacion de paletas',
  'reparación de paletas',
  'encordado',
  'kiosco',
  'ferreteria',
  'ferretería',
]

const POSITIVE_VENUE_KEYWORDS = [
  'cancha',
  'complejo',
  'club',
  'alquiler',
  'turno',
  'blindex',
  'techada',
  'pista',
  'polideportivo',
  'padel',
  'pádel',
  'paddle',
]

const IGNORED_IG_SEGMENTS = new Set([
  'p',
  'reel',
  'reels',
  'stories',
  'explore',
  'tv',
  'accounts',
  'direct',
  'about',
])

const IGNORED_FB_SEGMENTS = new Set([
  'sharer',
  'sharer.php',
  'share',
  'watch',
  'groups',
  'events',
  'marketplace',
  'help',
  'policies',
  'privacy',
])

export function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

export function cleanWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function normalizeTextKey(value: string): string {
  return stripAccents(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Normaliza el nombre de un complejo quitando tildes, símbolos y palabras ruido.
 * Si al quitar stopwords queda vacío (ej. "Club Padel"), conserva los tokens limpios.
 */
export function normalizeClubName(name: string): string {
  const clean = normalizeTextKey(name)
  if (!clean) return ''
  const tokens = clean.split(' ').filter(Boolean)
  const meaningful = tokens.filter((t) => !CLUB_NAME_STOPWORDS.has(t))
  return (meaningful.length > 0 ? meaningful : tokens).join(' ')
}

export interface NormalizedPhone {
  display: string
  e164: string
  isMobile: boolean
}

/**
 * Normaliza teléfonos argentinos a formato E.164 (+549... para móviles, +54... para fijos),
 * manejando prefijo 0, marcador 15 y código país sin '+'.
 */
export function normalizeArgentinePhone(raw: string): NormalizedPhone | null {
  const trimmed = cleanWhitespace(raw)
  if (!trimmed) return null

  const hasPlus = trimmed.startsWith('+')
  let digits = trimmed.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return null

  if (digits.startsWith('00')) {
    digits = digits.slice(2)
  }

  const candidates: string[] = []
  if (hasPlus || digits.startsWith('54')) {
    const without54 = digits.startsWith('54') ? digits.slice(2) : digits
    const noLeadingZero = without54.replace(/^0+/, '')
    candidates.push(`+54${noLeadingZero}`)
    if (!noLeadingZero.startsWith('9')) {
      candidates.push(`+549${noLeadingZero}`)
    }
  } else {
    const noLeadingZero = digits.replace(/^0+/, '')
    // Intentar primero como móvil (+549...) si tiene 10 dígitos o contiene marcador 15
    if (noLeadingZero.length === 10 && !noLeadingZero.startsWith('9')) {
      candidates.push(`+549${noLeadingZero}`)
    }
    candidates.push(noLeadingZero)
    if (!noLeadingZero.startsWith('9')) {
      candidates.push(`+549${noLeadingZero}`)
    }
  }

  for (const candidate of candidates) {
    const parsed = parsePhoneNumberFromString(candidate, 'AR')
    if (parsed && parsed.isValid()) {
      let e164 = parsed.number as string
      const phoneType = parsed.getType()
      // Unificar móviles AR a +549... cuando libphonenumber devuelve +54 sin el 9
      if (phoneType === 'MOBILE' && e164.startsWith('+54') && !e164.startsWith('+549')) {
        e164 = `+549${e164.slice(3)}`
      }
      return {
        display: parsed.formatInternational(),
        e164,
        isMobile: e164.startsWith('+549') || phoneType === 'MOBILE',
      }
    }
  }

  // Fallback seguro si es un número local argentino válido de 10 dígitos
  const localDigits = digits.replace(/^549?/, '').replace(/^0+/, '')
  if (localDigits.length === 10) {
    const e164 = `+549${localDigits}`
    return { display: e164, e164, isMobile: true }
  }

  return null
}

export function normalizeInstagram(raw: string): { display: string; normalized: string } | null {
  const input = cleanWhitespace(raw)
  if (!input) return null

  let handle = ''
  if (input.includes('instagram.com')) {
    try {
      const url = new URL(input.startsWith('http') ? input : `https://${input}`)
      const segment = url.pathname.split('/').filter(Boolean)[0] ?? ''
      if (!segment || IGNORED_IG_SEGMENTS.has(segment.toLowerCase())) return null
      handle = segment
    } catch {
      return null
    }
  } else {
    handle = input.replace(/^@+/, '').split(/[/?#\s]/)[0] ?? ''
  }

  handle = handle.toLowerCase().replace(/[^a-z0-9._]/g, '')
  if (!handle || handle.length < 2 || IGNORED_IG_SEGMENTS.has(handle)) return null

  return {
    display: `@${handle}`,
    normalized: `@${handle}`,
  }
}

export function normalizeFacebook(raw: string): { display: string; normalized: string } | null {
  const input = cleanWhitespace(raw)
  if (!input) return null

  try {
    const url = new URL(
      input.includes('facebook.com') || input.includes('fb.com')
        ? input.startsWith('http')
          ? input
          : `https://${input}`
        : `https://facebook.com/${input.replace(/^@/, '')}`
    )
    const segments = url.pathname.split('/').filter(Boolean)
    const first = segments[0]?.toLowerCase() ?? ''
    if (!first || IGNORED_FB_SEGMENTS.has(first)) return null

    const slug =
      first === 'profile.php'
        ? `profile.php?id=${url.searchParams.get('id') ?? ''}`
        : segments.slice(0, 2).join('/').toLowerCase()

    if (!slug || slug === 'profile.php?id=') return null
    return {
      display: `https://www.facebook.com/${slug}`,
      normalized: slug,
    }
  } catch {
    return null
  }
}

export function normalizeWebsite(raw: string): { display: string; normalized: string } | null {
  const input = cleanWhitespace(raw)
  if (!input) return null

  try {
    const url = new URL(input.startsWith('http') ? input : `https://${input}`)
    if (!['http:', 'https:'].includes(url.protocol)) return null

    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    if (!host || !host.includes('.')) return null

    // Limpiar parámetros de tracking
    for (const key of Array.from(url.searchParams.keys())) {
      if (key.startsWith('utm_') || key === 'fbclid' || key === 'gclid') {
        url.searchParams.delete(key)
      }
    }

    const cleanPath = url.pathname.replace(/\/+$/, '')
    const search = url.searchParams.toString()
    const display = `${url.protocol}//${host}${cleanPath}${search ? `?${search}` : ''}`

    // Para agregadores de links, conservar el path del usuario para no fusionar clubes distintos
    const normalized = LINK_AGGREGATOR_HOSTS.has(host)
      ? `${host}${cleanPath.toLowerCase()}`
      : host

    return {
      display: display.slice(0, 500),
      normalized: normalized.slice(0, 191),
    }
  } catch {
    return null
  }
}

export function normalizeBookingUrl(raw: string): { display: string; normalized: string } | null {
  const input = cleanWhitespace(raw)
  if (!input) return null

  try {
    const url = new URL(input.startsWith('http') ? input : `https://${input}`)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    const cleanPath = url.pathname.replace(/\/+$/, '')
    const display = `${url.protocol}//${host}${cleanPath}`
    const normalized = `${host}${cleanPath.toLowerCase()}`
    return {
      display: display.slice(0, 500),
      normalized: normalized.slice(0, 191),
    }
  } catch {
    return null
  }
}

export function normalizeEmail(raw: string): { display: string; normalized: string } | null {
  const clean = cleanWhitespace(raw).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) return null
  if (clean.endsWith('.png') || clean.endsWith('.jpg') || clean.includes('example.com')) {
    return null
  }
  return {
    display: clean.slice(0, 500),
    normalized: clean.slice(0, 191),
  }
}

export interface NormalizedContact {
  type: PadelContactTypeValue
  value: string
  normalizedValue: string
  isPrimary: boolean
}

/**
 * Normaliza cualquier contacto de entrada según su tipo.
 * Reclasifica automáticamente links de IG/FB/WhatsApp si llegan bajo WEBSITE.
 */
export function normalizeContact(input: RawContactInput): NormalizedContact | null {
  const raw = cleanWhitespace(input.value)
  if (!raw) return null

  let targetType = input.type

  if (targetType === 'WEBSITE') {
    const lower = raw.toLowerCase()
    if (lower.includes('instagram.com/')) targetType = 'INSTAGRAM'
    else if (lower.includes('facebook.com/') || lower.includes('fb.com/')) targetType = 'FACEBOOK'
    else if (lower.includes('wa.me/') || lower.includes('api.whatsapp.com')) targetType = 'WHATSAPP'
    else if (
      lower.includes('alquilatucancha.com') ||
      lower.includes('atcsports.io') ||
      lower.includes('playtomic.') ||
      lower.includes('reservocancha') ||
      lower.includes('turnosweb') ||
      lower.includes('easycancha')
    ) {
      targetType = 'BOOKING_URL'
    }
  }

  switch (targetType) {
    case 'PHONE': {
      const phone = normalizeArgentinePhone(raw)
      if (!phone) return null
      return {
        type: 'PHONE',
        value: phone.display,
        normalizedValue: phone.e164,
        isPrimary: Boolean(input.isPrimary),
      }
    }
    case 'WHATSAPP': {
      let rawPhone = raw
      const waMatch = raw.match(/(?:wa\.me\/|phone=)(\+?\d[\d\s-]{6,})/)
      if (waMatch) rawPhone = waMatch[1]
      const phone = normalizeArgentinePhone(rawPhone)
      if (!phone) return null
      return {
        type: 'WHATSAPP',
        value: `https://wa.me/${phone.e164.replace(/^\+/, '')}`,
        normalizedValue: phone.e164,
        isPrimary: Boolean(input.isPrimary),
      }
    }
    case 'INSTAGRAM': {
      const ig = normalizeInstagram(raw)
      if (!ig) return null
      return {
        type: 'INSTAGRAM',
        value: ig.display,
        normalizedValue: ig.normalized,
        isPrimary: Boolean(input.isPrimary),
      }
    }
    case 'FACEBOOK': {
      const fb = normalizeFacebook(raw)
      if (!fb) return null
      return {
        type: 'FACEBOOK',
        value: fb.display,
        normalizedValue: fb.normalized,
        isPrimary: Boolean(input.isPrimary),
      }
    }
    case 'EMAIL': {
      const email = normalizeEmail(raw)
      if (!email) return null
      return {
        type: 'EMAIL',
        value: email.display,
        normalizedValue: email.normalized,
        isPrimary: Boolean(input.isPrimary),
      }
    }
    case 'BOOKING_URL': {
      const booking = normalizeBookingUrl(raw)
      if (!booking) return null
      return {
        type: 'BOOKING_URL',
        value: booking.display,
        normalizedValue: booking.normalized,
        isPrimary: Boolean(input.isPrimary),
      }
    }
    case 'WEBSITE': {
      const web = normalizeWebsite(raw)
      if (!web) return null
      return {
        type: 'WEBSITE',
        value: web.display,
        normalizedValue: web.normalized,
        isPrimary: Boolean(input.isPrimary),
      }
    }
  }
}

export function isLikelyFalsePositive(
  name: string,
  category?: string | null,
  description?: string | null
): boolean {
  const haystack = stripAccents(`${name} ${category ?? ''} ${description ?? ''}`).toLowerCase()
  const hasExclusion = FALSE_POSITIVE_KEYWORDS.some((kw) => haystack.includes(stripAccents(kw)))
  if (!hasExclusion) return false

  // Si además menciona explícitamente canchas/club/complejo/alquiler, no descartar
  const hasVenueSignal = ['cancha', 'complejo', 'club', 'alquiler', 'turno'].some((kw) =>
    haystack.includes(kw)
  )
  return !hasVenueSignal
}

export function hasPadelSignal(
  name: string,
  category?: string | null,
  description?: string | null
): boolean {
  const haystack = stripAccents(`${name} ${category ?? ''} ${description ?? ''}`).toLowerCase()
  return POSITIVE_VENUE_KEYWORDS.some((kw) => haystack.includes(stripAccents(kw)))
}
