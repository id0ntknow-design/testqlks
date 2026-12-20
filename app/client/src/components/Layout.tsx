import {
  BarChart3,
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
  type LucideIcon,
} from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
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
    { to: '/partner/reception', label: 'Lễ tân', Icon: KeyRound },
    { to: '/partner/hotels', label: 'Khách sạn', Icon: Hotel },
    { to: '/partner/reports', label: 'Báo cáo', Icon: BarChart3 },
  ],
  ADMIN: [
    { to: '/admin/hotels', label: 'Duyệt khách sạn', Icon: ShieldCheck },
    { to: '/admin/catalog', label: 'Danh mục', Icon: FolderTree },
    { to: '/admin/audit-logs', label: 'Nhật ký hoạt động', Icon: ClipboardList },
  ],
};

const ROLE_LABELS: Record<UserRole, string> = {
  CUSTOMER: 'Khách đặt phòng',
  PARTNER: 'Đối tác',
  ADMIN: 'Quản trị',
};

export function Layout({ children }: { children: ReactNode }) {
  const { user, loginAsDemo, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const demoMenu = useRef<HTMLDetailsElement>(null);
  const [switchingRole, setSwitchingRole] = useState<UserRole | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const workspaceRole = pathname.startsWith('/partner/') ? 'PARTNER'
    : pathname.startsWith('/admin/') ? 'ADMIN' : null;
  const workspace = workspaceRole !== null && workspaceRole === user?.role;
  const navItems = user ? ROLE_NAV_ITEMS[user.role] : [{ to: '/search', label: 'Tìm phòng', Icon: Search }];

  async function handleQuickSwitch(role: UserRole) {
    setSwitchError(null);
    setSwitchingRole(role);
    try {
      const profile = await loginAsDemo(role);
      if (demoMenu.current) demoMenu.current.open = false;
      navigate(getHomePathForRole(profile.role));
    } catch (err) {
      setSwitchError(err instanceof Error ? err.message : 'Chuyển tài khoản demo thất bại');
    } finally {
      setSwitchingRole(null);
    }
  }

  const navigation = (
    <nav className="app-nav" aria-label="Điều hướng chính">
      {navItems.map(({ to, label, Icon }) => (
        <NavLink key={to} to={to} className="app-nav-link">
          <Icon size={18} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className={workspace ? 'app-shell app-workspace' : 'app-shell'}>
      <a href="#main-content" className="app-skip">Đến nội dung chính</a>
      <header className="app-header">
        <div className="app-header-inner">
          <Link to={user ? getHomePathForRole(user.role) : '/search'} className="app-brand">
            <span><Compass size={20} aria-hidden="true" /></span>
            VinaStay
          </Link>

          {!workspace && navigation}

          <div className="app-account">
            <details ref={demoMenu} className="relative">
              <summary>Demo</summary>
              <div className="app-account-menu">
                {DEMO_ACCOUNTS.map((account) => (
                  <button key={account.role} type="button" disabled={Boolean(switchingRole)}
                    aria-pressed={user?.email === account.email}
                    onClick={() => void handleQuickSwitch(account.role)}>
                    {switchingRole === account.role ? 'Đang chuyển…' : ROLE_LABELS[account.role]}
                  </button>
                ))}
              </div>
            </details>

            {user ? (
              <details className="relative" key={user.id}>
                <summary>{user.fullName}</summary>
                <div className="app-account-menu">
                  <p>{ROLE_LABELS[user.role]}</p>
                  <button type="button" onClick={() => { logout(); navigate('/login'); }}>
                    <LogOut size={16} aria-hidden="true" /> Đăng xuất
                  </button>
                </div>
              </details>
            ) : (
              <Link to="/login" className="app-sign-in">
                <LogIn size={16} aria-hidden="true" /> Đăng nhập
              </Link>
            )}
          </div>
        </div>
        {switchError && <p className="app-switch-error" role="alert">{switchError}</p>}
      </header>

      <div className="app-body">
        {workspace && <aside className="app-sidebar">{navigation}</aside>}
        <main id="main-content" tabIndex={-1} className="app-main">{children}</main>
      </div>
    </div>
  );
}
