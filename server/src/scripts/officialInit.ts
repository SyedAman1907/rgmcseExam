import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { createClassroomWithSeats } from '../services/classroom.service.js';

const OFFICIAL_SUBJECTS = [
  { name: 'Machine Learning', code: '20503060', abbreviation: 'ML', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] },
  { name: 'Cryptography and Network Security', code: '203010', abbreviation: 'CNS', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] },
  { name: 'Cloud Computing', code: '2558800', abbreviation: 'CC', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] },
  { name: 'DevOps', code: '201040', abbreviation: 'DOP', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A1', 'A2', 'A4', 'A5'] },
  { name: 'Introduction to Cyber Security', code: '201090', abbreviation: 'ICS', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A3', 'A6'] },
  { name: 'Natural Language Processing', code: '201060', abbreviation: 'NLP', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A1', 'A2', 'A4', 'A5'] },
  { name: 'Software Project Management', code: '201080', abbreviation: 'SPM', groups: ['GROUP_A', 'GROUP_B'] as const, sections: ['A3', 'A6'] },
];

const OFFICIAL_MAPPINGS: Array<{ subjectCode: string; section: string; facultyName: string }> = [
  // Machine Learning
  { subjectCode: '20503060', section: 'A1', facultyName: 'Dr. K. Nageswara Reddy' },
  { subjectCode: '20503060', section: 'A2', facultyName: 'Dr. N. Madhusudhana Reddy' },
  { subjectCode: '20503060', section: 'A3', facultyName: 'Mrs. P. Sucharitha' },
  { subjectCode: '20503060', section: 'A4', facultyName: 'Dr. K. Nageswara Reddy' },
  { subjectCode: '20503060', section: 'A5', facultyName: 'Dr. O. Sampath' },
  { subjectCode: '20503060', section: 'A6', facultyName: 'Mrs. D. Sravanthi' },
  // CNS
  { subjectCode: '203010', section: 'A1', facultyName: 'Ms. S. Tahseen Banu' },
  { subjectCode: '203010', section: 'A2', facultyName: 'Dr. B. Rama Subbaiah' },
  { subjectCode: '203010', section: 'A3', facultyName: 'Mr. G. Rajasekhar Reddy' },
  { subjectCode: '203010', section: 'A4', facultyName: 'Ms. S. Tahseen Banu' },
  { subjectCode: '203010', section: 'A5', facultyName: 'Dr. N. Ramanjaneya Reddy' },
  { subjectCode: '203010', section: 'A6', facultyName: 'Ms. K. Jayasri' },
  // Cloud Computing
  { subjectCode: '2558800', section: 'A1', facultyName: 'Mr. P. Naveen Sundar Kumar' },
  { subjectCode: '2558800', section: 'A2', facultyName: 'Mr. R. Sreehari Reddy' },
  { subjectCode: '2558800', section: 'A3', facultyName: 'Dr. P. Nagaraju' },
  { subjectCode: '2558800', section: 'A4', facultyName: 'Mr. P. Naveen Sundar Kumar' },
  { subjectCode: '2558800', section: 'A5', facultyName: 'Mr. R. Sreehari Reddy' },
  { subjectCode: '2558800', section: 'A6', facultyName: 'Mr. K. Viswanath' },
  // DevOps
  { subjectCode: '201040', section: 'A1', facultyName: 'Dr. S. Subbalakshmi' },
  { subjectCode: '201040', section: 'A2', facultyName: 'Mr. B. V. Chandra Sekhar' },
  { subjectCode: '201040', section: 'A4', facultyName: 'Mr. V. Uday Kumar' },
  { subjectCode: '201040', section: 'A5', facultyName: 'Mr. L. Bhavani Shankar' },
  // ICS
  { subjectCode: '201090', section: 'A3', facultyName: 'Dr. M. Sravan Kumar Reddy' },
  { subjectCode: '201090', section: 'A6', facultyName: 'Dr. N. Madhusudhana Reddy' },
  // NLP
  { subjectCode: '201060', section: 'A1', facultyName: 'Dr. P. Sreedevi' },
  { subjectCode: '201060', section: 'A2', facultyName: 'Mr. B. Rameswara Reddy' },
  { subjectCode: '201060', section: 'A4', facultyName: 'Dr. P. Sreedevi' },
  { subjectCode: '201060', section: 'A5', facultyName: 'Dr. S. Subbalakshmi' },
  // SPM
  { subjectCode: '201080', section: 'A3', facultyName: 'Dr. M. Ayyavaraiah' },
  { subjectCode: '201080', section: 'A6', facultyName: 'Mr. M. Ravi Kumar' },
];

function slugifyFaculty(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

async function runPreview() {
  const uniqueFaculty = new Set(OFFICIAL_MAPPINGS.map((m) => m.facultyName));
  console.log('=== Official Data Initialization Preview (Read-Only) ===');
  console.log(`Subjects: ${OFFICIAL_SUBJECTS.length}`);
  console.log(`Unique Faculty: ${uniqueFaculty.size}`);
  console.log(`Total Mappings: ${OFFICIAL_MAPPINGS.length}`);
  console.log('Sections: A1, A2, A3 (Group A) | A4, A5, A6 (Group B)');
}

async function runApply() {
  const placeholderHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);

  await prisma.$transaction(async (tx) => {
    const academicYear = await tx.academicYear.upsert({
      where: { name: '2026-2027' },
      update: { isDefault: true, isActive: true },
      create: { name: '2026-2027', isDefault: true, isActive: true },
    });

    const cohort = await tx.academicCohort.upsert({
      where: {
        academicYearId_studentYear_semester: {
          academicYearId: academicYear.id,
          studentYear: 'III_YEAR',
          semester: 'II_SEMESTER',
        },
      },
      update: { isActive: true },
      create: {
        academicYearId: academicYear.id,
        studentYear: 'III_YEAR',
        semester: 'II_SEMESTER',
      },
    });

    const sectionMap = new Map<string, string>();
    for (const secName of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']) {
      const group = ['A1', 'A2', 'A3'].includes(secName) ? 'GROUP_A' : 'GROUP_B';
      const sec = await tx.section.upsert({
        where: { name: secName },
        update: { group, isActive: true },
        create: { name: secName, group, isActive: true },
      });
      sectionMap.set(secName, sec.id);
    }

    const subjectMap = new Map<string, string>();
    for (const sub of OFFICIAL_SUBJECTS) {
      const created = await tx.subject.upsert({
        where: { code_cohortId: { code: sub.code, cohortId: cohort.id } },
        update: {
          name: sub.name,
          abbreviation: sub.abbreviation,
          applicableGroups: [...sub.groups],
          applicableSections: sub.sections,
        },
        create: {
          name: sub.name,
          code: sub.code,
          abbreviation: sub.abbreviation,
          cohortId: cohort.id,
          applicableGroups: [...sub.groups],
          applicableSections: sub.sections,
        },
      });
      subjectMap.set(sub.code, created.id);
    }

    const facultyMap = new Map<string, string>();
    for (const m of OFFICIAL_MAPPINGS) {
      if (!facultyMap.has(m.facultyName)) {
        const username = slugifyFaculty(m.facultyName);
        const existing = await tx.user.findUnique({ where: { username } });
        if (existing) {
          facultyMap.set(m.facultyName, existing.id);
        } else {
          const created = await tx.user.create({
            data: {
              fullName: m.facultyName,
              username,
              email: `${username}@rgmcet.edu.in`,
              passwordHash: placeholderHash,
              role: 'FACULTY',
              isActive: false, // Pending admin activation
            },
          });
          facultyMap.set(m.facultyName, created.id);
        }
      }
    }

    for (const m of OFFICIAL_MAPPINGS) {
      await tx.facultySubjectMapping.upsert({
        where: {
          subjectId_cohortId_sectionId: {
            subjectId: subjectMap.get(m.subjectCode)!,
            cohortId: cohort.id,
            sectionId: sectionMap.get(m.section)!,
          },
        },
        update: { facultyUserId: facultyMap.get(m.facultyName)!, isActive: true },
        create: {
          facultyUserId: facultyMap.get(m.facultyName)!,
          subjectId: subjectMap.get(m.subjectCode)!,
          cohortId: cohort.id,
          sectionId: sectionMap.get(m.section)!,
        },
      });
    }
  }, { timeout: 60000, maxWait: 10000 });

  const etRooms = [
    { roomNumber: '3010', section: 'A1' },
    { roomNumber: '3020', section: 'A2' },
    { roomNumber: '3030', section: 'A3' },
    { roomNumber: '3040', section: 'A4' },
    { roomNumber: '3050', section: 'A5' },
    { roomNumber: '3060', section: 'A6' },
  ];

  for (const r of etRooms) {
    const existingRoom = await prisma.classroom.findUnique({ where: { roomNumber: r.roomNumber } });
    if (!existingRoom) {
      await createClassroomWithSeats({
        name: `ET Block Room ${r.roomNumber}`,
        roomNumber: r.roomNumber,
        block: 'ET BLOCK',
        floor: '3rd Floor',
        rows: 5,
        benchesPerRow: 3,
        chairsPerBench: 5,
        disabledSeatCodes: [],
      });
    }
    const room = await prisma.classroom.findUnique({ where: { roomNumber: r.roomNumber } });
    if (room) {
      await prisma.section.updateMany({
        where: { name: r.section },
        data: { defaultClassroomId: room.id },
      });
    }
  }

  console.log('✅ Official academic structure, 7 subjects, 23 faculty, 30 mappings, and 6 ET Block classrooms initialized.');
}

async function runVerify() {
  await prisma.$queryRaw`SELECT 1`;
  console.log('PostgreSQL Connection: SUCCESS\n');

  const [subjects, faculty, sections, mappings, students, memberships] = await Promise.all([
    prisma.subject.count(),
    prisma.user.count({ where: { role: 'FACULTY' } }),
    prisma.section.count(),
    prisma.facultySubjectMapping.count(),
    prisma.student.count(),
    prisma.rosterMembership.count(),
  ]);

  console.log(`Subjects: ${subjects}`);
  console.log(`Unique Faculty: ${faculty}`);
  console.log(`Sections: ${sections}`);
  console.log(`Total Mappings: ${mappings}`);
  console.log(`Total Unique Students: ${students}`);
  console.log(`Total Roster Memberships: ${memberships}`);
}

const modeArg = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] || 'verify';

(async () => {
  try {
    if (modeArg === 'preview') await runPreview();
    else if (modeArg === 'apply') await runApply();
    else await runVerify();
  } finally {
    await prisma.$disconnect();
  }
})();
