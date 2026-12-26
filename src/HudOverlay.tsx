import React, { useMemo, useState } from 'react';
import {
  Activity,
  Anchor,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Compass,
  Download,
  Droplets,
  Eye,
  FlaskConical,
  Lightbulb,
  Navigation,
  Radar,
  Radio,
  RotateCcw,
  ShieldAlert,
  Ship,
  Sparkles,
  Target,
  Undo2,
  Waves,
  X,
} from 'lucide-react';
import type { SimCommandApi } from './OceanViewport';
import type {
  CarbonAnalysisResult,
  DecisionApiResult,
  TelemetrySnapshot,
  ThreatNode,
} from './types';

interface HudOverlayProps {
  telemetry: TelemetrySnapshot | null;
  commandApiRef: React.MutableRefObject<SimCommandApi | null>;
  pipSlotRef: React.RefObject<HTMLDivElement | null>;
  showPip: boolean;
  onTogglePip: () => void;
}

type DrawerTab = 'checklist' | 'heap' | 'vessels' | 'marine' | 'sonar' | 'ai';

const BOX_COLORS: Record<'red' | 'yellow' | 'gold' | 'green', { border: string; text: string; bg: string }> = {
  red: { border: 'border-rose-500', text: 'text-rose-200', bg: 'bg-[#1a050b]/85' },
  yellow: { border: 'border-amber-400', text: 'text-amber-100', bg: 'bg-[#181004]/85' },
  gold: { border: 'border-yellow-300', text: 'text-yellow-100', bg: 'bg-[#171203]/85' },
  green: { border: 'border-emerald-400', text: 'text-emerald-100', bg: 'bg-[#04170f]/85' },
};

