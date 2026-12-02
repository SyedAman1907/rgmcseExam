import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Text } from '@react-three/drei';
import * as THREE from 'three';
import {
  RotateCcw,
  Play,
  Pause,
  SkipForward,
  Maximize2,
  Minimize2,
  Eye,
  Compass,
} from 'lucide-react';

import type { VisualSeatAllocation } from './Classroom2DMap';

type ViewMode = 'OVERVIEW' | 'FIND_SEAT';

const SET_COLORS_3D: Record<'SET_A' | 'SET_B' | 'SET_C', string> = {
  SET_A: '#007AFF',
  SET_B: '#16853D',
  SET_C: '#8052CC',
};

interface Classroom3DSceneProps {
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
  searchQuery?: string;
  onSelectSeat?: (alloc: VisualSeatAllocation | null, seatCode: string) => void;
}

function CameraController({
  viewMode,
  playing,
  completed,
  targetPos,
  classroomCenter,
  classroomSize,
  onComplete,
}: {
  viewMode: ViewMode;
  playing: boolean;
  completed: boolean;
  targetPos: [number, number, number];
  classroomCenter: [number, number, number];
  classroomSize: [number, number, number];
  onComplete: () => void;
}) {
  const { camera, size } = useThree();
  const progress = useRef(0);

  useEffect(() => {
    progress.current = 0;
  }, [viewMode, targetPos[0], targetPos[2]]);

  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const maxDim = Math.max(classroomSize[0], classroomSize[2]);
    const dist = aspect < 1 ? maxDim * 1.35 : maxDim * 0.95;

    if (viewMode === 'OVERVIEW') {
      camera.position.set(
        classroomCenter[0] + dist * 0.6,
        dist * 0.65,
        classroomCenter[2] + dist * 0.8
      );
      camera.lookAt(classroomCenter[0], 0.4, classroomCenter[2]);
      camera.updateProjectionMatrix();
    } else if (completed) {
      // Snap cleanly to the assigned chair when Skip is pressed
      camera.position.set(targetPos[0] + 1.4, 2.0, targetPos[2] + 2.2);
      camera.lookAt(targetPos[0], 0.5, targetPos[2]);
      camera.updateProjectionMatrix();
    }
  }, [viewMode, completed, size.width, size.height, camera, classroomCenter, classroomSize, targetPos]);

  useFrame((_state, delta) => {
    if (viewMode !== 'FIND_SEAT' || !playing || completed || progress.current >= 1) return;
    progress.current = Math.min(1, progress.current + delta * 0.35);
    // Cubic ease-out for smooth deceleration approaching the assigned chair
    const t = 1 - Math.pow(1 - progress.current, 3);

    const start = new THREE.Vector3(-3.5, 3.2, -2.5);
    const aislePoint = new THREE.Vector3(-2.2, 2.4, targetPos[2]);
    const end = new THREE.Vector3(targetPos[0] + 1.4, 2.0, targetPos[2] + 2.2);

    const pos = t < 0.5 ? start.lerp(aislePoint, t * 2) : aislePoint.lerp(end, (t - 0.5) * 2);
    camera.position.copy(pos);
    camera.lookAt(targetPos[0], 0.5, targetPos[2]);

    if (progress.current >= 1) {
      onComplete();
    }
  });

  return null;
}

