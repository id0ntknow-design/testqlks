import { Loader2 } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { UserRole } from '../api/types.ts';
import { getHomePathForRole, useAuth } from '../context/AuthContext.tsx';

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  children: ReactNode;
}

/** Guards role-specific portals and redirects unauthorized actors cleanly. */
export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        <span>Đang xác thực phiên làm việc...</span>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getHomePathForRole(user.role)} replace />;
  }

  return <>{children}</>;
}