function exportReport(telemetry: TelemetrySnapshot, format: 'json' | 'csv') {
  const payload = {
    generatedAt: new Date().toISOString(),
    disclaimer: 'Physics, sensor fields, and AI detections are simulated for research & decision-support; AI output is not legal proof.',
    telemetry: {
      depthM: telemetry.depthM,
      targetDepthM: telemetry.targetDepthM,
      depthHoldEnabled: telemetry.depthHoldEnabled,
      seabedDepthM: telemetry.seabedDepthM,
      seaState: telemetry.seaState,
      submergedPct: telemetry.submergedPct,
      waveHeightM: telemetry.waveHeightM,
      waveOrbitalMs: telemetry.waveOrbitalMs,
      netBuoyancyN: telemetry.netBuoyancyN,
      buoyancyTrim: telemetry.buoyancyTrim,
      speedKts: telemetry.speedKts,
      headingDeg: telemetry.headingDeg,
      pitchDeg: telemetry.pitchDeg,
      rollDeg: telemetry.rollDeg,
      tetherTensionN: telemetry.tetherTensionN,
      batteryPct: telemetry.batteryPct,
      litersExtracted: telemetry.litersExtracted,
      oilRemainingPct: telemetry.oilRemainingPct,
      water: telemetry.water,
    },
    objectives: telemetry.objectives,
    threats: telemetry.heapNodes,
    rareSpecies: telemetry.rareSpecies,
    waterSamples: telemetry.samples,
    vessels: telemetry.vessels,
  };

  let content = '';
  let mime = 'application/json';
  let ext = 'json';
  if (format === 'json') {
    content = JSON.stringify(payload, null, 2);
  } else {
    mime = 'text/csv';
    ext = 'csv';
    const csvCell = (val: string | number): string => {
      const raw = String(val).replace(/\r?\n/g, ' ');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = [
      ['Section', 'ID', 'Label', 'Metric', 'Depth_m', 'GPS', 'Status'].join(','),
      [
        'HYDROSTATIC',
        'AEGIS-01',
        csvCell(`Sea=${telemetry.seaState};WaveH=${telemetry.waveHeightM}m;Orbital=${telemetry.waveOrbitalMs}m/s`),
        csvCell(`NetB=${telemetry.netBuoyancyN}N;Subm=${telemetry.submergedPct}%;Trim=${telemetry.buoyancyTrim}`),
        telemetry.depthM,
        csvCell(`target=${telemetry.targetDepthM}m`),
        telemetry.depthHoldEnabled ? 'DEPTH_HOLD_ON' : 'MANUAL_HEAVE',
      ].join(','),
      ...telemetry.heapNodes.map((n) =>
        ['THREAT', csvCell(n.id), csvCell(n.title), n.priority, n.depthM, csvCell(n.gps.formatted), csvCell(n.severityLabel)].join(',')
      ),
      ...telemetry.rareSpecies.filter((r) => r.detected || r.everDetected).map((r) =>
        ['RARE', csvCell(r.id), csvCell(r.label), r.confidence, r.depthM, csvCell(r.gps.formatted), r.entangled ? 'ENTANGLED' : 'LOGGED'].join(',')
      ),
      ...telemetry.samples.map((s) =>
        ['SAMPLE', csvCell(s.id), csvCell('Water Profile'), csvCell(`pH=${s.reading.ph};DO=${s.reading.dissolvedOxygenMgL};NTU=${s.reading.turbidityNTU}`), s.depthM, csvCell(s.gps.formatted), 'LOGGED'].join(',')
      ),
    ];
    content = rows.join('\n');
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aegis-mission-report.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const HeapTreeSvg: React.FC<{ nodes: ThreatNode[]; onDispatch: (id: string) => void }> = ({ nodes, onDispatch }) => {
  const display = nodes.slice(0, 7);
  if (display.length === 0) {
    return (
      <div className="py-5 text-center text-xs text-slate-400">
        No threats detected yet. Patrol the NW sector or press Auto Patrol to populate the Max-Heap.
      </div>
    );
  }

  const coords: Array<{ x: number; y: number }> = [
    { x: 260, y: 26 },
    { x: 130, y: 84 },
    { x: 390, y: 84 },
    { x: 66, y: 142 },
    { x: 194, y: 142 },
    { x: 326, y: 142 },
    { x: 454, y: 142 },
  ];

  return (
    <div className="flex flex-col gap-2">
      <svg viewBox="0 0 520 172" className="w-full h-[156px] rounded bg-[#050d18] border border-slate-800/80">
        {display.map((_, i) => {
          if (i === 0) return null;
          const p = Math.floor((i - 1) / 2);
          return (
            <line
              key={`edge-${i}`}
              x1={coords[p].x}
              y1={coords[p].y}
              x2={coords[i].x}
              y2={coords[i].y}
              stroke="rgba(56,189,248,0.35)"
              strokeWidth="1.5"
            />
          );
        })}
        {display.map((n, i) => {
          const c = coords[i];
          const fill = n.priority >= 88 ? '#4c0519' : n.priority >= 68 ? '#451a03' : '#082f49';
          const stroke = n.priority >= 88 ? '#f43f5e' : n.priority >= 68 ? '#f59e0b' : '#38bdf8';
          return (
            <g key={n.id}>
              <rect x={c.x - 52} y={c.y - 18} width={104} height={36} rx={4} fill={fill} stroke={stroke} strokeWidth={1.2} />
              <text x={c.x} y={c.y - 4} textAnchor="middle" fill="#f8fafc" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fontWeight="600">
                P{i === 0 ? '1' : n.priority >= 88 ? '1' : '2'} · {n.priority}
              </text>
              <text x={c.x} y={c.y + 10} textAnchor="middle" fill="#cbd5e1" fontSize="8.5" fontFamily="Plus Jakarta Sans, sans-serif">
                {n.id.length > 13 ? n.id.slice(0, 12) + '…' : n.id}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="max-h-[112px] overflow-y-auto aegis-scroll space-y-1">
        {nodes.slice(0, 6).map((n, idx) => (
          <div key={n.id} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0a1626] border border-slate-800/80 text-[11px]">
            <div className="min-w-0 truncate">
              <span className={`font-mono-tabular font-semibold mr-1.5 ${n.priority >= 88 ? 'text-rose-400' : n.priority >= 68 ? 'text-amber-400' : 'text-cyan-300'}`}>
                [{idx === 0 ? 'APEX' : `#${idx + 1}`} {n.priority}]
              </span>
              <span className="text-slate-100">{n.title}</span>
              <span className="text-slate-400 ml-1.5">{n.depthM}m · {n.sensorSource}</span>
            </div>
            <button
              type="button"
              onClick={() => onDispatch(n.id)}
              disabled={Boolean(n.dispatched)}
              className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-medium whitespace-nowrap transition-colors ${
                n.dispatched
                  ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-700/50 cursor-default'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 cursor-pointer'
              }`}
            >
              {n.dispatched ? 'Dispatched' : 'Dispatch Response'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export const HudOverlay: React.FC<HudOverlayProps> = ({
  telemetry,
  commandApiRef,
  pipSlotRef,
  showPip,
  onTogglePip,
}) => {
  const [rightOpen, setRightOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>('checklist');
  const [mmsiQuery, setMmsiQuery] = useState('');
  const [zoomVal, setZoomVal] = useState(1);

  // AI Operations state (live server calls — never fake fallbacks)
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [triageResult, setTriageResult] = useState<DecisionApiResult | null>(null);
  const [carbonPrompt, setCarbonPrompt] = useState(
    'Evaluate the current threat heap apex, water chemistry anomalies, and optimal clearance strategy while protecting nearby wildlife.'
  );
  const [carbonLoading, setCarbonLoading] = useState(false);
  const [carbonError, setCarbonError] = useState<string | null>(null);
  const [carbonResult, setCarbonResult] = useState<CarbonAnalysisResult | null>(null);

  const api = commandApiRef.current;

  const filteredVessels = useMemo(() => {
    if (!telemetry) return [];
    const q = mmsiQuery.trim().toLowerCase();
    if (!q) return telemetry.vessels;
    return telemetry.vessels.filter(
      (v) => v.mmsi.toLowerCase().includes(q) || v.name.toLowerCase().includes(q)
    );
  }, [telemetry, mmsiQuery]);

  const completedCount = telemetry ? telemetry.objectives.filter((o) => o.completed).length : 0;

  const openTab = (tab: DrawerTab) => {
    if (drawerOpen && activeTab === tab) {
      setDrawerOpen(false);
    } else {
      setActiveTab(tab);
      setDrawerOpen(true);
    }
  };

  const runDecisionTriage = async (entity?: ThreatNode) => {
    if (!telemetry) return;
    const target = entity ?? telemetry.heapNodes[0] ?? {
      id: 'FIELD-OBS',
      title: 'Local Sector Water Field Observation',
      category: 'oil_plume',
      depthM: telemetry.depthM,
      priority: telemetry.water.oilPpm > 15 ? 88 : 25,
      summary: `Current oil_ppm=${telemetry.water.oilPpm}, turbidity=${telemetry.water.turbidityNTU} NTU`,
    };
    setTriageLoading(true);
    setTriageError(null);
    try {
      const res = await fetch('/api/ai/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: target, environment: telemetry.water }),
      });
      const raw = await res.text();
      let data: Partial<DecisionApiResult> & { error?: string; hint?: string } = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        setTriageError(`Server returned non-JSON response (HTTP ${res.status}).`);
        setTriageResult(null);
        return;
      }
      if (!res.ok) {
        setTriageError(data.hint ? `${data.error} ${data.hint}` : data.error || 'Triage evaluation failed.');
        setTriageResult(null);
      } else {
        setTriageResult(data as DecisionApiResult);
      }
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Network error calling /api/ai/triage.');
    } finally {
      setTriageLoading(false);
    }
  };

  const runCarbonAnalysis = async () => {
    if (!telemetry || !carbonPrompt.trim()) return;
    setCarbonLoading(true);
    setCarbonError(null);
    try {
      const snapshot = {
        depthM: telemetry.depthM,
        tetherTensionN: telemetry.tetherTensionN,
        batteryPct: telemetry.batteryPct,
        entanglementRisk: telemetry.entanglementRisk,
        oilRemainingPct: telemetry.oilRemainingPct,
        litersExtracted: telemetry.litersExtracted,
        water: telemetry.water,
        topThreats: telemetry.heapNodes.slice(0, 5),
        rareSpecies: telemetry.rareSpecies.filter((r) => r.detected || r.everDetected),
        vessels: telemetry.vessels,
      };
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: carbonPrompt, snapshot }),
      });
      const raw = await res.text();
      let data: Partial<CarbonAnalysisResult> & { error?: string; hint?: string } = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        setCarbonError(`Server returned non-JSON response (HTTP ${res.status}).`);
        setCarbonResult(null);
        return;
      }
      if (!res.ok) {
        setCarbonError(data.hint ? `${data.error} ${data.hint}` : data.error || 'Analysis failed.');
        setCarbonResult(null);
      } else {
        setCarbonResult(data as CarbonAnalysisResult);
      }
    } catch (err) {
      setCarbonError(err instanceof Error ? err.message : 'Network error calling /api/ai/analyze.');
    } finally {
      setCarbonLoading(false);
    }
  };

  if (!telemetry) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between overflow-hidden">
      {/* 0. Subtle real underwater dome-port lens vignette & turquoise tint when viewing full-screen Nose Cam */}
      {telemetry.cameraMode === 'nose' && (
        <div
          className="pointer-events-none fixed inset-0"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(16, 134, 162, 0.03) 48%, rgba(4, 34, 48, 0.48) 100%)',
          }}
        />
      )}
      {/* 1. Screen-space 3D Bounding Boxes (crisp hollow corner-bracket reticles with label de-overlap) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        {(() => {
          const visible = telemetry.screenBoxes
            .filter((b) => (!rightOpen || b.x + b.w * 0.5 < 0.72) && (!drawerOpen || b.y + b.h < 0.62))
            .sort((a, b) => a.distanceM - b.distanceM)
            .slice(0, 5);
          const placedLabels: Array<{ x: number; y: number }> = [];
          return visible.map((b) => {
            const c = BOX_COLORS[b.color];
            const maxLeft = rightOpen ? 64 : 80;
            const left = Math.max(2, Math.min(maxLeft, b.x * 100));
            const top = Math.max(8, Math.min(84, b.y * 100));
            const width = Math.max(3.6, Math.min(14, b.w * 100));
            const height = Math.max(5.5, Math.min(20, b.h * 100));
            let labelOffsetPx = -16;
            for (const prev of placedLabels) {
              if (Math.abs(prev.x - left) < 16 && Math.abs(prev.y - (top + labelOffsetPx / 9)) < 3.4) {
                labelOffsetPx -= 16;
              }
            }
            placedLabels.push({ x: left, y: top + labelOffsetPx / 9 });
            return (
              <div
                key={b.id}
                style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
                className="absolute pointer-events-none"
              >
                {/* 4 crisp corner brackets (pulsing cyan while optical survey confirms identity) */}
                <span className={`absolute top-0 left-0 w-2.5 h-2.5 border-t-2 border-l-2 ${b.pending ? 'border-cyan-400 animate-pulse' : c.border}`} />
                <span className={`absolute top-0 right-0 w-2.5 h-2.5 border-t-2 border-r-2 ${b.pending ? 'border-cyan-400 animate-pulse' : c.border}`} />
                <span className={`absolute bottom-0 left-0 w-2.5 h-2.5 border-b-2 border-l-2 ${b.pending ? 'border-cyan-400 animate-pulse' : c.border}`} />
                <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 border-b-2 border-r-2 ${b.pending ? 'border-cyan-400 animate-pulse' : c.border}`} />
                <div
                  style={{ top: `${labelOffsetPx}px` }}
                  className={`absolute left-0 whitespace-nowrap text-[9.5px] font-mono-tabular px-1 leading-tight ${
                    b.pending ? 'bg-[#050b13]/88 text-cyan-300 border border-cyan-500/40' : `${c.bg} ${c.text}`
                  }`}
                >
                  {b.pending
                    ? `SCANNING… ${Math.round((b.lockProgress ?? 0) * 100)}%`
                    : `${b.label} · ${b.sublabel}`}
                </div>
                {!b.pending && b.fishId && (
                  <button
                    type="button"
                    onClick={() => api?.focusFish(b.fishId!)}
                    className="pointer-events-auto absolute -bottom-4 left-0 px-1.5 py-0 text-[9px] font-mono-tabular bg-[#050b13]/92 hover:bg-cyan-600 text-cyan-200 hover:text-slate-950 border border-cyan-500/60 cursor-pointer whitespace-nowrap"
                  >
                    Focus
                  </button>
                )}
              </div>
            );
          });
        })()}
      </div>

      {/* 2. TOP TELEMETRY STRIP */}
      <header className="pointer-events-auto w-full h-11 px-3 flex items-center justify-between gap-3 bg-[#06111e]/92 border-b border-slate-700/70 text-[11px] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5 shrink-0">
            <Waves className="w-4 h-4 text-cyan-400" />
            <span className="font-display font-semibold tracking-wide text-slate-100 text-[13px] whitespace-nowrap">
              AEGIS Ocean Sentinel 3D
            </span>
          </div>
          <span className="text-slate-600 hidden sm:inline">|</span>
          <span className="font-mono-tabular text-rose-400 font-semibold whitespace-nowrap hidden sm:inline">
            REC
          </span>
          <div className="hidden lg:flex items-center gap-3 font-mono-tabular text-slate-200 whitespace-nowrap">
            <span>D <strong className="text-cyan-300">{telemetry.depthM.toFixed(1)}</strong>m</span>
            <span>SPD <strong className="text-cyan-300">{telemetry.speedKts.toFixed(1)}</strong>kts</span>
            <span>TMP <strong className="text-cyan-300">{telemetry.water.temperatureC.toFixed(1)}</strong>°C</span>
            <span>HDG <strong className="text-cyan-300">{String(telemetry.headingDeg).padStart(3, '0')}</strong>°</span>
            <span>BAT <strong className={telemetry.batteryPct < 25 ? 'text-rose-400' : 'text-emerald-300'}>{telemetry.batteryPct.toFixed(0)}</strong>%</span>
            <span>TTH <strong className={telemetry.tetherTensionN > 110 ? 'text-amber-300' : 'text-slate-200'}>{telemetry.tetherTensionN.toFixed(0)}</strong>N</span>
            <span className="text-slate-400">{telemetry.fps} FPS</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden md:flex items-center bg-[#0b1b2e] border border-slate-700/70 rounded p-0.5">
            {(['chase', 'orbit', 'nose'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => api?.setCameraMode(m)}
                aria-label={`Switch camera to ${m} view`}
                className={`px-2 py-0.5 rounded text-[10px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  telemetry.cameraMode === m
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {m === 'chase' ? 'Chase' : m === 'orbit' ? 'Orbit' : 'Nose'}
              </button>
            ))}
          </div>

          <select
            aria-label="Graphics quality preset"
            value={telemetry.graphicsPreset}
            onChange={(e) => api?.setGraphicsPreset(e.target.value as 'performance' | 'balanced' | 'ultra')}
            className="hidden sm:block bg-[#0b1b2e] border border-slate-700/70 rounded px-1.5 py-1 text-[10px] text-slate-200 cursor-pointer"
          >
            <option value="performance">Perf</option>
            <option value="balanced">Balanced</option>
            <option value="ultra">Ultra</option>
          </select>

          <button
            type="button"
            onClick={() => api?.toggleComms()}
            aria-label="Toggle communications blackout"
            className={`px-2 py-1 rounded border text-[10px] font-mono-tabular font-semibold whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1 ${
              telemetry.commsOnline
                ? 'bg-emerald-950/60 border-emerald-600/60 text-emerald-300 hover:bg-emerald-900/60'
                : 'bg-rose-950/80 border-rose-500 text-rose-200 hover:bg-rose-900/80'
            }`}
          >
            <Radio className="w-3 h-3" />
            {telemetry.commsOnline ? 'ONLINE' : `BLACKOUT ${telemetry.offlineBufferCount}/${telemetry.offlineBufferCapacity}`}
          </button>

          <button
            type="button"
            onClick={() => exportReport(telemetry, 'csv')}
            aria-label="Export CSV mission report"
            className="hidden xl:flex items-center gap-1 px-2 py-1 rounded bg-[#0b1b2e] hover:bg-[#132a45] border border-slate-700/70 text-slate-200 text-[10px] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3 h-3" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => exportReport(telemetry, 'json')}
            aria-label="Export JSON mission report"
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#0b1b2e] hover:bg-[#132a45] border border-slate-700/70 text-slate-200 text-[10px] whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3 h-3" />
            JSON
          </button>
        </div>
      </header>

      {/* 3. MIDDLE WORKSPACE (Open 3D Viewport + Optional Alerts + Compact Right Dock) */}
      <div className="relative flex-1 flex justify-between items-start px-3 pt-2 pb-1 overflow-hidden">
        {/* Top-left transient operational alerts */}
        <div className="pointer-events-none flex flex-col gap-1.5 max-w-[340px]">
          {telemetry.activeNetAlert && (
            <div className="px-2.5 py-1.5 rounded bg-rose-950/90 border border-rose-500/80 text-rose-100 text-[11px] flex items-center gap-2">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-300 shrink-0" />
              <span>{telemetry.activeNetAlert}</span>
            </div>
          )}
          {telemetry.wildlifeWarning && (
            <div className="px-2.5 py-1.5 rounded bg-amber-950/90 border border-amber-400/80 text-amber-100 text-[11px] flex items-center gap-2">
              <Eye className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>{telemetry.wildlifeWarning}</span>
            </div>
          )}
          {telemetry.focusedFishId && (
            <div className="pointer-events-auto px-2.5 py-1 rounded bg-[#071829]/92 border border-cyan-500/70 text-cyan-100 text-[11px] flex items-center gap-2">
              <Target className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>Focus: <strong>{telemetry.focusedFishId}</strong></span>
              <button
                type="button"
                onClick={() => api?.focusFish(null)}
                aria-label="Exit fish focus mode"
                className="ml-auto text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right Optical & Control Dock (Collapsible) */}
        <aside className="pointer-events-auto flex flex-col items-end shrink-0">
          <button
            type="button"
            onClick={() => {
              setRightOpen((v) => !v);
              onTogglePip();
            }}
            aria-expanded={rightOpen}
            aria-label={rightOpen ? 'Collapse optical control dock' : 'Expand optical control dock'}
            className="mb-1 px-2 py-0.5 rounded bg-[#071322]/90 border border-slate-700/80 text-[10px] text-slate-200 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
          >
            {rightOpen ? <ChevronRight className="w-3 h-3" /> : <Camera className="w-3 h-3" />}
            {rightOpen ? 'Hide Dock' : 'Optical Dock'}
          </button>

          {rightOpen && (
            <div className="w-[244px] flex flex-col gap-1.5 text-[11px] max-h-[calc(100vh-120px)]">
              {/* Live PiP ROV Nose Cam Window — transparent interior over scissor-rendered WebGL! */}
              <div className="flex flex-col rounded border border-cyan-500/60 overflow-hidden shrink-0">
                <div className="flex items-center justify-between px-2 py-1 bg-[#06111e]/94 border-b border-cyan-500/30 text-[10px] text-slate-300">
                  <span className="font-mono-tabular font-semibold">ROV Nose Cam</span>
                  <span className="font-mono-tabular text-cyan-300">VIS {telemetry.opticalRangeM.toFixed(0)}m</span>
                </div>
                <div
                  ref={pipSlotRef}
                  className="relative w-full h-[126px] overflow-hidden bg-transparent"
                >
                  {showPip && telemetry.cameraMode !== 'nose' && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          'radial-gradient(ellipse at center, rgba(16, 134, 162, 0.04) 45%, rgba(4, 34, 48, 0.45) 100%)',
                      }}
                    />
                  )}
                  {(!showPip || telemetry.cameraMode === 'nose') && (
                    <div className="w-full h-full flex items-center justify-center bg-[#040a12] text-[10px] text-slate-400">
                      Nose Cam active on main view
                    </div>
                  )}
                  {showPip && telemetry.cameraMode !== 'nose' && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-6 h-6 border border-cyan-300/45 rounded-full" />
                      <div className="absolute w-3 h-[1px] bg-cyan-300/70" />
                      <div className="absolute h-3 w-[1px] bg-cyan-300/70" />
                    </div>
                  )}
                  {telemetry.pipBoxes
                    .slice()
                    .sort((a, b) => a.distanceM - b.distanceM)
                    .slice(0, 3)
                    .map((pb) => {
                      const c = BOX_COLORS[pb.color];
                      return (
                        <div
                          key={pb.id}
                          style={{
                            left: `${Math.max(4, Math.min(78, pb.x * 100))}%`,
                            top: `${Math.max(10, Math.min(72, pb.y * 100))}%`,
                            width: `${Math.max(10, Math.min(28, pb.w * 100))}%`,
                            height: `${Math.max(14, Math.min(34, pb.h * 100))}%`,
                          }}
                          className="pointer-events-none absolute"
                        >
                          <span className={`absolute top-0 left-0 w-1.5 h-1.5 border-t border-l ${c.border}`} />
                          <span className={`absolute top-0 right-0 w-1.5 h-1.5 border-t border-r ${c.border}`} />
                          <span className={`absolute bottom-0 left-0 w-1.5 h-1.5 border-b border-l ${c.border}`} />
                          <span className={`absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r ${c.border}`} />
                          <span className={`absolute -top-3 left-0 text-[7.5px] font-mono-tabular px-0.5 whitespace-nowrap ${c.bg} ${c.text}`}>
                            {pb.label}
                          </span>
                        </div>
                      );
                    })}
                  <div className="pointer-events-none absolute bottom-1 left-1.5 right-1.5 flex justify-between text-[9px] font-mono-tabular text-cyan-100 bg-[#050b13]/65 px-1 rounded-sm">
                    <span>{telemetry.water.oilPpm > 10 ? `OIL ${telemetry.water.oilPpm}ppm` : 'OPTICAL LOCK'}</span>
                    <span>{zoomVal.toFixed(1)}x</span>
                  </div>
                </div>
                <label className="flex items-center justify-between gap-2 px-2 py-1 bg-[#06111e]/94 border-t border-cyan-500/20 text-[10px] text-slate-400">
                  <span>Zoom</span>
                  <input
                    type="range"
                    min={1}
                    max={3}
                    step={0.1}
                    value={zoomVal}
                    aria-label="ROV camera optical zoom"
                    onChange={(e) => {
                      const z = Number(e.target.value);
                      setZoomVal(z);
                      api?.setZoom(z);
                    }}
                    className="aegis-slider flex-1"
                  />
                </label>
              </div>

              {/* Solid Control & Sensor Card */}
              <div className="rounded border border-slate-700/80 bg-[#06111e]/94 p-2.5 flex flex-col gap-2 overflow-y-auto aegis-scroll">

              {/* Autonomy & Pilot Mode Buttons */}
              <div className="border-t border-slate-800 pt-2">
                <div className="text-[10px] text-slate-400 mb-1.5 flex justify-between">
                  <span>Autonomy Mode</span>
                  <span className="font-mono-tabular text-cyan-300">{telemetry.autonomyMode.toUpperCase()}</span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {([
                    ['manual', 'Manual'],
                    ['patrol', 'Auto Patrol'],
                    ['survey', 'Auto Survey'],
                    ['rtb', 'RTB Ship'],
                  ] as const).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => api?.setAutonomyMode(mode)}
                      className={`px-2 py-1 rounded text-[10px] font-medium border cursor-pointer transition-colors ${
                        telemetry.autonomyMode === mode
                          ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                          : 'bg-[#0b192b] text-slate-200 border-slate-700/80 hover:border-cyan-500/60'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Actuators */}
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => api?.toggleLights()}
                  className={`px-2 py-1 rounded text-[10px] font-medium border flex items-center justify-center gap-1 cursor-pointer ${
                    telemetry.lightsOn
                      ? 'bg-sky-900/70 border-sky-400 text-sky-100'
                      : 'bg-[#0b192b] border-slate-700 text-slate-300'
                  }`}
                >
                  <Lightbulb className="w-3 h-3" />
                  Lights {telemetry.lightsOn ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => api?.toggleSkimmer()}
                  className={`px-2 py-1 rounded text-[10px] font-medium border flex items-center justify-center gap-1 cursor-pointer ${
                    telemetry.skimmerActive
                      ? 'bg-amber-600 border-amber-400 text-slate-950'
                      : 'bg-[#0b192b] border-slate-700 text-slate-200 hover:border-amber-400/60'
                  }`}
                >
                  <Droplets className="w-3 h-3" />
                  {telemetry.skimmerActive ? 'Skimming' : 'Skimmer'}
                </button>
                <button
                  type="button"
                  onClick={() => api?.collectWaterSample()}
                  className="col-span-2 px-2 py-1.5 rounded text-[10px] font-medium bg-cyan-600 hover:bg-cyan-500 text-slate-950 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  Collect Water Sample
                </button>
                <button
                  type="button"
                  onClick={() => api?.triggerBacktrack()}
                  className="px-2 py-1 rounded text-[10px] font-medium bg-[#0b192b] hover:bg-[#142a46] border border-slate-700 text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3 h-3" />
                  Backtrack ({telemetry.backtrackStackDepth})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoomVal(1);
                    api?.resetMission();
                  }}
                  className="px-2 py-1 rounded text-[10px] font-medium bg-[#0b192b] hover:bg-[#142a46] border border-slate-700 text-slate-300 flex items-center justify-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              </div>

              {/* User-Friendly PID Depth Hold & Ballast Trim */}
              <div className="border-t border-slate-800 pt-2 flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-300 font-medium">Depth Control (PID)</span>
                  <button
                    type="button"
                    aria-pressed={telemetry.depthHoldEnabled}
                    onClick={() => api?.setDepthHold(!telemetry.depthHoldEnabled)}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-semibold cursor-pointer border transition-colors ${
                      telemetry.depthHoldEnabled
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-[#0b192b] border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Hold {telemetry.depthHoldEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* Target Depth Slider */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                    <span className="text-slate-400">
                      Target <strong className="text-cyan-300">{telemetry.targetDepthM.toFixed(1)}m</strong>
                    </span>
                    <span className="text-slate-400">
                      Now <strong className="text-slate-100">{telemetry.depthM.toFixed(1)}m</strong> · Flr {telemetry.seabedDepthM.toFixed(0)}m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(5, telemetry.seabedDepthM - 1.5)}
                    step={0.5}
                    value={Math.min(telemetry.targetDepthM, Math.max(5, telemetry.seabedDepthM - 1.5))}
                    aria-label="Target depth adjuster in meters"
                    onChange={(e) => api?.setTargetDepth(Number(e.target.value))}
                    className="aegis-slider w-full"
                  />
                  <div className="flex items-center justify-between text-[9px] text-slate-500">
                    <span>Surface 0m</span>
                    <span>Q deeper / E shallower</span>
                    <span>{(Math.max(5, telemetry.seabedDepthM - 1.5)).toFixed(0)}m</span>
                  </div>
                </div>

                {/* Quick Depth Nudge & Presets */}
                <div className="grid grid-cols-5 gap-1">
                  {([
                    ['-2m', () => api?.nudgeTargetDepth(-2)],
                    ['-0.5', () => api?.nudgeTargetDepth(-0.5)],
                    ['Lock', () => api?.lockCurrentDepth()],
                    ['+0.5', () => api?.nudgeTargetDepth(0.5)],
                    ['+2m', () => api?.nudgeTargetDepth(2)],
                  ] as const).map(([label, action]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={action}
                      className={`py-0.5 rounded text-[9px] font-mono-tabular border cursor-pointer transition-colors ${
                        label === 'Lock'
                          ? 'bg-cyan-950/70 border-cyan-500/60 text-cyan-200 hover:bg-cyan-900/70'
                          : 'bg-[#0b192b] border-slate-700/80 text-slate-200 hover:border-cyan-500/60'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([
                    ['Surf', 0],
                    ['5m', 5],
                    ['15m', 15],
                    ['Floor-3', Math.max(2, telemetry.seabedDepthM - 3)],
                  ] as const).map(([label, depthVal]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => api?.setTargetDepth(depthVal)}
                      className="py-0.5 rounded text-[9px] bg-[#0b192b] border border-slate-700/70 text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200 cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Sea State & Net Strategy */}
                <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-800/70">
                  <span>Sea State</span>
                  <div className="flex gap-1">
                    {(['calm', 'moderate', 'swell'] as const).map((ss) => (
                      <button
                        key={ss}
                        type="button"
                        onClick={() => api?.setSeaState(ss)}
                        className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer ${
                          telemetry.seaState === ss
                            ? 'bg-sky-500 text-slate-950 font-semibold'
                            : 'bg-[#0b192b] text-slate-300 border border-slate-700/70'
                        }`}
                      >
                        {ss === 'calm' ? 'Calm' : ss === 'moderate' ? 'Mod' : 'Swell'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Net Strategy</span>
                  <div className="flex gap-1">
                    {(['under', 'over', 'adaptive'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => api?.setNetStrategy(s)}
                        className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer ${
                          telemetry.netStrategy === s
                            ? 'bg-cyan-500 text-slate-950 font-semibold'
                            : 'bg-[#0b192b] text-slate-300 border border-slate-700/70'
                        }`}
                      >
                        {s === 'under' ? 'Under' : s === 'over' ? 'Over' : 'Adapt'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Static Ballast Trim (distinct from Target Depth) */}
                <label
                  className="flex items-center justify-between gap-2 text-[9px] text-slate-400"
                  title="Static syntactic foam / ballast trim offset (-1 heavy, +1 buoyant). Use Target Depth above to change depth."
                >
                  <span className="shrink-0">Ballast Trim</span>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.1}
                    value={telemetry.buoyancyTrim}
                    aria-label="Static ballast buoyancy trim"
                    onChange={(e) => api?.setBuoyancyTrim(Number(e.target.value))}
                    className="aegis-slider flex-1"
                  />
                  <span className="font-mono-tabular w-7 text-right text-slate-300">
                    {telemetry.buoyancyTrim > 0 ? '+' : ''}
                    {telemetry.buoyancyTrim.toFixed(1)}
                  </span>
                </label>
              </div>

              {/* Live Hydrostatic & Sensor Array */}
              <div className="border-t border-slate-800 pt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px] font-mono-tabular">
                <div className="flex justify-between">
                  <span className="text-slate-400">pH</span>
                  <span className="text-slate-100">{telemetry.water.ph.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">DO</span>
                  <span className={telemetry.water.dissolvedOxygenMgL < 5 ? 'text-amber-300' : 'text-emerald-300'}>
                    {telemetry.water.dissolvedOxygenMgL.toFixed(1)} mg/L
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Turb</span>
                  <span className="text-slate-100">{telemetry.water.turbidityNTU.toFixed(1)} NTU</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Oil</span>
                  <span className={telemetry.water.oilPpm > 15 ? 'text-rose-300' : 'text-slate-100'}>
                    {telemetry.water.oilPpm.toFixed(0)} ppm
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Subm</span>
                  <span className="text-sky-300">{telemetry.submergedPct}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Orbital</span>
                  <span className="text-slate-100">{telemetry.waveOrbitalMs.toFixed(2)} m/s</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Net B</span>
                  <span className={telemetry.netBuoyancyN >= 0 ? 'text-emerald-300' : 'text-amber-300'}>
                    {telemetry.netBuoyancyN > 0 ? '+' : ''}{telemetry.netBuoyancyN.toFixed(1)} N
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Extr</span>
                  <span className="text-amber-300">{telemetry.litersExtracted.toFixed(0)} L</span>
                </div>
              </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* 4. BOTTOM COLLAPSIBLE ENGINEERING DRAWER + PERMANENT DISCLAIMER */}
      <div className="pointer-events-auto flex flex-col w-full shrink-0">
        {/* Expanded Engineering Tab Panel */}
        {drawerOpen && (
          <div className="mx-3 mb-1.5 rounded border border-slate-700/80 bg-[#06111e]/94 max-h-[260px] overflow-hidden flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800 text-[11px]">
              <span className="font-medium text-cyan-200">{telemetry.statusMessage}</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close engineering panel"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 overflow-y-auto aegis-scroll text-xs">
              {activeTab === 'checklist' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                  {telemetry.objectives.map((o) => (
                    <div
                      key={o.id}
                      className={`p-2 rounded border ${
                        o.completed
                          ? 'bg-emerald-950/35 border-emerald-600/60 text-emerald-100'
                          : 'bg-[#0a1626] border-slate-800 text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-0.5">
                        <span className="font-medium flex items-center gap-1.5 text-[11px]">
                          {o.completed ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <Circle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          )}
                          {o.index}. {o.title}
                        </span>
                        <span className="font-mono-tabular text-[10px] text-cyan-300 whitespace-nowrap">
                          {o.progressText}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-snug">{o.detail}</p>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === 'heap' && (
                <HeapTreeSvg
                  nodes={telemetry.heapNodes}
                  onDispatch={(id) => api?.dispatchThreat(id)}
                />
              )}

              {activeTab === 'vessels' && (
                <div className="flex flex-col gap-2">
                  <input
                    type="text"
                    value={mmsiQuery}
                    onChange={(e) => setMmsiQuery(e.target.value)}
                    placeholder="O(1) MMSI or vessel name lookup…"
                    aria-label="Filter vessel registry by MMSI or name"
                    className="w-full max-w-xs px-2.5 py-1 rounded bg-[#0a1626] border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400 font-mono-tabular">
                          <th className="py-1 pr-3">MMSI</th>
                          <th className="py-1 pr-3">Vessel</th>
                          <th className="py-1 pr-3">AIS</th>
                          <th className="py-1 pr-3">Speed</th>
                          <th className="py-1 pr-3">Risk</th>
                          <th className="py-1">History</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono-tabular">
                        {filteredVessels.map((v) => (
                          <tr key={v.mmsi} className="border-b border-slate-800/50">
                            <td className="py-1.5 pr-3 text-cyan-300">{v.mmsi}</td>
                            <td className="py-1.5 pr-3 text-slate-100 font-sans">{v.name}</td>
                            <td className={`py-1.5 pr-3 ${v.aisActive ? 'text-emerald-400' : 'text-rose-400 font-semibold'}`}>
                              {v.aisActive ? 'ON' : 'OFF'}
                            </td>
                            <td className="py-1.5 pr-3 text-slate-200">{v.speedKts.toFixed(1)} kts</td>
                            <td className={`py-1.5 pr-3 ${v.riskScore >= 70 ? 'text-rose-400' : 'text-slate-300'}`}>
                              {v.riskScore}
                            </td>
                            <td className="py-1.5 text-slate-400 font-sans">{v.history.join(' · ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === 'marine' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] font-medium text-slate-200 mb-1.5">
                      Fish Specimens & Kinematic Health (Click to Engage Target Focus)
                    </div>
                    <div className="space-y-1 max-h-[175px] overflow-y-auto aegis-scroll">
                      {telemetry.trackedFish.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => api?.focusFish(f.id)}
                          className={`w-full text-left px-2 py-1.5 rounded border flex items-center justify-between gap-2 text-[11px] cursor-pointer transition-colors ${
                            telemetry.focusedFishId === f.id
                              ? 'bg-cyan-950/60 border-cyan-400'
                              : 'bg-[#0a1626] border-slate-800 hover:border-slate-600'
                          }`}
                        >
                          <div>
                            <span className="font-mono-tabular text-cyan-300 mr-1.5">{f.id}</span>
                            <span className="text-slate-100">{f.species}</span>
                            <span className="text-slate-400 ml-1.5 text-[10px]">
                              {f.speedMs.toFixed(2)} m/s · Jitter {f.jitterScore.toFixed(0)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-mono-tabular text-[10px]">
                            <span className={f.lesionScore >= 30 ? 'text-rose-400' : 'text-emerald-400'}>
                              DMG {f.lesionScore}%
                            </span>
                            <span className={f.healthStatus === 'HEALTHY SWIMMING' ? 'text-emerald-300' : 'text-amber-300'}>
                              {f.healthStatus === 'HEALTHY SWIMMING' ? 'OK' : f.healthStatus === 'LETHARGIC' ? 'LETH' : 'ERRATIC'}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-200 mb-1.5">
                      Protected Rare Species GPS Log & Mapping Tally
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 mb-2 font-mono-tabular text-[10px]">
                      <div className="p-1.5 rounded bg-[#0a1626] border border-slate-800">
                        <div className="text-slate-400">Plastic</div>
                        <div className="text-amber-300 text-xs">{telemetry.counts.plasticDetected}/{telemetry.counts.plasticTotal}</div>
                      </div>
                      <div className="p-1.5 rounded bg-[#0a1626] border border-slate-800">
                        <div className="text-slate-400">Waste</div>
                        <div className="text-amber-300 text-xs">{telemetry.counts.wasteDetected}/{telemetry.counts.wasteTotal}</div>
                      </div>
                      <div className="p-1.5 rounded bg-[#0a1626] border border-slate-800">
                        <div className="text-slate-400">Plants</div>
                        <div className="text-emerald-300 text-xs">{telemetry.counts.plantsDetected}/{telemetry.counts.plantsTotal}</div>
                      </div>
                    </div>
                    <div className="space-y-1 max-h-[125px] overflow-y-auto aegis-scroll">
                      {telemetry.rareSpecies.map((r) => (
                        <div key={r.id} className="px-2 py-1 rounded bg-[#0a1626] border border-slate-800 text-[10px] flex justify-between gap-2">
                          <span className={r.entangled ? 'text-rose-300 font-medium' : 'text-yellow-200'}>
                            {r.label}
                          </span>
                          <span className="font-mono-tabular text-slate-400 shrink-0">
                            {r.detected || r.everDetected
                              ? `${r.gps.formatted} · ${r.depthM}m${r.detected ? '' : ' (logged)'}`
                              : 'Not in range'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'sonar' && (
                <div className="flex flex-wrap items-center gap-5">
                  {/* Live Multibeam Sonar Polar Sweep */}
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-[10px] text-slate-400 font-mono-tabular">Multibeam Sonar (42m Range)</span>
                    <svg viewBox="-60 -60 120 120" className="w-[152px] h-[152px] rounded-full bg-[#04101a] border border-cyan-500/40">
                      <circle r="54" fill="none" stroke="rgba(34,211,238,0.16)" strokeWidth="0.8" />
                      <circle r="36" fill="none" stroke="rgba(34,211,238,0.16)" strokeWidth="0.8" />
                      <circle r="18" fill="none" stroke="rgba(34,211,238,0.16)" strokeWidth="0.8" />
                      <line x1="-56" y1="0" x2="56" y2="0" stroke="rgba(34,211,238,0.15)" strokeWidth="0.7" />
                      <line x1="0" y1="-56" x2="0" y2="56" stroke="rgba(34,211,238,0.15)" strokeWidth="0.7" />
                      <line
                        x1="0"
                        y1="0"
                        x2={Math.sin(telemetry.sonarAngleRad) * 54}
                        y2={-Math.cos(telemetry.sonarAngleRad) * 54}
                        stroke="#22d3ee"
                        strokeWidth="1.6"
                      />
                      {telemetry.sonarContacts.map((c) => {
                        const r = (c.distM / 42) * 54;
                        const cx = Math.sin(c.angleRad) * r;
                        const cy = -Math.cos(c.angleRad) * r;
                        const col = c.kind === 'ghost_net' || c.kind === 'oil_plume' ? '#f43f5e' : c.kind === 'rare_species' ? '#facc15' : '#34d399';
                        return <circle key={c.id} cx={cx} cy={cy} r="2.6" fill={col} />;
                      })}
                      <circle r="2.8" fill="#ffffff" />
                    </svg>
                  </div>

                  {/* Top-Down Sector Minimap */}
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-[10px] text-slate-400 font-mono-tabular">Sector 160m × 160m Minimap</span>
                    <svg viewBox="-82 -82 164 164" className="w-[152px] h-[152px] rounded bg-[#04101a] border border-slate-700">
                      <rect x="-76" y="-76" width="152" height="152" fill="none" stroke="rgba(245,158,11,0.35)" strokeWidth="1.2" strokeDasharray="4 3" />
                      {/* Protected Reef zone indicator */}
                      <circle cx="30" cy="24" r="18" fill="rgba(16,185,129,0.12)" stroke="rgba(16,185,129,0.45)" strokeWidth="1" />
                      {telemetry.minimapBlips.map((b) => {
                        let fill = '#38bdf8';
                        let r = 3;
                        if (b.kind === 'oil') { fill = '#a855f7'; r = 10; }
                        else if (b.kind === 'net') { fill = '#f43f5e'; r = 5; }
                        else if (b.kind === 'vessel_dark') { fill = '#ef4444'; r = 4.5; }
                        else if (b.kind === 'vessel_ais' || b.kind === 'mothership') { fill = '#e2e8f0'; r = 4; }
                        else if (b.kind === 'rare') { fill = '#facc15'; r = 3.2; }
                        else if (b.kind === 'sample') { fill = '#22d3ee'; r = 3; }
                        else if (b.kind === 'rov') { fill = '#06b6d4'; r = 4.5; }
                        return (
                          <g key={b.id}>
                            <circle cx={b.x} cy={b.z} r={r} fill={fill} opacity={b.kind === 'oil' ? 0.42 : 0.92} />
                            {b.kind === 'rov' && <circle cx={b.x} cy={b.z} r={7} fill="none" stroke="#ffffff" strokeWidth="1" />}
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  <div className="text-[11px] text-slate-300 space-y-1 max-w-xs">
                    <div className="font-medium text-slate-100">Water Samples Logged ({telemetry.samples.length})</div>
                    {telemetry.samples.length === 0 ? (
                      <p className="text-slate-400 text-[10px]">Press Collect Water Sample in the right dock to drop a glowing 3D marker and log local chemistry.</p>
                    ) : (
                      telemetry.samples.slice(0, 4).map((s) => (
                        <div key={s.id} className="font-mono-tabular text-[10px] text-cyan-200">
                          {s.id} ({s.depthM}m): pH {s.reading.ph} · DO {s.reading.dissolvedOxygenMgL} · NTU {s.reading.turbidityNTU}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'ai' && (
                <div className="flex flex-col gap-2">
                  <div className="px-2.5 py-1.5 rounded bg-emerald-950/35 border border-emerald-500/40 text-[10px] text-emerald-200">
                    Optional cloud AI panel — all 6-DOF hydrodynamics, Airy wave physics, PID depth hold, sonar/heap triage, and CSV/JSON exports run <strong>100% locally at zero cost</strong>.
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* Calibrated Triage via Gemini Decision 2 */}
                  <div className="p-2.5 rounded bg-[#0a1626] border border-slate-800 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-100 text-[11px]">Calibrated Threat Triage (gemini-decision-2)</div>
                        <div className="text-[10px] text-slate-400">Zero-token calibrated probabilities on apex threat</div>
                      </div>
                      <button
                        type="button"
                        disabled={triageLoading}
                        onClick={() => runDecisionTriage()}
                        className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 font-medium text-[10px] cursor-pointer whitespace-nowrap"
                      >
                        {triageLoading ? 'Evaluating…' : 'Evaluate Apex'}
                      </button>
                    </div>
                    {triageError && (
                      <div className="p-2 rounded bg-rose-950/60 border border-rose-500/60 text-rose-200 text-[10px]">
                        {triageError}
                      </div>
                    )}
                    {triageResult && (
                      <div className="space-y-1 text-[10px] font-mono-tabular text-slate-200">
                        {triageResult.answers.requires_immediate_dispatch && (
                          <div>
                            Immediate Dispatch P(yes): <strong className="text-rose-300">{(triageResult.answers.requires_immediate_dispatch.noul * 100).toFixed(1)}%</strong> (conf {(triageResult.answers.requires_immediate_dispatch.confidence * 100).toFixed(0)}%)
                          </div>
                        )}
                        {triageResult.answers.recommended_action && (
                          <div>
                            Action: <strong className="text-cyan-300">{triageResult.answers.recommended_action.choice}</strong> (conf {(triageResult.answers.recommended_action.confidence * 100).toFixed(0)}%)
                          </div>
                        )}
                        {triageResult.answers.ecological_severity && (
                          <div>
                            Severity Rubric: <strong className="text-amber-300">{triageResult.answers.ecological_severity.score.toFixed(2)} / 4.0</strong>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Deep Tactical Reasoning via gemini-4-carbon (thinkingLevel HIGH) */}
                  <div className="p-2.5 rounded bg-[#0a1626] border border-slate-800 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-100 text-[11px]">Deep Mission Reasoning (gemini-4-carbon · HIGH thinking)</div>
                        <div className="text-[10px] text-slate-400">Multi-factor hydrodynamic & ecological analysis</div>
                      </div>
                      <button
                        type="button"
                        disabled={carbonLoading}
                        onClick={runCarbonAnalysis}
                        className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-medium text-[10px] cursor-pointer whitespace-nowrap flex items-center gap-1"
                      >
                        <Sparkles className="w-3 h-3" />
                        {carbonLoading ? 'Thinking…' : 'Analyze'}
                      </button>
                    </div>
                    <textarea
                      value={carbonPrompt}
                      onChange={(e) => setCarbonPrompt(e.target.value)}
                      rows={2}
                      aria-label="Mission analysis question for Gemini 4 Carbon"
                      className="w-full px-2 py-1 rounded bg-[#050d18] border border-slate-700 text-[11px] text-slate-100 resize-none focus:outline-none focus:border-cyan-500"
                    />
                    {carbonError && (
                      <div className="p-2 rounded bg-rose-950/60 border border-rose-500/60 text-rose-200 text-[10px]">
                        {carbonError}
                      </div>
                    )}
                    {carbonResult && (
                      <div className="max-h-[96px] overflow-y-auto aegis-scroll text-[10px] text-slate-200 whitespace-pre-wrap leading-relaxed bg-[#050d18] p-2 rounded border border-slate-800">
                        {carbonResult.thoughtSummary && (
                          <div className="text-slate-400 italic mb-1.5 pb-1.5 border-b border-slate-800">
                            Reasoning: {carbonResult.thoughtSummary}
                          </div>
                        )}
                        {carbonResult.analysis}
                      </div>
                    )}
                  </div>
                </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Compact Bottom Tab Strip */}
        <div className="flex items-center justify-between gap-2 px-3 py-1 bg-[#06111e]/94 border-t border-slate-700/70">
          <div className="flex items-center gap-1 overflow-x-auto aegis-scroll">
            {([
              ['checklist', `Objectives (${completedCount}/7)`, CheckCircle2],
              ['heap', `Threat Heap (${telemetry.heapNodes.length})`, Activity],
              ['vessels', `Vessels (${telemetry.vessels.length})`, Ship],
              ['marine', `Marine Life`, Compass],
              ['sonar', `Sonar & Map`, Radar],
              ['ai', `AI Decision Ops`, Sparkles],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => openTab(id)}
                className={`px-2.5 py-1 rounded text-[10px] font-medium whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-colors ${
                  drawerOpen && activeTab === id
                    ? 'bg-cyan-500 text-slate-950'
                    : 'bg-[#0b192b] text-slate-200 hover:bg-[#142b47]'
                }`}
              >
                <Icon className="w-3 h-3" />
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-label={drawerOpen ? 'Collapse mission panel' : 'Expand mission panel'}
            className="shrink-0 px-2 py-1 text-[10px] text-slate-300 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
          >
            {drawerOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{drawerOpen ? 'Collapse' : 'Expand'}</span>
          </button>
        </div>

        {/* Permanent Transparent Research Disclaimer Footer */}
        <footer className="w-full px-3 py-0.5 bg-[#040911] border-t border-slate-800/80 flex items-center justify-between gap-4 text-[10px] text-slate-400">
          <span className="truncate">
            Physics, sensor fields, and AI detections are simulated for research &amp; decision-support; AI output is not legal proof.
          </span>
          <span className="hidden md:flex items-center gap-3 font-mono-tabular shrink-0 text-slate-500">
            <span className="flex items-center gap-1"><Anchor className="w-2.5 h-2.5" />Sector 160×160m · 50m</span>
            <span className="flex items-center gap-1"><Navigation className="w-2.5 h-2.5" />WASD Move · Q/E Depth · Space Lights</span>
          </span>
        </footer>
      </div>
    </div>
  );
};
