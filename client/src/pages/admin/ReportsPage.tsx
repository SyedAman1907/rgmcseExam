import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, CalendarDays } from 'lucide-react';
import { api } from '../../services/api';
import { downloadAuthenticatedFile, formatIstDateTime, getApiErrorMessage } from '../../utils/download';
import { DashboardSkeleton } from '../../components/TextShimmer';

interface TimetableExam {
  id: string;
  title: string;
  subjectName: string;
  subjectCode: string;
  session: string;
  startTime: string;
  endTime: string;
  status: string;
  sectionNames?: string[];
  roomNumbers?: string[];
  studentCount?: number;
}

export default function ReportsPage() {
  const [downloading, setDownloading] = useState('');
  const [error, setError] = useState('');

  const { data: exams = [], isLoading } = useQuery<TimetableExam[]>({
    queryKey: ['timetable-reports'],
    queryFn: async () => (await api.get('/timetable')).data.data ?? [],
  });

  async function handleDownload(path: string, filename: string) {
    setError('');
    setDownloading(filename);
    try {
      await downloadAuthenticatedFile(path, filename);
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setDownloading('');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reports &amp; Examination Timetable</h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Download Official Serpentine Attendance PDFs, Seating Matrices, and Absentee Reports
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-xs">
          {error}
        </div>
      )}

      {isLoading ? (
        <DashboardSkeleton />
      ) : exams.length === 0 ? (
        <div className="p-8 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-center text-sm text-[var(--text-secondary)]">
          No examinations scheduled in the timetable yet.
        </div>
      ) : (
        <div className="space-y-3">
          {exams.map((exam) => (
            <div
              key={exam.id}
              className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span className="font-semibold text-sm">{exam.title}</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--selected-bg)] text-[var(--accent-primary)]">
                    {exam.status}
                  </span>
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {formatIstDateTime(exam.startTime)} ({exam.session}) • Sections: {exam.sectionNames?.join(', ')} • Rooms: {exam.roomNumbers?.join(', ')} • {exam.studentCount ?? 0} students
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={downloading === `attendance-${exam.id}.pdf`}
                  onClick={() => void handleDownload(`/reports/examinations/${exam.id}/attendance.pdf`, `attendance-${exam.id}.pdf`)}
                  className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                >
                  <FileDown className="w-3.5 h-3.5" /> Attendance PDF
                </button>
                <button
                  type="button"
                  disabled={downloading === `seating-${exam.id}.xlsx`}
                  onClick={() => void handleDownload(`/reports/examinations/${exam.id}/seating.xlsx`, `seating-${exam.id}.xlsx`)}
                  className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Seating Excel
                </button>
                <button
                  type="button"
                  disabled={downloading === `attendance-${exam.id}.xlsx`}
                  onClick={() => void handleDownload(`/reports/examinations/${exam.id}/attendance.xlsx`, `attendance-${exam.id}.xlsx`)}
                  className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Attendance Excel
                </button>
                <button
                  type="button"
                  disabled={downloading === `absentees-${exam.id}.pdf`}
                  onClick={() => void handleDownload(`/reports/examinations/${exam.id}/absentees.pdf`, `absentees-${exam.id}.pdf`)}
                  className="h-9 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent-primary)]"
                >
                  <FileDown className="w-3.5 h-3.5" /> Absentees PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
