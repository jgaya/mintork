'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  GitMerge,
  Globe,
  Instagram,
  Loader2,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Phone,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import {
  addPadelContactAction,
  deletePadelClubAction,
  deletePadelContactAction,
  mergePadelClubsAction,
  runCityScrapeAction,
  updatePadelClubAction,
  updatePadelOutreachAction,
} from '@/app/actions/padel-clubs'
import type {
  PadelClubContactDTO,
  PadelClubDTO,
  PadelClubStatusValue,
  PadelContactTypeValue,
  PadelDirectoryDashboardDTO,
  PadelOutreachStatusValue,
} from '@/lib/padel/types'
import type { RoleType } from '@/lib/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'

const CLUB_STATUS_META: Record<
  PadelClubStatusValue,
  { label: string; className: string }
> = {
  ACTIVE: { label: 'Activo', className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  POSSIBLY_CLOSED: {
    label: 'Posible cierre',
    className: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  },
  CLOSED: { label: 'Cerrado', className: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
  UNVERIFIED: {
    label: 'Sin verificar',
    className: 'bg-muted text-muted-foreground border-border',
  },
}

const CONTACT_TYPE_LABELS: Record<PadelContactTypeValue, string> = {
  WHATSAPP: 'WhatsApp',
  PHONE: 'Teléfono',
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  WEBSITE: 'Web',
  EMAIL: 'Email',
  BOOKING_URL: 'Turnos',
}

const OUTREACH_STATUS_META: Record<
  PadelOutreachStatusValue,
  { label: string; className: string }
> = {
  NO_RESPONSE: {
    label: 'No respondió',
    className: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  },
  NOT_INTERESTED: {
    label: 'No le interesa',
    className: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  },
  HAS_OTHER_SYSTEM: {
    label: 'Ya tiene otro sistema',
    className: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
  },
  INTERESTED: {
    label: 'Le interesa',
    className: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  },
  SALE_CLOSED: {
    label: 'Venta hecha',
    className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  },
}

function getClubWhatsAppTarget(
  contacts: PadelClubContactDTO[]
): { url: string; display: string } | null {
  const preferred =
    contacts.find((c) => c.type === 'WHATSAPP') ??
    contacts.find((c) => c.type === 'PHONE' && c.normalizedValue.startsWith('+549')) ??
    contacts.find((c) => c.type === 'PHONE')

  if (!preferred) return null

  let digits = preferred.normalizedValue.replace(/\D/g, '')
  if (!digits) digits = preferred.value.replace(/\D/g, '')
  if (digits.length < 8) return null

  if (digits.startsWith('54') && !digits.startsWith('549') && digits.length === 12) {
    digits = `549${digits.slice(2)}`
  }

  return {
    url: `https://wa.me/${digits}`,
    display: preferred.type === 'WHATSAPP' ? preferred.normalizedValue : preferred.value,
  }
}

function getContactHref(type: PadelContactTypeValue, value: string): string | null {
  if (type === 'WHATSAPP' || type === 'WEBSITE' || type === 'FACEBOOK' || type === 'BOOKING_URL') {
    return value.startsWith('http') ? value : `https://${value}`
  }
  if (type === 'INSTAGRAM') {
    const handle = value.replace(/^@/, '')
    return `https://www.instagram.com/${handle}`
  }
  if (type === 'PHONE') return `tel:${value.replace(/\s+/g, '')}`
  if (type === 'EMAIL') return `mailto:${value}`
  return null
}

function ContactIcon({ type }: { type: PadelContactTypeValue }) {
  switch (type) {
    case 'WHATSAPP':
      return <MessageCircle className="h-3 w-3" />
    case 'PHONE':
      return <Phone className="h-3 w-3" />
    case 'INSTAGRAM':
      return <Instagram className="h-3 w-3" />
    case 'WEBSITE':
    case 'BOOKING_URL':
      return <Globe className="h-3 w-3" />
    default:
      return <ExternalLink className="h-3 w-3" />
  }
}

export function PadelClubsClient({
  initialData,
  userRole,
}: {
  initialData: PadelDirectoryDashboardDTO
  userRole: RoleType
}) {
  const router = useRouter()
  const canEdit = userRole !== 'VIEWER'

  // Scrape Runner
  const [cityQuery, setCityQuery] = useState('Tres Arroyos, Buenos Aires')
  const [useOsm, setUseOsm] = useState(true)
  const [useAtc, setUseAtc] = useState(true)
  const [useMaps, setUseMaps] = useState(true)
  const [useCrawler, setUseCrawler] = useState(true)
  const [runningScrape, setRunningScrape] = useState(false)

  // Filters
  const [cityFilter, setCityFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [contactedFilter, setContactedFilter] = useState<'all' | 'not_contacted' | 'contacted'>('all')
  const [outreachFilter, setOutreachFilter] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false)

  // Outreach Modal
  const [outreachClub, setOutreachClub] = useState<PadelClubDTO | null>(null)
  const [outreachForm, setOutreachForm] = useState<{
    contacted: boolean
    outreachStatus: 'none' | PadelOutreachStatusValue
    outreachNotes: string
  }>({
    contacted: false,
    outreachStatus: 'none',
    outreachNotes: '',
  })
  const [savingOutreach, setSavingOutreach] = useState(false)

  // Edit Modal
  const [editingClub, setEditingClub] = useState<PadelClubDTO | null>(null)
  const [editForm, setEditForm] = useState({
    canonicalName: '',
    address: '',
    status: 'ACTIVE' as PadelClubStatusValue,
    courtsCount: '',
    indoorCount: '',
    outdoorCount: '',
    surfaceType: '',
    reviewNotes: '',
    needsReview: false,
    verifiedManually: true,
  })
  const [newContactType, setNewContactType] = useState<PadelContactTypeValue>('WHATSAPP')
  const [newContactValue, setNewContactValue] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // Merge Modal
  const [mergingClub, setMergingClub] = useState<PadelClubDTO | null>(null)
  const [mergeTargetId, setMergeTargetId] = useState<string>('')
  const [savingMerge, setSavingMerge] = useState(false)

  const filteredClubs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return initialData.clubs.filter((club) => {
      if (cityFilter !== 'all' && String(club.cityId) !== cityFilter) return false
      if (statusFilter !== 'all' && club.status !== statusFilter) return false
      if (contactedFilter === 'contacted' && !club.contacted) return false
      if (contactedFilter === 'not_contacted' && club.contacted) return false
      if (outreachFilter === 'none' && club.outreachStatus !== null) return false
      if (
        outreachFilter !== 'all' &&
        outreachFilter !== 'none' &&
        club.outreachStatus !== outreachFilter
      ) {
        return false
      }
      if (onlyNeedsReview && !club.needsReview) return false
      if (q) {
        const haystack = [
          club.canonicalName,
          club.address ?? '',
          club.cityName,
          club.outreachNotes ?? '',
          ...club.contacts.map((c) => c.value),
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [
    initialData.clubs,
    cityFilter,
    statusFilter,
    contactedFilter,
    outreachFilter,
    onlyNeedsReview,
    searchQuery,
  ])

  const mergeCandidates = useMemo(() => {
    if (!mergingClub) return []
    return initialData.clubs.filter(
      (c) => c.cityId === mergingClub.cityId && c.id !== mergingClub.id
    )
  }, [initialData.clubs, mergingClub])

  async function handleRunScrape() {
    const sources: Array<'osm' | 'atc' | 'google_maps'> = []
    if (useOsm) sources.push('osm')
    if (useAtc) sources.push('atc')
    if (useMaps) sources.push('google_maps')

    if (!cityQuery.trim()) {
      toast.error('Ingresá una ciudad para escanear')
      return
    }
    if (sources.length === 0) {
      toast.error('Seleccioná al menos una fuente de descubrimiento')
      return
    }

    setRunningScrape(true)
    const res = await runCityScrapeAction({
      cityQuery: cityQuery.trim(),
      sources,
      runCrawler: useCrawler,
      maxMapsResults: 40,
    })
    setRunningScrape(false)

    if (!res.success || !res.summary) {
      toast.error(res.error ?? 'No se pudo completar el barrido')
      return
    }

    const totalNew = res.summary.runs.reduce((acc, r) => acc + r.itemsNew, 0)
    const totalMerged = res.summary.runs.reduce((acc, r) => acc + r.itemsMerged, 0)
    toast.success(
      `Barrido en ${res.summary.city.name} completado: ${res.summary.totalClubsInCity} clubes (${totalNew} nuevos, ${totalMerged} fusionados)`
    )
    router.refresh()
  }

  function openEditDialog(club: PadelClubDTO) {
    setEditingClub(club)
    setEditForm({
      canonicalName: club.canonicalName,
      address: club.address ?? '',
      status: club.status,
      courtsCount: club.courtsCount != null ? String(club.courtsCount) : '',
      indoorCount: club.indoorCount != null ? String(club.indoorCount) : '',
      outdoorCount: club.outdoorCount != null ? String(club.outdoorCount) : '',
      surfaceType: club.surfaceType ?? '',
      reviewNotes: club.reviewNotes ?? '',
      needsReview: club.needsReview,
      verifiedManually: true,
    })
    setNewContactValue('')
  }

  async function handleSaveClub() {
    if (!editingClub) return
    setSavingEdit(true)
    const res = await updatePadelClubAction({
      id: editingClub.id,
      canonicalName: editForm.canonicalName,
      address: editForm.address || null,
      status: editForm.status,
      courtsCount: editForm.courtsCount ? Number(editForm.courtsCount) : null,
      indoorCount: editForm.indoorCount ? Number(editForm.indoorCount) : null,
      outdoorCount: editForm.outdoorCount ? Number(editForm.outdoorCount) : null,
      surfaceType: editForm.surfaceType || null,
      reviewNotes: editForm.reviewNotes || null,
      needsReview: editForm.needsReview,
      verifiedManually: editForm.verifiedManually,
    })
    setSavingEdit(false)

    if (!res.success) {
      toast.error(res.error ?? 'No se pudo guardar el club')
      return
    }
    toast.success('Club actualizado y verificado')
    setEditingClub(null)
    router.refresh()
  }

  async function handleAddContact() {
    if (!editingClub || !newContactValue.trim()) return
    const res = await addPadelContactAction({
      clubId: editingClub.id,
      type: newContactType,
      value: newContactValue.trim(),
      isPrimary: true,
    })
    if (!res.success) {
      toast.error(res.error ?? 'Contacto inválido')
      return
    }
    toast.success('Contacto agregado')
    setNewContactValue('')
    setEditingClub(null)
    router.refresh()
  }

  async function handleDeleteContact(contactId: number) {
    const res = await deletePadelContactAction(contactId)
    if (!res.success) {
      toast.error(res.error ?? 'Error eliminando contacto')
      return
    }
    toast.success('Contacto eliminado')
    setEditingClub(null)
    router.refresh()
  }

  async function handleConfirmMerge() {
    if (!mergingClub || !mergeTargetId) return
    setSavingMerge(true)
    const res = await mergePadelClubsAction({
      keepClubId: Number(mergeTargetId),
      mergeClubId: mergingClub.id,
    })
    setSavingMerge(false)

    if (!res.success) {
      toast.error(res.error ?? 'No se pudo fusionar')
      return
    }
    toast.success('Clubes fusionados correctamente')
    setMergingClub(null)
    setMergeTargetId('')
    router.refresh()
  }

  async function handleDeleteClub(club: PadelClubDTO) {
    const res = await deletePadelClubAction(club.id)
    if (!res.success) {
      toast.error(res.error ?? 'No se pudo eliminar')
      return
    }
    toast.success(`"${club.canonicalName}" eliminado`)
    router.refresh()
  }

  function openOutreachDialog(club: PadelClubDTO) {
    setOutreachClub(club)
    setOutreachForm({
      contacted: club.contacted,
      outreachStatus: club.outreachStatus ?? 'none',
      outreachNotes: club.outreachNotes ?? '',
    })
  }

  async function handleSaveOutreach() {
    if (!outreachClub) return
    setSavingOutreach(true)
    const res = await updatePadelOutreachAction({
      id: outreachClub.id,
      contacted: outreachForm.contacted,
      outreachStatus:
        outreachForm.outreachStatus === 'none' ? null : outreachForm.outreachStatus,
      outreachNotes: outreachForm.outreachNotes.trim() || null,
    })
    setSavingOutreach(false)

    if (!res.success) {
      toast.error(res.error ?? 'No se pudo guardar el seguimiento')
      return
    }
    toast.success('Seguimiento comercial actualizado')
    setOutreachClub(null)
    router.refresh()
  }

  const exportUrl =
    cityFilter !== 'all'
      ? `/api/padel-clubs/export?cityId=${encodeURIComponent(cityFilter)}`
      : '/api/padel-clubs/export'

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">
            Directorio de Canchas de Pádel
          </h1>
          <p className="text-sm text-muted-foreground">
            Base nacional consolidada desde Georef AR, OpenStreetMap, ATC, Google Maps y sitios web.
          </p>
        </div>

        <Button variant="outline" asChild>
          <a href={exportUrl}>
            <Download className="mr-2 h-4 w-4" />
            Exportar CSV
          </a>
        </Button>
      </div>

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="border-border/60 bg-card/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Ciudades Escaneadas
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{initialData.kpis.totalCities}</p>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Clubes Consolidados
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{initialData.kpis.totalClubs}</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {initialData.kpis.withDirectContact} con contacto directo
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Sin Contactar
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-sky-400">
              {initialData.kpis.notContactedCount}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Contactados
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-emerald-400">
              {initialData.kpis.contactedCount}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {initialData.kpis.interestedOrClosedCount} interesados / ventas
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Pendientes de Revisión
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-amber-400">
              {initialData.kpis.needsReviewCount}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* City Pipeline Runner */}
      {canEdit && (
        <Card className="border-border/60 bg-card/70">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="h-4 w-4 text-primary" />
              Escanear Ciudad (Pipeline ETL)
            </CardTitle>
            <CardDescription>
              Ingresá una localidad argentina (ej. &quot;Tres Arroyos, Buenos Aires&quot;) para
              ejecutar descubrimiento, enriquecimiento web y deduplicación automática.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row">
              <Input
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                placeholder="Ej. Tres Arroyos, Buenos Aires"
                disabled={runningScrape}
                className="md:max-w-md"
              />
              <Button onClick={handleRunScrape} disabled={runningScrape}>
                {runningScrape ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Ejecutando barrido...
                  </>
                ) : (
                  <>
                    <Play className="mr-2 h-4 w-4" />
                    Ejecutar Barrido
                  </>
                )}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={useOsm} onCheckedChange={(v) => setUseOsm(Boolean(v))} />
                <span>OpenStreetMap</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={useAtc} onCheckedChange={(v) => setUseAtc(Boolean(v))} />
                <span>Alquila Tu Cancha (ATC)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={useMaps} onCheckedChange={(v) => setUseMaps(Boolean(v))} />
                <span>Google Maps (Playwright)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox
                  checked={useCrawler}
                  onCheckedChange={(v) => setUseCrawler(Boolean(v))}
                />
                <span>Crawler Web / Linktree</span>
              </label>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tabs: Clubes vs Runs */}
      <Tabs defaultValue="clubs" className="space-y-4">
        <TabsList>
          <TabsTrigger value="clubs">Clubes ({filteredClubs.length})</TabsTrigger>
          <TabsTrigger value="runs">
            Historial de Barridos ({initialData.runs.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="clubs" className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre, dirección, teléfono, @instagram u observaciones..."
                className="pl-9"
              />
            </div>

            <Select value={cityFilter} onValueChange={setCityFilter}>
              <SelectTrigger className="w-full sm:w-[200px]">
                <SelectValue placeholder="Todas las ciudades" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas las ciudades</SelectItem>
                {initialData.cities.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}, {c.province} ({c.clubsCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={contactedFilter}
              onValueChange={(v) =>
                setContactedFilter(v as 'all' | 'not_contacted' | 'contacted')
              }
            >
              <SelectTrigger className="w-full sm:w-[175px]">
                <SelectValue placeholder="Contacto" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos (contacto)</SelectItem>
                <SelectItem value="not_contacted">Sin contactar</SelectItem>
                <SelectItem value="contacted">Ya contactados</SelectItem>
              </SelectContent>
            </Select>

            <Select value={outreachFilter} onValueChange={setOutreachFilter}>
              <SelectTrigger className="w-full sm:w-[200px]">
                <SelectValue placeholder="Resultado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los resultados</SelectItem>
                <SelectItem value="none">Sin resultado</SelectItem>
                {Object.entries(OUTREACH_STATUS_META).map(([key, meta]) => (
                  <SelectItem key={key} value={key}>
                    {meta.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[160px]">
                <SelectValue placeholder="Estado club" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los estados</SelectItem>
                <SelectItem value="ACTIVE">Activos</SelectItem>
                <SelectItem value="UNVERIFIED">Sin verificar</SelectItem>
                <SelectItem value="POSSIBLY_CLOSED">Posible cierre</SelectItem>
                <SelectItem value="CLOSED">Cerrados</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center gap-2">
              <Switch
                id="only-review"
                checked={onlyNeedsReview}
                onCheckedChange={setOnlyNeedsReview}
              />
              <Label htmlFor="only-review" className="text-sm whitespace-nowrap">
                Solo revisión
              </Label>
            </div>
          </div>

          <Card className="border-border/60 bg-card/70">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[280px]">Complejo</TableHead>
                    <TableHead>Canchas</TableHead>
                    <TableHead>Contactos</TableHead>
                    <TableHead>Seguimiento</TableHead>
                    <TableHead>Confianza</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredClubs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                        No hay complejos cargados con los filtros actuales.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredClubs.map((club) => {
                      const statusMeta = CLUB_STATUS_META[club.status]
                      const waTarget = getClubWhatsAppTarget(club.contacts)
                      const outreachMeta = club.outreachStatus
                        ? OUTREACH_STATUS_META[club.outreachStatus]
                        : null
                      return (
                        <TableRow key={club.id}>
                          <TableCell className="w-[280px] max-w-[280px] align-top whitespace-normal break-words">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-foreground break-words">
                                  {club.canonicalName}
                                </span>
                                {club.verifiedManually && (
                                  <CheckCircle2
                                    className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                                    aria-label="Verificado manualmente"
                                  />
                                )}
                                {club.needsReview && (
                                  <Badge
                                    variant="outline"
                                    className="border-amber-500/40 bg-amber-500/10 text-amber-400 text-[10px]"
                                  >
                                    <AlertTriangle className="mr-1 h-3 w-3" />
                                    Revisar
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground break-words">
                                {club.address ? `${club.address} · ` : ''}
                                {club.cityName}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <Badge variant="outline" className={`text-[10px] ${statusMeta.className}`}>
                                  {statusMeta.label}
                                </Badge>
                                {club.rating !== null && (
                                  <span className="text-[11px] text-muted-foreground">
                                    ★ {club.rating.toFixed(1)}
                                    {club.reviewsCount ? ` (${club.reviewsCount})` : ''}
                                  </span>
                                )}
                              </div>
                              {club.reviewNotes && (
                                <p className="text-[11px] text-amber-400/90 break-words">
                                  {club.reviewNotes}
                                </p>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="align-top text-xs whitespace-nowrap">
                            {club.courtsCount ? (
                              <div className="space-y-0.5">
                                <p className="font-medium">{club.courtsCount} canchas</p>
                                {(club.indoorCount !== null || club.outdoorCount !== null) && (
                                  <p className="text-muted-foreground">
                                    {club.indoorCount ?? 0} tech. / {club.outdoorCount ?? 0} desc.
                                  </p>
                                )}
                                {club.surfaceType && (
                                  <p className="text-muted-foreground">{club.surfaceType}</p>
                                )}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>

                          <TableCell className="max-w-[280px] align-top whitespace-normal">
                            <div className="flex flex-wrap gap-1.5">
                              {club.contacts.length === 0 ? (
                                <span className="text-xs text-muted-foreground">Sin contacto</span>
                              ) : (
                                club.contacts.map((ct) => {
                                  const href = getContactHref(ct.type, ct.value)
                                  const label =
                                    ct.type === 'WHATSAPP'
                                      ? ct.normalizedValue
                                      : ct.type === 'BOOKING_URL'
                                        ? 'Reservar'
                                        : ct.value
                                  return href ? (
                                    <a
                                      key={ct.id}
                                      href={href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/60 px-2 py-0.5 text-[11px] hover:border-primary/60 hover:text-primary transition-colors"
                                      title={`${CONTACT_TYPE_LABELS[ct.type]}: ${ct.value}`}
                                    >
                                      <ContactIcon type={ct.type} />
                                      <span className="max-w-[140px] truncate">{label}</span>
                                    </a>
                                  ) : (
                                    <span
                                      key={ct.id}
                                      className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/60 px-2 py-0.5 text-[11px]"
                                    >
                                      <ContactIcon type={ct.type} />
                                      <span className="max-w-[140px] truncate">{label}</span>
                                    </span>
                                  )
                                })
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="max-w-[220px] align-top whitespace-normal break-words">
                            <div className="min-w-0 space-y-1">
                              {outreachMeta ? (
                                <Badge variant="outline" className={`text-[10px] ${outreachMeta.className}`}>
                                  {outreachMeta.label}
                                </Badge>
                              ) : club.contacted ? (
                                <Badge
                                  variant="outline"
                                  className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[10px]"
                                >
                                  Contactado
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                  Sin contactar
                                </Badge>
                              )}
                              {club.contactedAt && (
                                <p className="text-[11px] text-muted-foreground">
                                  {new Date(club.contactedAt).toLocaleDateString('es-AR')}
                                </p>
                              )}
                              {club.outreachNotes && (
                                <p
                                  className="line-clamp-2 text-[11px] text-foreground/80 break-words"
                                  title={club.outreachNotes}
                                >
                                  {club.outreachNotes}
                                </p>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="align-top">
                            <span className="font-mono text-sm font-semibold">
                              {club.confidenceScore}%
                            </span>
                          </TableCell>

                          <TableCell className="align-top text-right whitespace-nowrap">
                            {waTarget || canEdit ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Acciones para ${club.canonicalName}`}
                                  >
                                    <MoreHorizontal className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-52">
                                  {waTarget && (
                                    <DropdownMenuItem asChild>
                                      <a
                                        href={waTarget.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-emerald-400 focus:text-emerald-300"
                                      >
                                        <MessageCircle className="mr-2 h-4 w-4 text-emerald-400" />
                                        Contactar por WhatsApp
                                      </a>
                                    </DropdownMenuItem>
                                  )}
                                  {canEdit && (
                                    <>
                                      <DropdownMenuItem onClick={() => openOutreachDialog(club)}>
                                        <ClipboardCheck className="mr-2 h-4 w-4" />
                                        Registrar seguimiento
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onClick={() => openEditDialog(club)}>
                                        <Pencil className="mr-2 h-4 w-4" />
                                        Editar / Verificar
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() => {
                                          setMergingClub(club)
                                          setMergeTargetId('')
                                        }}
                                      >
                                        <GitMerge className="mr-2 h-4 w-4" />
                                        Fusionar con otro club
                                      </DropdownMenuItem>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem
                                        variant="destructive"
                                        onClick={() => handleDeleteClub(club)}
                                      >
                                        <Trash2 className="mr-2 h-4 w-4" />
                                        Eliminar
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="runs">
          <Card className="border-border/60 bg-card/70">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ciudad</TableHead>
                    <TableHead>Fuente</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Encontrados</TableHead>
                    <TableHead>Nuevos</TableHead>
                    <TableHead>Actualizados</TableHead>
                    <TableHead>Fusionados</TableHead>
                    <TableHead>Fecha</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {initialData.runs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                        Todavía no se ejecutaron barridos.
                      </TableCell>
                    </TableRow>
                  ) : (
                    initialData.runs.map((run) => (
                      <TableRow key={run.id}>
                        <TableCell className="font-medium">
                          {run.cityName}, {run.cityProvince}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{run.sourceName}</Badge>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            <Badge variant="outline">{run.status}</Badge>
                            {run.errorLog && (
                              <p className="max-w-[260px] truncate text-[11px] text-amber-400">
                                {run.errorLog}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono">{run.itemsFound}</TableCell>
                        <TableCell className="font-mono text-emerald-400">{run.itemsNew}</TableCell>
                        <TableCell className="font-mono">{run.itemsUpdated}</TableCell>
                        <TableCell className="font-mono text-sky-400">{run.itemsMerged}</TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {new Date(run.startedAt).toLocaleString('es-AR')}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Edit / Verify Dialog */}
      <Dialog open={Boolean(editingClub)} onOpenChange={(o) => !o && setEditingClub(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Editar y Verificar Complejo</DialogTitle>
            <DialogDescription>
              Al guardar como verificado manualmente, futuros barridos no sobrescribirán estos
              campos.
            </DialogDescription>
          </DialogHeader>

          {editingClub && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Nombre</Label>
                  <Input
                    value={editForm.canonicalName}
                    onChange={(e) => setEditForm((f) => ({ ...f, canonicalName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Estado</Label>
                  <Select
                    value={editForm.status}
                    onValueChange={(v) =>
                      setEditForm((f) => ({ ...f, status: v as PadelClubStatusValue }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ACTIVE">Activo</SelectItem>
                      <SelectItem value="UNVERIFIED">Sin verificar</SelectItem>
                      <SelectItem value="POSSIBLY_CLOSED">Posible cierre</SelectItem>
                      <SelectItem value="CLOSED">Cerrado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Dirección</Label>
                <Input
                  value={editForm.address}
                  onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label>Total canchas</Label>
                  <Input
                    type="number"
                    value={editForm.courtsCount}
                    onChange={(e) => setEditForm((f) => ({ ...f, courtsCount: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Techadas</Label>
                  <Input
                    type="number"
                    value={editForm.indoorCount}
                    onChange={(e) => setEditForm((f) => ({ ...f, indoorCount: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Descubiertas</Label>
                  <Input
                    type="number"
                    value={editForm.outdoorCount}
                    onChange={(e) => setEditForm((f) => ({ ...f, outdoorCount: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Superficie</Label>
                  <Input
                    value={editForm.surfaceType}
                    onChange={(e) => setEditForm((f) => ({ ...f, surfaceType: e.target.value }))}
                    placeholder="blindex / synthetic"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Notas de revisión</Label>
                <Textarea
                  rows={2}
                  value={editForm.reviewNotes}
                  onChange={(e) => setEditForm((f) => ({ ...f, reviewNotes: e.target.value }))}
                />
              </div>

              <div className="flex flex-wrap gap-6">
                <label className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={editForm.verifiedManually}
                    onCheckedChange={(v) => setEditForm((f) => ({ ...f, verifiedManually: v }))}
                  />
                  <span>Marcar verificado manualmente</span>
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={editForm.needsReview}
                    onCheckedChange={(v) => setEditForm((f) => ({ ...f, needsReview: v }))}
                  />
                  <span>Mantener en revisión</span>
                </label>
              </div>

              {/* Contacts Section */}
              <div className="border-t border-border pt-4 space-y-3">
                <Label>Contactos registrados ({editingClub.contacts.length})</Label>
                <div className="flex flex-wrap gap-2">
                  {editingClub.contacts.map((ct) => (
                    <Badge key={ct.id} variant="secondary" className="gap-1.5 pr-1">
                      <span>
                        {CONTACT_TYPE_LABELS[ct.type]}: {ct.value}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteContact(ct.id)}
                        className="rounded p-0.5 hover:bg-destructive/20 hover:text-destructive"
                        aria-label="Eliminar contacto"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Select
                    value={newContactType}
                    onValueChange={(v) => setNewContactType(v as PadelContactTypeValue)}
                  >
                    <SelectTrigger className="sm:w-[150px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(CONTACT_TYPE_LABELS).map(([k, label]) => (
                        <SelectItem key={k} value={k}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={newContactValue}
                    onChange={(e) => setNewContactValue(e.target.value)}
                    placeholder="Número, @instagram o URL..."
                    className="flex-1"
                  />
                  <Button type="button" variant="outline" onClick={handleAddContact}>
                    <Plus className="mr-1 h-4 w-4" />
                    Agregar
                  </Button>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditingClub(null)}>
              Cancelar
            </Button>
            <Button onClick={handleSaveClub} disabled={savingEdit}>
              {savingEdit ? 'Guardando...' : 'Guardar Cambios'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Merge Dialog */}
      <Dialog open={Boolean(mergingClub)} onOpenChange={(o) => !o && setMergingClub(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fusionar Club Duplicado</DialogTitle>
            <DialogDescription>
              Todos los contactos y fuentes de &quot;{mergingClub?.canonicalName}&quot; pasarán al
              club destino seleccionado, y este registro duplicado será eliminado.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label>Club maestro que querés conservar</Label>
            <Select value={mergeTargetId} onValueChange={setMergeTargetId}>
              <SelectTrigger>
                <SelectValue placeholder="Seleccionar club destino..." />
              </SelectTrigger>
              <SelectContent>
                {mergeCandidates.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    #{c.id} — {c.canonicalName} {c.address ? `(${c.address})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setMergingClub(null)}>
              Cancelar
            </Button>
            <Button onClick={handleConfirmMerge} disabled={!mergeTargetId || savingMerge}>
              {savingMerge ? 'Fusionando...' : 'Confirmar Fusión'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Outreach CRM Dialog */}
      <Dialog open={Boolean(outreachClub)} onOpenChange={(o) => !o && setOutreachClub(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Seguimiento Comercial</DialogTitle>
            <DialogDescription>
              {outreachClub?.canonicalName} · {outreachClub?.cityName}
            </DialogDescription>
          </DialogHeader>

          {outreachClub && (() => {
            const wa = getClubWhatsAppTarget(outreachClub.contacts)
            return (
              <div className="space-y-4">
                {wa && (
                  <Button
                    variant="outline"
                    asChild
                    className="w-full border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300"
                  >
                    <a href={wa.url} target="_blank" rel="noopener noreferrer">
                      <MessageCircle className="mr-2 h-4 w-4" />
                      Abrir WhatsApp ({wa.display})
                    </a>
                  </Button>
                )}

                <label className="flex items-center justify-between rounded-lg border border-border/70 p-3 cursor-pointer">
                  <div className="space-y-0.5">
                    <span className="text-sm font-medium">Ya se contactó con el club</span>
                    <p className="text-xs text-muted-foreground">
                      Marca si ya realizaste un primer contacto por WhatsApp, llamada o visita.
                    </p>
                  </div>
                  <Switch
                    checked={outreachForm.contacted}
                    onCheckedChange={(checked) =>
                      setOutreachForm((f) => ({
                        ...f,
                        contacted: checked,
                        outreachStatus: checked ? f.outreachStatus : 'none',
                      }))
                    }
                  />
                </label>

                <div className="space-y-1.5">
                  <Label>Resultado obtenido</Label>
                  <Select
                    value={outreachForm.outreachStatus}
                    onValueChange={(v) =>
                      setOutreachForm((f) => ({
                        ...f,
                        outreachStatus: v as 'none' | PadelOutreachStatusValue,
                        contacted: v !== 'none' ? true : f.contacted,
                      }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar resultado..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin resultado definido</SelectItem>
                      {Object.entries(OUTREACH_STATUS_META).map(([key, meta]) => (
                        <SelectItem key={key} value={key}>
                          {meta.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Observaciones</Label>
                  <Textarea
                    rows={4}
                    value={outreachForm.outreachNotes}
                    onChange={(e) =>
                      setOutreachForm((f) => ({ ...f, outreachNotes: e.target.value }))
                    }
                    placeholder="Qué respondió, con quién hablaste, qué sistema usan, cuándo volver a escribir..."
                  />
                </div>
              </div>
            )
          })()}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOutreachClub(null)}>
              Cancelar
            </Button>
            <Button onClick={handleSaveOutreach} disabled={savingOutreach}>
              {savingOutreach ? 'Guardando...' : 'Guardar Seguimiento'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
