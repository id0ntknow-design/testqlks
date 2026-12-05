import {
  BarChart3,
  Building2,
  CalendarCheck2,
  ClipboardList,
  Compass,
  FolderTree,
  Hotel,
  KeyRound,
  LogIn,
  LogOut,
  Search,
  ShieldCheck,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import type { UserRole } from '../api/types.ts';
import { DEMO_ACCOUNTS, getHomePathForRole, useAuth } from '../context/AuthContext.tsx';

interface NavItem {
  to: string;
  label: string;
  Icon: LucideIcon;
}

const ROLE_NAV_ITEMS: Record<UserRole, NavItem[]> = {
  CUSTOMER: [
    { to: '/search', label: 'Tìm phòng', Icon: Search },
    { to: '/bookings', label: 'Đơn của tôi', Icon: CalendarCheck2 },
  ],
  PARTNER: [
    { to: '/partner/reception', label: 'Lễ tân Check-in/Out', Icon: KeyRound },
    { to: '/partner/hotels', label: 'Khách sạn & Quỹ phòng', Icon: Hotel },
    { to: '/partner/reports', label: 'Báo cáo vận hành', Icon: BarChart3 },
  ],
  ADMIN: [
    { to: '/admin/hotels', label: 'Duyệt khách sạn', Icon: ShieldCheck },
    { to: '/admin/catalog', label: 'Địa điểm & Tiện ích', Icon: FolderTree },
    { to: '/admin/audit-logs', label: 'Nhật ký Audit', Icon: ClipboardList },
  ],
};

const ROLE_BADGE_MAP: Record<UserRole, string> = {
  CUSTOMER: 'bg-blue-50 text-blue-800 border-blue-200',
  PARTNER: 'bg-amber-50 text-amber-900 border-amber-200',
  ADMIN: 'bg-emerald-50 text-emerald-900 border-emerald-200',
};

/** Application shell with floating top navbar, role navigation, and quick demo switcher. */
export function Layout({ children }: { children: ReactNode }) {
  const { user, loginAsDemo, logout } = useAuth();
  const navigate = useNavigate();
  const [switchingRole, setSwitchingRole] = useState<UserRole | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const navItems: NavItem[] = user
    ? ROLE_NAV_ITEMS[user.role]
    : [{ to: '/search', label: 'Tìm phòng công khai', Icon: Search }];

  async function handleQuickSwitch(role: UserRole) {
    setSwitchError(null);
    setSwitchingRole(role);
    try {
      const profile = await loginAsDemo(role);
      navigate(getHomePathForRole(profile.role));
    } catch (err) {
      setSwitchError(err instanceof Error ? err.message : 'Chuyển tài khoản demo thất bại');
    } finally {
      setSwitchingRole(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-3 z-40 px-3 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur-md">
          <div className="flex items-center gap-6">
            <Link
              to={user ? getHomePathForRole(user.role) : '/search'}
              className="flex items-center gap-2.5 text-primary transition-colors hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-lg"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-white shadow-sm">
                <Compass className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <span className="block text-base font-extrabold tracking-tight text-slate-900">
                  VinaStay OTA
                </span>
                <span className="block font-mono text-[11px] font-medium text-slate-500">
                  PostgreSQL 18 · Redis 7
                </span>
              </div>
            </Link>

            <nav aria-label="Điều hướng chính" className="flex flex-wrap items-center gap-1.5">
              {navItems.map(({ to, label, Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary ${
                      isActive
                        ? 'bg-primary text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-primary'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Demo quick role switcher */}
            <div
              className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1"
              role="group"
              aria-label="Chuyển nhanh vai trò demo"
            >
              <span className="hidden items-center gap-1 px-2 text-xs font-semibold text-slate-600 lg:inline-flex">
                <Building2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Demo:</span>
              </span>
              {DEMO_ACCOUNTS.map((acct) => {
                const isCurrent = user?.email === acct.email;
                const isBusy = switchingRole === acct.role;
                return (
                  <button
                    key={acct.role}
                    type="button"
                    disabled={Boolean(switchingRole)}
                    onClick={() => void handleQuickSwitch(acct.role)}
                    title={`Đăng nhập nhanh ${acct.email}`}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-bold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary disabled:opacity-60 ${
                      isCurrent
                        ? 'bg-primary text-white'
                        : 'text-slate-700 hover:bg-white hover:text-primary'
                    }`}
                  >
                    {isBusy ? '...' : acct.role}
                  </button>
                );
              })}
            </div>

            {user ? (
              <div className="flex items-center gap-2">
                <div className="hidden sm:flex flex-col items-end">
                  <span className="text-xs font-bold text-slate-900">{user.fullName}</span>
                  <span className="font-mono text-[11px] text-slate-500">{user.email}</span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${ROLE_BADGE_MAP[user.role]}`}
                >
                  <UserCheck className="h-3 w-3" aria-hidden="true" />
                  {user.role}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    navigate('/login');
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors duration-200 hover:bg-red-50 hover:text-red-700 hover:border-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 rounded-xl bg-cta px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-colors duration-200 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Đăng nhập</span>
              </Link>
            )}
          </div>
        </div>
        {switchError && (
          <div
            role="alert"
            className="mx-auto mt-2 max-w-7xl rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-800"
          >
            {switchError}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
