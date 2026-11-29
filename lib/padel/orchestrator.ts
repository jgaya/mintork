import { prisma } from '@/lib/prisma'
import { fetchAtcCandidates } from './connectors/atc'
import { fetchGoogleMapsCandidates } from './connectors/google-maps'
import { fetchOsmCandidates } from './connectors/osm'
import {
  flagCrossClubSharedContacts,
  recalculateClubConfidence,
  toInputJson,
  upsertAndDeduplicateCandidate,
} from './dedup'
import { enrichCityClubsFromWeb } from './enricher/web-crawler'
import { resolveCity } from './geo'
import { isLikelyFalsePositive } from './normalize'
import type {
  PadelSourceKey,
  PipelineOptions,
  PipelineSummary,
  RawClubCandidate,
  SourceRunResult,
} from './types'

type DiscoverySource = Exclude<PadelSourceKey, 'web_crawler'>

const DEFAULT_DISCOVERY_SOURCES: DiscoverySource[] = ['osm', 'atc', 'google_maps']

async function runDiscoveryConnector(
  source: DiscoverySource,
  city: Awaited<ReturnType<typeof resolveCity>>,
  options: PipelineOptions
): Promise<{ candidates: RawClubCandidate[]; warning: string | null }> {
  switch (source) {
    case 'osm':
      return fetchOsmCandidates(city)
    case 'atc':
      return fetchAtcCandidates(city)
    case 'google_maps':
      return fetchGoogleMapsCandidates(city, {
        maxResults: options.maxMapsResults ?? 40,
        onLog: options.onLog,
      })
  }
}

