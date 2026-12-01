import { env } from './env.js';

export function isDevFixtureMode(): boolean {
  return env.NODE_ENV !== 'production' && env.DEV_FIXTURE_MODE;
}

export const DEV_REFRESH_TOKENS = new Map<
  string,
  { userId: string; expiresAt: Date; revokedAt: Date | null }
>();

export const DEV_FIXTURE_USERS = [
  {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'admin@rgmcet.edu.in',
    username: 'Admin@rgmcet.edu.in',
    passwordPlain: 'admin@2026',
    fullName: 'Exam Controller',
    role: 'ADMIN' as const,
    department: 'Computer Science and Engineering',
    facultyId: null,
    designation: 'Controller of Examinations',
    studentId: null,
  },
  {
    id: '00000000-0000-0000-0000-000000000002',
    email: 'dr.p.nagaraju@rgmcet.edu.in',
    username: 'faculty@rgmcet.edu.in',
    passwordPlain: 'faculty@2026',
    fullName: 'Dr. P. Nagaraju',
    role: 'FACULTY' as const,
    department: 'Computer Science and Engineering',
    facultyId: 'FAC-CSE-001',
    designation: 'Professor',
    studentId: null,
  },
  {
    id: '00000000-0000-0000-0000-000000000003',
    email: '24091a0514@rgmcet.edu.in',
    username: '24091A0514',
    passwordPlain: '24091A0514',
    fullName: 'SYED AMAN MIRZANULLAH',
    role: 'STUDENT' as const,
    department: 'Computer Science and Engineering',
    facultyId: null,
    designation: null,
    studentId: '00000000-0000-0000-0000-000000000114',
  },
];
