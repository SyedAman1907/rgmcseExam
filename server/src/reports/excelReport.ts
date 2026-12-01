import ExcelJS from 'exceljs';
import { sortSerpentine } from './attendancePdf.js';

/**
 * Prevent spreadsheet formula injection from untrusted strings.
 */
function sanitizeCell(value: string | number): string | number {
  if (typeof value === 'number') return value;
  const trimmed = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export interface ExcelSeatingRow {
  registrationNumber: string;
  studentName: string;
  sectionName: string;
  classroomName: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: string;
  attendanceStatus?: string;
}

export async function generateSeatingExcel(
  title: string,
  rows: ExcelSeatingRow[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ExamSeat AI — RGMCET CSE';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Seating Matrix', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  sheet.mergeCells('A1:K1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = sanitizeCell(title);
  titleCell.font = { bold: true, size: 12 };
  titleCell.alignment = { horizontal: 'center' };

  const headers = [
    'S.No.',
    'Registration Number',
    'Student Name',
    'Section',
    'Classroom',
    'Row',
    'Bench',
    'Chair',
    'Seat Code',
    'Question Paper Set',
    'Attendance Status',
  ];

  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };
  sheet.autoFilter = 'A2:K2';

  const sorted = sortSerpentine(rows);
  sorted.forEach((r, idx) => {
    sheet.addRow([
      idx + 1,
      sanitizeCell(r.registrationNumber),
      sanitizeCell(r.studentName),
      sanitizeCell(r.sectionName),
      sanitizeCell(r.classroomName),
      r.row,
      r.bench,
      r.chair,
      sanitizeCell(r.seatCode),
      sanitizeCell(r.questionPaperSet.replace('SET_', 'Set ')),
      sanitizeCell(r.attendanceStatus || 'NOT_MARKED'),
    ]);
  });

  sheet.columns = [
    { width: 8 },
    { width: 20 },
    { width: 28 },
    { width: 10 },
    { width: 14 },
    { width: 8 },
    { width: 8 },
    { width: 8 },
    { width: 14 },
    { width: 18 },
    { width: 18 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function generateAttendanceExcel(
  title: string,
  rows: ExcelSeatingRow[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ExamSeat AI — RGMCET CSE';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Attendance Register', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  sheet.mergeCells('A1:F1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = sanitizeCell(title);
  titleCell.font = { bold: true, size: 12 };
  titleCell.alignment = { horizontal: 'center' };

  const headers = [
    'S.No.',
    'Student Name',
    'Registration Number',
    'Set Number',
    'Attendance Status',
    'Classroom',
  ];
  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };
  sheet.autoFilter = 'A2:F2';

  const sorted = sortSerpentine(rows);
  sorted.forEach((r, idx) => {
    sheet.addRow([
      idx + 1,
      sanitizeCell(r.studentName),
      sanitizeCell(r.registrationNumber),
      sanitizeCell(r.questionPaperSet.replace('SET_', 'Set ')),
      sanitizeCell(r.attendanceStatus || 'NOT_MARKED'),
      sanitizeCell(r.classroomName),
    ]);
  });

  sheet.columns = [
    { width: 8 },
    { width: 30 },
    { width: 22 },
    { width: 14 },
    { width: 18 },
    { width: 14 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
