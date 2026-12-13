import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { sendInvitationEmail } from '@/app/lib/email-service';
import { writeAuditLog } from '@/app/lib/audit';
import crypto from 'crypto';
import { getCachedSession } from '@/app/lib/session-cache';
import { normalizeRole } from '@/app/lib/roles';

/**
 * POST /api/invitations/send
 * Send invitation email to create an account
 * 
 * Body: {
 *   email: string;
 *   role: UserRole;
 *   worksiteId?: string;  // For site-level invites
 *   companyId?: string;   // For company-level invites
 *   invitedBy: string;    // User ID of inviter
 * }
 */
export async function POST(request: NextRequest) {
  try {
    // ── Who is allowed to invite whom ────────────────────────────────────────
    // This route had NO auth: anyone could POST { role: 'COMPANY_ADMIN', companyId }
    // and invite themselves into any customer's company. Now:
    //   SUPER_ADMIN   → any company, any role
    //   COMPANY_ADMIN → own company only, any role except SUPER_ADMIN
    //   SITE_ADMIN    → own company, only SUPERVISOR / WORKER / VIEWER, own sites only
    //   everyone else → no
    // invitedBy is always the signed-in user — never trusted from the body.
    const session = await getCachedSession(request);
    const actor = session?.user as { id?: string; role?: string; companyId?: string; email?: string } | undefined;
    if (!actor?.id && !actor?.email) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const actorRow = await prisma.user.findFirst({
      where: actor.id ? { id: actor.id } : { email: actor.email! },
      select: { id: true, companyId: true, role: true },
    });
    if (!actorRow) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const actorRole = normalizeRole(actor.role || actorRow.role);

    const body = await request.json();
    const { email, role, worksiteId, companyId } = body;
    const invitedBy = actorRow.id;
    const targetRole = normalizeRole(role);

    if (actorRole !== 'SUPER_ADMIN') {
      const forbidden = (msg: string) =>
        NextResponse.json({ success: false, error: msg }, { status: 403 });
      if (actorRole !== 'COMPANY_ADMIN' && actorRole !== 'SITE_ADMIN') {
        return forbidden('You do not have permission to invite users');
      }
      if (!actorRow.companyId || companyId !== actorRow.companyId) {
        return forbidden('You can only invite people to your own company');
      }
      if (targetRole === 'SUPER_ADMIN') {
        return forbidden('That role cannot be invited');
      }
      if (actorRole === 'SITE_ADMIN') {
        if (!['SUPERVISOR', 'WORKER', 'VIEWER'].includes(targetRole)) {
          return forbidden('Site admins can only invite supervisors, workers and viewers');
        }
        if (!worksiteId) return forbidden('Pick a worksite for this invitation');
        const access = await prisma.worksiteUser.findFirst({
          where: { userId: actorRow.id, worksiteId },
          select: { id: true },
        });
        if (!access) return forbidden('You can only invite people to your own worksites');
      }
    }
    if (worksiteId && companyId) {
      const site = await prisma.worksite.findFirst({ where: { id: worksiteId, companyId }, select: { id: true } });
      if (!site) {
        return NextResponse.json({ success: false, error: 'Worksite not found' }, { status: 404 });
      }
    }

    if (!email || !role) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields: email, role' },
        { status: 400 }
      );
    }

    // Company is now required
    if (!companyId) {
      return NextResponse.json(
        { success: false, error: 'Company is required for invitations' },
        { status: 400 }
      );
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Invalid email format' },
        { status: 400 }
      );
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email }
    });

    if (existingUser) {
      // Enforce one-email-one-company. If the email already belongs to a different company, reject.
      if (existingUser.companyId && existingUser.companyId !== companyId) {
        return NextResponse.json(
          { success: false, error: 'This email address is already registered to a different company.' },
          { status: 409 }
        );
      }

      // If user exists and is activated
      if (existingUser.isActivated) {
        return NextResponse.json(
          { success: false, error: 'User with this email already exists' },
          { status: 409 }
        );
      }
      
      // If user exists but not activated, resend invitation
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date();
      expires.setHours(expires.getHours() + 72); // 72 hour expiry

      await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          inviteToken: token,
          inviteExpires: expires,
          invitedBy
        }
      });

      // Fetch inviter and company info
      const inviter = await prisma.user.findUnique({ where: { id: invitedBy } });
      const company = companyId ? await prisma.company.findUnique({ where: { id: companyId } }) : null;
      
      // Send invitation email
      const inviteUrl = `${process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL}/auth/claim-account?token=${token}`;
      
      console.log('📧 RESENDING invitation email to:', email);
      console.log('🔗 Invite URL:', inviteUrl);

      // Send email and fail request if delivery fails.
      try {
        const emailResult = await sendInvitationEmail(
          email,
          inviter?.name || 'Admin',
          role,
          company?.name || 'Your Organization',
          token
        );

        if (!emailResult.success) {
          console.error('Failed to resend invitation email:', emailResult.error);
          return NextResponse.json(
            {
              success: false,
              error: 'Failed to send invitation email via Resend',
              details: emailResult.error || 'Unknown email delivery error',
            },
            { status: 502 }
          );
        }

        console.log('✅ Invitation email resent successfully to:', email);
      } catch (emailError: any) {
        console.error('Error resending invitation email:', emailError);
        return NextResponse.json(
          {
            success: false,
            error: 'Failed to send invitation email via Resend',
            details: emailError?.message || 'Unknown email delivery error',
          },
          { status: 502 }
        );
      }

      // Audit log (fire-and-forget)
      writeAuditLog({
        userId: invitedBy,
        worksiteId: worksiteId || null,
        action: 'INVITATION_RESENT',
        entity: 'SYSTEM',
        entityId: existingUser.id,
        entityName: email,
        severity: 'INFO',
        result: 'SUCCESS',
        details: { email, role },
      }).catch(() => {});

      return NextResponse.json({
        success: true,
        message: 'Invitation resent',
        data: {
          userId: existingUser.id,
          email,
          inviteUrl, // Return for development
          expiresAt: expires
        }
      });
    }

    // Create new user with invitation
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date();
    expires.setHours(expires.getHours() + 72); // 72 hour expiry

    const newUser = await prisma.user.create({
      data: {
        email,
        role,
        inviteToken: token,
        inviteExpires: expires,
        invitedBy,
        isActivated: false,
        approved: true, // Pre-approved since invited
        companyId,
        worksiteId
      }
    });

    // Add to worksite access if specified
    if (worksiteId) {
      await prisma.worksiteUser.create({
        data: {
          userId: newUser.id,
          worksiteId,
          role: role === 'SITE_ADMIN' ? 'ADMIN' : 'WORKER'
        }
      });
    }

    // Add to company access if specified
    if (companyId) {
      await prisma.companyUser.create({
        data: {
          userId: newUser.id,
          companyId,
          role: role === 'COMPANY_ADMIN' ? 'ADMIN' : 'VIEWER'
        }
      });
    }

    // Fetch inviter and company info
    const inviter = await prisma.user.findUnique({ where: { id: invitedBy } });
    const company = companyId ? await prisma.company.findUnique({ where: { id: companyId } }) : null;
    
    // Send invitation email
    const inviteUrl = `${process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL}/auth/claim-account?token=${token}`;
    
    console.log('📧 Sending invitation email to:', email);
    console.log('🔗 Invite URL:', inviteUrl);
    console.log('👤 Role:', role);
    console.log('⏰ Expires:', expires);

    // Send email and fail request if delivery fails.
    try {
      const emailResult = await sendInvitationEmail(
        email,
        inviter?.name || 'Admin',
        role,
        company?.name || 'Your Organization',
        token
      );

      if (!emailResult.success) {
        console.error('Failed to send invitation email:', emailResult.error);
        return NextResponse.json(
          {
            success: false,
            error: 'Failed to send invitation email via Resend',
            details: emailResult.error || 'Unknown email delivery error',
          },
          { status: 502 }
        );
      }

      console.log('✅ Invitation email sent successfully to:', email);
    } catch (emailError: any) {
      console.error('Error sending invitation email:', emailError);
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to send invitation email via Resend',
          details: emailError?.message || 'Unknown email delivery error',
        },
        { status: 502 }
      );
    }

    // Audit log (fire-and-forget)
    writeAuditLog({
      userId: invitedBy,
      worksiteId: worksiteId || null,
      action: 'INVITATION_SENT',
      entity: 'SYSTEM',
      entityId: newUser.id,
      entityName: email,
      severity: 'INFO',
      result: 'SUCCESS',
      details: { email, role, expiresAt: expires },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: 'Invitation sent successfully',
      data: {
        userId: newUser.id,
        email,
        inviteUrl, // Return for development testing
        expiresAt: expires
      }
    });

  } catch (error: any) {
    console.error('Error sending invitation:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to send invitation', 
        details: error.message 
      },
      { status: 500 }
    );
  }
}

