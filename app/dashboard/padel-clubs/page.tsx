import { getPadelDirectoryDashboard } from '@/app/actions/padel-clubs'
import { requireAuth } from '@/lib/auth'
import { PadelClubsClient } from '@/components/dashboard/padel-clubs-client'

export default async function PadelClubsPage() {
  const [session, initialData] = await Promise.all([
    requireAuth(),
    getPadelDirectoryDashboard(),
  ])

  return <PadelClubsClient initialData={initialData} userRole={session.role} />
}
