import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SectionGroup } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

interface SecondYearSubjectDef {
  name: string;
  code: string;
  abbreviation: string;
  applicableSections: string[];
  applicableGroups: SectionGroup[];
  assignments: Record<string, string>;
}

export const SECOND_YEAR_SUBJECTS: SecondYearSubjectDef[] = [
  {
    name: 'DTI (Provisional)',
    code: '22-DTI-TEMP',
    abbreviation: 'DTI',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    assignments: {
      A1: 'Dr. R. Raja Kumar',
      A2: 'Dr. G. Sunil Vijaya Kumar',
      A3: 'Ms. D. Sravanthi',
      A4: 'Mr. K. Viswanath',
      A5: 'Mr. A. Ramesh',
      A6: 'Mr. L. Bhavani Shankar',
    },
  },
  {
    name: 'SE (Provisional)',
    code: '22-SE-TEMP',
    abbreviation: 'SE',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    assignments: {
      A1: 'Dr. K. Narasimhulu',
      A2: 'Dr. M. Ayyavaraiah',
      A3: 'Dr. P. Nagaraju',
      A4: 'Dr. K. Narasimhulu',
      A5: 'Ms. K. Lakshmi Rupa',
      A6: 'Mr. M Ravi Kumar',
    },
  },
  {
    name: 'OS (Provisional)',
    code: '22-OS-TEMP',
    abbreviation: 'OS',
    applicableSections: ['A1', 'A2', 'A3'],
    applicableGroups: ['GROUP_A'],
    assignments: {
      A1: 'Dr. B. Rama Subbaiah',
      A2: 'Mr. C. Hrishikesava Reddy',
      A3: 'Mr. C. Hrishikesava Reddy',
    },
  },
  {
    name: 'AIT (Provisional)',
    code: '22-AIT-TEMP',
    abbreviation: 'AIT',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    assignments: {
      A1: 'Mr. K. Janardhan',
      A2: 'Ms. B. Swetha',
      A3: 'Ms. S. Rubia Parveen',
      A4: 'Mr. V. Udaya Kumar',
      A5: 'Mr. P. Lakshmi Narayana Reddy',
      A6: 'Mr. B. Rameswara Reddy',
    },
  },
  {
    name: 'DBMS (Provisional)',
    code: '22-DBMS-TEMP',
    abbreviation: 'DBMS',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    assignments: {
      A1: 'Ms. Y. Durga Tejaswi',
      A2: 'Ms. K. Jayasri',
      A3: 'Ms. V. Shobhitha',
      A4: 'Ms. Y. Durga Tejaswi',
      A5: 'Ms. V. Shobhitha',
      A6: 'Dr. O. Sampath',
    },
  },
];

function normalizePersonName(name: string): string {
  return name
    .trim()
    .replace(/^(dr|mr|mrs|ms)\.?\s+/i, '')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function slugifyEmail(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

async function resolveSecondYearCohort() {
  const defaultAy =
    (await prisma.academicYear.findFirst({ where: { isDefault: true }, orderBy: { createdAt: 'asc' } })) ??
    (await prisma.academicYear.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }));
  if (!defaultAy) {
    throw new AppError(404, 'ACADEMIC_YEAR_NOT_FOUND', 'No active Academic Year found.');
  }

  let cohort = await prisma.academicCohort.findFirst({
    where: { academicYearId: defaultAy.id, studentYear: 'II_YEAR', semester: 'II_SEMESTER' },
  });
  if (!cohort) {
    cohort = await prisma.academicCohort.create({
      data: {
        academicYearId: defaultAy.id,
        studentYear: 'II_YEAR',
        semester: 'II_SEMESTER',
        isActive: true,
      },
    });
  }
  return cohort;
}

