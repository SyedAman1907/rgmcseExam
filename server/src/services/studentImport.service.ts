import ExcelJS from 'exceljs';
import path from 'node:path';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { isDevFixtureMode } from '../config/devFixtures.js';
import { getLocalStore } from '../config/localStore.js';
import { resolveStudentGroup } from '../utils/registration.js';

export interface ParsedStudentRow {
  rowNumber: number;
  registrationNumber: string;
  fullName: string;
  sectionName?: string;
  groupName?: string;
  status: 'NEW' | 'EXISTING' | 'CONFLICT';
  existingName?: string;
}

export interface ManualMappingColumn {
  colNumber: number;
  label: string;
  sampleValues: string[];
}

export interface ImportPreviewResult {
  needsManualMapping: boolean;
  message?: string;
  sheets: Array<{ index: number; name: string; rowCount: number }>;
  selectedSheetIndex: number;
  detectedHeaderRow: number;
  detectedRegCol: number | null;
  detectedNameCol: number | null;
  columns: ManualMappingColumn[];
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
  invalidRows: Array<{ rowNumber: number; raw: { regNo: string; fullName: string }; reason: string }>;
  duplicatesInFile: Array<{ rowNumber: number; registrationNumber: string }>;
  conflictingNames: Array<{
    rowNumber: number;
    registrationNumber: string;
    incomingName: string;
    existingName: string;
  }>;
}

export interface ParseOptions {
  sheetIndex?: number;
  headerRowNumber?: number;
  regCol?: number;
  nameCol?: number;
}

const REG_ALIASES = [
  'registrationnumber',
  'registrationno',
  'regno',
  'regdno',
  'regnno',
  'regnum',
  'rollno',
  'rollnumber',
  'hallticketnumber',
  'hallticketno',
  'htno',
  'studentid',
  'regid',
];

const NAME_ALIASES = [
  'studentname',
  'nameofthestudent',
  'nameofstudent',
  'studentfullname',
  'candidatename',
  'fullname',
  'name',
];

