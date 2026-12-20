import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getStoredToken, setStoredToken } from '../api/client.ts';
import { api } from '../api/endpoints.ts';
import type { CurrentUserProfile, UserRole } from '../api/types.ts';

export interface DemoAccountPreset {
  role: UserRole;
  label: string;
  subtitle: string;
  email: string;
  password: string;
  seededNote: string;
}

export const DEMO_SEED_PASSWORD = 'Demo@123456';

export const DEMO_ACCOUNTS: DemoAccountPreset[] = [
  {
    role: 'CUSTOMER',
    label: 'Khách hàng mẫu',
    subtitle: 'Nguyễn Văn An',
    email: 'an.nguyen@example.vn',
    password: DEMO_SEED_PASSWORD,
    seededNote: 'Tìm phòng Redis cache, giữ nhiều phòng, thanh toán idempotent & đánh giá.',
  },
  {
    role: 'PARTNER',
    label: 'Đối tác khách sạn',
    subtitle: 'Trần Minh Quang (Hà Nội)',
    email: 'doitac.hanoi@hotelota.vn',
    password: DEMO_SEED_PASSWORD,
    seededNote: 'Sở hữu HTL-HN-01, HTL-HN-02; check-in GiST, quỹ phòng & báo cáo.',
  },
  {
    role: 'ADMIN',
    label: 'Quản trị viên',
    subtitle: 'Quản trị viên Hệ thống',
    email: 'admin@hotelota.vn',
    password: DEMO_SEED_PASSWORD,
    seededNote: 'Duyệt HTL-PQ-01 PENDING, cây địa điểm, tiện ích & nhật ký audit JSONB.',
  },
];

interface AuthContextValue {
  user: CurrentUserProfile | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<CurrentUserProfile>;
  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    role: 'CUSTOMER' | 'PARTNER';
  }) => Promise<CurrentUserProfile>;
  loginAsDemo: (role: UserRole) => Promise<CurrentUserProfile>;
  logout: () => void;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<CurrentUserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(getStoredToken()));

  const refreshMe = useCallback(async () => {
    const activeToken = getStoredToken();
    if (!activeToken) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const profile = await api.getMe(activeToken);
      setToken(activeToken);
      setUser(profile);
    } catch {
      setStoredToken(null);
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const login = useCallback(async (email: string, password: string) => {
    const authRes = await api.login({ email, password });
    setStoredToken(authRes.accessToken);
    setToken(authRes.accessToken);
    const profile = await api.getMe(authRes.accessToken);
    setUser(profile);
    return profile;
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      fullName: string;
      phone?: string;
      role: 'CUSTOMER' | 'PARTNER';
    }) => {
      const authRes = await api.register(payload);
      setStoredToken(authRes.accessToken);
      setToken(authRes.accessToken);
      const profile = await api.getMe(authRes.accessToken);
      setUser(profile);
      return profile;
    },
    [],
  );

  const loginAsDemo = useCallback(
    async (role: UserRole) => {
      const preset = DEMO_ACCOUNTS.find((a) => a.role === role);
      if (!preset) {
        throw new Error(`Không tìm thấy tài khoản demo cho vai trò ${role}`);
      }
      return login(preset.email, preset.password);
    },
    [login],
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      loading,
      login,
      register,
      loginAsDemo,
      logout,
      refreshMe,
    }),
    [user, token, loading, login, register, loginAsDemo, logout, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được sử dụng bên trong AuthProvider');
  }
  return ctx;
}

export function getHomePathForRole(role: UserRole): string {
  switch (role) {
    case 'PARTNER':
      return '/partner/reception';
    case 'ADMIN':
      return '/admin/hotels';
    default:
      return '/search';
  }
}
