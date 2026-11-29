import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const OUTREACH_LABELS: Record<string, string> = {
  NO_RESPONSE: 'No respondió',
  NOT_INTERESTED: 'No le interesa',
  HAS_OTHER_SYSTEM: 'Ya tiene otro sistema',
  INTERESTED: 'Le interesa',
  SALE_CLOSED: 'Venta hecha',
}

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return ''
  const str = String(val)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  const cityIdParam = request.nextUrl.searchParams.get('cityId')
  const cityId = cityIdParam ? Number(cityIdParam) : undefined

  const clubs = await prisma.padelClub.findMany({
    where: cityId && Number.isInteger(cityId) ? { cityId } : undefined,
    orderBy: [{ city: { name: 'asc' } }, { confidenceScore: 'desc' }, { canonicalName: 'asc' }],
    include: {
      city: { select: { name: true, province: true } },
      contacts: true,
      sources: { select: { sourceName: true } },
    },
  })

  const headers = [
    'id',
    'ciudad',
    'provincia',
    'nombre',
    'direccion',
    'estado',
    'canchas_total',
    'canchas_techadas',
    'canchas_descubiertas',
    'superficie',
    'iluminacion',
    'lat',
    'lng',
    'rating',
    'resenas',
    'confianza',
    'verificado',
    'revisar',
    'contactado',
    'fecha_contacto',
    'resultado_contacto',
    'observaciones_contacto',
    'telefonos',
    'whatsapps',
    'instagrams',
    'facebooks',
    'webs',
    'emails',
    'booking_urls',
    'fuentes',
  ]

  const rows = clubs.map((club) => {
    const byType = (type: string) =>
      club.contacts
        .filter((c) => c.type === type)
        .map((c) => c.value)
        .join(' | ')

    const sources = Array.from(new Set(club.sources.map((s) => s.sourceName))).join(' | ')

    return [
      club.id,
      club.city.name,
      club.city.province,
      club.canonicalName,
      club.address ?? '',
      club.status,
      club.courtsCount ?? '',
      club.indoorCount ?? '',
      club.outdoorCount ?? '',
      club.surfaceType ?? '',
      club.hasLighting === null ? '' : club.hasLighting ? 'si' : 'no',
      club.lat ?? '',
      club.lng ?? '',
      club.rating ?? '',
      club.reviewsCount ?? '',
      club.confidenceScore,
      club.verifiedManually ? 'si' : 'no',
      club.needsReview ? 'si' : 'no',
      club.contacted ? 'si' : 'no',
      club.contactedAt ? club.contactedAt.toISOString() : '',
      club.outreachStatus ? (OUTREACH_LABELS[club.outreachStatus] ?? club.outreachStatus) : '',
      club.outreachNotes ?? '',
      byType('PHONE'),
      byType('WHATSAPP'),
      byType('INSTAGRAM'),
      byType('FACEBOOK'),
      byType('WEBSITE'),
      byType('EMAIL'),
      byType('BOOKING_URL'),
      sources,
    ]
      .map(csvEscape)
      .join(',')
  })

  const bom = '\uFEFF'
  const csv = bom + [headers.join(','), ...rows].join('\r\n')

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="canchas-padel-ar${cityId ? `-ciudad-${cityId}` : ''}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
