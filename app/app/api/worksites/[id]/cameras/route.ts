/**
 * POST /api/worksites/:id/cameras
 *
 * Add a new camera to a worksite with MediaMTX.
 * 1. Validates input (name, rtspUrl)
 * 2. Creates Camera DB record
 * 3. Registers stream in MediaMTX (camera ID as stream name)
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { normalizeRole } from '@/app/lib/roles';
import { registerPublisherPath } from '@/app/lib/services/mediamtxClient';
import { seedDefaultRules } from '@/app/lib/defaultRules';
import { ensureStarterRules } from '@/app/lib/starter-rules';

export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(7)}`;
  
  try {
    console.log(`[API /worksites/:id/cameras] [${requestId}] POST request received`);
    
    // Step 1: Authentication
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      console.log(`[API /worksites/:id/cameras] [${requestId}] ❌ Unauthorized`);
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Step 2: Authorization - only super-admins can add cameras (backend-first flow)
    const userRole = normalizeRole(session.user.role);
    if (userRole !== 'SUPER_ADMIN') {
      console.log(`[API /worksites/:id/cameras] [${requestId}] ❌ Permission denied: only SUPER_ADMIN can add cameras (${userRole})`);
      return NextResponse.json(
        { success: false, error: 'Only super-admins can add cameras. Contact your administrator.' },
        { status: 403 }
      );
    }

    // Step 3: Parse parameters and body
    const { id: worksiteId } = await params;
    const body = await request.json();
    const { name, rtspUrl, location, enableAi, enableAI, skipValidation } = body;

    console.log(`[API /worksites/:id/cameras] [${requestId}] Worksite ID: ${worksiteId}`);
    console.log(`[API /worksites/:id/cameras] [${requestId}] Request body:`, { name, rtspUrl: rtspUrl ? '***' : undefined });

    const overlayEnabled = typeof enableAI === 'boolean'
      ? enableAI
      : typeof enableAi === 'boolean'
        ? enableAi
        : true;
    const aiEnabled = true;
    const cameraLocation = typeof location === 'string' && location.trim().length > 0
      ? location.trim()
      : null;

    // Step 4: Validate input
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json(
        { success: false, error: 'Camera name is required' },
        { status: 400 }
      );
    }

    // --- Add camera with RTSP URL (create MediaMTX stream) ---
    if (!rtspUrl || typeof rtspUrl !== 'string' || !rtspUrl.trim()) {
      return NextResponse.json(
        { success: false, error: 'RTSP URL is required' },
        { status: 400 }
      );
    }

    const rtspUrlTrimmed = rtspUrl.trim();
    if (!rtspUrlTrimmed || !rtspUrlTrimmed.startsWith('rtsp://')) {
      const toLog = rtspUrlTrimmed ? rtspUrlTrimmed.replace(/:[^:@]+@/, ':****@') : '(empty)';
      console.log('[API /worksites/:id/cameras] RTSP validation failed for URL:', toLog);
      return NextResponse.json(
        { success: false, error: 'Invalid RTSP URL — must start with rtsp://' },
        { status: 400 }
      );
    }

    // Step 5: Verify worksite exists
    const worksite = await prisma.worksite.findUnique({
      where: { id: worksiteId },
      select: { id: true, name: true }
    });

    if (!worksite) {
      console.log(`[API /worksites/:id/cameras] [${requestId}] ❌ Worksite not found: ${worksiteId}`);
      return NextResponse.json(
        { success: false, error: 'Worksite not found' },
        { status: 404 }
      );
    }

    console.log(`[API /worksites/:id/cameras] [${requestId}] ✅ Worksite found: ${worksite.name}`);

    // Step 6: RTSP format already validated above (must start with rtsp://). No ffprobe — accepts IP, hostname, test streams.

    // Step 7: Create camera in DB first (to get camera ID)
    const camera = await prisma.camera.create({
      data: {
        name: name.trim(),
        type: 'IP Camera',
        streamProvider: 'rtsp',
        ingestUrl: rtspUrlTrimmed,
        streamUrl: rtspUrlTrimmed,
        location: cameraLocation,
        zone: cameraLocation,
        worksiteId,
        // Starts offline: it only goes online once the on-site Pi pushes video and the
        // detector sees frames. 'online' here made a brand-new camera look live.
        status: 'offline',
        metadata: {
          aiEnabled,
          overlayEnabled,
          // Push mode: the camera sits on the customer's private network, which the cloud
          // can't reach. The on-site Pi pushes into MediaMTX at /<camera id>, and the
          // detector reads it from there (list-for-detection keys off ingestMode/mediamtxPath).
          // ingestUrl keeps the LAN address as the Pi's source, for the install.
          ingestMode: 'push',
        },
      },
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        streamUrl: true,
        worksiteId: true,
        metadata: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    console.log(`[API /worksites/:id/cameras] [${requestId}] ✅ Camera created in DB: ${camera.id}`);

    // Step 7b: Seed predefined detection rules
    await seedDefaultRules(camera.id, prisma);

    // Step 7c: Real alert rules (No Hard Hat / No Safety Vest, emailing the site's managers)
    // the first time this worksite gets a camera. Never block camera creation on it.
    try {
      const made = await ensureStarterRules(worksiteId, (session.user as any).id ?? null);
      if (made.length) console.log(`[API /worksites/:id/cameras] [${requestId}] starter rules created: ${made.join(', ')}`);
    } catch (e) {
      console.error(`[API /worksites/:id/cameras] [${requestId}] starter rules failed:`, e);
    }

    // Step 8: Link the camera to its MediaMTX path (= its id) and make sure that path
    // accepts a publisher. This used to register a PULL from the LAN address, which the
    // cloud can never reach — and a pull-configured path refuses the Pi's push, so wizard
    // cameras could never come online.
    await prisma.camera.update({ where: { id: camera.id }, data: { mediamtxPath: camera.id } as any });
    const mediamtxApiUrl = process.env.MEDIAMTX_API_URL || 'http://localhost:9000';
    const pathReady = await registerPublisherPath(mediamtxApiUrl, camera.id);
    if (!pathReady) {
      // Not fatal: mediamtx.yml's all_others path already accepts publishers.
      console.warn(`[API /worksites/:id/cameras] [${requestId}] publisher path not registered; relying on all_others`);
    }

    // Success!
    return NextResponse.json(
      {
        success: true,
        data: {
          id: camera.id,
          name: camera.name,
          status: camera.status,
          aiEnabled: (camera.metadata as any)?.aiEnabled ?? aiEnabled,
          overlayEnabled: (camera.metadata as any)?.overlayEnabled ?? overlayEnabled,
          worksiteId: camera.worksiteId,
          streamUrl: camera.streamUrl,
          createdAt: camera.createdAt.toISOString(),
          updatedAt: camera.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error(`[API /worksites/:id/cameras] [${requestId}] ❌ Error:`, error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

