import { ArrowRight, Building2, KeyRound, ShieldCheck, User, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiClientError } from '../api/client.ts';
import type { UserRole } from '../api/types.ts';
import { ConflictAlertBanner } from '../components/ConflictAlertBanner.tsx';
import {
  DEMO_ACCOUNTS,
  DEMO_SEED_PASSWORD,
  getHomePathForRole,
  useAuth,
} from '../context/AuthContext.tsx';

const ROLE_ICON_MAP = {
  CUSTOMER: User,
  PARTNER: Building2,
  ADMIN: ShieldCheck,
} as const;

export function LoginPage() {
  const { login, register, loginAsDemo } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectFrom = (location.state as { from?: string } | null)?.from;

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [registerRole, setRegisterRole] = useState<'CUSTOMER' | 'PARTNER'>('CUSTOMER');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoadingRole, setDemoLoadingRole] = useState<UserRole | null>(null);
  const [error, setError] = useState<Error | string | null>(null);

  function navigateAfterAuth(role: UserRole) {
    if (redirectFrom && role === 'CUSTOMER') {
      navigate(redirectFrom, { replace: true });
      return;
    }
    navigate(getHomePathForRole(role), { replace: true });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const profile = await login(email.trim(), password);
        navigateAfterAuth(profile.role);
      } else {
        const profile = await register({
          email: email.trim(),
          password,
          fullName: fullName.trim(),
          phone: phone.trim() || undefined,
          role: registerRole,
        });
        navigateAfterAuth(profile.role);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError || err instanceof Error
          ? err
          : 'Không thể kết nối máy chủ xác thực',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoLogin(role: UserRole) {
    setError(null);
    setDemoLoadingRole(role);
    try {
      const profile = await loginAsDemo(role);
      navigateAfterAuth(profile.role);
    } catch (err) {
      setError(
        err instanceof ApiClientError || err instanceof Error
          ? err
          : 'Đăng nhập tài khoản demo thất bại',
      );
    } finally {
      setDemoLoadingRole(null);
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-8 py-4 lg:grid-cols-12">
      {/* Left Column: Demo Role Switcher */}
      <section className="space-y-4 lg:col-span-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h1 className="text-xl font-extrabold text-slate-900">
                Chuyển nhanh 3 vai trò Demo
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Dữ liệu mẫu từ <code className="font-mono text-xs text-primary">08_seed_demo.sql</code>
                , mật khẩu mặc định{' '}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-900">
                  {DEMO_SEED_PASSWORD}
                </code>
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {DEMO_ACCOUNTS.map((acct) => {
              const Icon = ROLE_ICON_MAP[acct.role];
              const isBusy = demoLoadingRole === acct.role;
              return (
                <button
                  key={acct.role}
                  type="button"
                  disabled={Boolean(demoLoadingRole) || submitting}
                  onClick={() => void handleDemoLogin(acct.role)}
                  className="group flex w-full cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left transition-colors duration-200 hover:border-primary hover:bg-blue-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{acct.label}</span>
                        <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-primary border border-slate-200">
                          {acct.role}
                        </span>
                      </div>
                      <p className="font-mono text-xs font-medium text-slate-700">
                        {acct.subtitle} · {acct.email}
                      </p>
                      <p className="text-xs text-slate-600">{acct.seededNote}</p>
                    </div>
                  </div>
                  <span className="mt-2 inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-bold text-primary border border-slate-200 group-hover:bg-primary group-hover:text-white group-hover:border-primary transition-colors duration-200">
                    <span>{isBusy ? 'Đang vào...' : 'Vào ngay'}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Right Column: Standard Login / Register Form */}
      <section className="lg:col-span-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-6 flex rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg py-2 text-sm font-bold transition-colors duration-200 ${
                mode === 'login'
                  ? 'bg-white text-primary shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>Đăng nhập</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg py-2 text-sm font-bold transition-colors duration-200 ${
                mode === 'register'
                  ? 'bg-white text-primary shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>Đăng ký tài khoản</span>
            </button>
          </div>

          {error && (
            <div className="mb-4">
              <ConflictAlertBanner error={error} onDismiss={() => setError(null)} />
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-full-name" className="mb-1 block text-xs font-bold text-slate-700">
                    Họ và tên
                  </label>
                  <input
                    id="auth-full-name"
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nguyễn Minh Khôi"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="auth-phone" className="mb-1 block text-xs font-bold text-slate-700">
                      Số điện thoại
                    </label>
                    <input
                      id="auth-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0912345678"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-role" className="mb-1 block text-xs font-bold text-slate-700">
                      Vai trò (BR02 chặn tự tạo ADMIN)
                    </label>
                    <select
                      id="auth-role"
                      value={registerRole}
                      onChange={(e) => setRegisterRole(e.target.value as 'CUSTOMER' | 'PARTNER')}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
                    >
                      <option value="CUSTOMER">CUSTOMER (Khách đặt phòng)</option>
                      <option value="PARTNER">PARTNER (Đối tác khách sạn)</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="mb-1 block text-xs font-bold text-slate-700">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="an.nguyen@example.vn"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="mb-1 block text-xs font-bold text-slate-700">
                Mật khẩu
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={DEMO_SEED_PASSWORD}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-primary focus:outline-none focus:ring-2 focus:ring-secondary/30"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || Boolean(demoLoadingRole)}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors duration-200 hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span>
                {submitting
                  ? 'Đang xử lý...'
                  : mode === 'login'
                    ? 'Đăng nhập hệ thống'
                    : 'Tạo tài khoản mới'}
              </span>
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
