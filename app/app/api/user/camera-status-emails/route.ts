import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { prisma } from '@/app/lib/prisma';

// The logged-in user's own "camera offline / back online" email preference.
const db = prisma as any;

async function userId() {
  const session = await getServerSession(authOptions);
  return ((session?.user as any)?.id as string | undefined) ?? null;
}

export async function GET() {
  const id = await userId();
  if (!id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const u = await db.user.findUnique({ where: { id }, select: { cameraOfflineEmails: true } });
  return NextResponse.json({ enabled: u?.cameraOfflineEmails !== false });
}

export async function PUT(req: NextRequest) {
  const id = await userId();
  if (!id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 });
  await db.user.update({ where: { id }, data: { cameraOfflineEmails: body.enabled } });
  return NextResponse.json({ enabled: body.enabled });
}
