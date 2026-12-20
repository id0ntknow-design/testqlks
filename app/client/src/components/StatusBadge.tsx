import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  Database,
  HelpCircle,
  KeyRound,
  ShieldCheck,
  Zap,
  type LucideIcon,
} from 'lucide-react';

interface BadgeStyle {
  label: string;
  classes: string;
  Icon: LucideIcon;
}

const STATUS_MAP: Record<string, BadgeStyle> = {
  HOLD: {
    label: 'Đang giữ chỗ',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    Icon: Clock,
  },
  PENDING_PAYMENT: {
    label: 'Chờ thanh toán',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    Icon: Clock,
  },
  CONFIRMED: {
    label: 'Đã xác nhận',
    classes: 'bg-blue-50 text-blue-800 border-blue-200',
    Icon: ShieldCheck,
  },
  CHECKED_IN: {
    label: 'Đang lưu trú',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Icon: KeyRound,
  },
  COMPLETED: {
    label: 'Hoàn tất',
    classes: 'bg-slate-100 text-slate-800 border-slate-300',
    Icon: CheckCircle2,
  },
  CANCELLED: {
    label: 'Đã hủy',
    classes: 'bg-red-50 text-red-700 border-red-200',
    Icon: Ban,
  },
  PENDING: {
    label: 'Chờ duyệt',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    Icon: Clock,
  },
  APPROVED: {
    label: 'Đã duyệt',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Icon: CheckCircle2,
  },
  REJECTED: {
    label: 'Từ chối',
    classes: 'bg-red-50 text-red-700 border-red-200',
    Icon: Ban,
  },
  SUSPENDED: {
    label: 'Tạm ngưng',
    classes: 'bg-slate-100 text-slate-700 border-slate-300',
    Icon: AlertCircle,
  },
  AVAILABLE: {
    label: 'Sẵn sàng',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Icon: CheckCircle2,
  },
  OCCUPIED: {
    label: 'Đang có khách',
    classes: 'bg-blue-50 text-blue-800 border-blue-200',
    Icon: KeyRound,
  },
  MAINTENANCE: {
    label: 'Bảo trì',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    Icon: AlertCircle,
  },
  OUT_OF_SERVICE: {
    label: 'Ngừng phục vụ',
    classes: 'bg-red-50 text-red-700 border-red-200',
    Icon: Ban,
  },
};

/** Renders accessible icon+label status pill (never color-only). */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const entry = STATUS_MAP[status] ?? {
    label: status,
    classes: 'bg-slate-100 text-slate-700 border-slate-300',
    Icon: HelpCircle,
  };
  const Icon = entry.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${entry.classes}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label ?? entry.label}</span>
    </span>
  );
}

/** Displays Redis cache hit vs PostgreSQL fallback miss telemetry badge. */
export function CacheTelemetryBadge({
  hit,
  redisEnabled,
  latencyMs,
  locationScope = false,
}: {
  hit: boolean;
  redisEnabled: boolean;
  latencyMs?: number | null;
  locationScope?: boolean;
}) {
  if (!redisEnabled) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-3 py-1 font-mono text-xs font-medium text-slate-700">
        <Database className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
        <span>REDIS OFF · PostgreSQL Direct</span>
        {typeof latencyMs === 'number' && <span className="text-slate-500">({latencyMs} ms)</span>}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-medium ${
        hit
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-blue-200 bg-blue-50 text-blue-800'
      }`}
    >
      {hit ? (
        <Zap className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
      ) : (
        <Database className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
      )}
      <span>{locationScope
        ? (hit ? 'Địa điểm từ Redis · Phòng từ PostgreSQL' : 'Tìm phòng từ PostgreSQL')
        : (hit ? 'CACHE HIT · Redis' : 'CACHE MISS · PostgreSQL')}</span>
      {typeof latencyMs === 'number' && <span className="opacity-80">({latencyMs} ms)</span>}
    </span>
  );
}
