interface Classroom2DMapProps {
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  targetRow: number;
  targetBench: number;
  targetChair: number;
  seatCode: string;
}

export function Classroom2DMap({
  rows,
  benchesPerRow,
  chairsPerBench,
  targetRow,
  targetBench,
  targetChair,
  seatCode,
}: Classroom2DMapProps) {
  return (
    <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 overflow-x-auto">
      <div className="mb-4 flex items-center justify-between">
        <div className="px-3 py-1 rounded bg-zinc-800 text-white text-xs font-semibold">
          BLACKBOARD
        </div>
        <div className="px-3 py-1 rounded border border-[var(--border-color)] text-xs font-medium">
          ENTRANCE →
        </div>
      </div>

      <div className="space-y-3 min-w-[420px]">
        {Array.from({ length: rows }, (_, rIdx) => {
          const r = rIdx + 1;
          return (
            <div key={r} className="flex items-center gap-3">
              <span className="w-8 text-xs font-mono text-[var(--text-secondary)]">R{r}</span>
              <div className="flex-1 flex gap-4">
                {Array.from({ length: benchesPerRow }, (_, bIdx) => {
                  const b = bIdx + 1;
                  const isTargetBench = r === targetRow && b === targetBench;
                  return (
                    <div
                      key={b}
                      className={`flex gap-1 p-1.5 rounded-lg border ${
                        isTargetBench
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                          : 'border-[var(--border-color)] bg-[var(--bg-primary)]'
                      }`}
                    >
                      {Array.from({ length: chairsPerBench }, (_, cIdx) => {
                        const c = cIdx + 1;
                        const isTargetSeat = isTargetBench && c === targetChair;
                        return (
                          <div
                            key={c}
                            title={`R${r}-B${b}-C${c}`}
                            className={`w-6 h-6 rounded text-[10px] font-bold flex items-center justify-center ${
                              isTargetSeat
                                ? 'bg-[var(--accent-primary)] text-white ring-2 ring-offset-1 ring-[var(--accent-primary)]'
                                : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                            }`}
                          >
                            {c}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 text-xs text-[var(--text-secondary)]">
        Assigned Seat: <span className="font-bold text-[var(--accent-primary)]">{seatCode}</span>
      </div>
    </div>
  );
}
