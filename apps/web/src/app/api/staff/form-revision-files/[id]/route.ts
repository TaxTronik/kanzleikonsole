import { NextResponse } from 'next/server';
import { staffAuth } from '@/server/auth/staff';
import { staffAccess } from '@/server/actions/staff-access';
import { formRevisionDownload } from '@/server/forms/revision-download';
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await staffAuth())?.user) return new NextResponse(null, { status: 401 });
  return formRevisionDownload(staffAccess, (await params).id);
}
