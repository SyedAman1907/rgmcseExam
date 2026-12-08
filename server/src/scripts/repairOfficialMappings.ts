import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, SectionGroup } from '@prisma/client';

const prisma = new PrismaClient();

interface OfficialSubjectDef {
  name: string;
  code: string;
  abbreviation: string;
  applicableSections: string[];
  applicableGroups: SectionGroup[];
  expectedUniqueFacultyCount: number;
  assignments: Record<string, string>;
}

const OFFICIAL_SUBJECTS: OfficialSubjectDef[] = [
  {
    name: 'Machine Learning',
    code: '20503060',
    abbreviation: 'ML',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 5,
    assignments: {
      A1: 'Dr. K. Nageswara Reddy',
      A2: 'Dr. N. Madhusudhana Reddy',
      A3: 'Mrs. P. Sucharitha',
      A4: 'Dr. K. Nageswara Reddy',
      A5: 'Dr. O. Sampath',
      A6: 'Mrs. D. Sravanthi',
    },
  },
  {
    name: 'Cryptography and Network Security',
    code: '203010',
    abbreviation: 'CNS',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 5,
    assignments: {
      A1: 'Ms. S. Tahseen Banu',
      A2: 'Dr. B. Rama Subbaiah',
      A3: 'Mr. G. Rajasekhar Reddy',
      A4: 'Ms. S. Tahseen Banu',
      A5: 'Dr. N. Ramanjaneya Reddy',
      A6: 'Ms. K. Jayasri',
    },
  },
  {
    name: 'Cloud Computing',
    code: '2558800',
    abbreviation: 'CC',
    applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 4,
    assignments: {
      A1: 'Mr. P. Naveen Sundar Kumar',
      A2: 'Mr. R. Sreehari Reddy',
      A3: 'Dr. P. Nagaraju',
      A4: 'Mr. P. Naveen Sundar Kumar',
      A5: 'Mr. R. Sreehari Reddy',
      A6: 'Mr. K. Viswanath',
    },
  },
  {
    name: 'DevOps',
    code: '201040',
    abbreviation: 'DOP',
    applicableSections: ['A1', 'A2', 'A4', 'A5'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 4,
    assignments: {
      A1: 'Dr. S. Subbalakshmi',
      A2: 'Mr. B. V. Chandra Sekhar',
      A4: 'Mr. V. Uday Kumar',
      A5: 'Mr. L. Bhavani Shankar',
    },
  },
  {
    name: 'Introduction to Cyber Security',
    code: '201090',
    abbreviation: 'ICS',
    applicableSections: ['A3', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 2,
    assignments: {
      A3: 'Dr. M. Sravan Kumar Reddy',
      A6: 'Dr. N. Madhusudhana Reddy',
    },
  },
  {
    name: 'Natural Language Processing',
    code: '201060',
    abbreviation: 'NLP',
    applicableSections: ['A1', 'A2', 'A4', 'A5'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 3,
    assignments: {
      A1: 'Dr. P. Sreedevi',
      A2: 'Mr. B. Rameswara Reddy',
      A4: 'Dr. P. Sreedevi',
      A5: 'Dr. S. Subbalakshmi',
    },
  },
  {
    name: 'Software Project Management',
    code: '201080',
    abbreviation: 'SPM',
    applicableSections: ['A3', 'A6'],
    applicableGroups: ['GROUP_A', 'GROUP_B'],
    expectedUniqueFacultyCount: 2,
    assignments: {
      A3: 'Dr. M. Ayyavaraiah',
      A6: 'Mr. M. Ravi Kumar',
    },
  },
];

function normalizeName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\.(?=[A-Za-z])/g, '. ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function slugifyFaculty(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

async function resolveCohort() {
  const cohort = await prisma.academicCohort.findFirst({
    where: { isActive: true },
    include: { academicYear: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!cohort) {
    throw new Error('No active AcademicCohort found in database. Create AcademicYear & AcademicCohort first.');
  }
  return cohort;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--apply') ? 'apply' : args.has('--verify') ? 'verify' : 'preview';

  console.log(`[repairOfficialMappings] Mode: ${mode.toUpperCase()}`);

  const cohort = await resolveCohort();
  console.log(
    `[cohort] ${cohort.academicYear.name} | ${cohort.studentYear} ${cohort.semester} (${cohort.id})`
  );

  const [sections, subjects, facultyUsers, existingMappings] = await Promise.all([
    prisma.section.findMany({ where: { isActive: true } }),
    prisma.subject.findMany({ where: { cohortId: cohort.id } }),
    prisma.user.findMany({ where: { role: 'FACULTY' } }),
    prisma.facultySubjectMapping.findMany({
      where: { cohortId: cohort.id },
      include: {
        faculty: { select: { id: true, fullName: true } },
        subject: { select: { id: true, code: true, abbreviation: true } },
        section: { select: { id: true, name: true, group: true } },
      },
    }),
  ]);

  const sectionByName = new Map(sections.map((s) => [s.name.toUpperCase(), s]));
  const subjectByCode = new Map(subjects.map((s) => [s.code.toUpperCase(), s]));
  const facultyByNormName = new Map<string, typeof facultyUsers>();
  for (const f of facultyUsers) {
    const key = normalizeName(f.fullName);
    const list = facultyByNormName.get(key) ?? [];
    list.push(f);
    facultyByNormName.set(key, list);
  }

  let mismatches = 0;
  let updates = 0;
  let creates = 0;
  const defaultPasswordHash = mode === 'apply' ? await bcrypt.hash('Faculty@2026', 12) : '';

  for (const def of OFFICIAL_SUBJECTS) {
    let subject = subjectByCode.get(def.code.toUpperCase());
    if (!subject) {
      mismatches++;
      console.log(`  [MISSING SUBJECT] ${def.abbreviation} (${def.code}) - ${def.name}`);
      if (mode === 'apply') {
        subject = await prisma.subject.create({
          data: {
            name: def.name,
            code: def.code,
            abbreviation: def.abbreviation,
            cohortId: cohort.id,
            department: 'CSE',
            applicableGroups: def.applicableGroups,
            applicableSections: def.applicableSections,
            isActive: true,
          },
        });
        subjectByCode.set(def.code.toUpperCase(), subject);
        creates++;
      }
    } else if (
      !subject.isActive ||
      subject.abbreviation !== def.abbreviation ||
      JSON.stringify([...subject.applicableSections].sort()) !== JSON.stringify([...def.applicableSections].sort())
    ) {
      mismatches++;
      console.log(`  [SUBJECT METADATA DRIFT] ${def.abbreviation} (${def.code})`);
      if (mode === 'apply') {
        subject = await prisma.subject.update({
          where: { id: subject.id },
          data: {
            name: def.name,
            abbreviation: def.abbreviation,
            applicableGroups: def.applicableGroups,
            applicableSections: def.applicableSections,
            isActive: true,
          },
        });
        updates++;
      }
    }

    for (const [sectionName, expectedFacultyName] of Object.entries(def.assignments)) {
      const section = sectionByName.get(sectionName);
      if (!section) {
        throw new Error(`Missing section ${sectionName} in database.`);
      }

      const normFaculty = normalizeName(expectedFacultyName);
      const matchedFacultyList = facultyByNormName.get(normFaculty) ?? [];
      if (matchedFacultyList.length > 1) {
        throw new Error(
          `Ambiguous faculty match for "${expectedFacultyName}": ${matchedFacultyList.map((f) => f.id).join(', ')}`
        );
      }

      let faculty = matchedFacultyList[0];
      if (!faculty) {
        mismatches++;
        console.log(`  [MISSING FACULTY] ${expectedFacultyName}`);
        if (mode === 'apply') {
          const slug = slugifyFaculty(expectedFacultyName);
          faculty = await prisma.user.create({
            data: {
              email: `${slug}@rgmcet.edu.in`,
              username: slug,
              passwordHash: defaultPasswordHash,
              fullName: expectedFacultyName,
              role: 'FACULTY',
              department: 'CSE',
              designation: 'Assistant Professor',
              isActive: true,
            },
          });
          facultyByNormName.set(normFaculty, [faculty]);
          creates++;
        }
      }

      if (!subject || !faculty) continue;

      const existing = existingMappings.find(
        (m) => m.subjectId === subject!.id && m.sectionId === section.id && m.cohortId === cohort.id
      );

      if (!existing) {
        mismatches++;
        console.log(`  [MISSING MAPPING] ${def.abbreviation} | ${sectionName} -> ${expectedFacultyName}`);
        if (mode === 'apply') {
          await prisma.facultySubjectMapping.create({
            data: {
              facultyUserId: faculty.id,
              subjectId: subject.id,
              cohortId: cohort.id,
              sectionId: section.id,
              isActive: true,
            },
          });
          creates++;
        }
      } else if (existing.facultyUserId !== faculty.id || !existing.isActive) {
        mismatches++;
        console.log(
          `  [MAPPING DRIFT] ${def.abbreviation} | ${sectionName}: was "${existing.faculty.fullName}" (active=${existing.isActive}), expected "${expectedFacultyName}"`
        );
        if (mode === 'apply') {
          await prisma.facultySubjectMapping.update({
            where: { id: existing.id },
            data: { facultyUserId: faculty.id, isActive: true },
          });
          updates++;
        }
      }
    }
  }

  // Verify aggregate counts against database
  const activeMappings = await prisma.facultySubjectMapping.findMany({
    where: { cohortId: cohort.id, isActive: true },
    include: {
      subject: { select: { id: true, code: true, abbreviation: true } },
      section: { select: { id: true, name: true, group: true } },
      faculty: { select: { id: true, fullName: true } },
    },
  });

  const groupACount = activeMappings.filter((m) => m.section.group === 'GROUP_A').length;
  const groupBCount = activeMappings.filter((m) => m.section.group === 'GROUP_B').length;

  console.log(`\n[summary] Active mappings: ${activeMappings.length}/30 (Group A: ${groupACount}/15, Group B: ${groupBCount}/15)`);

  for (const def of OFFICIAL_SUBJECTS) {
    const subMaps = activeMappings.filter((m) => m.subject.code === def.code);
    const uniqueFaculty = new Set(subMaps.map((m) => m.facultyUserId)).size;
    const expectedTotal = Object.keys(def.assignments).length;
    const ok = subMaps.length === expectedTotal && uniqueFaculty === def.expectedUniqueFacultyCount;
    console.log(
      `  ${ok ? 'OK' : 'FAIL'} ${def.abbreviation.padEnd(4)} (${def.code}): ${subMaps.length}/${expectedTotal} sections, ${uniqueFaculty}/${def.expectedUniqueFacultyCount} unique faculty`
    );
    if (!ok) mismatches++;
  }

  if (mode === 'apply') {
    console.log(`\n[applied] creates=${creates}, updates=${updates}`);
  }

  if (mode === 'verify' && (mismatches > 0 || activeMappings.length !== 30 || groupACount !== 15 || groupBCount !== 15)) {
    console.error(`\n[verify] FAILED with ${mismatches} mismatch(es).`);
    process.exitCode = 1;
  } else {
    console.log(`\n[${mode}] Completed cleanly (mismatches=${mismatches}).`);
  }
}

main()
  .catch((err) => {
    console.error('[repairOfficialMappings] Fatal error:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