export async function setupSecondYearSubjectsAndMappings() {
  const cohort = await resolveSecondYearCohort();
  const [sections, facultyUsers] = await Promise.all([
    prisma.section.findMany({ where: { isActive: true } }),
    prisma.user.findMany({ where: { role: 'FACULTY' } }),
  ]);

  const sectionByName = new Map(sections.map((s) => [s.name.toUpperCase(), s]));
  const facultyByNorm = new Map<string, typeof facultyUsers>();
  for (const f of facultyUsers) {
    const key = normalizePersonName(f.fullName);
    const list = facultyByNorm.get(key) ?? [];
    list.push(f);
    facultyByNorm.set(key, list);
  }

  const defaultPassHash = await bcrypt.hash('Faculty@2026', 12);
  let subjectsCreated = 0;
  let facultyCreated = 0;
  let mappingsUpserted = 0;

  for (const def of SECOND_YEAR_SUBJECTS) {
    let subject = await prisma.subject.findFirst({
      where: { cohortId: cohort.id, code: def.code },
    });
    if (!subject) {
      subject = await prisma.subject.create({
        data: {
          name: def.name,
          code: def.code,
          abbreviation: def.abbreviation,
          cohortId: cohort.id,
          department: 'Computer Science and Engineering',
          applicableGroups: def.applicableGroups,
          applicableSections: def.applicableSections,
          isActive: true,
        },
      });
      subjectsCreated++;
    }

    for (const [secName, facName] of Object.entries(def.assignments)) {
      const section = sectionByName.get(secName);
      if (!section) {
        throw new AppError(404, 'SECTION_NOT_FOUND', `Section ${secName} not found.`);
      }

      const norm = normalizePersonName(facName);
      const matches = facultyByNorm.get(norm) ?? [];
      if (matches.length > 1) {
        throw new AppError(
          409,
          'AMBIGUOUS_FACULTY_MATCH',
          `Multiple existing faculty records match "${facName}": ${matches.map((m) => m.fullName).join(', ')}`
        );
      }

      let faculty = matches[0];
      if (!faculty) {
        const slug = slugifyEmail(facName);
        faculty = await prisma.user.create({
          data: {
            email: `${slug}@rgmcet.edu.in`,
            username: `${slug}.${crypto.randomBytes(2).toString('hex')}`,
            passwordHash: defaultPassHash,
            fullName: facName,
            role: 'FACULTY',
            department: 'Computer Science and Engineering',
            designation: 'Assistant Professor',
            isActive: true,
          },
        });
        facultyByNorm.set(norm, [faculty]);
        facultyCreated++;
      }

      await prisma.facultySubjectMapping.upsert({
        where: {
          subjectId_cohortId_sectionId: {
            subjectId: subject.id,
            cohortId: cohort.id,
            sectionId: section.id,
          },
        },
        update: { facultyUserId: faculty.id, isActive: true },
        create: {
          facultyUserId: faculty.id,
          subjectId: subject.id,
          cohortId: cohort.id,
          sectionId: section.id,
          isActive: true,
        },
      });
      mappingsUpserted++;
    }
  }

  return {
    cohortId: cohort.id,
    subjectsCreated,
    facultyCreated,
    mappingsUpserted,
  };
}

const FIRST_NAMES = [
  'Aarav', 'Bhavana', 'Charan', 'Divya', 'Eshwar', 'Farhan', 'Gayathri', 'Harsha',
  'Ishaan', 'Jahnavi', 'Karthik', 'Lavanya', 'Manoj', 'Nandini', 'Omkar', 'Pranathi',
  'Raghav', 'Sahithi', 'Tarun', 'Ujwala', 'Varun', 'Yamini', 'Zoya', 'Akhil',
];

const LAST_NAMES = [
  'Reddy', 'Sharma', 'Naidu', 'Rao', 'Verma', 'Goud', 'Yadav', 'Prasad',
  'Kulkarni', 'Murthy', 'Sastry', 'Choudhary', 'Babu', 'Devi', 'Varma', 'Patel',
  'Mandal', 'Srinivas',
];

