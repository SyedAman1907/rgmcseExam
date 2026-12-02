import { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize2, Minimize2, RotateCcw, Crosshair } from 'lucide-react';

export interface VisualSeatAllocation {
  id: string;
  registrationNumber: string;
  studentName: string;
  sectionName: string;
  roomNumber: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: 'SET_A' | 'SET_B' | 'SET_C';
}

const SET_COLORS: Record<'SET_A' | 'SET_B' | 'SET_C', string> = {
  SET_A: '#007AFF',
  SET_B: '#16853D',
  SET_C: '#8052CC',
};

interface Classroom2DMapProps {
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  targetRow: number;
  targetBench: number;
  targetChair: number;
  seatCode: string;
  questionPaperSet?: string;
  mode?: 'STUDENT' | 'STAFF' | 'FACULTY' | 'ADMIN';
  allocations?: VisualSeatAllocation[];
  disabledSeatCodes?: string[];
  conflictSeatCodes?: string[];
  setFilter?: 'ALL' | 'SET_A' | 'SET_B' | 'SET_C';
  showSets?: boolean;
  showChairNumbers?: boolean;
  searchQuery?: string;
  selectedSeatCode?: string;
  onSelectSeat?: (alloc: VisualSeatAllocation | null, seatCode: string) => void;
}

