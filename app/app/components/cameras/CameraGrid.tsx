'use client';

import { useEffect, useState } from 'react';
import CameraTile from './CameraTile';
import AddCameraWizard from './AddCameraWizard';

interface Camera {
  id: string;
  name: string;
  zone?: string | null;
  location?: string | null;
  status?: string;
  streamUrl?: string | null;
  rules?: any[];
}

interface CameraGridProps {
  worksiteId: string;
  initialCameras: Camera[];
  canAddCamera?: boolean;
  /** Shown in the "request a camera" email subject for customers who can't add one */
  worksiteName?: string;
  /** Admins who can't add cameras get a 'Request camera setup' link; others get nothing */
  canRequestSetup?: boolean;
}

export default function CameraGrid({
  worksiteId,
  initialCameras,
  canAddCamera = true,
  worksiteName,
  canRequestSetup = true,
}: CameraGridProps) {
  const [cameras, setCameras] = useState<Camera[]>(initialCameras);
  const [showWizard, setShowWizard] = useState(false);

  useEffect(() => {
    // Keep internal state in sync when switching worksites or when the parent fetch completes.
    // This avoids "0 cameras connected" when initialCameras arrives after first render.
    setCameras((prev) => {
      const prevIds = prev.map((c) => c.id).join('|');
      const nextIds = initialCameras.map((c) => c.id).join('|');
      if (prevIds !== nextIds) return initialCameras;
      // Same cameras: merge fresh fields (isOnline/status) from the parent's polling so
      // the dot and player react when a camera comes online, without remounting tiles.
      const byId = new Map(initialCameras.map((c) => [c.id, c]));
      let changed = false;
      const next = prev.map((c) => {
        const f = byId.get(c.id) as any;
        if (!f) return c;
        if ((c as any).isOnline !== f.isOnline || c.status !== f.status) {
          changed = true;
          return { ...c, isOnline: f.isOnline, status: f.status };
        }
        return c;
      });
      return changed ? next : prev;
    });
  }, [worksiteId, initialCameras]);

  function onCameraAdded(camera: any) {
    setCameras((prev) => [
      ...prev,
      {
        id: camera.id,
        name: camera.name,
        status: camera.status,
        streamUrl: camera.streamUrl,
        zone: camera.location,
        location: camera.location,
        rules: [],
      },
    ]);
    setShowWizard(false);
  }

  function onCameraDeleted(id: string) {
    setCameras((prev) => prev.filter((c) => c.id !== id));
  }

  function onCameraUpdated(updated: { id: string; name: string; zone?: string | null; location?: string | null }) {
    setCameras((prev) =>
      prev.map((c) =>
        c.id === updated.id
          ? {
              ...c,
              name: updated.name,
              zone: updated.zone ?? c.zone,
              location: updated.location ?? updated.zone ?? c.location,
            }
          : c
      )
    );
  }

  const requestHref = `mailto:support@nexxau.com?subject=${encodeURIComponent(
    `Camera setup request — ${worksiteName || 'my worksite'}`
  )}&body=${encodeURIComponent(
    'Hi Nexxau team,\n\nWe would like to connect cameras at this worksite.\n\nNumber of cameras:\nCamera brand/model (if known):\nBest time to schedule setup:\n\nThanks!'
  )}`;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Cameras
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {cameras.length} camera{cameras.length !== 1 ? 's' : ''} connected
          </p>
        </div>
        {canAddCamera ? (
          <button
            onClick={() => setShowWizard(true)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"
          >
            + Add Camera
          </button>
        ) : canRequestSetup && (
          <a
            href={requestHref}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"
          >
            Request camera setup
          </a>
        )}
      </div>

      {cameras.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
          <p className="text-slate-400 dark:text-slate-500 text-sm">
            No cameras connected yet
          </p>
          {canAddCamera ? (
            <button
              onClick={() => setShowWizard(true)}
              className="mt-3 text-blue-600 dark:text-blue-400 text-sm font-medium hover:underline"
            >
              Add your first camera
            </button>
          ) : canRequestSetup && (
            <div className="mt-3 max-w-sm space-y-2">
              <p className="text-slate-400 text-sm">
                The Nexxau team connects your cameras for you — we set up the secure link
                from your site so live monitoring works from day one.
              </p>
              <a href={requestHref} className="inline-block text-blue-400 text-sm font-medium hover:underline">
                Request camera setup →
              </a>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cameras.map((camera) => (
            <CameraTile
              key={camera.id}
              camera={camera}
              onDeleted={() => onCameraDeleted(camera.id)}
              onUpdated={onCameraUpdated}
            />
          ))}
        </div>
      )}

      {showWizard && (
        <AddCameraWizard
          worksiteId={worksiteId}
          onSuccess={onCameraAdded}
          onClose={() => setShowWizard(false)}
        />
      )}
    </div>
  );
}
