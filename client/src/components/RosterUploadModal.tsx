import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Upload,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  CheckCircle2,
  SlidersHorizontal,
  Loader2,
} from 'lucide-react';
import { api } from '../services/api';
import { Modal } from './ui/Modal';
import { TextShimmer } from './TextShimmer';
import { downloadAuthenticatedFile, getApiErrorMessage } from '../utils/download';

interface SubjectOption {
  id: string;
  name: string;
  abbreviation: string;
}

interface SectionOption {
  id: string;
  name: string;
  group: 'GROUP_A' | 'GROUP_B';
}

interface ParsedStudentRow {
  rowNumber: number;
  registrationNumber: string;
  fullName: string;
  status: 'NEW' | 'EXISTING' | 'CONFLICT';
  existingName?: string;
}

interface InvalidRow {
  rowNumber: number;
  raw: { regNo: string; fullName: string };
  reason: string;
}

interface ImportPreviewResponse {
  needsManualMapping: boolean;
  message?: string;
  sheets: Array<{ index: number; name: string; rowCount: number }>;
  selectedSheetIndex: number;
  detectedHeaderRow: number;
  detectedRegCol: number | null;
  detectedNameCol: number | null;
  columns: Array<{ colNumber: number; label: string; sampleValues: string[] }>;
  rawRowsPreview: Array<{ rowNumber: number; cells: Record<number, string> }>;
  counts: {
    totalExtracted: number;
    valid: number;
    existing: number;
    newStudents: number;
    duplicates: number;
    invalid: number;
    conflicts: number;
  };
  validRows: ParsedStudentRow[];
  invalidRows: InvalidRow[];
  duplicatesInFile: Array<{ rowNumber: number; registrationNumber: string }>;
  conflictingNames: Array<{
    rowNumber: number;
    registrationNumber: string;
    incomingName: string;
    existingName: string;
  }>;
}

interface RosterUploadModalProps {
  open: boolean;
  onClose: () => void;
  subjects: SubjectOption[];
  sections: SectionOption[];
  initialSubjectId?: string;
  initialSectionId?: string;
}