function buildSynthetic22Roster() {
  const sectionNames = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] as const;
  const rows: Array<{
    registrationNumber: string;
    fullName: string;
    sectionName: string;
    group: SectionGroup;
    admissionType: 'REGULAR' | 'LATERAL';
  }> = [];

  // 384 Regular students (64 per section): 25091A0501 .. 25091A05DB (Group A), 25091A05DC .. (Group B)
  const groupARegSuffixes: string[] = [];
  for (let i = 1; i <= 192; i++) {
    // 01..99 numeric then A0..DB base-36 (valid 2-char alphanumeric <= DB)
    const val = i <= 99 ? String(i).padStart(2, '0') : (parseInt('A0', 36) + (i - 100)).toString(36).toUpperCase();
    groupARegSuffixes.push(val);
  }
  const groupBRegSuffixes: string[] = [];
  const dcVal = parseInt('DC', 36);
  for (let i = 0; i < 192; i++) {
    groupBRegSuffixes.push((dcVal + i).toString(36).toUpperCase());
  }

  const allRegSuffixes = [...groupARegSuffixes, ...groupBRegSuffixes];
  for (let sIdx = 0; sIdx < 6; sIdx++) {
    const secName = sectionNames[sIdx];
    const group: SectionGroup = sIdx < 3 ? 'GROUP_A' : 'GROUP_B';
    const regSlice = allRegSuffixes.slice(sIdx * 64, (sIdx + 1) * 64);
    regSlice.forEach((suf, idx) => {
      const nIdx = sIdx * 72 + idx;
      rows.push({
        registrationNumber: `25091A05${suf}`,
        fullName: `${FIRST_NAMES[nIdx % FIRST_NAMES.length]} ${LAST_NAMES[(nIdx * 3) % LAST_NAMES.length]} (Mock 2-2)`,
        sectionName: secName,
        group,
        admissionType: 'REGULAR',
      });
    });

    // 8 Lateral Entry students per section (26095A0501 .. 26095A0548)
    for (let l = 1; l <= 8; l++) {
      const latNum = sIdx * 8 + l;
      const nIdx = sIdx * 72 + 64 + (l - 1);
      rows.push({
        registrationNumber: `26095A05${String(latNum).padStart(2, '0')}`,
        fullName: `${FIRST_NAMES[(nIdx + 5) % FIRST_NAMES.length]} ${LAST_NAMES[(nIdx * 5) % LAST_NAMES.length]} (Mock 2-2)`,
        sectionName: secName,
        group,
        admissionType: 'LATERAL',
      });
    }
  }

  return rows;
}

export async function generateSecondYearMockData() {
  const setupRes = await setupSecondYearSubjectsAndMappings();
  const cohortId = setupRes.cohortId;

  const [sections, mappings] = await Promise.all([
    prisma.section.findMany({ where: { isActive: true } }),
    prisma.facultySubjectMapping.findMany({
      where: { cohortId, isActive: true },
      include: { section: { select: { name: true } } },
    }),
  ]);
  const sectionByName = new Map(sections.map((s) => [s.name.toUpperCase(), s]));
  const roster = buildSynthetic22Roster();

  // Upsert 432 mock students in batch
  await prisma.student.createMany({
    data: roster.map((r) => ({
      registrationNumber: r.registrationNumber,
      fullName: r.fullName,
      department: 'Computer Science and Engineering',
      isActive: true,
      isTestRecord: true,
    })),
    skipDuplicates: true,
  });

  const dbStudents = await prisma.student.findMany({
    where: { registrationNumber: { in: roster.map((r) => r.registrationNumber) } },
    select: { id: true, registrationNumber: true },
  });
  const studentIdByReg = new Map(dbStudents.map((s) => [s.registrationNumber, s.id]));

  // Upsert StudentEnrollment for 2-2 cohort
  await prisma.studentEnrollment.createMany({
    data: roster.map((r) => ({
      studentId: studentIdByReg.get(r.registrationNumber)!,
      cohortId,
      sectionId: sectionByName.get(r.sectionName)!.id,
      group: r.group,
    })),
    skipDuplicates: true,
  });

  // Create subject-specific RosterMemberships for each active 2-2 mapping (OS only A1..A3, others A1..A6)
  const membershipData: Array<{ mappingId: string; studentId: string; isTestRecord: boolean }> = [];
  for (const m of mappings) {
    const secStudents = roster.filter((r) => r.sectionName === m.section.name);
    for (const s of secStudents) {
      const studentId = studentIdByReg.get(s.registrationNumber);
      if (studentId) {
        membershipData.push({ mappingId: m.id, studentId, isTestRecord: true });
      }
    }
  }

  await prisma.rosterMembership.createMany({
    data: membershipData,
    skipDuplicates: true,
  });

  return {
    ...setupRes,
    totalMockStudents: roster.length,
    regularStudents: roster.filter((r) => r.admissionType === 'REGULAR').length,
    lateralStudents: roster.filter((r) => r.admissionType === 'LATERAL').length,
    enrollmentsCreated: roster.length,
    rosterMembershipsLinked: membershipData.length,
  };
}

