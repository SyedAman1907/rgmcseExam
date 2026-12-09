import { describe, it, expect } from 'vitest';
import { identifyRegistrationCohort, resolveStudentGroup } from '../src/utils/registration.js';

describe('resolveStudentGroup', () => {
  it('classifies Group A regular and lateral entry boundaries', () => {
    expect(resolveStudentGroup('24091A0501')).toBe('A');
    expect(resolveStudentGroup('24091A05DB')).toBe('A');
    expect(resolveStudentGroup('25095A0501')).toBe('A');
    expect(resolveStudentGroup('25095A0525')).toBe('A');
    expect(resolveStudentGroup('  24091a0501  ')).toBe('A');
  });

  it('classifies Group B regular and lateral entry boundaries', () => {
    expect(resolveStudentGroup('24091A05DC')).toBe('B');
    expect(resolveStudentGroup('24091A05KN')).toBe('B');
    expect(resolveStudentGroup('25095A0526')).toBe('B');
    expect(resolveStudentGroup('25095A0549')).toBe('B');
  });

  it('rejects out-of-range and invalid registration numbers', () => {
    expect(resolveStudentGroup('24091A0500')).toBeNull();
    expect(resolveStudentGroup('24091A05KO')).toBeNull();
    expect(resolveStudentGroup('25095A0550')).toBeNull();
    expect(resolveStudentGroup('25095A0500')).toBeNull();
    expect(resolveStudentGroup('INVALID123')).toBeNull();
  });

  it('identifies 3-2 and 2-2 academic cohorts from registration prefixes', () => {
    expect(identifyRegistrationCohort('24091A0514')?.cohortLabel).toBe('3-2');
    expect(identifyRegistrationCohort('25095A0525')?.cohortLabel).toBe('3-2');
    expect(identifyRegistrationCohort('25091A0514')?.cohortLabel).toBe('2-2');
    expect(identifyRegistrationCohort('26095A0525')?.cohortLabel).toBe('2-2');
    expect(identifyRegistrationCohort('  25091a0514  ')?.studentYear).toBe('II_YEAR');
    expect(identifyRegistrationCohort('26095a0525')?.admissionType).toBe('LATERAL');
  });
});
