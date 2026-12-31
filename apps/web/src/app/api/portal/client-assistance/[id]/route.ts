import { NextResponse } from 'next/server';
import { mitDateiCsp } from '@/lib/datei-csp';
import { portalAuth } from '@/server/auth/portal';
import { portalAccess } from '@/server/actions/portal-access';
import { assistanceDownload } from '@/server/client-assistance/download';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await portalAuth())?.user) return mitDateiCsp(new NextResponse(null, { status: 401 }));
  return mitDateiCsp(await assistanceDownload(portalAccess, request, (await params).id));
}