export async function previewSecondYearMockData() {
  const cohort = await resolveSecondYearCohort();
  const [subjects, mappings, enrollments] = await Promise.all([
    prisma.subject.findMany({
      where: { cohortId: cohort.id, isActive: true },
      orderBy: { abbreviation: 'asc' },
    }),
    prisma.facultySubjectMapping.findMany({
      where: { cohortId: cohort.id, isActive: true },
      include: {
        subject: { select: { abbreviation: true, code: true } },
        section: { select: { name: true, group: true } },
        _count: { select: { rosterMemberships: true } },
      },
    }),
    prisma.studentEnrollment.findMany({
      where: { cohortId: cohort.id, student: { isTestRecord: true, isActive: true } },
      include: {
        student: { select: { registrationNumber: true, fullName: true } },
        section: { select: { name: true } },
      },
    }),
  ]);

  const regularCount = enrollments.filter((e) => e.student.registrationNumber.startsWith('25091A05')).length;
  const lateralCount = enrollments.filter((e) => e.student.registrationNumber.startsWith('26095A05')).length;
  const sectionCounts: Record<string, number> = {};
  for (const e of enrollments) {
    sectionCounts[e.section.name] = (sectionCounts[e.section.name] ?? 0) + 1;
  }

  return {
    cohortId: cohort.id,
    subjectCount: subjects.length,
    mappingCount: mappings.length,
    totalMockStudents: enrollments.length,
    regularStudents: regularCount,
    lateralStudents: lateralCount,
    groupACount: enrollments.filter((e) => e.group === 'GROUP_A').length,
    groupBCount: enrollments.filter((e) => e.group === 'GROUP_B').length,
    sectionCounts,
    subjects: subjects.map((s) => ({
      id: s.id,
      abbreviation: s.abbreviation,
      code: s.code,
      name: s.name,
      mappings: mappings.filter((m) => m.subjectId === s.id).length,
    })),
    sampleStudents: enrollments.slice(0, 6).map((e) => ({
      registrationNumber: e.student.registrationNumber,
      fullName: e.student.fullName,
      section: e.section.name,
    })),
  };
}

export async function deleteSecondYearMockData() {
  const cohort = await resolveSecondYearCohort();
  const mockStudents = await prisma.student.findMany({
    where: {
      isTestRecord: true,
      OR: [
        { registrationNumber: { startsWith: '25091A05' } },
        { registrationNumber: { startsWith: '26095A05' } },
      ],
    },
    select: { id: true },
  });
  const studentIds = mockStudents.map((s) => s.id);

  return prisma.$transaction(async (tx) => {
    const removedExams = await tx.examination.deleteMany({
      where: { cohortId: cohort.id, isTestRecord: true },
    });
    const removedMemberships = await tx.rosterMembership.deleteMany({
      where: {
        OR: [
          { isTestRecord: true, mapping: { cohortId: cohort.id } },
          ...(studentIds.length > 0 ? [{ studentId: { in: studentIds } }] : []),
        ],
      },
    });
    const removedEnrollments = await tx.studentEnrollment.deleteMany({
      where: {
        cohortId: cohort.id,
        ...(studentIds.length > 0 ? { studentId: { in: studentIds } } : { student: { isTestRecord: true } }),
      },
    });
    const removedStudents =
      studentIds.length > 0
        ? await tx.student.deleteMany({
            where: {
              id: { in: studentIds },
              isTestRecord: true,
              seatingAllocations: { none: {} },
            },
          })
        : { count: 0 };

    return {
      removedExams: removedExams.count,
      removedMemberships: removedMemberships.count,
      removedEnrollments: removedEnrollments.count,
      removedStudents: removedStudents.count,
    };
  });
}
