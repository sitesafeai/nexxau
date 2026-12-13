import { NextRequest } from 'next/server';
import { onAlertCreated } from '@/app/lib/alert-events';
import { prisma } from '@/app/lib/prisma';
import { getCachedSession } from '@/app/lib/session-cache';
import { normalizeRole } from '@/app/lib/roles';
import { enforceWorksiteAccess } from '@/app/lib/worksite-access';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const worksiteId = searchParams.get('worksiteId');

  // This stream had no auth and, without ?worksiteId, pushed EVERY company's new
  // alerts (titles, cameras, snapshots) to anyone who opened it. Now: signed in, and
  // only alerts from worksites the user can access.
  const session = await getCachedSession(request);
  const user = session?.user as { id?: string; email?: string; role?: string; companyId?: string } | undefined;
  if (!user) return new Response('Unauthorized', { status: 401 });
  const isSuper = normalizeRole(user.role) === 'SUPER_ADMIN';

  let allowed: Set<string> | null = null; // null = super admin, everything
  if (worksiteId) {
    const denied = await enforceWorksiteAccess(request, worksiteId);
    if (denied) return new Response('Not found', { status: 404 });
    allowed = new Set([worksiteId]);
  } else if (!isSuper) {
    const row = await prisma.user.findFirst({
      where: user.id ? { id: user.id } : { email: user.email || '' },
      select: { id: true, companyId: true },
    });
    if (!row) return new Response('Unauthorized', { status: 401 });
    const [byCompany, byAccess] = await Promise.all([
      row.companyId
        ? prisma.worksite.findMany({ where: { companyId: row.companyId }, select: { id: true } })
        : Promise.resolve([] as { id: string }[]),
      prisma.worksiteUser.findMany({ where: { userId: row.id }, select: { worksiteId: true } }),
    ]);
    allowed = new Set([...byCompany.map((w) => w.id), ...byAccess.map((w) => w.worksiteId)]);
  }

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      const send = (data: any) => {
        if (allowed && !allowed.has(data?.worksiteId)) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      // initial message
      controller.enqueue(encoder.encode('data: {"ready": true}\n\n'));

      const unsubscribe = onAlertCreated(send);
      const keepAlive = setInterval(() => {
        controller.enqueue(encoder.encode(': keep-alive\n\n'));
      }, 15000);

      // Note: ReadableStreamDefaultController doesn't have onCancel property
      // Use AbortController or signal-based cancellation instead
      // For now, handle cleanup in the stream close
      // Clean up when the browser disconnects (the old local AbortController was never
      // aborted, so every closed tab leaked a listener and a 15s timer).
      request.signal.addEventListener('abort', () => {
        clearInterval(keepAlive);
        unsubscribe();
        try { controller.close(); } catch {}
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

