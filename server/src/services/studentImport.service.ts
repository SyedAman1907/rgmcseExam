import ExcelJS from 'exceljs';
import path from 'node:path';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

export interface ParsedStudentRow {
  rowNumber: number;
  registrationNumber: string;
  fullName: string;
  sectionName?: string;
  groupName?: string;
}

export interface ImportPreviewResult {
  validRows: ParsedStudentRow[];
  invalidRows: Array<{ rowNumber: number; raw: Record<string, unknown>; reason: string }>;
  duplicatesInFile: Array<{ rowNumber: number; registrationNumber: string }>;
  conflictingNames: Array<{
    rowNumber: number;
    registrationNumber: string;
    incomingName: string;
    existingName: string;
  }>;
}

function normalizeRegNo(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function normalizeName(val: unknown): string {
  return String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

export async function parseStudentFile(
  buffer: Buffer,
  originalName: string
): Promise<ImportPreviewResult> {
  const ext = path.extname(originalName).toLowerCase();
  const workbook = new ExcelJS.Workbook();

  if (ext === '.csv') {
    const { Readable } = await import('node:stream');
    await workbook.csv.read(Readable.from(buffer));
  } else if (ext === '.xlsx' || ext === '.xls') {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } else {
    throw new AppError(400, 'UNSUPPORTED_FORMAT', 'Use .xlsx, .xls, or .csv for student imports.');
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new AppError(400, 'EMPTY_WORKBOOK', 'The uploaded file contains no worksheets.');
  }

  const headerRow = worksheet.getRow(1);
  const headers: Record<number, string> = {};
  headerRow.eachCell((cell, colNumber) => {
    headers[colNumber] = String(cell.value ?? '')
      .trim()
      .toLowerCase();
  });

  const regCol = Object.entries(headers).find(([, h]) =>
    h.includes('registration') || h.includes('reg') || h.includes('roll')
  )?.[0];
  const nameCol = Object.entries(headers).find(([, h]) =>
    h.includes('name') || h.includes('student')
  )?.[0];

  if (!regCol || !nameCol) {
    throw new AppError(
      400,
      'MISSING_COLUMNS',
      'Required columns "Registration Number" and "Student Name" were not found.'
    );
  }

  const sectionCol = Object.entries(headers).find(([, h]) => h.includes('section'))?.[0];
  const groupCol = Object.entries(headers).find(([, h]) => h.includes('group'))?.[0];

  const validRows: ParsedStudentRow[] = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const duplicatesInFile: ImportPreviewResult['duplicatesInFile'] = [];
  const seenRegNos = new Set<string>();

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const regNo = normalizeRegNo(row.getCell(Number(regCol)).value);
    const fullName = normalizeName(row.getCell(Number(nameCol)).value);
    const sectionName = sectionCol
      ? normalizeRegNo(row.getCell(Number(sectionCol)).value)
      : undefined;
    const groupName = groupCol
      ? normalizeName(row.getCell(Number(groupCol)).value)
      : undefined;

    if (!regNo && !fullName) return; // skip blank rows

    if (!regNo || regNo.length < 5 || !fullName || fullName.length < 2) {
      invalidRows.push({
        rowNumber,
        raw: { regNo, fullName },
        reason: 'Missing or invalid registration number or student name',
      });
      return;
    }

    if (seenRegNos.has(regNo)) {
      duplicatesInFile.push({ rowNumber, registrationNumber: regNo });
      return;
    }
    seenRegNos.add(regNo);

    validRows.push({
      rowNumber,
      registrationNumber: regNo,
      fullName,
      sectionName: sectionName || undefined,
      groupName: groupName || undefined,
    });
  });

  // Check conflicting names against existing database records
  const existingStudents = await prisma.student.findMany({
    where: { registrationNumber: { in: validRows.map((r) => r.registrationNumber) } },
    select: { registrationNumber: true, fullName: true },
  });

  const existingMap = new Map(
    existingStudents.map((s) => [s.registrationNumber, s.fullName])
  );

  const conflictingNames: ImportPreviewResult['conflictingNames'] = [];
  for (const row of validRows) {
    const existingName = existingMap.get(row.registrationNumber);
    if (existingName && existingName.toLowerCase() !== row.fullName.toLowerCase()) {
      conflictingNames.push({
        rowNumber: row.rowNumber,
        registrationNumber: row.registrationNumber,
        incomingName: row.fullName,
        existingName,
      });
    }
  }

  return {
    validRows,
    invalidRows,
    duplicatesInFile,
    conflictingNames,
  };
}
