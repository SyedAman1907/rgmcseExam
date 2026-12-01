import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { parseStudentFile } from '../src/services/studentImport.service.js';

describe('studentImport.service', () => {
  it('detects headers below college banner, merged cells, and aliases (Regd No / Name of the Student)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Roster');
    ws.addRow(['RAJEEV GANDHI MEMORIAL COLLEGE OF ENGINEERING & TECHNOLOGY']);
    ws.mergeCells('A1:D1');
    ws.addRow(['Department of Computer Science and Engineering — Cloud Computing (A1)']);
    ws.addRow([]);
    ws.addRow(['S.No.', 'Regd. No.', 'Name of the Student', 'Remarks']);
    ws.addRow([1, '24091A0501', 'A. FIRST STUDENT', 'Regular']);
    ws.addRow([2, '25095A0501', 'B. LATERAL STUDENT', 'Lateral']);
    ws.addRow([3, '24091A0501', 'A. DUPLICATE ROW', 'Dup']);
    ws.addRow([4, '24091A0502', '', 'Missing Name']);

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const res = await parseStudentFile(buf, 'nominal.xlsx');

    expect(res.needsManualMapping).toBe(false);
    expect(res.detectedHeaderRow).toBe(4);
    expect(res.counts.valid).toBe(2);
    expect(res.counts.duplicates).toBe(1);
    expect(res.counts.invalid).toBe(1);
    expect(res.validRows[0].registrationNumber).toBe('24091A0501');
    expect(res.validRows[1].registrationNumber).toBe('25095A0501');
  });

  it('supports UTF-8 BOM CSV with semicolon delimiter and Hall Ticket No alias', async () => {
    const csv = '\uFEFFHall Ticket No;Candidate Name\n24091a05cf;Kethagani Mani Divya\n24091A05B4;Chintha Jyoshna\n';
    const res = await parseStudentFile(Buffer.from(csv, 'utf8'), 'students.csv');

    expect(res.needsManualMapping).toBe(false);
    expect(res.counts.valid).toBe(2);
    expect(res.validRows[0].registrationNumber).toBe('24091A05CF');
  });

  it('returns manual mapping mode when two name columns are ambiguous, then parses with overrides', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('SheetA');
    ws.addRow(['Col X', 'Col Y', 'Col Z']);
    ws.addRow(['24091A0510', 'MITTE AKHIL', 'PARENT ONE']);
    ws.addRow(['24091A0511', 'TEST STUDENT', 'PARENT TWO']);

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const first = await parseStudentFile(buf, 'custom.xlsx');
    expect(first.needsManualMapping).toBe(true);
    expect(first.detectedRegCol).toBe(1);
    expect(first.detectedNameCol).toBeNull();

    const second = await parseStudentFile(buf, 'custom.xlsx', {
      sheetIndex: 0,
      headerRowNumber: 1,
      regCol: 1,
      nameCol: 2,
    });
    expect(second.needsManualMapping).toBe(false);
    expect(second.counts.valid).toBe(2);
  });

  it('automatically extracts all 72 students from a headerless Excel file starting at Row 1', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('NoHeaders');
    for (let i = 1; i <= 72; i++) {
      const reg = i <= 60
        ? `24091A05${String(i).padStart(2, '0')}`
        : `25095A05${String(i - 60).padStart(2, '0')}`;
      ws.addRow([i, reg, `STUDENT FULL NAME ${i}`]);
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const res = await parseStudentFile(buf, 'headerless-72.xlsx');

    expect(res.needsManualMapping).toBe(false);
    expect(res.detectedHeaderRow).toBe(0);
    expect(res.counts.valid).toBe(72);
    expect(res.validRows[0].registrationNumber).toBe('24091A0501');
    expect(res.validRows[71].registrationNumber).toBe('25095A0512');
  });
});