export function Classroom2DMap({
  rows,
  benchesPerRow,
  chairsPerBench,
  targetRow,
  targetBench,
  targetChair,
  seatCode,
  questionPaperSet,
  mode = 'STUDENT',
  allocations = [],
  disabledSeatCodes = [],
  conflictSeatCodes = [],
  setFilter = 'ALL',
  showSets = true,
  showChairNumbers = false,
  searchQuery = '',
  selectedSeatCode,
  onSelectSeat,
}: Classroom2DMapProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);

  const chairSize = 24;
  const chairGap = 6;
  const benchPadX = 10;
  const benchW = chairsPerBench * chairSize + (chairsPerBench - 1) * chairGap + benchPadX * 2;
  const benchH = 42;
  const aisleGap = 28;
  const rowGap = 24;
  const marginX = 48;
  const headerH = 82;

  const svgW = Math.max(360, marginX * 2 + benchesPerRow * benchW + (benchesPerRow - 1) * aisleGap);
  const svgH = headerH + rows * (benchH + rowGap) + 32;

  const targetBenchX = marginX + (targetBench - 1) * (benchW + aisleGap);
  const targetChairX = targetBenchX + benchPadX + (targetChair - 1) * (chairSize + chairGap) + chairSize / 2;
  const targetChairY = headerH + (targetRow - 1) * (benchH + rowGap) + benchH / 2 + 2;

  function focusSeat() {
    setZoom(1.55);
    const cx = svgW / 2 - targetChairX;
    const cy = svgH / 2 - targetChairY;
    setPan({ x: cx * 0.55, y: cy * 0.55 });
  }

  useEffect(() => {
    if (mode === 'STUDENT' && targetRow > 0 && targetBench > 0 && targetChair > 0) {
      focusSeat();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, targetRow, targetBench, targetChair, rows, benchesPerRow, chairsPerBench]);

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[var(--bg-secondary)]'
          : 'rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] overflow-hidden shadow-xs'
      }
    >
      {/* Controls Toolbar */}
      <div className="p-2.5 sm:p-3 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold flex items-center gap-2">
          <span>2D Classroom Layout</span>
          <span className="px-2 py-0.5 rounded-lg bg-[var(--selected-bg)] text-[var(--accent-primary)] font-mono">
            {seatCode}
            {questionPaperSet ? ` • ${questionPaperSet.replace('SET_', 'Set ')}` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.25).toFixed(2))))}
            className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.25).toFixed(2))))}
            className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={focusSeat}
            className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1"
          >
            <Crosshair className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span className="hidden sm:inline">Focus Seat</span>
          </button>
          <button
            type="button"
            onClick={resetView}
            className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Fit</span>
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <div
        className={`w-full overflow-hidden bg-[var(--bg-primary)]/60 touch-none select-none cursor-grab active:cursor-grabbing ${
          fullscreen ? 'flex-1' : 'h-[320px] sm:h-[400px]'
        }`}
        onPointerDown={(e) => {
          draggingRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: pan.x,
            origY: pan.y,
          };
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          const dx = e.clientX - draggingRef.current.startX;
          const dy = e.clientY - draggingRef.current.startY;
          setPan({ x: draggingRef.current.origX + dx, y: draggingRef.current.origY + dy });
        }}
        onPointerUp={() => {
          draggingRef.current = null;
        }}
        onPointerLeave={() => {
          draggingRef.current = null;
        }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            draggingRef.current = null;
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinchRef.current = { dist: Math.hypot(dx, dy), startZoom: zoom };
          }
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinchRef.current) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const newDist = Math.hypot(dx, dy);
            const scale = newDist / Math.max(1, pinchRef.current.dist);
            setZoom(Math.min(2.8, Math.max(0.65, Number((pinchRef.current.startZoom * scale).toFixed(2)))));
          }
        }}
        onTouchEnd={() => {
          pinchRef.current = null;
        }}
      >
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-full"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: draggingRef.current ? 'none' : 'transform 150ms ease-out',
          }}
        >
          {/* Entrance & Blackboard & Faculty Desk */}
          <rect x={16} y={12} width={76} height={24} rx={6} fill="#007AFF" fillOpacity={0.14} stroke="#007AFF" strokeWidth={1} />
          <text x={54} y={28} textAnchor="middle" fontSize={10} fontWeight={700} fill="#007AFF">
            ENTRANCE
          </text>

          <rect x={svgW / 2 - 90} y={10} width={180} height={22} rx={6} fill="#064e3b" />
          <text x={svgW / 2} y={25} textAnchor="middle" fontSize={10} fontWeight={700} fill="#FFFFFF">
            BLACKBOARD
          </text>

          <rect x={svgW - 110} y={40} width={74} height={22} rx={5} fill="#64748b" fillOpacity={0.25} stroke="#64748b" />
          <text x={svgW - 73} y={55} textAnchor="middle" fontSize={9} fontWeight={600} fill="currentColor">
            FACULTY DESK
          </text>

          {/* Rows & Benches */}
          {Array.from({ length: rows }, (_, rIdx) => {
            const r = rIdx + 1;
            const y = headerH + rIdx * (benchH + rowGap);
            return (
              <g key={`row-${r}`}>
                <text
                  x={22}
                  y={y + benchH / 2 + 4}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={700}
                  fill="currentColor"
                  opacity={0.7}
                >
                  R{r}
                </text>

                {Array.from({ length: benchesPerRow }, (_, bIdx) => {
                  const b = bIdx + 1;
                  const bx = marginX + bIdx * (benchW + aisleGap);
                  const isTargetBench = mode === 'STUDENT' && r === targetRow && b === targetBench;

                  return (
                    <g key={`bench-${r}-${b}`}>
                      <rect
                        x={bx}
                        y={y}
                        width={benchW}
                        height={benchH}
                        rx={8}
                        fill="rgba(148,163,184,0.14)"
                        stroke="rgba(148,163,184,0.45)"
                        strokeWidth={1}
                      />
                      <text
                        x={bx + benchW / 2}
                        y={y - 5}
                        textAnchor="middle"
                        fontSize={9}
                        fill="currentColor"
                        opacity={0.55}
                      >
                        B{b}
                      </text>

                      {Array.from({ length: chairsPerBench }, (_, cIdx) => {
                        const c = cIdx + 1;
                        const cx = bx + benchPadX + cIdx * (chairSize + chairGap) + chairSize / 2;
                        const cy = y + benchH / 2 + 1;
                        const code = `R${r}-B${b}-C${c}`;

                        if (mode !== 'STUDENT') {
                          const alloc = allocations.find(
                            (a) => a.row === r && a.bench === b && a.chair === c
                          );
                          const isDisabled = disabledSeatCodes.includes(code);
                          const isConflict = conflictSeatCodes.includes(code);
                          const isSelected = selectedSeatCode === code;
                          const q = searchQuery.trim().toLowerCase();
                          const isSearchMatch = Boolean(
                            q &&
                              alloc &&
                              (alloc.registrationNumber.toLowerCase().includes(q) ||
                                alloc.studentName.toLowerCase().includes(q))
                          );
                          const dimmedByFilter =
                            Boolean(alloc) && setFilter !== 'ALL' && alloc!.questionPaperSet !== setFilter;

                          let fill = 'rgba(148,163,184,0.28)';
                          let stroke = 'rgba(100,116,139,0.45)';
                          let textFill = 'currentColor';
                          let label = showChairNumbers ? String(c) : '';

                          if (isDisabled) {
                            fill = '#334155';
                            stroke = '#EF4444';
                            textFill = '#EF4444';
                            label = '✕';
                          } else if (alloc) {
                            fill = SET_COLORS[alloc.questionPaperSet];
                            stroke = isConflict ? '#DC2626' : isSelected || isSearchMatch ? '#FFFFFF' : 'rgba(255,255,255,0.4)';
                            textFill = '#FFFFFF';
                            const setLetter = alloc.questionPaperSet.replace('SET_', '');
                            label = showSets ? (showChairNumbers ? `${setLetter}${c}` : setLetter) : String(c);
                          }

                          return (
                            <g
                              key={`chair-${r}-${b}-${c}`}
                              onClick={() => onSelectSeat?.(alloc ?? null, code)}
                              style={{ cursor: 'pointer', opacity: dimmedByFilter ? 0.25 : 1 }}
                            >
                              {(isSelected || isSearchMatch || isConflict) && (
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={chairSize / 2 + 3.5}
                                  fill="none"
                                  stroke={isConflict ? '#DC2626' : '#FFFFFF'}
                                  strokeWidth={2}
                                />
                              )}
                              <rect
                                x={cx - chairSize / 2}
                                y={cy - chairSize / 2}
                                width={chairSize}
                                height={chairSize}
                                rx={6}
                                fill={fill}
                                stroke={stroke}
                                strokeWidth={isConflict ? 2.2 : 1.2}
                              />
                              <text
                                x={cx}
                                y={cy + 3.5}
                                textAnchor="middle"
                                fontSize={label.length > 1 ? 8.5 : 10}
                                fontWeight={700}
                                fill={textFill}
                              >
                                {label}
                              </text>
                            </g>
                          );
                        }

                        const isDisabled = disabledSeatCodes.includes(code);
                        const isTargetSeat = !isDisabled && isTargetBench && c === targetChair;
                        const targetLabel = isDisabled
                          ? '✕'
                          : isTargetSeat && questionPaperSet
                            ? questionPaperSet.replace('SET_', '')
                            : String(c);

                        return (
                          <g key={`chair-${r}-${b}-${c}`} style={{ opacity: isTargetSeat || isDisabled ? 1 : 0.72 }}>
                            {isTargetSeat && (
                              <circle
                                cx={cx}
                                cy={cy}
                                r={chairSize / 2 + 4}
                                fill="none"
                                stroke="#007AFF"
                                strokeWidth={2}
                                strokeOpacity={0.65}
                              />
                            )}
                            <rect
                              x={cx - chairSize / 2}
                              y={cy - chairSize / 2}
                              width={chairSize}
                              height={chairSize}
                              rx={6}
                              fill={isDisabled ? '#334155' : isTargetSeat ? '#007AFF' : '#1D1D1F'}
                              stroke={isDisabled ? '#EF4444' : isTargetSeat ? '#FFFFFF' : '#52525B'}
                              strokeWidth={isDisabled || isTargetSeat ? 1.5 : 1}
                            />
                            <text
                              x={cx}
                              y={cy + 3.5}
                              textAnchor="middle"
                              fontSize={10}
                              fontWeight={700}
                              fill={isDisabled ? '#EF4444' : '#FFFFFF'}
                            >
                              {targetLabel}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
