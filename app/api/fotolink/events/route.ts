import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser } from '@/lib/fotolink-auth';
import { listEvents } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get('q') || '';
  const dateFilter = searchParams.get('date') || '';
  const categoryFilter = searchParams.get('category') || '';

  const user = await getCurrentSessionUser();
  const isAdmin = user?.role === 'admin';

  const result = await listEvents({
    q,
    dateFilter,
    categoryFilter,
    includeAdminMetrics: isAdmin,
  });

  if (!isAdmin) {
    return NextResponse.json({
      events: result.events,
      categories: result.categories,
    });
  }

  return NextResponse.json({
    events: result.events,
    categories: result.categories,
    stats: result.stats,
  });
}
