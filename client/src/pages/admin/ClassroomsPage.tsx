import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Edit2, Trash2, Eye, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { Modal } from '../../components/ui/Modal';
import { Classroom2DMap } from '../../components/Classroom2DMap';
import { getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface ClassroomSeat {
  id: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  isDisabled: boolean;
}

interface ClassroomItem {
  id: string;
  roomNumber: string;
  name: string;
  block: string;
  floor: string;
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  totalCapacity: number;
  usableCapacity: number;
  defaultSection: string | null;
  seats: ClassroomSeat[];
}

export default function ClassroomsPage() {
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [previewRoom, setPreviewRoom] = useState<ClassroomItem | null>(null);
  const [editing, setEditing] = useState<ClassroomItem | null>(null);

  const [roomNumber, setRoomNumber] = useState('');
  const [block, setBlock] = useState('ET BLOCK');
  const [floor, setFloor] = useState('3rd Floor');
  const [rows, setRows] = useState(5);
  const [benchesPerRow, setBenchesPerRow] = useState(3);
  const [chairsPerBench, setChairsPerBench] = useState(5);
  const [defaultSection, setDefaultSection] = useState('');
  const [disabledCodes, setDisabledCodes] = useState<string[]>(['R1-B1-C1', 'R1-B1-C2', 'R1-B1-C3']);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: classrooms = [], isLoading } = useQuery<ClassroomItem[]>({
    queryKey: ['classrooms'],
    queryFn: async () => (await api.get('/classrooms')).data.data ?? [],
  });

  function openAdd() {
    setEditing(null);
    setRoomNumber('');
    setBlock('ET BLOCK');
    setFloor('3rd Floor');
    setRows(5);
    setBenchesPerRow(3);
    setChairsPerBench(5);
    setDefaultSection('');
    setDisabledCodes(['R1-B1-C1', 'R1-B1-C2', 'R1-B1-C3']);
    setError('');
    setModalOpen(true);
  }

  function openEdit(room: ClassroomItem) {
    setEditing(room);
    setRoomNumber(room.roomNumber);
    setBlock(room.block);
    setFloor(room.floor);
    setRows(room.rows);
    setBenchesPerRow(room.benchesPerRow);
    setChairsPerBench(room.chairsPerBench);
    setDefaultSection(room.defaultSection ?? '');
    setDisabledCodes((room.seats ?? []).filter((s) => s.isDisabled).map((s) => s.seatCode));
    setError('');
    setModalOpen(true);
  }

  function toggleDisabledSeat(seatCode: string) {
    setDisabledCodes((prev) =>
      prev.includes(seatCode) ? prev.filter((c) => c !== seatCode) : [...prev, seatCode]
    );
  }

  async function handleSave() {
    setError('');
    setSaving(true);
    try {
      const payload = {
        roomNumber: roomNumber.trim().toUpperCase(),
        block: block.trim(),
        floor: floor.trim(),
        rows,
        benchesPerRow,
        chairsPerBench,
        defaultSection: defaultSection.trim() || null,
        disabledSeatCodes: disabledCodes,
      };
      if (editing) {
        await api.patch(`/classrooms/${editing.id}`, payload);
      } else {
        await api.post('/classrooms', payload);
      }
      await qc.invalidateQueries({ queryKey: ['classrooms'] });
      setModalOpen(false);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate(room: ClassroomItem) {
    try {
      await api.delete(`/classrooms/${room.id}`);
      await qc.invalidateQueries({ queryKey: ['classrooms'] });
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  const totalSeatsPreview = rows * benchesPerRow * chairsPerBench;
  const usableSeatsPreview = Math.max(0, totalSeatsPreview - disabledCodes.length);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Classrooms &amp; Seat Layouts</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            ET BLOCK Classrooms (3010–3060) • 75 Physical Seats • 72 Usable Seats Standard
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Add Classroom
        </button>
      </div>

      {isLoading ? (
        <DashboardSkeleton />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {classrooms.map((c) => (
            <div
              key={c.id}
              className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-5 space-y-3"
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-lg font-bold">Room {c.roomNumber}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {c.block} • {c.floor}
                  </div>
                </div>
                {c.defaultSection && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
                    Default: {c.defaultSection}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center rounded-xl bg-[var(--bg-primary)]/60 p-3 text-xs">
                <div>
                  <div className="text-[var(--text-secondary)]">Layout</div>
                  <div className="font-semibold">
                    {c.rows}×{c.benchesPerRow}×{c.chairsPerBench}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--text-secondary)]">Physical</div>
                  <div className="font-semibold">{c.totalCapacity}</div>
                </div>
                <div>
                  <div className="text-[var(--text-secondary)]">Usable</div>
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">
                    {c.usableCapacity}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPreviewRoom(c)}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                >
                  <Eye className="w-3.5 h-3.5" /> Layout
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(c)}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-medium flex items-center gap-1 hover:border-[var(--accent-primary)]"
                >
                  <Edit2 className="w-3.5 h-3.5" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeactivate(c)}
                  className="p-1.5 rounded-xl border border-[var(--border-color)] text-red-500 hover:border-red-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-2xl"
        title={editing ? `Edit Classroom ${editing.roomNumber}` : 'Add Classroom'}
        subtitle={`Configured Capacity: ${usableSeatsPreview} usable / ${totalSeatsPreview} physical seats`}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-9 px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editing ? 'Update Classroom' : 'Save Classroom'}
            </button>
          </>
        }
      >
        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
            {error}
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Room Number</label>
            <input
              type="text"
              disabled={Boolean(editing)}
              value={roomNumber}
              onChange={(e) => setRoomNumber(e.target.value.toUpperCase())}
              placeholder="3070"
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Block</label>
            <input
              type="text"
              value={block}
              onChange={(e) => setBlock(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Floor</label>
            <input
              type="text"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Rows</label>
            <input
              type="number"
              min={1}
              max={10}
              value={rows}
              onChange={(e) => setRows(Math.max(1, Number(e.target.value) || 1))}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Benches / Row</label>
            <input
              type="number"
              min={1}
              max={6}
              value={benchesPerRow}
              onChange={(e) => setBenchesPerRow(Math.max(1, Number(e.target.value) || 1))}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Chairs / Bench</label>
            <input
              type="number"
              min={1}
              max={6}
              value={chairsPerBench}
              onChange={(e) => setChairsPerBench(Math.max(1, Number(e.target.value) || 1))}
              className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">
            Click Seats to Toggle Disabled Status (Red = Disabled Buffer / Walkway Seat)
          </label>
          <div className="space-y-1.5 max-h-56 overflow-y-auto p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/40">
            {Array.from({ length: rows }, (_, rIdx) => {
              const r = rIdx + 1;
              return (
                <div key={r} className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="w-10 font-mono text-[var(--text-secondary)]">Row {r}</span>
                  {Array.from({ length: benchesPerRow }, (_, bIdx) => {
                    const b = bIdx + 1;
                    return (
                      <div key={b} className="flex gap-1 px-1.5 py-1 rounded-lg border border-[var(--border-color)]">
                        {Array.from({ length: chairsPerBench }, (_, cIdx) => {
                          const c = cIdx + 1;
                          const code = `R${r}-B${b}-C${c}`;
                          const isDis = disabledCodes.includes(code);
                          return (
                            <button
                              key={code}
                              type="button"
                              onClick={() => toggleDisabledSeat(code)}
                              title={code}
                              className={`w-6 h-6 rounded text-[10px] font-mono transition ${
                                isDis
                                  ? 'bg-red-500/20 text-red-500 border border-red-500/40 line-through'
                                  : 'bg-[var(--bg-secondary)] border border-[var(--border-color)]'
                              }`}
                            >
                              {c}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(previewRoom)}
        onClose={() => setPreviewRoom(null)}
        maxWidth="max-w-3xl"
        title={previewRoom ? `Room ${previewRoom.roomNumber} — Physical Seating Plan` : ''}
        subtitle={previewRoom ? `${previewRoom.block} • ${previewRoom.usableCapacity} Usable / ${previewRoom.totalCapacity} Physical Seats` : undefined}
      >
        {previewRoom && (
          <Classroom2DMap
            rows={previewRoom.rows}
            benchesPerRow={previewRoom.benchesPerRow}
            chairsPerBench={previewRoom.chairsPerBench}
            targetRow={1}
            targetBench={1}
            targetChair={4}
            seatCode="PREVIEW"
          />
        )}
      </Modal>
    </div>
  );
}
