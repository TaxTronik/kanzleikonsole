import { NextResponse } from 'next/server';
import { mitDateiCsp } from '@/lib/datei-csp';
import { staffAuth } from '@/server/auth/staff';
import { staffAccess } from '@/server/actions/staff-access';
import { assistanceDownload } from '@/server/client-assistance/download';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await staffAuth())?.user) return mitDateiCsp(new NextResponse(null, { status: 401 }));
  return mitDateiCsp(await assistanceDownload(staffAccess, request, (await params).id));
}
