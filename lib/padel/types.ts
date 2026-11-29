export type PadelSourceKey = 'osm' | 'atc' | 'google_maps' | 'web_crawler'

export type PadelClubStatusValue = 'ACTIVE' | 'POSSIBLY_CLOSED' | 'CLOSED' | 'UNVERIFIED'

export type PadelContactTypeValue =
  | 'PHONE'
  | 'WHATSAPP'
  | 'INSTAGRAM'
  | 'FACEBOOK'
  | 'WEBSITE'
  | 'EMAIL'
  | 'BOOKING_URL'

export type PadelScrapeStatusValue = 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED'

export type PadelOutreachStatusValue =
  | 'NO_RESPONSE'
  | 'NOT_INTERESTED'
  | 'HAS_OTHER_SYSTEM'
  | 'INTERESTED'
  | 'SALE_CLOSED'

export interface BoundingBox {
  south: number
  west: number
  north: number
  east: number
}

export interface GeoGridCell {
  index: number
  lat: number
  lng: number
  radiusMeters: number
  geohash9: string
}

export interface RawContactInput {
  type: PadelContactTypeValue
  value: string
  isPrimary?: boolean
}

export interface RawClubCandidate {
  sourceName: Exclude<PadelSourceKey, 'web_crawler'>
  externalId: string
  sourceUrl?: string | null
  name: string
  category?: string | null
  description?: string | null
  address?: string | null
  lat?: number | null
  lng?: number | null
  status?: PadelClubStatusValue
  courtsCount?: number | null
  indoorCount?: number | null
  outdoorCount?: number | null
  surfaceType?: string | null
  hasLighting?: boolean | null
  openingHoursJson?: unknown
  rating?: number | null
  reviewsCount?: number | null
  contacts: RawContactInput[]
  rawPayload: unknown
}

export interface CityResolution {
  georefId: string
  name: string
  province: string
  department: string | null
  lat: number
  lng: number
  bbox: BoundingBox
  grid: GeoGridCell[]
}

export interface PipelineOptions {
  cityQuery: string
  sources?: Array<Exclude<PadelSourceKey, 'web_crawler'>>
  runCrawler?: boolean
  maxMapsResults?: number
  onLog?: (message: string) => void
}

export interface SourceRunResult {
  sourceName: PadelSourceKey
  status: PadelScrapeStatusValue
  itemsFound: number
  itemsNew: number
  itemsUpdated: number
  itemsMerged: number
  errorLog: string | null
}

export interface PipelineSummary {
  city: {
    id: number
    georefId: string
    name: string
    province: string
    lat: number
    lng: number
  }
  runs: SourceRunResult[]
  totalClubsInCity: number
}

// --- Dashboard DTOs ---

export interface PadelCityDTO {
  id: number
  georefId: string
  name: string
  province: string
  department: string | null
  lat: number
  lng: number
  lastScrapedAt: string | null
  clubsCount: number
}

export interface PadelClubContactDTO {
  id: number
  type: PadelContactTypeValue
  value: string
  normalizedValue: string
  sourceName: string
  isPrimary: boolean
  verifiedAt: string | null
}

export interface PadelClubSourceDTO {
  id: number
  sourceName: string
  externalId: string
  sourceUrl: string | null
  fetchedAt: string
}

export interface PadelClubDTO {
  id: number
  cityId: number
  cityName: string
  cityProvince: string
  canonicalName: string
  normalizedName: string
  address: string | null
  lat: number | null
  lng: number | null
  status: PadelClubStatusValue
  courtsCount: number | null
  indoorCount: number | null
  outdoorCount: number | null
  surfaceType: string | null
  hasLighting: boolean | null
  rating: number | null
  reviewsCount: number | null
  confidenceScore: number
  needsReview: boolean
  reviewNotes: string | null
  verifiedManually: boolean
  contacted: boolean
  contactedAt: string | null
  outreachStatus: PadelOutreachStatusValue | null
  outreachNotes: string | null
  contacts: PadelClubContactDTO[]
  sources: PadelClubSourceDTO[]
  updatedAt: string
}

export interface PadelScrapeRunDTO {
  id: number
  cityId: number
  cityName: string
  cityProvince: string
  sourceName: string
  status: PadelScrapeStatusValue
  itemsFound: number
  itemsNew: number
  itemsUpdated: number
  itemsMerged: number
  errorLog: string | null
  startedAt: string
  finishedAt: string | null
}

export interface PadelDirectoryDashboardDTO {
  cities: PadelCityDTO[]
  clubs: PadelClubDTO[]
  runs: PadelScrapeRunDTO[]
  kpis: {
    totalCities: number
    totalClubs: number
    withDirectContact: number
    needsReviewCount: number
    verifiedCount: number
    contactedCount: number
    notContactedCount: number
    interestedOrClosedCount: number
  }
}
