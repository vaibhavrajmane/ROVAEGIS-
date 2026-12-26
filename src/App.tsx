import React, { useCallback, useRef, useState } from 'react';
import { HudOverlay } from './HudOverlay';
import { OceanViewport, type SimCommandApi } from './OceanViewport';
import type { TelemetrySnapshot } from './types';

export default function App() {
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [showPip, setShowPip] = useState(true);
  const commandApiRef = useRef<SimCommandApi | null>(null);
  const pipSlotRef = useRef<HTMLDivElement | null>(null);

  const handleTelemetry = useCallback((snapshot: TelemetrySnapshot) => {
    setTelemetry(snapshot);
  }, []);

  const handleTogglePip = useCallback(() => {
    setShowPip((prev) => !prev);
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#050b13]">
      <OceanViewport
        onTelemetry={handleTelemetry}
        commandApiRef={commandApiRef}
        pipSlotRef={pipSlotRef}
        showPip={showPip}
      />
      <HudOverlay
        telemetry={telemetry}
        commandApiRef={commandApiRef}
        pipSlotRef={pipSlotRef}
        showPip={showPip}
        onTogglePip={handleTogglePip}
      />
    </main>
  );
}
