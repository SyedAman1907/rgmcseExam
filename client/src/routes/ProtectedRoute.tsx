import { useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuthStore, UserRole } from '../stores/authStore';
import { api } from '../services/api';
import { TextShimmer } from '../components/TextShimmer';

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
}

export function ProtectedRoute({ allowedRoles }: ProtectedRouteProps) {
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [restoring, setRestoring] = useState(!user);

  useEffect(() => {
    if (user) {
      setRestoring(false);
      return;
    }

    let cancelled = false;
    api
      .post('/auth/refresh')
      .then((res) => {
        if (!cancelled && res.data?.data?.accessToken && res.data?.data?.user) {
          setAuth(res.data.data.user, res.data.data.accessToken);
        }
      })
      .catch(() => {
        // No active staff session cookie; fall through to login redirect
      })
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, setAuth]);

  if (restoring) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)]">
        <TextShimmer text="Restoring staff session..." className="text-sm" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    const fallback =
      user.role === 'ADMIN'
        ? '/admin'
        : user.role === 'FACULTY'
          ? '/faculty'
          : '/student';
    return <Navigate to={fallback} replace />;
  }

  return <Outlet />;
}
