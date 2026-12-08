import { z } from 'zod';

export const createAcademicYearSchema = z.object({
  name: z.string().min(4, 'Academic year name is required (e.g., 2026-2027)').trim(),
  isDefault: z.boolean().optional().default(false),
});

export const createCohortSchema = z.object({
  academicYearId: z.string().uuid(),
  studentYear: z.enum(['I_YEAR', 'II_YEAR', 'III_YEAR', 'IV_YEAR']),
  semester: z.enum(['I_SEMESTER', 'II_SEMESTER']),
});

export const createSectionSchema = z.object({
  name: z.string().min(1).max(20).trim().toUpperCase(),
  group: z.enum(['GROUP_A', 'GROUP_B']),
  department: z.string().optional().default('Computer Science and Engineering'),
  defaultClassroomId: z.string().uuid().nullable().optional(),
});

export const createFacultySchema = z.object({
  fullName: z.string().min(2, 'Full name is required').trim(),
  facultyId: z.string().min(2, 'Faculty ID is required').trim().toUpperCase(),
  email: z.string().email('Valid email is required').trim().toLowerCase(),
  username: z.string().min(3, 'Username is required').trim(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  department: z.string().optional().default('Computer Science and Engineering'),
  designation: z.string().optional(),
});

export const updateFacultySchema = z.object({
  fullName: z.string().min(2).trim().optional(),
  facultyId: z.string().min(2).trim().toUpperCase().optional(),
  email: z.string().email().trim().toLowerCase().optional(),
  department: z.string().optional(),
  designation: z.string().optional(),
  isActive: z.boolean().optional(),
});

export const createSubjectSchema = z.object({
  name: z.string().min(2, 'Subject name is required').trim(),
  code: z.string().min(2, 'Subject code is required').trim().toUpperCase(),
  abbreviation: z.string().max(16).trim().optional(),
  cohortId: z.string().uuid().optional(),
  department: z.string().optional().default('Computer Science and Engineering'),
  applicableGroups: z.array(z.enum(['GROUP_A', 'GROUP_B'])).min(1).optional(),
  applicableSections: z.array(z.string()).min(1),
  facultyAssignments: z
    .array(
      z.object({
        sectionId: z.string().uuid(),
        facultyUserId: z.string().uuid(),
      })
    )
    .optional(),
});