export default function Classroom3DScene({
  rows,
  benchesPerRow,
  chairsPerBench,
  targetRow,
  targetBench,
  targetChair,
  seatCode,
  questionPaperSet = 'SET_A',
  mode = 'STUDENT',
  allocations = [],
  disabledSeatCodes = [],
  conflictSeatCodes = [],
  setFilter = 'ALL',
  showSets = true,
  searchQuery = '',
  onSelectSeat,
}: Classroom3DSceneProps) {
  const [viewMode, setViewMode] = useState<ViewMode>(mode !== 'STUDENT' ? 'OVERVIEW' : 'FIND_SEAT');
  const [playing, setPlaying] = useState(mode === 'STUDENT');
  const [completed, setCompleted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [animKey, setAnimKey] = useState(0);
  const [isVisible, setIsVisible] = useState(true);
  const containerRef = useRef<HTMLDivElement>(null);

  // Pause 3D rendering when offscreen or tab is hidden to preserve mobile battery/GPU
  useEffect(() => {
    const el = containerRef.current;
    const onVisChange = () => {
      setIsVisible(!document.hidden);
    };
    document.addEventListener('visibilitychange', onVisChange);

    let observer: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        ([entry]) => {
          setIsVisible(entry.isIntersecting && !document.hidden);
        },
        { threshold: 0.05 }
      );
      observer.observe(el);
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      observer?.disconnect();
    };
  }, []);

  // Shared geometries & materials to prevent WebGL memory churn
  const sharedGeos = useMemo(() => {
    const benchWidth = chairsPerBench * 0.75 + 0.15;
    return {
      seatPan: new THREE.BoxGeometry(0.42, 0.06, 0.42),
      backrest: new THREE.BoxGeometry(0.42, 0.42, 0.06),
      leg: new THREE.BoxGeometry(0.05, 0.38, 0.05),
      deskTop: new THREE.BoxGeometry(benchWidth, 0.06, 0.5),
      deskLeg: new THREE.BoxGeometry(0.06, 0.68, 0.06),
      paper: new THREE.BoxGeometry(0.24, 0.02, 0.32),
    };
  }, [chairsPerBench]);

  useEffect(() => {
    return () => {
      Object.values(sharedGeos).forEach((g) => g.dispose());
    };
  }, [sharedGeos]);

  useEffect(() => {
    setCompleted(false);
    setPlaying(true);
    setAnimKey((k) => k + 1);
  }, [seatCode]);

  const getChairPos = (r: number, b: number, c: number): [number, number, number] => [
    (b - 1) * (chairsPerBench * 0.8 + 1.2) + (c - 1) * 0.75,
    0.38,
    (r - 1) * 1.8,
  ];

  const getBenchCenter = (r: number, b: number): [number, number, number] => {
    const firstX = (b - 1) * (chairsPerBench * 0.8 + 1.2);
    const lastX = firstX + (chairsPerBench - 1) * 0.75;
    return [(firstX + lastX) / 2, 0.68, (r - 1) * 1.8 - 0.55];
  };

  const targetPos = useMemo(
    () => getChairPos(targetRow, targetBench, targetChair),
    [targetRow, targetBench, targetChair, chairsPerBench]
  );

  const classroomSize = useMemo<[number, number, number]>(() => {
    const width = benchesPerRow * (chairsPerBench * 0.8 + 1.2);
    const depth = rows * 1.8;
    return [width, 3.5, depth];
  }, [rows, benchesPerRow, chairsPerBench]);

  const classroomCenter = useMemo<[number, number, number]>(
    () => [classroomSize[0] / 2 - 1, 0, classroomSize[2] / 2],
    [classroomSize]
  );

  async function toggleFullscreen() {
    if (!fullscreen) {
      try {
        await containerRef.current?.requestFullscreen?.();
      } catch {
        // fallback to fixed-position immersive mode
      }
      setFullscreen(true);
    } else {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
      } catch {
        // ignore
      }
      setFullscreen(false);
    }
  }

  return (
    <div
      ref={containerRef}
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#1C1C1E]'
          : 'rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] overflow-hidden shadow-xs'
      }
    >
      {/* Floating Control Toolbar */}
      <div className="p-2.5 sm:p-3 border-b border-[var(--border-color)] bg-[var(--bg-secondary)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'FIND_SEAT', label: 'Find My Seat', icon: <Compass className="w-3.5 h-3.5" /> },
              { id: 'OVERVIEW', label: 'Room Overview', icon: <Eye className="w-3.5 h-3.5" /> },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setViewMode(m.id);
                if (m.id === 'FIND_SEAT') {
                  setCompleted(false);
                  setAnimKey((k) => k + 1);
                  setPlaying(true);
                }
              }}
              className={`min-h-[44px] sm:min-h-[34px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                viewMode === m.id
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'border border-[var(--border-color)] bg-[var(--bg-primary)] text-[var(--text-primary)]'
              }`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {viewMode === 'FIND_SEAT' && (
            <>
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="min-h-[44px] sm:min-h-[34px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{playing ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setCompleted(true);
                }}
                className="min-h-[44px] sm:min-h-[34px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Skip</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompleted(false);
                  setAnimKey((k) => k + 1);
                  setPlaying(true);
                }}
                className="min-h-[44px] sm:min-h-[34px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Replay</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="min-h-[44px] sm:min-h-[34px] px-2.5 rounded-xl border border-[var(--border-color)] text-xs flex items-center gap-1"
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Responsive 3D Canvas */}
      <div
        className={
          fullscreen
            ? 'flex-1 w-full bg-[#111714] touch-none'
            : 'h-[58dvh] min-h-[340px] sm:h-[460px] w-full bg-[#111714] touch-none'
        }
      >
        <Canvas
          key={animKey}
          frameloop={isVisible ? 'always' : 'demand'}
          dpr={[1, 1.5]}
          camera={{ position: [-3.5, 3.2, -2.5], fov: 50, near: 0.1, far: 100 }}
        >
          <ambientLight intensity={0.8} />
          <directionalLight position={[6, 12, 6]} intensity={0.95} />

          <OrbitControls
            enabled={!(viewMode === 'FIND_SEAT' && playing)}
            autoRotate={false}
            enableDamping
            dampingFactor={0.08}
            maxPolarAngle={Math.PI / 2 - 0.05}
            minDistance={2}
            maxDistance={28}
            target={completed && viewMode === 'FIND_SEAT' ? targetPos : classroomCenter}
          />

          <CameraController
            viewMode={viewMode}
            playing={playing}
            completed={completed}
            targetPos={targetPos}
            classroomCenter={classroomCenter}
            classroomSize={classroomSize}
            onComplete={() => {
              setPlaying(false);
              setCompleted(true);
            }}
          />

          {/* Floor (Neutral gray so #1D1D1F student chairs stand out clearly) */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[classroomCenter[0], 0, classroomCenter[2]]}>
            <planeGeometry args={[classroomSize[0] + 10, classroomSize[2] + 10]} />
            <meshStandardMaterial color="#475569" />
          </mesh>

          {/* Entrance Marker */}
          <mesh position={[-3.2, 0.02, -2.0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.4, 1.0]} />
            <meshStandardMaterial color="#007AFF" opacity={0.35} transparent />
          </mesh>

          {/* Blackboard / Podium & Faculty Desk */}
          <mesh position={[classroomCenter[0], 1.5, -2.2]}>
            <boxGeometry args={[Math.max(4, classroomSize[0] * 0.6), 1.6, 0.15]} />
            <meshStandardMaterial color="#064e3b" />
          </mesh>
          <mesh position={[classroomCenter[0] - 2.0, 0.38, -1.4]}>
            <boxGeometry args={[1.3, 0.72, 0.65]} />
            <meshStandardMaterial color="#475569" />
          </mesh>

          {/* Benches & Detailed Chairs */}
          {Array.from({ length: rows }, (_, rIdx) =>
            Array.from({ length: benchesPerRow }, (_, bIdx) => {
              const r = rIdx + 1;
              const b = bIdx + 1;
              const deskCenter = getBenchCenter(r, b);
              const benchHalfW = (chairsPerBench * 0.75 + 0.15) / 2 - 0.1;

              return (
                <group key={`bench-${r}-${b}`}>
                  {/* White/Grey Examination Desk */}
                  <mesh position={deskCenter} geometry={sharedGeos.deskTop}>
                    <meshStandardMaterial color="#E2E8F0" />
                  </mesh>
                  <mesh position={[deskCenter[0] - benchHalfW, 0.34, deskCenter[2]]} geometry={sharedGeos.deskLeg}>
                    <meshStandardMaterial color="#64748B" />
                  </mesh>
                  <mesh position={[deskCenter[0] + benchHalfW, 0.34, deskCenter[2]]} geometry={sharedGeos.deskLeg}>
                    <meshStandardMaterial color="#64748B" />
                  </mesh>

                  {Array.from({ length: chairsPerBench }, (_, cIdx) => {
                    const c = cIdx + 1;
                    const code = `R${r}-B${b}-C${c}`;
                    const pos = getChairPos(r, b, c);

                    if (mode !== 'STUDENT') {
                      const alloc = allocations.find(
                        (a) => a.row === r && a.bench === b && a.chair === c
                      );
                      const isDisabled = disabledSeatCodes.includes(code);
                      const isConflict = conflictSeatCodes.includes(code);
                      const q = searchQuery.trim().toLowerCase();
                      const isSearchMatch = Boolean(
                        q &&
                          alloc &&
                          (alloc.registrationNumber.toLowerCase().includes(q) ||
                            alloc.studentName.toLowerCase().includes(q))
                      );
                      const dimmed =
                        Boolean(alloc) && setFilter !== 'ALL' && alloc!.questionPaperSet !== setFilter;

                      const chairColor = isConflict
                        ? '#DC2626'
                        : isDisabled
                          ? '#1E293B'
                          : alloc
                            ? SET_COLORS_3D[alloc.questionPaperSet]
                            : '#475569';
                      const emissive = isConflict
                        ? '#DC2626'
                        : isSearchMatch
                          ? '#FFFFFF'
                          : alloc && !dimmed
                            ? SET_COLORS_3D[alloc.questionPaperSet]
                            : '#000000';
                      const emissiveIntensity = isConflict || isSearchMatch ? 0.6 : alloc && !dimmed ? 0.25 : 0;

                      return (
                        <group
                          key={`${r}-${b}-${c}`}
                          position={[pos[0], 0, pos[2]]}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSeat?.(alloc ?? null, code);
                          }}
                        >
                          <mesh position={[0, 0.38, 0]} geometry={sharedGeos.seatPan}>
                            <meshStandardMaterial
                              color={chairColor}
                              emissive={emissive}
                              emissiveIntensity={emissiveIntensity}
                              transparent={dimmed}
                              opacity={dimmed ? 0.25 : 1}
                            />
                          </mesh>
                          <mesh position={[0, 0.6, 0.19]} geometry={sharedGeos.backrest}>
                            <meshStandardMaterial
                              color={chairColor}
                              emissive={emissive}
                              emissiveIntensity={emissiveIntensity}
                              transparent={dimmed}
                              opacity={dimmed ? 0.25 : 1}
                            />
                          </mesh>
                          <mesh position={[-0.17, 0.19, -0.17]} geometry={sharedGeos.leg}>
                            <meshStandardMaterial color="#475569" />
                          </mesh>
                          <mesh position={[0.17, 0.19, -0.17]} geometry={sharedGeos.leg}>
                            <meshStandardMaterial color="#475569" />
                          </mesh>
                          <mesh position={[-0.17, 0.19, 0.17]} geometry={sharedGeos.leg}>
                            <meshStandardMaterial color="#475569" />
                          </mesh>
                          <mesh position={[0.17, 0.19, 0.17]} geometry={sharedGeos.leg}>
                            <meshStandardMaterial color="#475569" />
                          </mesh>
                          {isDisabled && (
                            <Text
                              position={[0, 0.9, 0]}
                              fontSize={0.28}
                              color="#EF4444"
                              anchorX="center"
                              anchorY="middle"
                            >
                              X
                            </Text>
                          )}
                          {alloc && showSets && !dimmed && !isDisabled && (
                            <Text
                              position={[0, 0.96, 0]}
                              fontSize={0.22}
                              color="#FFFFFF"
                              anchorX="center"
                              anchorY="middle"
                            >
                              {alloc.questionPaperSet.replace('SET_', '')}
                            </Text>
                          )}
                        </group>
                      );
                    }

                    const isDisabled = disabledSeatCodes.includes(code);
                    const isTarget = !isDisabled && r === targetRow && b === targetBench && c === targetChair;
                    const chairColor = isDisabled ? '#374151' : isTarget ? '#007AFF' : '#1D1D1F';
                    const emissive = isTarget ? '#007AFF' : '#000000';
                    const emissiveIntensity = isTarget ? 0.55 : 0;

                    return (
                      <group key={`${r}-${b}-${c}`} position={[pos[0], 0, pos[2]]}>
                        {/* Seat pan */}
                        <mesh position={[0, 0.38, 0]} geometry={sharedGeos.seatPan}>
                          <meshStandardMaterial color={chairColor} emissive={emissive} emissiveIntensity={emissiveIntensity} />
                        </mesh>
                        {/* Backrest */}
                        <mesh position={[0, 0.6, 0.19]} geometry={sharedGeos.backrest}>
                          <meshStandardMaterial color={chairColor} emissive={emissive} emissiveIntensity={emissiveIntensity} />
                        </mesh>
                        {/* Chair legs */}
                        <mesh position={[-0.17, 0.19, -0.17]} geometry={sharedGeos.leg}>
                          <meshStandardMaterial color="#64748B" />
                        </mesh>
                        <mesh position={[0.17, 0.19, -0.17]} geometry={sharedGeos.leg}>
                          <meshStandardMaterial color="#64748B" />
                        </mesh>
                        <mesh position={[-0.17, 0.19, 0.17]} geometry={sharedGeos.leg}>
                          <meshStandardMaterial color="#64748B" />
                        </mesh>
                        <mesh position={[0.17, 0.19, 0.17]} geometry={sharedGeos.leg}>
                          <meshStandardMaterial color="#64748B" />
                        </mesh>
                        {/* Red X mark on blocked chairs */}
                        {isDisabled && (
                          <Text
                            position={[0, 0.9, 0]}
                            fontSize={0.28}
                            color="#EF4444"
                            anchorX="center"
                            anchorY="middle"
                          >
                            X
                          </Text>
                        )}
                        {/* Question paper sheet on desk for assigned seat */}
                        {isTarget && (
                          <mesh position={[0, 0.72, -0.55]} geometry={sharedGeos.paper}>
                            <meshStandardMaterial color="#FFFFFF" emissive="#60A5FA" emissiveIntensity={0.35} />
                          </mesh>
                        )}
                      </group>
                    );
                  })}
                </group>
              );
            })
          )}

          {mode === 'STUDENT' && (
            <Text
              position={[targetPos[0], 1.25, targetPos[2]]}
              fontSize={0.3}
              color="#FFFFFF"
              anchorX="center"
              anchorY="middle"
            >
              {`${seatCode} • ${questionPaperSet.replace('SET_', 'Set ')}`}
            </Text>
          )}
        </Canvas>
      </div>
      {completed && viewMode === 'FIND_SEAT' && (
        <div className="px-4 py-2.5 bg-[var(--selected-bg)] border-t border-[var(--border-color)] text-xs font-medium text-[var(--accent-primary)] text-center">
          You&apos;ve reached your seat ({seatCode})! You&apos;re all set. Give it your best!
        </div>
      )}
    </div>
  );
}
