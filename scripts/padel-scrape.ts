import 'dotenv/config'
import { prisma } from '../lib/prisma'
import { runCityPipeline } from '../lib/padel/orchestrator'
import type { PadelSourceKey } from '../lib/padel/types'

type DiscoverySource = Exclude<PadelSourceKey, 'web_crawler'>

const VALID_SOURCES = new Set<DiscoverySource>(['osm', 'atc', 'google_maps'])

function parseCliArgs(argv: string[]) {
  let city = ''
  let sourcesRaw = ''
  let runCrawler = true
  let maxMapsResults = 40

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--city' && argv[i + 1]) {
      city = argv[++i]
    } else if (arg.startsWith('--city=')) {
      city = arg.slice('--city='.length)
    } else if (arg === '--sources' && argv[i + 1]) {
      sourcesRaw = argv[++i]
    } else if (arg.startsWith('--sources=')) {
      sourcesRaw = arg.slice('--sources='.length)
    } else if (arg === '--no-crawl') {
      runCrawler = false
    } else if (arg === '--max-maps' && argv[i + 1]) {
      maxMapsResults = Number(argv[++i]) || 40
    } else if (arg.startsWith('--max-maps=')) {
      maxMapsResults = Number(arg.slice('--max-maps='.length)) || 40
    }
  }

  const sources: DiscoverySource[] | undefined = sourcesRaw
    ? sourcesRaw
        .split(',')
        .map((s) => s.trim().toLowerCase() as DiscoverySource)
        .filter((s) => VALID_SOURCES.has(s))
    : undefined

  return { city, sources, runCrawler, maxMapsResults }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2))
  if (!args.city) {
    console.error(
      'Uso: pnpm padel:scrape --city "Tres Arroyos, Buenos Aires" [--sources osm,atc,google_maps] [--no-crawl] [--max-maps 40]'
    )
    process.exitCode = 1
    return
  }

  console.log(`\n=== Pipeline Directorio Pádel AR ===`)
  console.log(`Ciudad objetivo: ${args.city}`)
  console.log(`Fuentes: ${(args.sources ?? ['osm', 'atc', 'google_maps']).join(', ')}`)
  console.log(`Crawler web: ${args.runCrawler ? 'sí' : 'no'}\n`)

  const summary = await runCityPipeline({
    cityQuery: args.city,
    sources: args.sources,
    runCrawler: args.runCrawler,
    maxMapsResults: args.maxMapsResults,
    onLog: (msg) => console.log(msg),
  })

  console.log(`\n=== Resumen (${summary.city.name}, ${summary.city.province}) ===`)
  console.table(
    summary.runs.map((r) => ({
      Fuente: r.sourceName,
      Estado: r.status,
      Encontrados: r.itemsFound,
      Nuevos: r.itemsNew,
      Actualizados: r.itemsUpdated,
      Fusionados: r.itemsMerged,
      Aviso: r.errorLog ? r.errorLog.slice(0, 60) : '',
    }))
  )
  console.log(`Total de clubes consolidados en la ciudad: ${summary.totalClubsInCity}\n`)
}

main()
  .catch((err) => {
    console.error('Error fatal en padel:scrape:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
