import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

export interface AttendanceRow {
  registrationNumber: string;
  studentName: string;
  row: number;
  bench: number;
  chair: number;
  questionPaperSet: string;
  attendanceStatus?: 'NOT_MARKED' | 'PRESENT' | 'ABSENT';
}

export interface AttendancePdfMeta {
  examTitle: string;
  examUnit?: string;
  academicYear: string;
  studentYear: string;
  semester: string;
  subjectName: string;
  subjectCode: string;
  examDate: string;
  session: string;
  startTime: string;
  endTime: string;
  sectionName: string;
  facultyName: string;
  classroomName: string;
  totalStudents?: number;
  presentCount?: number;
  absentCount?: number;
  isDraft?: boolean;
}

function loadBrandingLogo(fileName: string): Buffer | null {
  const candidates = [
    path.resolve(process.cwd(), 'client', 'public', 'branding', fileName),
    path.resolve(process.cwd(), '..', 'client', 'public', 'branding', fileName),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return fs.readFileSync(candidate);
      }
    } catch {
      // Ignore logo read failures so PDF generation still succeeds cleanly
    }
  }
  return null;
}

/**
 * Sort allocations in physical row-wise S-shaped serpentine order:
 * Odd rows (1, 3, 5...): benches and chairs ascending
 * Even rows (2, 4, 6...): benches and chairs descending
 */
export function sortSerpentine<T extends { row: number; bench: number; chair: number }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    if (a.row !== b.row) return a.row - b.row;
    const isEvenRow = a.row % 2 === 0;
    if (a.bench !== b.bench) return isEvenRow ? b.bench - a.bench : a.bench - b.bench;
    return isEvenRow ? b.chair - a.chair : a.chair - b.chair;
  });
}