export async function runCityPipeline(options: PipelineOptions): Promise<PipelineSummary> {
  const log = options.onLog ?? (() => undefined)
  const sources: DiscoverySource[] =
    options.sources && options.sources.length > 0 ? options.sources : DEFAULT_DISCOVERY_SOURCES

  log(`Resolviendo localidad "${options.cityQuery}" en Georef AR + Nominatim...`)
  const resolved = await resolveCity(options.cityQuery)
  log(
    `Localidad resuelta: ${resolved.name}, ${resolved.province} (georefId=${resolved.georefId}, ${resolved.grid.length} cuadrantes)`
  )

  const cityRecord = await prisma.padelCity.upsert({
    where: { georefId: resolved.georefId },
    update: {
      name: resolved.name,
      province: resolved.province,
      department: resolved.department,
      lat: resolved.lat,
      lng: resolved.lng,
      bboxJson: toInputJson(resolved.bbox),
    },
    create: {
      georefId: resolved.georefId,
      name: resolved.name,
      province: resolved.province,
      department: resolved.department,
      lat: resolved.lat,
      lng: resolved.lng,
      bboxJson: toInputJson(resolved.bbox),
    },
  })

  // Crear runs iniciales por fuente
  const runRows = new Map<PadelSourceKey, number>()
  for (const src of sources) {
    const row = await prisma.padelScrapeRun.create({
      data: { cityId: cityRecord.id, sourceName: src, status: 'RUNNING' },
    })
    runRows.set(src, row.id)
  }

  let crawlerRunId: number | null = null
  if (options.runCrawler !== false) {
    const row = await prisma.padelScrapeRun.create({
      data: { cityId: cityRecord.id, sourceName: 'web_crawler', status: 'RUNNING' },
    })
    crawlerRunId = row.id
  }

  // Ejecutar conectores en paralelo controlado (cada conector aislado)
  const connectorOutputs = await Promise.all(
    sources.map(async (src) => {
      log(`[${src}] Iniciando captura...`)
      try {
        const res = await runDiscoveryConnector(src, resolved, options)
        log(
          `[${src}] Finalizó con ${res.candidates.length} candidatos${res.warning ? ` (aviso: ${res.warning})` : ''}`
        )
        return { source: src, ok: true as const, ...res }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        log(`[${src}] Error: ${msg}`)
        return { source: src, ok: false as const, candidates: [] as RawClubCandidate[], warning: msg }
      }
    })
  )

  const runResults: SourceRunResult[] = []

  // Consolidar y deduplicar resultados en orden determinístico (atc -> google_maps -> osm)
  const priorityOrder: DiscoverySource[] = ['atc', 'google_maps', 'osm']
  const orderedOutputs = [...connectorOutputs].sort(
    (a, b) => priorityOrder.indexOf(a.source) - priorityOrder.indexOf(b.source)
  )

  for (const out of orderedOutputs) {
    const runId = runRows.get(out.source)!
    let itemsFound = 0
    let itemsNew = 0
    let itemsUpdated = 0
    let itemsMerged = 0
    let errorMsg = out.warning

    if (out.ok) {
      for (const candidate of out.candidates) {
        if (isLikelyFalsePositive(candidate.name, candidate.category, candidate.description)) {
          continue
        }
        itemsFound += 1
        try {
          const { outcome } = await upsertAndDeduplicateCandidate(cityRecord.id, candidate)
          if (outcome === 'new') itemsNew += 1
          else if (outcome === 'updated') itemsUpdated += 1
          else if (outcome === 'merged') itemsMerged += 1
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          errorMsg = errorMsg ? `${errorMsg} | ${msg}` : msg
        }
      }
    }

    const status = !out.ok
      ? 'FAILED'
      : errorMsg
        ? 'PARTIAL'
        : 'COMPLETED'

    await prisma.padelScrapeRun.update({
      where: { id: runId },
      data: {
        status,
        itemsFound,
        itemsNew,
        itemsUpdated,
        itemsMerged,
        errorLog: errorMsg,
        finishedAt: new Date(),
      },
    })

    runResults.push({
      sourceName: out.source,
      status,
      itemsFound,
      itemsNew,
      itemsUpdated,
      itemsMerged,
      errorLog: errorMsg,
    })
  }

  // Enriquecimiento web (Linktree, sitios propios, WhatsApp, Instagram)
  if (crawlerRunId !== null) {
    try {
      const crawlRes = await enrichCityClubsFromWeb(cityRecord.id, log)
      await flagCrossClubSharedContacts(cityRecord.id)

      const cityClubs = await prisma.padelClub.findMany({
        where: { cityId: cityRecord.id },
        select: { id: true },
      })
      for (const c of cityClubs) {
        await recalculateClubConfidence(c.id)
      }

      await prisma.padelScrapeRun.update({
        where: { id: crawlerRunId },
        data: {
          status: 'COMPLETED',
          itemsFound: crawlRes.visited,
          itemsNew: crawlRes.newContacts,
          itemsUpdated: crawlRes.enrichedClubs,
          finishedAt: new Date(),
        },
      })

      runResults.push({
        sourceName: 'web_crawler',
        status: 'COMPLETED',
        itemsFound: crawlRes.visited,
        itemsNew: crawlRes.newContacts,
        itemsUpdated: crawlRes.enrichedClubs,
        itemsMerged: 0,
        errorLog: null,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await prisma.padelScrapeRun.update({
        where: { id: crawlerRunId },
        data: {
          status: 'FAILED',
          errorLog: msg,
          finishedAt: new Date(),
        },
      })
      runResults.push({
        sourceName: 'web_crawler',
        status: 'FAILED',
        itemsFound: 0,
        itemsNew: 0,
        itemsUpdated: 0,
        itemsMerged: 0,
        errorLog: msg,
      })
    }
  }

  await prisma.padelCity.update({
    where: { id: cityRecord.id },
    data: { lastScrapedAt: new Date() },
  })

  const totalClubsInCity = await prisma.padelClub.count({
    where: { cityId: cityRecord.id },
  })

  return {
    city: {
      id: cityRecord.id,
      georefId: cityRecord.georefId,
      name: cityRecord.name,
      province: cityRecord.province,
      lat: cityRecord.lat,
      lng: cityRecord.lng,
    },
    runs: runResults,
    totalClubsInCity,
  }
}
