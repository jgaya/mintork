import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { prisma } from '../lib/prisma'

function parseOutArg(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out' && argv[i + 1]) return argv[i + 1]
    if (arg.startsWith('--out=')) return arg.slice('--out='.length)
  }
  return 'prisma/padel-directory-seed.sql'
}

function escapeMysqlString(str: string): string {
  return (
    "'" +
    str
      .replace(/\\/g, '\\\\')
      .replace(/\0/g, '\\0')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/'/g, "\\'") +
    "'"
  )
}

function formatDateTime(date: Date): string {
  // 'YYYY-MM-DD HH:MM:SS.SSS' in UTC (matches SET time_zone = '+00:00')
  return `'${date.toISOString().replace('T', ' ').replace('Z', '')}'`
}

function sqlVal(value: unknown, isJson = false): string {
  if (value === null || value === undefined) return 'NULL'
  if (isJson) {
    return escapeMysqlString(JSON.stringify(value))
  }
  if (value instanceof Date) {
    return formatDateTime(value)
  }
  if (typeof value === 'boolean') {
    return value ? '1' : '0'
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'NULL'
  }
  return escapeMysqlString(String(value))
}

interface ColumnSpec<T> {
  name: string
  isJson?: boolean
  skipOnUpdate?: boolean
  get: (row: T) => unknown
}

function buildUpsertStatement<T>(
  tableName: string,
  columns: Array<ColumnSpec<T>>,
  row: T
): string {
  const colNames = columns.map((c) => `\`${c.name}\``).join(', ')
  const formattedVals = columns.map((c) => sqlVal(c.get(row), c.isJson))
  const updateAssignments = columns
    .map((c, idx) => ({ c, val: formattedVals[idx] }))
    .filter(({ c }) => !c.skipOnUpdate)
    .map(({ c, val }) => `\`${c.name}\` = ${val}`)
    .join(', ')

  return `INSERT INTO \`${tableName}\` (${colNames}) VALUES (${formattedVals.join(', ')}) ON DUPLICATE KEY UPDATE ${updateAssignments};`
}

