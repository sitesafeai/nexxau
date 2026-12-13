import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { getSession } from '@/app/lib/auth';
import { writeAuditLog } from '@/app/lib/audit';
import { accessibleWorksiteIds } from '@/app/lib/workflow-access';

/**
 * GET /api/workflows
 * Get all workflows for a worksite
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const worksiteId = searchParams.get('worksiteId');

    const allowed = await accessibleWorksiteIds(request); // null = super admin
    if (worksiteId && allowed && !allowed.includes(worksiteId)) {
      return NextResponse.json({ success: false, error: 'Worksite not found' }, { status: 404 });
    }
    // Global (worksiteId null) workflows are platform-level: super admin only.
    const where = allowed === null
      ? (worksiteId ? { OR: [{ worksiteId }, { worksiteId: null }] } : undefined)
      : { worksiteId: worksiteId ? worksiteId : { in: allowed } };

    const workflows = await prisma.workflow.findMany({
      where,
      orderBy: [
        { priority: 'desc' },
        { createdAt: 'desc' }
      ],
      include: {
        worksite: {
          select: {
            id: true,
            name: true
          }
        },
        _count: {
          select: {
            executions: true
          }
        }
      }
    });

    return NextResponse.json({
      success: true,
      data: workflows
    });
  } catch (error: any) {
    console.error('[GET /api/workflows] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch workflows', details: error.message },
      { status: 500 }
    );
  }
}

/**
 * POST /api/workflows
 * Create a new workflow
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const {
      worksiteId,
      name,
      description,
      type,
      triggerType,
      triggerConfig,
      actions,
      batchingEnabled = false,
      batchWindow = 5,
      rateLimitWindow = 120,
      priority = 1,
      enabled = true
    } = body;

    const allowedSites = await accessibleWorksiteIds(request);
    if (allowedSites !== null) {
      if (!worksiteId) {
        return NextResponse.json({ success: false, error: 'Pick a worksite for this workflow' }, { status: 400 });
      }
      if (!allowedSites.includes(worksiteId)) {
        return NextResponse.json({ success: false, error: 'Worksite not found' }, { status: 404 });
      }
    }

    const workflow = await prisma.workflow.create({
      data: {
        worksiteId: worksiteId || null,
        userId: session.user.id,
        name,
        description,
        type,
        triggerType,
        triggerConfig: triggerConfig || {},
        actions: actions || [],
        batchingEnabled,
        batchWindow,
        rateLimitWindow,
        priority,
        enabled,
        createdBy: session.user.email || session.user.id
      }
    });

    console.log('[POST /api/workflows] Created workflow:', workflow.id);

    // Audit log (fire-and-forget)
    writeAuditLog({
      userId: session.user.id,
      worksiteId: workflow.worksiteId,
      action: 'RULE_CREATED',
      entity: 'RULE',
      entityId: workflow.id,
      entityName: workflow.name,
      severity: 'INFO',
      result: 'SUCCESS',
      details: { type: workflow.type, triggerType: workflow.triggerType },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      data: workflow
    }, { status: 201 });
  } catch (error: any) {
    console.error('[POST /api/workflows] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create workflow', details: error.message },
      { status: 500 }
    );
  }
}

