import twilio from 'twilio';
import { revokeSmsConsent } from '../../../lib/sms-consent-server';
import { NextRequest, NextResponse } from 'next/server';
import { smsService } from '../../../lib/sms-service';

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();

    // Only accept callbacks genuinely signed by Twilio. Without this, anyone could POST fake
    // delivery statuses (the server must not trust what it receives).
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    if (authToken) {
      const params: Record<string, string> = {};
      formData.forEach((v, k) => { params[k] = String(v); });
      // Not NEXT_PUBLIC_APP_URL: NEXT_PUBLIC_ values are inlined at build time and are empty in
      // the Docker build. NEXTAUTH_URL is read at runtime. Must match the URL Twilio calls exactly.
      const base = (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://nexxau.com').replace(/\/$/, '');
      const url = `${base}/api/sms/status-callback`;
      const sig = request.headers.get('x-twilio-signature') || '';
      if (!twilio.validateRequest(authToken, sig, url, params)) {
        return NextResponse.json({ error: 'Invalid signature' }, { status: 403 });
      }
    }
    
    const messageId = formData.get('MessageSid') as string;
    const status = formData.get('MessageStatus') as string;
    const errorCode = formData.get('ErrorCode') as string;
    const errorMessage = formData.get('ErrorMessage') as string;

    if (!messageId || !status) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
    }

    // 21610 = the recipient replied STOP. Record the opt-out so we never text them again.
    if (errorCode === '21610') {
      const to = formData.get('To') as string | null;
      if (to) await revokeSmsConsent(to);
    }

    // Handle the status callback
    await smsService.handleStatusCallback(
      messageId,
      status,
      errorCode || undefined,
      errorMessage || undefined
    );

    console.log(`SMS status callback received: ${messageId} - ${status}`);

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('SMS status callback error:', error);
    return NextResponse.json({ error: 'Failed to process status callback' }, { status: 500 });
  }
}
