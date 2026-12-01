import { create } from 'zustand';

export type UserRole = 'ADMIN' | 'FACULTY' | 'STUDENT';

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  fullName: string;
  role: UserRole;
  department: string;
  facultyId: string | null;
  designation: string | null;
  studentId: string | null;
}

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  isDark: boolean;
  setAuth: (user: AuthUser, accessToken: string) => void;
  clearAuth: () => void;
  toggleTheme: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  accessToken: null,
  isDark: false,
  setAuth: (user, accessToken) => set({ user, accessToken }),
  clearAuth: () => set({ user: null, accessToken: null }),
  toggleTheme: () =>
    set((state) => {
      const next = !state.isDark;
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next);
      }
      return { isDark: next };
    }),
}));
