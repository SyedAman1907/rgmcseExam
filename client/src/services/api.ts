import axios from 'axios';
import { useAuthStore, AuthUser } from '../stores/authStore';

// In production, route through same-origin /api/v1 proxy in client/server.mjs so HttpOnly cookies are first-party
export const API_URL = import.meta.env.PROD
  ? '/api/v1'
  : import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';

export const PUBLIC_API_URL = API_URL.replace(/\/v1$/, '');

export const publicApi = axios.create({
  baseURL: API_URL,
  timeout: 15000,
  withCredentials: false,
  headers: {
    'Content-Type': 'application/json',
  },
});

export const api = axios.create({
  baseURL: API_URL,
  timeout: 60000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let inflightRefresh: Promise<string> | null = null;

export async function refreshAccessToken(): Promise<string> {
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const res = await axios.post<{
        data: { accessToken: string; user: AuthUser };
      }>(`${API_URL}/auth/refresh`, {}, { withCredentials: true, timeout: 10000 });
      const { accessToken, user } = res.data.data;
      useAuthStore.getState().setAuth(user, accessToken);
      return accessToken;
    } catch (err) {
      useAuthStore.getState().clearAuth();
      throw err;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/student-login') &&
      !originalRequest.url?.includes('/auth/refresh')
    ) {
      originalRequest._retry = true;
      try {
        const newToken = await refreshAccessToken();
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  }
);
