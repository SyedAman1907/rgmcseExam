export type StudentGroup = 'A' | 'B';
export type AdmissionType = 'REGULAR' | 'LATERAL';
export type CohortLabel = '2-2' | '3-2';

export interface RegistrationCohortInfo {
  registrationNumber: string;
  prefix: string;
  admissionType: AdmissionType;
  studentYear: 'II_YEAR' | 'III_YEAR';
  semester: 'II_SEMESTER';
  cohortLabel: CohortLabel;
  admissionBatch: number;
  group: StudentGroup;
}

export function normalizeRegistrationNumber(registrationNumber: string): string {
  return registrationNumber.trim().toUpperCase().replace(/\s+/g, '');
}

export function identifyRegistrationCohort(
  registrationNumber: string
): RegistrationCohortInfo | null {
  const reg = normalizeRegistrationNumber(registrationNumber);

  // 3-2 Regular (Batch 2024): 24091A0501 .. 24091A05DB (Group A), DC .. KN (Group B)
  if (/^24091A05[0-9A-Z]{2}$/.test(reg)) {
    const value = parseInt(reg.slice(-2), 36);
    if (value >= parseInt('01', 36) && value <= parseInt('DB', 36)) {
      return {
        registrationNumber: reg,
        prefix: '24091A05',
        admissionType: 'REGULAR',
        studentYear: 'III_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '3-2',
        admissionBatch: 2024,
        group: 'A',
      };
    }
    if (value >= parseInt('DC', 36) && value <= parseInt('KN', 36)) {
      return {
        registrationNumber: reg,
        prefix: '24091A05',
        admissionType: 'REGULAR',
        studentYear: 'III_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '3-2',
        admissionBatch: 2024,
        group: 'B',
      };
    }
  }

  // 3-2 Lateral Entry (Batch 2025): 25095A0501 .. 25095A0525 (Group A), 26 .. 49 (Group B)
  if (/^25095A05[0-9]{2}$/.test(reg)) {
    const value = Number(reg.slice(-2));
    if (value >= 1 && value <= 25) {
      return {
        registrationNumber: reg,
        prefix: '25095A05',
        admissionType: 'LATERAL',
        studentYear: 'III_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '3-2',
        admissionBatch: 2025,
        group: 'A',
      };
    }
    if (value >= 26 && value <= 49) {
      return {
        registrationNumber: reg,
        prefix: '25095A05',
        admissionType: 'LATERAL',
        studentYear: 'III_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '3-2',
        admissionBatch: 2025,
        group: 'B',
      };
    }
  }

  // 2-2 Regular (Batch 2025): 25091A0501 .. 25091A05DB (Group A), DC .. KN (Group B)
  if (/^25091A05[0-9A-Z]{2}$/.test(reg)) {
    const value = parseInt(reg.slice(-2), 36);
    if (value >= parseInt('01', 36) && value <= parseInt('DB', 36)) {
      return {
        registrationNumber: reg,
        prefix: '25091A05',
        admissionType: 'REGULAR',
        studentYear: 'II_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '2-2',
        admissionBatch: 2025,
        group: 'A',
      };
    }
    if (value >= parseInt('DC', 36) && value <= parseInt('KN', 36)) {
      return {
        registrationNumber: reg,
        prefix: '25091A05',
        admissionType: 'REGULAR',
        studentYear: 'II_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '2-2',
        admissionBatch: 2025,
        group: 'B',
      };
    }
  }

  // 2-2 Lateral Entry (Batch 2026): 26095A0501 .. 26095A0524 (Group A), 25 .. 48 (Group B)
  if (/^26095A05[0-9]{2}$/.test(reg)) {
    const value = Number(reg.slice(-2));
    if (value >= 1 && value <= 24) {
      return {
        registrationNumber: reg,
        prefix: '26095A05',
        admissionType: 'LATERAL',
        studentYear: 'II_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '2-2',
        admissionBatch: 2026,
        group: 'A',
      };
    }
    if (value >= 25 && value <= 49) {
      return {
        registrationNumber: reg,
        prefix: '26095A05',
        admissionType: 'LATERAL',
        studentYear: 'II_YEAR',
        semester: 'II_SEMESTER',
        cohortLabel: '2-2',
        admissionBatch: 2026,
        group: 'B',
      };
    }
  }

  return null;
}

export function resolveStudentGroup(registrationNumber: string): StudentGroup | null {
  return identifyRegistrationCohort(registrationNumber)?.group ?? null;
}