async function main() {
  const outArg = parseOutArg(process.argv.slice(2))
  const outPath = path.resolve(process.cwd(), outArg)

  const [cities, clubs, contacts, sources, runs] = await Promise.all([
    prisma.padelCity.findMany({ orderBy: { id: 'asc' } }),
    prisma.padelClub.findMany({ orderBy: { id: 'asc' } }),
    prisma.padelClubContact.findMany({ orderBy: { id: 'asc' } }),
    prisma.padelClubSource.findMany({ orderBy: { id: 'asc' } }),
    prisma.padelScrapeRun.findMany({ orderBy: { id: 'asc' } }),
  ])

  const lines: string[] = [
    '-- Mintork: Exportación SQL del Directorio de Canchas de Pádel',
    `-- Generado: ${new Date().toISOString()}`,
    `-- Ciudades: ${cities.length} | Clubes: ${clubs.length} | Contactos: ${contacts.length} | Fuentes: ${sources.length} | Corridas: ${runs.length}`,
    '-- Requisito previo en producción: ejecutar `pnpm db:migrate:deploy` antes de importar este archivo.',
    '',
    'SET NAMES utf8mb4;',
    "SET time_zone = '+00:00';",
    'SET FOREIGN_KEY_CHECKS = 0;',
    '',
    'START TRANSACTION;',
    '',
    '-- 1. Ciudades (PadelCity)',
    ...cities.map((row) =>
      buildUpsertStatement(
        'PadelCity',
        [
          { name: 'id', skipOnUpdate: true, get: (r) => r.id },
          { name: 'georefId', skipOnUpdate: true, get: (r) => r.georefId },
          { name: 'name', get: (r) => r.name },
          { name: 'province', get: (r) => r.province },
          { name: 'department', get: (r) => r.department },
          { name: 'lat', get: (r) => r.lat },
          { name: 'lng', get: (r) => r.lng },
          { name: 'bboxJson', isJson: true, get: (r) => r.bboxJson },
          { name: 'lastScrapedAt', get: (r) => r.lastScrapedAt },
          { name: 'createdAt', skipOnUpdate: true, get: (r) => r.createdAt },
          { name: 'updatedAt', get: (r) => r.updatedAt },
        ],
        row
      )
    ),
    '',
    '-- 2. Clubes consolidados (PadelClub)',
    ...clubs.map((row) =>
      buildUpsertStatement(
        'PadelClub',
        [
          { name: 'id', skipOnUpdate: true, get: (r) => r.id },
          { name: 'cityId', get: (r) => r.cityId },
          { name: 'canonicalName', get: (r) => r.canonicalName },
          { name: 'normalizedName', get: (r) => r.normalizedName },
          { name: 'address', get: (r) => r.address },
          { name: 'lat', get: (r) => r.lat },
          { name: 'lng', get: (r) => r.lng },
          { name: 'status', get: (r) => r.status },
          { name: 'courtsCount', get: (r) => r.courtsCount },
          { name: 'indoorCount', get: (r) => r.indoorCount },
          { name: 'outdoorCount', get: (r) => r.outdoorCount },
          { name: 'surfaceType', get: (r) => r.surfaceType },
          { name: 'hasLighting', get: (r) => r.hasLighting },
          { name: 'openingHoursJson', isJson: true, get: (r) => r.openingHoursJson },
          { name: 'rating', get: (r) => r.rating },
          { name: 'reviewsCount', get: (r) => r.reviewsCount },
          { name: 'confidenceScore', get: (r) => r.confidenceScore },
          { name: 'needsReview', get: (r) => r.needsReview },
          { name: 'reviewNotes', get: (r) => r.reviewNotes },
          { name: 'verifiedManually', get: (r) => r.verifiedManually },
          { name: 'contacted', get: (r) => r.contacted },
          { name: 'contactedAt', get: (r) => r.contactedAt },
          { name: 'outreachStatus', get: (r) => r.outreachStatus },
          { name: 'outreachNotes', get: (r) => r.outreachNotes },
          { name: 'createdAt', skipOnUpdate: true, get: (r) => r.createdAt },
          { name: 'updatedAt', get: (r) => r.updatedAt },
        ],
        row
      )
    ),
    '',
    '-- 3. Contactos (PadelClubContact)',
    ...contacts.map((row) =>
      buildUpsertStatement(
        'PadelClubContact',
        [
          { name: 'id', skipOnUpdate: true, get: (r) => r.id },
          { name: 'clubId', get: (r) => r.clubId },
          { name: 'type', get: (r) => r.type },
          { name: 'value', get: (r) => r.value },
          { name: 'normalizedValue', get: (r) => r.normalizedValue },
          { name: 'sourceName', get: (r) => r.sourceName },
          { name: 'isPrimary', get: (r) => r.isPrimary },
          { name: 'verifiedAt', get: (r) => r.verifiedAt },
          { name: 'createdAt', skipOnUpdate: true, get: (r) => r.createdAt },
          { name: 'updatedAt', get: (r) => r.updatedAt },
        ],
        row
      )
    ),
    '',
    '-- 4. Evidencia por fuente (PadelClubSource)',
    ...sources.map((row) =>
      buildUpsertStatement(
        'PadelClubSource',
        [
          { name: 'id', skipOnUpdate: true, get: (r) => r.id },
          { name: 'clubId', get: (r) => r.clubId },
          { name: 'sourceName', get: (r) => r.sourceName },
          { name: 'externalId', get: (r) => r.externalId },
          { name: 'sourceUrl', get: (r) => r.sourceUrl },
          { name: 'rawPayloadJson', isJson: true, get: (r) => r.rawPayloadJson },
          { name: 'fetchedAt', get: (r) => r.fetchedAt },
        ],
        row
      )
    ),
    '',
    '-- 5. Historial de barridos (PadelScrapeRun)',
    ...runs.map((row) =>
      buildUpsertStatement(
        'PadelScrapeRun',
        [
          { name: 'id', skipOnUpdate: true, get: (r) => r.id },
          { name: 'cityId', get: (r) => r.cityId },
          { name: 'sourceName', get: (r) => r.sourceName },
          { name: 'status', get: (r) => r.status },
          { name: 'itemsFound', get: (r) => r.itemsFound },
          { name: 'itemsNew', get: (r) => r.itemsNew },
          { name: 'itemsUpdated', get: (r) => r.itemsUpdated },
          { name: 'itemsMerged', get: (r) => r.itemsMerged },
          { name: 'errorLog', get: (r) => r.errorLog },
          { name: 'startedAt', get: (r) => r.startedAt },
          { name: 'finishedAt', get: (r) => r.finishedAt },
        ],
        row
      )
    ),
    '',
    'COMMIT;',
    'SET FOREIGN_KEY_CHECKS = 1;',
    '',
  ]

  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, lines.join('\n'), 'utf8')

  console.log(`SQL generado en: ${outPath}`)
  console.log(
    `Registros exportados -> Ciudades: ${cities.length} (${cities.map((c) => `${c.name}, ${c.province}`).join(' | ')}), Clubes: ${clubs.length}, Contactos: ${contacts.length}, Fuentes: ${sources.length}, Corridas: ${runs.length}`
  )
}

main()
  .catch((err) => {
    console.error('Error exportando SQL:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
