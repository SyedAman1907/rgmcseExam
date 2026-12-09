export type StudentGroup = 'A' | 'B';

export function normalizeRegistrationNumber(registrationNumber: string): string {
  return registrationNumber.trim().toUpperCase().replace(/\s+/g, '');
}

export function resolveStudentGroup(registrationNumber: string): StudentGroup | null {
  const reg = normalizeRegistrationNumber(registrationNumber);

  if (/^(24091A05|25091A05)[0-9A-Z]{2}$/.test(reg)) {
    const value = parseInt(reg.slice(-2), 36);
    if (value >= parseInt('01', 36) && value <= parseInt('DB', 36)) return 'A';
    if (value >= parseInt('DC', 36) && value <= parseInt('KN', 36)) return 'B';
  }

  if (/^25095A05[0-9]{2}$/.test(reg)) {
    const value = Number(reg.slice(-2));
    if (value >= 1 && value <= 25) return 'A';
    if (value >= 26 && value <= 49) return 'B';
  }

  if (/^26095A05[0-9]{2}$/.test(reg)) {
    const value = Number(reg.slice(-2));
    if (value >= 1 && value <= 24) return 'A';
    if (value >= 25 && value <= 49) return 'B';
  }

  return null;
}
