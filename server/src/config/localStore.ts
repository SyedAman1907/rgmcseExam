import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { DEV_72_STUDENTS } from './devSeed72.js';
import { computeSeatingAllocation, SeatNode, AdjacencyEdge } from '../services/seatingEngine.js';

export interface LocalUser {
  id: string;
  email: string;
  username: string;
  passwordHash: string;
  fullName: string;
  role: 'ADMIN' | 'FACULTY';
  facultyId: string | null;
  department: string;
  designation: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface LocalAcademicYear {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
}

export interface LocalCohort {
  id: string;
  academicYearId: string;
  studentYear: 'I_YEAR' | 'II_YEAR' | 'III_YEAR' | 'IV_YEAR';
  semester: 'I_SEMESTER' | 'II_SEMESTER';
  regulation: string;
  batch: string;
  isActive: boolean;
}

export interface LocalSection {
  id: string;
  name: string;
  group: 'GROUP_A' | 'GROUP_B';
  department: string;
  defaultClassroomRoomNumber: string | null;
  isActive: boolean;
}

export interface LocalSubject {
  id: string;
  name: string;
  code: string;
  abbreviation: string;
  cohortId: string;
  applicableGroups: ('GROUP_A' | 'GROUP_B')[];
  applicableSections: string[];
  isActive: boolean;
}

export interface LocalFacultyMapping {
  id: string;
  facultyUserId: string;
  subjectId: string;
  cohortId: string;
  sectionId: string;
  isActive: boolean;
  isTestRecord?: boolean;
}

export interface LocalStudent {
  id: string;
  registrationNumber: string;
  fullName: string;
  cohortId: string;
  group: 'GROUP_A' | 'GROUP_B';
  isActive: boolean;
  isTestRecord?: boolean;
}

export interface LocalRosterMembership {
  id: string;
  mappingId: string;
  studentId: string;
  isTestRecord?: boolean;
}

export interface LocalClassroomSeat {
  id: string;
  classroomId: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  isDisabled: boolean;
}

export interface LocalClassroom {
  id: string;
  name: string;
  roomNumber: string;
  block: string;
  floor: string;
  rows: number;
  benchesPerRow: number;
  chairsPerBench: number;
  totalCapacity: number;
  usableCapacity: number;
  defaultSection: string | null;
  layoutConfirmed: boolean;
  isActive: boolean;
  seats: LocalClassroomSeat[];
}

export type LocalExamStatus =
  | 'DRAFT'
  | 'ALLOCATED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'RETURNED_FOR_CORRECTION'
  | 'SCHEDULED'
  | 'PUBLISHED'
  | 'ONGOING'
  | 'COMPLETED'
  | 'CANCELLED';

export interface LocalSeatingAllocation {
  id: string;
  examinationId: string;
  versionNumber: number;
  studentId: string;
  registrationNumber: string;
  studentName: string;
  sectionId: string;
  sectionName: string;
  classroomId: string;
  roomNumber: string;
  seatId: string;
  row: number;
  bench: number;
  chair: number;
  seatCode: string;
  questionPaperSet: 'SET_A' | 'SET_B' | 'SET_C';
  attendanceStatus: 'NOT_MARKED' | 'PRESENT' | 'ABSENT';
}

export interface LocalExamination {
  id: string;
  cohortId: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  title: string;
  examType: string;
  examDate: string;
  session: 'AM' | 'PM';
  startTime: string;
  endTime: string;
  publicationTime: string;
  visibilityEndTime: string;
  status: LocalExamStatus;
  publicationConfirmed: boolean;
  group: 'GROUP_A' | 'GROUP_B' | 'BOTH';
  sectionIds: string[];
  sectionNames: string[];
  facultyUserId: string;
  facultyName: string;
  classroomIds: string[];
  roomNumbers: string[];
  studentCount: number;
  setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  instructions?: string;
  rejectionReason?: string;
  cancelReason?: string;
  createdById: string;
  isTestRecord?: boolean;
  createdAt: string;
  updatedAt: string;
  allocations: LocalSeatingAllocation[];
  versionHistory: Array<{
    versionNumber: number;
    generatedAt: string;
    generatedBy: string;
    seed: string;
    setDistribution: Record<'SET_A' | 'SET_B' | 'SET_C', number>;
  }>;
}

export interface LocalAuditLog {
  id: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details?: string;
  status: 'SUCCESS' | 'FAILURE';
  createdAt: string;
}

export interface LocalRefreshToken {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface LocalStoreData {
  users: LocalUser[];
  refreshTokens: LocalRefreshToken[];
  academicYears: LocalAcademicYear[];
  cohorts: LocalCohort[];
  sections: LocalSection[];
  subjects: LocalSubject[];
  mappings: LocalFacultyMapping[];
  students: LocalStudent[];
  rosterMemberships: LocalRosterMembership[];
  classrooms: LocalClassroom[];
  examinations: LocalExamination[];
  auditLogs: LocalAuditLog[];
  settings: {
    academicYear: string;
    defaultPublicationMinutes: number;
    studentVisibilityMinutes: number;
  };
}

const STORE_FILE = path.resolve(process.cwd(), 'data', 'private', 'dev-store.json');

export function buildClassroomSeats(
  classroomId: string,
  rows: number,
  benchesPerRow: number,
  chairsPerBench: number,
  disabledCodes: string[] = []
): LocalClassroomSeat[] {
  const disabledSet = new Set(disabledCodes);
  const seats: LocalClassroomSeat[] = [];
  for (let r = 1; r <= rows; r++) {
    for (let b = 1; b <= benchesPerRow; b++) {
      for (let c = 1; c <= chairsPerBench; c++) {
        const seatCode = `R${r}-B${b}-C${c}`;
        seats.push({
          id: `${classroomId}-${seatCode}`,
          classroomId,
          row: r,
          bench: b,
          chair: c,
          seatCode,
          isDisabled: disabledSet.has(seatCode),
        });
      }
    }
  }
  return seats;
}

export function buildAdjacenciesFromSeats(seats: LocalClassroomSeat[]): AdjacencyEdge[] {
  const map = new Map<string, string>();
  for (const s of seats) {
    if (!s.isDisabled) map.set(`${s.row}-${s.bench}-${s.chair}`, s.id);
  }
  const edges: AdjacencyEdge[] = [];
  for (const s of seats) {
    if (s.isDisabled) continue;
    const right = map.get(`${s.row}-${s.bench}-${s.chair + 1}`);
    if (right) edges.push({ seatId: s.id, adjacentSeatId: right });
    const back = map.get(`${s.row + 1}-${s.bench}-${s.chair}`);
    if (back) edges.push({ seatId: s.id, adjacentSeatId: back });
  }
  return edges;
}

function createInitialStore(): LocalStoreData {
  const adminHash = bcrypt.hashSync(process.env.ADMIN_PASSWORD || 'admin@2026', 10);
  const facultyHash = bcrypt.hashSync('faculty@2026', 10);

  const ayId = 'ay-2026-2027';
  const cohortId = 'cohort-3-2-2026';

  const adminUser: LocalUser = {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'admin@rgmcet.edu.in',
    username: 'Admin@rgmcet.edu.in',
    passwordHash: adminHash,
    fullName: process.env.ADMIN_NAME || 'Exam Controller',
    role: 'ADMIN',
    facultyId: null,
    department: 'Computer Science and Engineering',
    designation: 'Controller of Examinations',
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  const facultyUser: LocalUser = {
    id: '00000000-0000-0000-0000-000000000002',
    email: 'faculty@rgmcet.edu.in',
    username: 'faculty@rgmcet.edu.in',
    passwordHash: facultyHash,
    fullName: 'Mr. P. Naveen Sundar Kumar',
    role: 'FACULTY',
    facultyId: 'FAC-CSE-011',
    department: 'Computer Science and Engineering',
    designation: 'Assistant Professor',
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  const extraFacultyNames = [
    { name: 'Dr. K. Nageswara Reddy', id: 'FAC-CSE-001', desig: 'Professor & HOD' },
    { name: 'Dr. N. Madhusudhana Reddy', id: 'FAC-CSE-002', desig: 'Professor' },
    { name: 'Mrs. P. Sucharitha', id: 'FAC-CSE-003', desig: 'Assistant Professor' },
    { name: 'Dr. O. Sampath', id: 'FAC-CSE-004', desig: 'Associate Professor' },
    { name: 'Mrs. D. Sravanthi', id: 'FAC-CSE-005', desig: 'Assistant Professor' },
    { name: 'Ms. S. Tahseen Banu', id: 'FAC-CSE-006', desig: 'Assistant Professor' },
    { name: 'Dr. B. Rama Subbaiah', id: 'FAC-CSE-007', desig: 'Associate Professor' },
    { name: 'Mr. G. Rajasekhar Reddy', id: 'FAC-CSE-008', desig: 'Assistant Professor' },
    { name: 'Dr. N. Ramanjaneya Reddy', id: 'FAC-CSE-009', desig: 'Associate Professor' },
    { name: 'Ms. K. Jayasri', id: 'FAC-CSE-010', desig: 'Assistant Professor' },
    { name: 'Mr. R. Sreehari Reddy', id: 'FAC-CSE-012', desig: 'Assistant Professor' },
    { name: 'Dr. P. Nagaraju', id: 'FAC-CSE-013', desig: 'Associate Professor' },
    { name: 'Mr. K. Viswanath', id: 'FAC-CSE-014', desig: 'Assistant Professor' },
    { name: 'Dr. S. Subbalakshmi', id: 'FAC-CSE-015', desig: 'Professor' },
    { name: 'Mr. B. V. Chandra Sekhar', id: 'FAC-CSE-016', desig: 'Assistant Professor' },
    { name: 'Mr. V. Uday Kumar', id: 'FAC-CSE-017', desig: 'Assistant Professor' },
    { name: 'Mr. L. Bhavani Shankar', id: 'FAC-CSE-018', desig: 'Assistant Professor' },
    { name: 'Dr. M. Sravan Kumar Reddy', id: 'FAC-CSE-019', desig: 'Associate Professor' },
    { name: 'Dr. P. Sreedevi', id: 'FAC-CSE-020', desig: 'Professor' },
    { name: 'Mr. B. Rameswara Reddy', id: 'FAC-CSE-021', desig: 'Assistant Professor' },
    { name: 'Dr. M. Ayyavaraiah', id: 'FAC-CSE-022', desig: 'Associate Professor' },
    { name: 'Mr. M. Ravi Kumar', id: 'FAC-CSE-023', desig: 'Assistant Professor' },
  ];

  const extraFacultyUsers: LocalUser[] = extraFacultyNames.map((f, i) => {
    const slug = f.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');
    return {
      id: `00000000-0000-0000-0000-0000000001${String(i + 1).padStart(2, '0')}`,
      email: `${slug}@rgmcet.edu.in`,
      username: slug,
      passwordHash: facultyHash,
      fullName: f.name,
      role: 'FACULTY',
      facultyId: f.id,
      department: 'Computer Science and Engineering',
      designation: f.desig,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
  });

  const allUsers = [adminUser, facultyUser, ...extraFacultyUsers];

  const sections: LocalSection[] = [
    { id: 'sec-A1', name: 'A1', group: 'GROUP_A', department: 'Computer Science and Engineering', defaultClassroomRoomNumber: '3010', isActive: true },
    { id: 'sec-A2', name: 'A2', group: 'GROUP_A', department: 'Computer Science and Engineering', defaultClassroomRoomNumber: '3020', isActive: true },
    { id: 'sec-A3', name: 'A3', group: 'GROUP_A', department: 'Computer Science and Engineering', defaultClassroomRoomNumber: '3030', isActive: true },
    { id: 'sec-A4', name: 'A4', group: 'GROUP_B', department: 'Computer Science and Engineering', defaultClassroomRoomNumber: '3040', isActive: true },
    { id: 'sec-A5', name: 'A5', group: 'GROUP_B', department: 'Computer Science and Engineering', defaultClassroomRoomNumber: '3050', isActive: true },
    { id: 'sec-A6', name: 'A6', group: 'GROUP_B', department: 'Computer Science and Engineering', defaultClassroomRoomNumber: '3060', isActive: true },
  ];

  const subjects: LocalSubject[] = [
    { id: 'sub-ml', name: 'Machine Learning', code: '20503060', abbreviation: 'ML', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'], isActive: true },
    { id: 'sub-cns', name: 'Cryptography and Network Security', code: '203010', abbreviation: 'CNS', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'], isActive: true },
    { id: 'sub-cc', name: 'Cloud Computing', code: '2558800', abbreviation: 'CC', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'], isActive: true },
    { id: 'sub-dop', name: 'DevOps Practices', code: '201040', abbreviation: 'DOP', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A1', 'A2', 'A4', 'A5'], isActive: true },
    { id: 'sub-ics', name: 'Introduction to Cyber Security', code: '201090', abbreviation: 'ICS', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A3', 'A6'], isActive: true },
    { id: 'sub-nlp', name: 'Natural Language Processing', code: '201060', abbreviation: 'NLP', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A1', 'A2', 'A4', 'A5'], isActive: true },
    { id: 'sub-spm', name: 'Software Project Management', code: '201080', abbreviation: 'SPM', cohortId, applicableGroups: ['GROUP_A', 'GROUP_B'], applicableSections: ['A3', 'A6'], isActive: true },
  ];

  const findFacultyId = (name: string) =>
    allUsers.find((u) => u.fullName === name)?.id ?? facultyUser.id;

  const officialMappingPairs: Array<{ subjectId: string; sectionId: string; facultyName: string }> = [
    { subjectId: 'sub-ml', sectionId: 'sec-A1', facultyName: 'Dr. K. Nageswara Reddy' },
    { subjectId: 'sub-ml', sectionId: 'sec-A2', facultyName: 'Dr. N. Madhusudhana Reddy' },
    { subjectId: 'sub-ml', sectionId: 'sec-A3', facultyName: 'Mrs. P. Sucharitha' },
    { subjectId: 'sub-ml', sectionId: 'sec-A4', facultyName: 'Dr. K. Nageswara Reddy' },
    { subjectId: 'sub-ml', sectionId: 'sec-A5', facultyName: 'Dr. O. Sampath' },
    { subjectId: 'sub-ml', sectionId: 'sec-A6', facultyName: 'Mrs. D. Sravanthi' },
    { subjectId: 'sub-cns', sectionId: 'sec-A1', facultyName: 'Ms. S. Tahseen Banu' },
    { subjectId: 'sub-cns', sectionId: 'sec-A2', facultyName: 'Dr. B. Rama Subbaiah' },
    { subjectId: 'sub-cns', sectionId: 'sec-A3', facultyName: 'Mr. G. Rajasekhar Reddy' },
    { subjectId: 'sub-cns', sectionId: 'sec-A4', facultyName: 'Ms. S. Tahseen Banu' },
    { subjectId: 'sub-cns', sectionId: 'sec-A5', facultyName: 'Dr. N. Ramanjaneya Reddy' },
    { subjectId: 'sub-cns', sectionId: 'sec-A6', facultyName: 'Ms. K. Jayasri' },
    { subjectId: 'sub-cc', sectionId: 'sec-A1', facultyName: 'Mr. P. Naveen Sundar Kumar' },
    { subjectId: 'sub-cc', sectionId: 'sec-A2', facultyName: 'Mr. R. Sreehari Reddy' },
    { subjectId: 'sub-cc', sectionId: 'sec-A3', facultyName: 'Dr. P. Nagaraju' },
    { subjectId: 'sub-cc', sectionId: 'sec-A4', facultyName: 'Mr. P. Naveen Sundar Kumar' },
    { subjectId: 'sub-cc', sectionId: 'sec-A5', facultyName: 'Mr. R. Sreehari Reddy' },
    { subjectId: 'sub-cc', sectionId: 'sec-A6', facultyName: 'Mr. K. Viswanath' },
    { subjectId: 'sub-dop', sectionId: 'sec-A1', facultyName: 'Dr. S. Subbalakshmi' },
    { subjectId: 'sub-dop', sectionId: 'sec-A2', facultyName: 'Mr. B. V. Chandra Sekhar' },
    { subjectId: 'sub-dop', sectionId: 'sec-A4', facultyName: 'Mr. V. Uday Kumar' },
    { subjectId: 'sub-dop', sectionId: 'sec-A5', facultyName: 'Mr. L. Bhavani Shankar' },
    { subjectId: 'sub-ics', sectionId: 'sec-A3', facultyName: 'Dr. M. Sravan Kumar Reddy' },
    { subjectId: 'sub-ics', sectionId: 'sec-A6', facultyName: 'Dr. N. Madhusudhana Reddy' },
    { subjectId: 'sub-nlp', sectionId: 'sec-A1', facultyName: 'Dr. P. Sreedevi' },
    { subjectId: 'sub-nlp', sectionId: 'sec-A2', facultyName: 'Mr. B. Rameswara Reddy' },
    { subjectId: 'sub-nlp', sectionId: 'sec-A4', facultyName: 'Dr. P. Sreedevi' },
    { subjectId: 'sub-nlp', sectionId: 'sec-A5', facultyName: 'Dr. S. Subbalakshmi' },
    { subjectId: 'sub-spm', sectionId: 'sec-A3', facultyName: 'Dr. M. Ayyavaraiah' },
    { subjectId: 'sub-spm', sectionId: 'sec-A6', facultyName: 'Mr. M. Ravi Kumar' },
  ];

  const mappings: LocalFacultyMapping[] = officialMappingPairs.map((m) => ({
    id: `map-${m.subjectId}-${m.sectionId}`,
    facultyUserId: findFacultyId(m.facultyName),
    subjectId: m.subjectId,
    cohortId,
    sectionId: m.sectionId,
    isActive: true,
    isTestRecord: false,
  }));

  const students: LocalStudent[] = DEV_72_STUDENTS.map((s) => ({
    id: `stu-${s.registrationNumber}`,
    registrationNumber: s.registrationNumber,
    fullName: s.fullName,
    cohortId,
    group: 'GROUP_A',
    isActive: true,
    isTestRecord: true,
  }));

  const rosterMemberships: LocalRosterMembership[] = students.map((s) => ({
    id: `rm-cc-a1-${s.registrationNumber}`,
    mappingId: 'map-sub-cc-sec-A1',
    studentId: s.id,
    isTestRecord: true,
  }));

  const roomSectionMap: Record<string, string> = {
    '3010': 'A1',
    '3020': 'A2',
    '3030': 'A3',
    '3040': 'A4',
    '3050': 'A5',
    '3060': 'A6',
  };

  const classrooms: LocalClassroom[] = Object.entries(roomSectionMap).map(([roomNumber, sec]) => {
    const id = `room-${roomNumber}`;
    const seats = buildClassroomSeats(id, 5, 3, 5);
    return {
      id,
      name: `ET-${roomNumber}`,
      roomNumber,
      block: 'ET BLOCK',
      floor: '3rd Floor',
      rows: 5,
      benchesPerRow: 3,
      chairsPerBench: 5,
      totalCapacity: seats.length,
      usableCapacity: seats.filter((s) => !s.isDisabled).length,
      defaultSection: sec,
      layoutConfirmed: true,
      isActive: true,
      seats,
    };
  });

  // Initial CC Test Examination for Section A1 in Room 3010
  const room3010 = classrooms[0];
  const seatNodes: SeatNode[] = room3010.seats
    .filter((s) => !s.isDisabled)
    .map((s) => ({
      id: s.id,
      classroomId: room3010.id,
      row: s.row,
      bench: s.bench,
      chair: s.chair,
      seatCode: s.seatCode,
    }));
  const adj = buildAdjacenciesFromSeats(room3010.seats);
  const { allocations: computed, setDistribution } = computeSeatingAllocation({
    students: students.map((s) => ({ studentId: s.id, sectionId: 'sec-A1' })),
    seats: seatNodes,
    adjacencies: adj,
    seed: 'rgmcet-cc-a1-unit1',
  });

  const studentById = new Map(students.map((s) => [s.id, s]));
  const now = new Date();
  const start = new Date(now.getTime() - 2 * 60 * 1000);
  const end = new Date(now.getTime() + 58 * 60 * 1000);
  const pubTime = new Date(start.getTime() - 20 * 60 * 1000);
  const visEnd = new Date(start.getTime() + 10 * 60 * 1000);

  const initialExam: LocalExamination = {
    id: 'dev-exam-cc-a1-unit1',
    cohortId,
    subjectId: 'sub-cc',
    subjectName: 'Cloud Computing',
    subjectCode: '2558800',
    title: 'III Year II Semester — Cloud Computing — UNIT 1 Examination',
    examType: 'UNIT_1',
    examDate: now.toISOString().slice(0, 10),
    session: 'AM',
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    publicationTime: pubTime.toISOString(),
    visibilityEndTime: visEnd.toISOString(),
    status: 'PUBLISHED',
    publicationConfirmed: true,
    group: 'GROUP_A',
    sectionIds: ['sec-A1'],
    sectionNames: ['A1'],
    facultyUserId: facultyUser.id,
    facultyName: facultyUser.fullName,
    classroomIds: [room3010.id],
    roomNumbers: [room3010.roomNumber],
    studentCount: students.length,
    setDistribution,
    createdById: facultyUser.id,
    isTestRecord: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    allocations: computed.map((a) => {
      const stu = studentById.get(a.studentId)!;
      return {
        id: crypto.randomUUID(),
        examinationId: 'dev-exam-cc-a1-unit1',
        versionNumber: 1,
        studentId: a.studentId,
        registrationNumber: stu.registrationNumber,
        studentName: stu.fullName,
        sectionId: 'sec-A1',
        sectionName: 'A1',
        classroomId: room3010.id,
        roomNumber: room3010.roomNumber,
        seatId: a.seatId,
        row: a.row,
        bench: a.bench,
        chair: a.chair,
        seatCode: a.seatCode,
        questionPaperSet: a.questionPaperSet,
        attendanceStatus: 'NOT_MARKED',
      };
    }),
    versionHistory: [
      {
        versionNumber: 1,
        generatedAt: now.toISOString(),
        generatedBy: facultyUser.fullName,
        seed: 'rgmcet-cc-a1-unit1',
        setDistribution,
      },
    ],
  };

  return {
    users: allUsers,
    refreshTokens: [],
    academicYears: [{ id: ayId, name: '2026-2027', isDefault: true, isActive: true }],
    cohorts: [
      {
        id: cohortId,
        academicYearId: ayId,
        studentYear: 'III_YEAR',
        semester: 'II_SEMESTER',
        regulation: 'R-23',
        batch: '2024',
        isActive: true,
      },
    ],
    sections,
    subjects,
    mappings,
    students,
    rosterMemberships,
    classrooms,
    examinations: [initialExam],
    auditLogs: [
      {
        id: crypto.randomUUID(),
        actorId: adminUser.id,
        actorName: adminUser.fullName,
        actorRole: 'ADMIN',
        action: 'LOCAL_STORE_INITIALIZED',
        entityType: 'System',
        entityId: null,
        details: 'Initialized local repository with 7 subjects, 23 faculty, 30 mappings, 6 ET Block classrooms, and 72 Group A CC test students.',
        status: 'SUCCESS',
        createdAt: now.toISOString(),
      },
    ],
    settings: {
      academicYear: '2026-2027',
      defaultPublicationMinutes: 20,
      studentVisibilityMinutes: 10,
    },
  };
}

let cachedStore: LocalStoreData | null = null;

export function getLocalStore(): LocalStoreData {
  if (!cachedStore) {
    try {
      if (fs.existsSync(STORE_FILE)) {
        const raw = fs.readFileSync(STORE_FILE, 'utf8');
        cachedStore = JSON.parse(raw) as LocalStoreData;
      }
    } catch {
      cachedStore = null;
    }
    if (!cachedStore) {
      cachedStore = createInitialStore();
      saveLocalStore(cachedStore);
    }
  }
  syncLocalExamStatuses(cachedStore);
  return cachedStore;
}

export function saveLocalStore(store: LocalStoreData): void {
  cachedStore = store;
  const dir = path.dirname(STORE_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
}

export function syncLocalExamStatuses(store: LocalStoreData): void {
  const now = new Date();
  let changed = false;
  for (const exam of store.examinations) {
    if (exam.status === 'CANCELLED' || exam.status === 'REJECTED' || exam.status === 'COMPLETED') {
      continue;
    }
    const start = new Date(exam.startTime);
    const end = new Date(exam.endTime);
    const pub = new Date(exam.publicationTime);

    if (exam.status === 'SCHEDULED' && exam.publicationConfirmed && pub <= now && end > now) {
      exam.status = start <= now ? 'ONGOING' : 'PUBLISHED';
      exam.updatedAt = now.toISOString();
      changed = true;
    } else if (exam.status === 'PUBLISHED' && start <= now && end > now) {
      exam.status = 'ONGOING';
      exam.updatedAt = now.toISOString();
      changed = true;
    } else if ((exam.status === 'PUBLISHED' || exam.status === 'ONGOING') && end <= now) {
      exam.status = 'COMPLETED';
      exam.updatedAt = now.toISOString();
      changed = true;
    }
  }
  if (changed) {
    saveLocalStore(store);
  }
}

export function recordLocalAudit(input: {
  actorId?: string | null;
  actorName?: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string;
  status?: 'SUCCESS' | 'FAILURE';
}): void {
  const store = getLocalStore();
  store.auditLogs.unshift({
    id: crypto.randomUUID(),
    actorId: input.actorId ?? null,
    actorName: input.actorName ?? input.actorRole,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    details: input.details,
    status: input.status ?? 'SUCCESS',
    createdAt: new Date().toISOString(),
  });
  if (store.auditLogs.length > 500) {
    store.auditLogs = store.auditLogs.slice(0, 500);
  }
  saveLocalStore(store);
}