export function RosterUploadModal({
  open,
  onClose,
  subjects,
  sections,
  initialSubjectId,
  initialSectionId,
}: RosterUploadModalProps) {
  const qc = useQueryClient();
  const [subjectId, setSubjectId] = useState(initialSubjectId || '');
  const [sectionId, setSectionId] = useState(initialSectionId || '');
  const [group, setGroup] = useState<'GROUP_A' | 'GROUP_B'>('GROUP_A');

  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');

  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [showMapping, setShowMapping] = useState(false);
  const [searchPreview, setSearchPreview] = useState('');
  const [previewPage, setPreviewPage] = useState(1);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerRowNumber, setHeaderRowNumber] = useState(1);
  const [regCol, setRegCol] = useState<string>('');
  const [nameCol, setNameCol] = useState<string>('');
  const [editableInvalid, setEditableInvalid] = useState<Record<number, { regNo: string; fullName: string }>>({});

  useEffect(() => {
    if (!open) return;
    setSubjectId(initialSubjectId || subjects[0]?.id || '');
    setSectionId(initialSectionId || sections[0]?.id || '');
    setPreview(null);
    setFile(null);
    setError('');
    setShowMapping(false);
  }, [open, initialSubjectId, initialSectionId, subjects, sections]);

  useEffect(() => {
    const sec = sections.find((s) => s.id === sectionId);
    if (sec) setGroup(sec.group);
  }, [sectionId, sections]);

  async function runPreview(
    targetFile: File,
    overrides?: { sheetIndex?: number; headerRowNumber?: number; regCol?: number; nameCol?: number }
  ) {
    setError('');
    setParsing(true);
    try {
      const form = new FormData();
      form.append('file', targetFile);
      if (overrides?.sheetIndex !== undefined) form.append('sheetIndex', String(overrides.sheetIndex));
      if (overrides?.headerRowNumber !== undefined) form.append('headerRowNumber', String(overrides.headerRowNumber));
      if (overrides?.regCol !== undefined) form.append('regCol', String(overrides.regCol));
      if (overrides?.nameCol !== undefined) form.append('nameCol', String(overrides.nameCol));

      const res = await api.post('/students/import/preview', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const data: ImportPreviewResponse = res.data.data;
      setPreview(data);
      setSheetIndex(data.selectedSheetIndex);
      setHeaderRowNumber(data.detectedHeaderRow);
      setRegCol(data.detectedRegCol ? String(data.detectedRegCol) : '');
      setNameCol(data.detectedNameCol ? String(data.detectedNameCol) : '');
      setShowMapping(data.needsManualMapping);

      const invMap: Record<number, { regNo: string; fullName: string }> = {};
      data.invalidRows.forEach((r) => {
        invMap[r.rowNumber] = { regNo: r.raw.regNo, fullName: r.raw.fullName };
      });
      setEditableInvalid(invMap);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to parse uploaded file.'));
    } finally {
      setParsing(false);
    }
  }

  function handleFileSelected(selected: File) {
    setFile(selected);
    void runPreview(selected);
  }

  function promoteFixedRow(rowNumber: number) {
    if (!preview) return;
    const edited = editableInvalid[rowNumber];
    if (!edited) return;
    const regNo = edited.regNo.trim().toUpperCase().replace(/\s+/g, '');
    const fullName = edited.fullName.trim().replace(/\s+/g, ' ');
    if (regNo.length < 5 || fullName.length < 2) {
      setError('Please enter a valid Registration Number and Student Name before adding.');
      return;
    }
    setError('');
    setPreview({
      ...preview,
      validRows: [
        ...preview.validRows,
        { rowNumber, registrationNumber: regNo, fullName, status: 'NEW' },
      ],
      invalidRows: preview.invalidRows.filter((r) => r.rowNumber !== rowNumber),
      counts: {
        ...preview.counts,
        valid: preview.counts.valid + 1,
        newStudents: preview.counts.newStudents + 1,
        invalid: Math.max(0, preview.counts.invalid - 1),
      },
    });
  }

  async function handleCommit() {
    if (!preview || preview.validRows.length === 0 || !sectionId) {
      setError('Select a valid section and ensure at least one valid student row is ready.');
      return;
    }
    setError('');
    setCommitting(true);
    try {
      await api.post('/students/import/commit', {
        rows: preview.validRows.map((r) => ({
          registrationNumber: r.registrationNumber,
          fullName: r.fullName,
        })),
        subjectId: subjectId || undefined,
        sectionId,
        group,
        fileName: file?.name,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['students'] }),
        qc.invalidateQueries({ queryKey: ['mappings'] }),
        qc.invalidateQueries({ queryKey: ['admin-dashboard'] }),
        qc.invalidateQueries({ queryKey: ['faculty-dashboard'] }),
        qc.invalidateQueries({ queryKey: ['examinations'] }),
      ]);
      onClose();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setCommitting(false);
    }
  }

  const subjectLabel = subjects.find((s) => s.id === subjectId)?.abbreviation || 'Subject';
  const sectionLabel = sections.find((s) => s.id === sectionId)?.name || 'Section';

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidth="max-w-3xl"
      title="Upload Nominal Student Roster (Excel / CSV)"
      subtitle="Automatic header detection, RGMCET registration recognition & manual column mapping fallback"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl border border-[var(--border-color)] text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={committing || !preview || preview.validRows.length === 0}
            onClick={() => void handleCommit()}
            className="h-9 px-5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            {committing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Confirm Import ({preview?.validRows.length ?? 0} students)
          </button>
        </>
      }
    >
      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}

      {/* Target Subject / Section / Group + Template */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Subject</label>
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.abbreviation})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Section</label>
          <select
            value={sectionId}
            onChange={(e) => setSectionId(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                Section {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Candidate Group</label>
          <select
            value={group}
            onChange={(e) => setGroup(e.target.value as 'GROUP_A' | 'GROUP_B')}
            className="w-full h-10 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]"
          >
            <option value="GROUP_A">Group A</option>
            <option value="GROUP_B">Group B</option>
          </select>
        </div>
      </div>

      {/* Drag & Drop Zone + Download Template */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) handleFileSelected(dropped);
        }}
        className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
          dragging
            ? 'border-[var(--accent-primary)] bg-[var(--selected-bg)]'
            : 'border-[var(--border-color)] bg-[var(--bg-primary)]/40'
        }`}
      >
        <div className="flex flex-col items-center gap-2">
          <Upload className="w-6 h-6 text-[var(--accent-primary)]" />
          <div className="text-xs font-medium">
            {file ? (
              <span className="inline-flex items-center gap-1.5 text-[var(--accent-primary)]">
                <FileSpreadsheet className="w-4 h-4" /> {file.name}
              </span>
            ) : (
              'Drag and drop an Excel (.xlsx, .xls) or CSV file here, or browse'
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
            <label className="cursor-pointer h-8 px-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-color)] text-xs font-medium inline-flex items-center hover:border-[var(--accent-primary)]">
              Choose File
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  if (selected) handleFileSelected(selected);
                }}
              />
            </label>
            <button
              type="button"
              onClick={() =>
                void downloadAuthenticatedFile(
                  '/students/import/template',
                  'RGMCET_Nominal_Roster_Template.xlsx'
                )
              }
              className="h-8 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-medium inline-flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
            >
              <Download className="w-3.5 h-3.5" /> Download Excel Template
            </button>
          </div>
        </div>
      </div>

      {parsing && (
        <div className="p-4 text-center">
          <TextShimmer text="Detecting header row, RGMCET registration numbers & student names..." className="text-xs" />
        </div>
      )}

      {preview && !parsing && (
        <div className="space-y-4">
          {/* Automatic Extraction Status (Manual mapping only shown when genuinely ambiguous) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/50 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              {preview.needsManualMapping ? (
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              )}
              <span>
                {preview.needsManualMapping
                  ? preview.message
                  : `Automatically extracted ${preview.counts.valid} students${
                      preview.detectedHeaderRow > 0 ? ` (Header Row #${preview.detectedHeaderRow})` : ' (Headerless from Row 1)'
                    }`}
              </span>
            </div>
            {preview.needsManualMapping && (
              <button
                type="button"
                onClick={() => setShowMapping((s) => !s)}
                className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)] font-medium inline-flex items-center gap-1"
              >
                <SlidersHorizontal className="w-3 h-3" /> {showMapping ? 'Hide Mapping' : 'Select Columns'}
              </button>
            )}
          </div>

          {showMapping && file && (
            <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)]/60 p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1">Worksheet</label>
                  <select
                    value={sheetIndex}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      setSheetIndex(idx);
                      void runPreview(file, { sheetIndex: idx });
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)]"
                  >
                    {preview.sheets.map((s) => (
                      <option key={s.index} value={s.index}>
                        {s.name} ({s.rowCount} rows)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1">Header Row</label>
                  <select
                    value={headerRowNumber}
                    onChange={(e) => setHeaderRowNumber(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)]"
                  >
                    {preview.rawRowsPreview.map((r) => (
                      <option key={r.rowNumber} value={r.rowNumber}>
                        Row {r.rowNumber}: {Object.values(r.cells).slice(0, 3).join(' | ').slice(0, 28)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1">Reg. No. Column</label>
                  <select
                    value={regCol}
                    onChange={(e) => setRegCol(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)]"
                  >
                    <option value="">Select column...</option>
                    {preview.columns.map((c) => (
                      <option key={c.colNumber} value={c.colNumber}>
                        Col {c.colNumber}: {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1">Student Name Column</label>
                  <select
                    value={nameCol}
                    onChange={(e) => setNameCol(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)]"
                  >
                    <option value="">Select column...</option>
                    {preview.columns.map((c) => (
                      <option key={c.colNumber} value={c.colNumber}>
                        Col {c.colNumber}: {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!regCol || !nameCol}
                  onClick={() =>
                    void runPreview(file, {
                      sheetIndex,
                      headerRowNumber,
                      regCol: Number(regCol),
                      nameCol: Number(nameCol),
                    })
                  }
                  className="h-8 px-3 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-semibold disabled:opacity-50"
                >
                  Apply Column Mapping
                </button>
              </div>
            </div>
          )}

          {/* Exact Validation Counts */}
          <div className="grid grid-cols-3 sm:grid-cols-7 gap-2 text-center text-xs">
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">Extracted</div>
              <div className="font-bold">{preview.counts.totalExtracted}</div>
            </div>
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">Valid</div>
              <div className="font-bold text-emerald-600">{preview.counts.valid}</div>
            </div>
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">New</div>
              <div className="font-bold text-[var(--accent-primary)]">{preview.counts.newStudents}</div>
            </div>
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">Existing</div>
              <div className="font-bold">{preview.counts.existing}</div>
            </div>
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">Duplicates</div>
              <div className="font-bold text-amber-600">{preview.counts.duplicates}</div>
            </div>
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">Invalid</div>
              <div className="font-bold text-red-500">{preview.counts.invalid}</div>
            </div>
            <div className="p-2 rounded-xl border border-[var(--border-color)]">
              <div className="text-[10px] text-[var(--text-secondary)]">Conflicts</div>
              <div className="font-bold text-amber-600">{preview.counts.conflicts}</div>
            </div>
          </div>

          {/* Invalid Rows Review & Fix */}
          {preview.invalidRows.length > 0 && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 space-y-2 text-xs">
              <div className="font-semibold text-red-600 dark:text-red-400">
                Invalid Rows ({preview.invalidRows.length}) — Edit &amp; Add or leave skipped
              </div>
              {preview.invalidRows.slice(0, 5).map((inv) => (
                <div key={inv.rowNumber} className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-[var(--text-secondary)]">Row {inv.rowNumber}:</span>
                  <input
                    type="text"
                    value={editableInvalid[inv.rowNumber]?.regNo ?? ''}
                    onChange={(e) =>
                      setEditableInvalid((p) => ({
                        ...p,
                        [inv.rowNumber]: { ...p[inv.rowNumber], regNo: e.target.value },
                      }))
                    }
                    placeholder="Reg No"
                    className="h-7 px-2 rounded border border-[var(--border-color)] bg-[var(--bg-secondary)] font-mono w-32"
                  />
                  <input
                    type="text"
                    value={editableInvalid[inv.rowNumber]?.fullName ?? ''}
                    onChange={(e) =>
                      setEditableInvalid((p) => ({
                        ...p,
                        [inv.rowNumber]: { ...p[inv.rowNumber], fullName: e.target.value },
                      }))
                    }
                    placeholder="Student Name"
                    className="h-7 px-2 rounded border border-[var(--border-color)] bg-[var(--bg-secondary)] flex-1 min-w-[140px]"
                  />
                  <button
                    type="button"
                    onClick={() => promoteFixedRow(inv.rowNumber)}
                    className="h-7 px-2.5 rounded bg-[var(--accent-primary)] text-white font-medium"
                  >
                    Add
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Valid Rows Preview Table with Search & Pagination (does not limit imported rows) */}
          {preview.validRows.length > 0 && (() => {
            const q = searchPreview.trim().toLowerCase();
            const filtered = q
              ? preview.validRows.filter(
                  (r) =>
                    r.registrationNumber.toLowerCase().includes(q) ||
                    r.fullName.toLowerCase().includes(q)
                )
              : preview.validRows;
            const pageSize = 50;
            const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
            const safePage = Math.min(previewPage, totalPages);
            const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

            return (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <input
                    type="text"
                    value={searchPreview}
                    onChange={(e) => {
                      setSearchPreview(e.target.value);
                      setPreviewPage(1);
                    }}
                    placeholder="Search extracted students..."
                    className="h-8 px-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)] w-56"
                  />
                  <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span>
                      Showing {slice.length} of {filtered.length}
                    </span>
                    {totalPages > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={safePage <= 1}
                          onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                          className="px-2 py-0.5 rounded border border-[var(--border-color)] disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <span>
                          {safePage}/{totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={safePage >= totalPages}
                          onClick={() => setPreviewPage((p) => Math.min(totalPages, p + 1))}
                          className="px-2 py-0.5 rounded border border-[var(--border-color)] disabled:opacity-40"
                        >
                          Next
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto rounded-xl border border-[var(--border-color)]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[var(--bg-secondary)] border-b border-[var(--border-color)]">
                      <tr className="text-[var(--text-secondary)]">
                        <th className="py-2 px-2.5">S.No.</th>
                        <th className="py-2 px-2.5">Reg. No.</th>
                        <th className="py-2 px-2.5">Student Name</th>
                        <th className="py-2 px-2.5">Subject</th>
                        <th className="py-2 px-2.5">Section</th>
                        <th className="py-2 px-2.5">Group</th>
                        <th className="py-2 px-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {slice.map((r, idx) => (
                        <tr key={`${r.registrationNumber}-${idx}`} className="border-b border-[var(--border-color)]/50">
                          <td className="py-1.5 px-2.5">{(safePage - 1) * pageSize + idx + 1}</td>
                          <td className="py-1.5 px-2.5 font-mono font-semibold">{r.registrationNumber}</td>
                          <td className="py-1.5 px-2.5">{r.fullName}</td>
                          <td className="py-1.5 px-2.5 text-[var(--text-secondary)]">{subjectLabel}</td>
                          <td className="py-1.5 px-2.5 text-[var(--text-secondary)]">{sectionLabel}</td>
                          <td className="py-1.5 px-2.5 text-[var(--text-secondary)]">
                            {group === 'GROUP_A' ? 'Group A' : 'Group B'}
                          </td>
                          <td className="py-1.5 px-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                r.status === 'NEW'
                                  ? 'bg-emerald-500/10 text-emerald-600'
                                  : r.status === 'CONFLICT'
                                    ? 'bg-amber-500/15 text-amber-600'
                                    : 'bg-[var(--selected-bg)] text-[var(--accent-primary)]'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </Modal>
  );
}