function extractCellText(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return String(cell.text ?? '').trim();
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeRegNo(val: string): string {
  return val.trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeName(val: string): string {
  return val.trim().replace(/\s+/g, ' ');
}

function isLikelyRegNo(val: string): boolean {
  const norm = normalizeRegNo(val);
  if (norm.length < 7 || norm.length > 16) return false;
  if (resolveStudentGroup(norm)) return true;
  return /^[0-9]{2}[A-Z0-9]{4,12}$/.test(norm) && /[A-Z]/.test(norm) && /\d/.test(norm);
}

function scoreHeaderRow(cells: Array<{ col: number; text: string }>): {
  score: number;
  regCol: number | null;
  nameCol: number | null;
} {
  let regCol: number | null = null;
  let nameCol: number | null = null;
  let score = 0;

  for (const { col, text } of cells) {
    const key = normalizeHeaderKey(text);
    if (!key) continue;

    if (regCol === null && REG_ALIASES.some((a) => key === a || key.includes(a))) {
      regCol = col;
      score += 5;
      continue;
    }
    if (nameCol === null && NAME_ALIASES.some((a) => key === a || key.includes(a))) {
      nameCol = col;
      score += 5;
      continue;
    }
    if (['sno', 'slno', 'serialno', 'snumber', 'srno'].includes(key)) score += 1;
    if (key.includes('section') || key.includes('branch') || key.includes('group')) score += 1;
  }

  return { score, regCol, nameCol };
}

export async function parseStudentFile(
  buffer: Buffer,
  originalName: string,
  options: ParseOptions = {}
): Promise<ImportPreviewResult> {
  const ext = path.extname(originalName).toLowerCase();
  const workbook = new ExcelJS.Workbook();

  if (ext === '.csv') {
    const { Readable } = await import('node:stream');
    // Strip UTF-8 BOM if present
    let csvText = buffer.toString('utf8').replace(/^\uFEFF/, '');
    // Normalize semicolon or tab delimiters if comma is absent
    const firstLine = csvText.split(/\r?\n/)[0] || '';
    if (!firstLine.includes(',') && firstLine.includes(';')) {
      csvText = csvText.replace(/;/g, ',');
    } else if (!firstLine.includes(',') && firstLine.includes('\t')) {
      csvText = csvText.replace(/\t/g, ',');
    }
    await workbook.csv.read(Readable.from(Buffer.from(csvText, 'utf8')));
  } else if (ext === '.xlsx' || ext === '.xls') {
    try {
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw new AppError(
        400,
        'INVALID_SPREADSHEET',
        'Unable to read this spreadsheet. Please ensure it is a valid .xlsx, .xls, or .csv file.'
      );
    }
  } else {
    throw new AppError(400, 'UNSUPPORTED_FORMAT', 'Use .xlsx, .xls, or .csv for student imports.');
  }

  if (workbook.worksheets.length === 0) {
    throw new AppError(400, 'EMPTY_WORKBOOK', 'The uploaded file contains no worksheets.');
  }

  const sheets = workbook.worksheets.map((ws, idx) => ({
    index: idx,
    name: ws.name || `Sheet ${idx + 1}`,
    rowCount: ws.rowCount,
  }));

  const selectedSheetIndex =
    options.sheetIndex !== undefined &&
    options.sheetIndex >= 0 &&
    options.sheetIndex < workbook.worksheets.length
      ? options.sheetIndex
      : 0;

  const worksheet = workbook.worksheets[selectedSheetIndex];
  if (!worksheet || worksheet.rowCount === 0) {
    throw new AppError(400, 'EMPTY_WORKSHEET', 'The selected worksheet contains no student data.');
  }

  // Extract first 30 rows for header detection & raw preview
  const maxScanRow = Math.min(worksheet.rowCount, 30);
  const rawRowsPreview: Array<{ rowNumber: number; cells: Record<number, string> }> = [];
  let maxCol = 0;

  for (let r = 1; r <= maxScanRow; r++) {
    const row = worksheet.getRow(r);
    const cells: Record<number, string> = {};
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = extractCellText(cell);
      if (text) {
        cells[colNumber] = text;
        if (colNumber > maxCol) maxCol = colNumber;
      }
    });
    if (Object.keys(cells).length > 0) {
      rawRowsPreview.push({ rowNumber: r, cells });
    }
  }

  // Detect header row automatically unless explicitly provided
  let detectedHeaderRow = options.headerRowNumber ?? 1;
  let detectedRegCol: number | null = options.regCol ?? null;
  let detectedNameCol: number | null = options.nameCol ?? null;

  if (!options.headerRowNumber) {
    let bestScore = -1;
    for (const r of rawRowsPreview) {
      const cellList = Object.entries(r.cells).map(([col, text]) => ({
        col: Number(col),
        text,
      }));
      const scored = scoreHeaderRow(cellList);
      if (scored.score > bestScore && (scored.regCol !== null || scored.nameCol !== null)) {
        bestScore = scored.score;
        detectedHeaderRow = r.rowNumber;
        if (options.regCol === undefined) detectedRegCol = scored.regCol;
        if (options.nameCol === undefined) detectedNameCol = scored.nameCol;
      }
    }
  } else {
    const hdrCells = rawRowsPreview.find((r) => r.rowNumber === detectedHeaderRow)?.cells ?? {};
    const scored = scoreHeaderRow(
      Object.entries(hdrCells).map(([col, text]) => ({ col: Number(col), text }))
    );
    if (options.regCol === undefined) detectedRegCol = scored.regCol;
    if (options.nameCol === undefined) detectedNameCol = scored.nameCol;
  }

  // Intelligent value-based registration number column detection if header alias was not found
  if (detectedRegCol === null) {
    const colRegMatches = new Map<number, number>();
    for (const r of rawRowsPreview) {
      if (r.rowNumber <= detectedHeaderRow) continue;
      for (const [colStr, val] of Object.entries(r.cells)) {
        const col = Number(colStr);
        if (isLikelyRegNo(val)) {
          colRegMatches.set(col, (colRegMatches.get(col) ?? 0) + 1);
        }
      }
    }
    const candidateCols = [...colRegMatches.entries()].filter(([, count]) => count >= 2);
    if (candidateCols.length === 1) {
      detectedRegCol = candidateCols[0][0];
    }
  }

  // Build column metadata for manual mapping UI
  const headerCells = rawRowsPreview.find((r) => r.rowNumber === detectedHeaderRow)?.cells ?? {};
  const columns: ManualMappingColumn[] = [];
  for (let c = 1; c <= Math.max(maxCol, 1); c++) {
    const sampleValues = rawRowsPreview
      .filter((r) => r.rowNumber > detectedHeaderRow && r.cells[c])
      .slice(0, 4)
      .map((r) => r.cells[c]);
    if (headerCells[c] || sampleValues.length > 0) {
      columns.push({
        colNumber: c,
        label: headerCells[c] || `Column ${c}`,
        sampleValues,
      });
    }
  }

  if (detectedRegCol === null || detectedNameCol === null) {
    return {
      needsManualMapping: true,
      message:
        'Could not automatically match both Registration Number and Student Name columns. Please select the header row and columns below.',
      sheets,
      selectedSheetIndex,
      detectedHeaderRow,
      detectedRegCol,
      detectedNameCol,
      columns,
      rawRowsPreview: rawRowsPreview.slice(0, 12),
      counts: {
        totalExtracted: 0,
        valid: 0,
        existing: 0,
        newStudents: 0,
        duplicates: 0,
        invalid: 0,
        conflicts: 0,
      },
      validRows: [],
      invalidRows: [],
      duplicatesInFile: [],
      conflictingNames: [],
    };
  }

  const sectionColEntry = Object.entries(headerCells).find(([, text]) =>
    normalizeHeaderKey(text).includes('section')
  );
  const groupColEntry = Object.entries(headerCells).find(([, text]) =>
    normalizeHeaderKey(text).includes('group')
  );
  const sectionCol = sectionColEntry ? Number(sectionColEntry[0]) : null;
  const groupCol = groupColEntry ? Number(groupColEntry[0]) : null;

  const extractedRows: Array<{
    rowNumber: number;
    registrationNumber: string;
    fullName: string;
    sectionName?: string;
    groupName?: string;
  }> = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const duplicatesInFile: ImportPreviewResult['duplicatesInFile'] = [];
  const seenRegNos = new Set<string>();
  let totalExtracted = 0;

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber <= detectedHeaderRow) return;
    const regRaw = extractCellText(row.getCell(detectedRegCol!));
    const nameRaw = extractCellText(row.getCell(detectedNameCol!));
    const regNo = normalizeRegNo(regRaw);
    const fullName = normalizeName(nameRaw);
    const sectionName = sectionCol
      ? normalizeRegNo(extractCellText(row.getCell(sectionCol)))
      : undefined;
    const groupName = groupCol
      ? normalizeName(extractCellText(row.getCell(groupCol)))
      : undefined;

    if (!regNo && !fullName) return;
    // Skip repeated sub-header rows inside multi-page Excel exports
    if (
      REG_ALIASES.includes(normalizeHeaderKey(regRaw)) &&
      NAME_ALIASES.includes(normalizeHeaderKey(nameRaw))
    ) {
      return;
    }

    totalExtracted += 1;

    if (!regNo || regNo.length < 5 || !fullName || fullName.length < 2) {
      invalidRows.push({
        rowNumber,
        raw: { regNo: regRaw, fullName: nameRaw },
        reason: !regNo
          ? 'Missing registration number'
          : !fullName
            ? 'Missing student name'
            : 'Registration number or name is too short',
      });
      return;
    }

    if (seenRegNos.has(regNo)) {
      duplicatesInFile.push({ rowNumber, registrationNumber: regNo });
      return;
    }
    seenRegNos.add(regNo);

    extractedRows.push({
      rowNumber,
      registrationNumber: regNo,
      fullName,
      sectionName: sectionName || undefined,
      groupName: groupName || undefined,
    });
  });

  // Compare against existing repository (local store in dev mode, Prisma in production)
  const existingMap = new Map<string, string>();
  const regList = extractedRows.map((r) => r.registrationNumber);

  if (regList.length > 0) {
    if (isDevFixtureMode()) {
      const store = getLocalStore();
      for (const s of store.students) {
        if (regList.includes(s.registrationNumber)) {
          existingMap.set(s.registrationNumber, s.fullName);
        }
      }
    } else {
      const existingStudents = await prisma.student.findMany({
        where: { registrationNumber: { in: regList } },
        select: { registrationNumber: true, fullName: true },
      });
      for (const s of existingStudents) {
        existingMap.set(s.registrationNumber, s.fullName);
      }
    }
  }

  const conflictingNames: ImportPreviewResult['conflictingNames'] = [];
  let existingCount = 0;
  let newCount = 0;

  const validRows: ParsedStudentRow[] = extractedRows.map((row) => {
    const existingName = existingMap.get(row.registrationNumber);
    if (existingName) {
      existingCount += 1;
      if (existingName.toLowerCase() !== row.fullName.toLowerCase()) {
        conflictingNames.push({
          rowNumber: row.rowNumber,
          registrationNumber: row.registrationNumber,
          incomingName: row.fullName,
          existingName,
        });
        return { ...row, status: 'CONFLICT', existingName };
      }
      return { ...row, status: 'EXISTING', existingName };
    }
    newCount += 1;
    return { ...row, status: 'NEW' };
  });

  return {
    needsManualMapping: false,
    sheets,
    selectedSheetIndex,
    detectedHeaderRow,
    detectedRegCol,
    detectedNameCol,
    columns,
    rawRowsPreview: rawRowsPreview.slice(0, 12),
    counts: {
      totalExtracted,
      valid: validRows.length,
      existing: existingCount,
      newStudents: newCount,
      duplicates: duplicatesInFile.length,
      invalid: invalidRows.length,
      conflicts: conflictingNames.length,
    },
    validRows,
    invalidRows,
    duplicatesInFile,
    conflictingNames,
  };
}
