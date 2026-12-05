import { ChevronDown, ChevronUp, ClipboardList, Loader2, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api/endpoints.ts';
import type { AuditLogItemDto, PaginationMeta } from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { formatDateTimeVi } from '../../lib/format.ts';

export function AdminAuditLogsPage() {
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [action, setAction] = useState('');
  const [actorId, setActorId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState<AuditLogItemDto[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | string | null>(null);

  const loadLogs = useCallback(async (targetPage = page) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminAuditLogs({
        entityType: entityType.trim() || undefined,
        entityId: entityId.trim() || undefined,
        action: action.trim() || undefined,
        actorId: actorId.trim() || undefined,
        from: from || undefined,
        to: to || undefined,
        page: targetPage,
        pageSize: 20,
      });
      setLogs(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được nhật ký audit');
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, action, actorId, from, to, page]);

  useEffect(() => {
    void loadLogs(page);
  }, [loadLogs, page]);

  function handleFilterSubmit(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    void loadLogs(1);
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-primary" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">
              Nhật ký Hệ thống Bất biến (<code className="font-mono text-primary">audit_logs</code> · Q20)
            </h1>
            <p className="text-sm text-slate-600">
              Ghi nhận tự động qua PostgreSQL Trigger kèm <code className="font-mono text-xs">actor_id</code>, trạng thái JSONB <code className="font-mono text-xs">old_data / new_data</code>.
            </p>
          </div>
        </div>

        <form onSubmit={handleFilterSubmit} className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3 lg:grid-cols-7">
          <select
            aria-label="Lọc theo bảng (entityType)"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="">Tất cả bảng</option>
            <option value="bookings">bookings</option>
            <option value="hotels">hotels</option>
            <option value="payments">payments</option>
            <option value="room_inventory">room_inventory</option>
          </select>
          <input
            type="text"
            value={entityId}
            onChange={(e) => setEntityId(e.target.value)}
            placeholder="Entity ID (VD: 1)"
            aria-label="Entity ID"
            className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs"
          />
          <select
            aria-label="Lọc theo hành động"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="">Tất cả hành động</option>
            <option value="INSERT">INSERT</option>
            <option value="UPDATE">UPDATE</option>
            <option value="DELETE">DELETE</option>
          </select>
          <input
            type="text"
            value={actorId}
            onChange={(e) => setActorId(e.target.value)}
            placeholder="Actor User ID"
            aria-label="Actor User ID"
            className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs"
          />
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="Từ ngày"
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="Đến ngày"
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary-hover"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Truy vấn Q20</span>
          </button>
        </form>
      </section>

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadLogs(page)}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang truy vấn nhật ký audit...</span>
        </div>
      ) : (
        <div className="space-y-3">
          {logs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              Không có bản ghi audit_logs nào khớp bộ lọc.
            </div>
          ) : (
            logs.map((log) => {
              const isOpen = expandedId === log.id;
              return (
                <div
                  key={log.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-700">
                        #{log.id}
                      </span>
                      <span className="rounded bg-blue-50 px-2 py-0.5 font-mono font-bold text-primary border border-blue-200">
                        {log.action}
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {log.entityType}:{log.entityId}
                      </span>
                      {log.oldState || log.newState ? (
                        <span className="rounded bg-amber-50 px-2 py-0.5 font-mono text-amber-900 border border-amber-200">
                          {log.oldState ?? '∅'} → {log.newState ?? '∅'}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-3 text-xs text-slate-600">
                      <span>
                        Actor:{' '}
                        <strong className="text-slate-900">
                          {log.actorName}
                        </strong>{' '}
                        {log.actorId ? `(#${log.actorId})` : '(SYSTEM)'}
                      </span>
                      <span className="font-mono">{formatDateTimeVi(log.createdAt)}</span>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : log.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {isOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>JSONB</span>
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 md:grid-cols-2">
                      <div>
                        <span className="mb-1 block font-mono text-[11px] font-bold text-slate-500">
                          old_data
                        </span>
                        <pre className="max-h-56 overflow-auto rounded-xl bg-slate-900 p-3 font-mono text-[11px] text-slate-100">
                          {JSON.stringify(log.oldData, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <span className="mb-1 block font-mono text-[11px] font-bold text-slate-500">
                          new_data
                        </span>
                        <pre className="max-h-56 overflow-auto rounded-xl bg-slate-900 p-3 font-mono text-[11px] text-emerald-200">
                          {JSON.stringify(log.newData, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
              <span>
                Trang {pagination.page}/{pagination.totalPages} · Tổng {pagination.total} bản ghi
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold disabled:opacity-40"
                >
                  Trang trước
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold disabled:opacity-40"
                >
                  Trang sau
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