export function generateAttendancePdf(
  meta: AttendancePdfMeta,
  rows: AttendanceRow[],
  options?: { titleOverride?: string }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // A4 portrait (595.28 x 841.89 pt), ~12.7 mm (36 pt) side/top margins, 20 pt bottom margin
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 36, bottom: 20, left: 36, right: 36 },
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const rgmcetLogo = loadBrandingLogo('rgmcet-logo.webp');
    const cseLogo = loadBrandingLogo('cse-logo.webp');
    const sorted = sortSerpentine(rows);

    const totalCount = meta.totalStudents ?? sorted.length;
    const hasMarkedAttendance = sorted.some(
      (r) => r.attendanceStatus === 'PRESENT' || r.attendanceStatus === 'ABSENT'
    );
    const presentCount =
      meta.presentCount ??
      (hasMarkedAttendance
        ? sorted.filter((r) => r.attendanceStatus === 'PRESENT').length
        : undefined);
    const absentCount =
      meta.absentCount ??
      (hasMarkedAttendance
        ? sorted.filter((r) => r.attendanceStatus === 'ABSENT').length
        : undefined);

    const unitLabel = meta.examUnit || meta.examTitle;

    const drawHeader = () => {
      const topY = 28;
      if (rgmcetLogo) {
        try {
          doc.image(rgmcetLogo, 36, topY, { fit: [46, 46] });
        } catch {
          // Ignore image decoding errors
        }
      }
      if (cseLogo) {
        try {
          doc.image(cseLogo, 513, topY, { fit: [46, 46] });
        } catch {
          // Ignore image decoding errors
        }
      }

      doc
        .fillColor('#000000')
        .fontSize(11.5)
        .font('Helvetica-Bold')
        .text('RAJEEV GANDHI MEMORIAL COLLEGE OF ENGINEERING & TECHNOLOGY', 88, topY + 1, {
          width: 419,
          align: 'center',
        });
      doc
        .fontSize(9.5)
        .font('Helvetica-Bold')
        .text('(AUTONOMOUS)', 88, doc.y + 1, {
          width: 419,
          align: 'center',
        });
      doc
        .fontSize(9.5)
        .font('Helvetica')
        .text('Department of Computer Science & Engineering', 88, doc.y + 1, {
          width: 419,
          align: 'center',
        });

      const titleY = Math.max(doc.y + 6, topY + 50);
      const titleText =
        options?.titleOverride ||
        (meta.isDraft
          ? 'EXAMINATION ATTENDANCE REGISTER — DRAFT (NOT VERIFIED)'
          : 'EXAMINATION ATTENDANCE REGISTER');
      doc
        .fontSize(10.5)
        .font('Helvetica-Bold')
        .fillColor(meta.isDraft ? '#B45309' : '#000000')
        .text(titleText, 36, titleY, {
          width: 523,
          align: 'center',
        });

      const metaTop = doc.y + 5;
      doc
        .lineWidth(0.75)
        .strokeColor('#000000')
        .rect(36, metaTop, 523, 44)
        .stroke();

      doc.fillColor('#000000').fontSize(8.3).font('Helvetica');
      doc.text(
        `Academic Year: ${meta.academicYear}   |   ${meta.studentYear} ${meta.semester}   |   Unit: ${unitLabel}`,
        42,
        metaTop + 6,
        { width: 511 }
      );
      doc.text(
        `Subject: ${meta.subjectName} (${meta.subjectCode})   |   Section: ${meta.sectionName}   |   Classroom: ${meta.classroomName}`,
        42,
        metaTop + 18,
        { width: 511 }
      );
      doc.text(
        `Faculty: ${meta.facultyName}   |   Date: ${meta.examDate} (${meta.session})   |   Time: ${meta.startTime} - ${meta.endTime}`,
        42,
        metaTop + 30,
        { width: 511 }
      );
      doc.y = metaTop + 50;
    };

    // Exact 5 required columns: S.No., Registration Number, Student Name, Set Number, Student Signature
    const cols = {
      sno: { x: 36, w: 36 },
      reg: { x: 72, w: 118 },
      name: { x: 190, w: 206 },
      set: { x: 396, w: 56 },
      sig: { x: 452, w: 107 },
    };

    const drawTableHeader = (y: number) => {
      doc
        .lineWidth(0.75)
        .strokeColor('#000000')
        .rect(36, y, 523, 20)
        .fillAndStroke('#EFEFEF', '#000000');

      doc.fillColor('#000000').fontSize(8.5).font('Helvetica-Bold');
      doc.text('S.No.', cols.sno.x + 2, y + 6, { width: cols.sno.w - 4, align: 'center' });
      doc.text('Registration Number', cols.reg.x + 6, y + 6, { width: cols.reg.w - 10 });
      doc.text('Student Name', cols.name.x + 6, y + 6, { width: cols.name.w - 10 });
      doc.text('Set Number', cols.set.x + 2, y + 6, { width: cols.set.w - 4, align: 'center' });
      doc.text('Student Signature', cols.sig.x + 2, y + 6, { width: cols.sig.w - 4, align: 'center' });

      // Column dividers
      [cols.reg.x, cols.name.x, cols.set.x, cols.sig.x].forEach((xPos) => {
        doc.moveTo(xPos, y).lineTo(xPos, y + 20).strokeColor('#000000').stroke();
      });
    };

    drawHeader();
    let y = doc.y;
    drawTableHeader(y);
    y += 20;

    sorted.forEach((item, index) => {
      doc.fontSize(8.4).font('Helvetica');
      const nameHeight = doc.heightOfString(item.studentName, { width: cols.name.w - 12 });
      const rowHeight = Math.max(21, Math.ceil(nameHeight) + 10);

      if (y + rowHeight > 764) {
        doc.addPage();
        drawHeader();
        y = doc.y;
        drawTableHeader(y);
        y += 20;
      }

      doc
        .lineWidth(0.5)
        .strokeColor('#333333')
        .rect(36, y, 523, rowHeight)
        .stroke();

      [cols.reg.x, cols.name.x, cols.set.x, cols.sig.x].forEach((xPos) => {
        doc.moveTo(xPos, y).lineTo(xPos, y + rowHeight).strokeColor('#333333').stroke();
      });

      const textY = y + Math.max(5, Math.floor((rowHeight - 9) / 2));
      doc.fillColor('#000000').fontSize(8.4).font('Helvetica');
      doc.text(String(index + 1), cols.sno.x + 2, textY, {
        width: cols.sno.w - 4,
        align: 'center',
      });
      // Never truncate student names or registration numbers
      doc.font('Helvetica-Bold').text(item.registrationNumber, cols.reg.x + 6, textY, {
        width: cols.reg.w - 10,
      });
      doc.font('Helvetica').text(item.studentName, cols.name.x + 6, y + 5, {
        width: cols.name.w - 12,
      });
      doc.font('Helvetica-Bold').text(item.questionPaperSet.replace('SET_', ''), cols.set.x + 2, textY, {
        width: cols.set.w - 4,
        align: 'center',
      });

      if (item.attendanceStatus === 'ABSENT') {
        doc.fillColor('#000000').font('Helvetica-Bold').text('ABSENT', cols.sig.x + 2, textY, {
          width: cols.sig.w - 4,
          align: 'center',
        });
      }

      y += rowHeight;
    });

    // Final-page-only attendance summary and 3-column signature block
    if (y > 672) {
      doc.addPage();
      drawHeader();
      y = doc.y + 10;
    } else {
      y += 14;
    }

    doc
      .lineWidth(0.75)
      .strokeColor('#000000')
      .rect(36, y, 523, 30)
      .stroke();
    doc.fillColor('#000000').fontSize(9).font('Helvetica-Bold');
    doc.text(`Total Students: ${totalCount}`, 46, y + 10, { width: 155 });
    doc.text(
      `Number Present: ${presentCount !== undefined ? presentCount : '__________'}`,
      210,
      y + 10,
      { width: 170 }
    );
    doc.text(
      `Number Absent: ${absentCount !== undefined ? absentCount : '__________'}`,
      392,
      y + 10,
      { width: 160 }
    );

    const sigY = y + 74;
    doc.lineWidth(0.75).strokeColor('#000000');
    doc.moveTo(52, sigY).lineTo(178, sigY).stroke();
    doc.moveTo(234, sigY).lineTo(360, sigY).stroke();
    doc.moveTo(416, sigY).lineTo(542, sigY).stroke();

    doc.fillColor('#000000').fontSize(9).font('Helvetica-Bold');
    doc.text('Faculty Signature', 52, sigY + 6, { width: 126, align: 'center' });
    doc.text('Incharge Signature', 234, sigY + 6, { width: 126, align: 'center' });
    doc.text('HOD Signature', 416, sigY + 6, { width: 126, align: 'center' });

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc
        .fillColor('#333333')
        .fontSize(8)
        .font('Helvetica')
        .text(`Page ${i + 1} of ${range.count}`, 36, 800, {
          align: 'center',
          width: 523,
          lineBreak: false,
        });
    }

    doc.end();
  });
}
