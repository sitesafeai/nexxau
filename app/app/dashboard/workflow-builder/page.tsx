'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Workflows were removed from the app (Dec 2026). Old links land on the dashboard.
export default function RemovedWorkflowPage() {
  const router = useRouter();
  useEffect(() => { router.replace('/dashboard'); }, [router]);
  return null;
}
