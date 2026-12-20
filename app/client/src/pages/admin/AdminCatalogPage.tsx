import { FolderTree, Loader2, Plus, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api/endpoints.ts';
import type {
  AmenityCategory,
  AmenityDto,
  LocationLevel,
  LocationTreeNode,
} from '../../api/types.ts';
import { ConflictAlertBanner } from '../../components/ConflictAlertBanner.tsx';
import { CacheTelemetryBadge } from '../../components/StatusBadge.tsx';

function flattenNodes(nodes: LocationTreeNode[], depth = 0): Array<{ node: LocationTreeNode; depth: number }> {
  const out: Array<{ node: LocationTreeNode; depth: number }> = [];
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.children.length > 0) {
      out.push(...flattenNodes(node.children, depth + 1));
    }
  }
  return out;
}

const CATEGORY_LABELS: Record<string, string> = {'COUNTRY': 'Quốc gia', 'PROVINCE': 'Tỉnh / thành phố', 'DISTRICT': 'Quận / huyện', 'AREA': 'Khu vực', 'GENERAL': 'Chung', 'ROOM': 'Trong phòng', 'DINING': 'Ăn uống', 'WELLNESS': 'Thư giãn', 'BUSINESS': 'Công tác', 'ACCESSIBILITY': 'Hỗ trợ tiếp cận'};

export function AdminCatalogPage() {
  const [tree, setTree] = useState<LocationTreeNode[]>([]);
  const [locCache, setLocCache] = useState<{ hit: boolean; redisEnabled: boolean } | null>(null);
  const [amenities, setAmenities] = useState<AmenityDto[]>([]);
  const [amCache, setAmCache] = useState<{ hit: boolean; redisEnabled: boolean } | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Location form
  const [locParentId, setLocParentId] = useState<string>('');
  const [locCode, setLocCode] = useState('');
  const [locName, setLocName] = useState('');
  const [locLevel, setLocLevel] = useState<LocationLevel>('DISTRICT');

  // Create Amenity form
  const [amCode, setAmCode] = useState('');
  const [amName, setAmName] = useState('');
  const [amCategory, setAmCategory] = useState<AmenityCategory>('GENERAL');

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [locRes, amRes] = await Promise.all([api.getLocationsTree(), api.getAmenities()]);
      setTree(locRes.items);
      setLocCache(locRes.cache);
      setAmenities(amRes.items);
      setAmCache(amRes.cache);
    } catch (err) {
      setError(err instanceof Error ? err : 'Không tải được danh mục hệ thống');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const flatLocations = flattenNodes(tree);

  async function handleCreateLocation(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.createAdminLocation({
        parentId: locParentId || null,
        code: locCode.trim().toUpperCase(),
        name: locName.trim(),
        level: locLevel,
      });
      setLocCode('');
      setLocName('');
      setNotice(`Đã thêm địa điểm ${created.code} (${created.name}).`);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err : 'Thêm địa điểm thất bại');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateAmenity(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.createAdminAmenity({
        code: amCode.trim().toUpperCase(),
        name: amName.trim(),
        category: amCategory,
      });
      setAmCode('');
      setAmName('');
      setNotice(`Đã thêm tiện ích ${created.code} (${created.name}).`);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err : 'Thêm tiện ích thất bại');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace-page space-y-6">
      <div>
        <h1 className="page-title">Địa điểm và tiện nghi</h1>
            <p className="page-description">Cập nhật danh mục mà khách dùng để tìm phòng.</p>
      </div>

      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
          {notice}
        </div>
      )}

      {error && (
        <ConflictAlertBanner
          error={error}
          onRefresh={() => void loadCatalog()}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <div className="flex min-h-[25vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải danh mục...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Locations Tree */}
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderTree className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="text-lg font-extrabold text-slate-900">Địa điểm</h2>
              </div>
            </div>

            <details className="catalog-add">
              <summary>Thêm địa điểm</summary>
              <form onSubmit={(e) => void handleCreateLocation(e)} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <select
                  aria-label="Địa điểm cha"
                  value={locParentId}
                  onChange={(e) => setLocParentId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">Không có địa điểm cấp trên</option>
                  {flatLocations.map(({ node, depth }) => (
                    <option key={node.id} value={node.id}>
                      {'— '.repeat(depth)}
                      {node.name} ({node.code})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Cấp địa điểm"
                  value={locLevel}
                  onChange={(e) => setLocLevel(e.target.value as LocationLevel)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="COUNTRY">Quốc gia</option>
                  <option value="PROVINCE">Tỉnh / thành phố</option>
                  <option value="DISTRICT">Quận / huyện</option>
                  <option value="AREA">Khu vực</option>
                </select>
                <input
                  type="text"
                  required
                  value={locCode}
                  onChange={(e) => setLocCode(e.target.value)}
                  placeholder="Mã (VD: VN-HN-CG)"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={locName}
                    onChange={(e) => setLocName(e.target.value)}
                    placeholder="Tên địa điểm"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Thêm</span>
                  </button>
                </div>
              </form>
            </details>

            <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
              {flatLocations.map(({ node, depth }) => (
                <div
                  key={node.id}
                  style={{ marginLeft: `${depth * 8}px` }}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="block font-semibold text-slate-900">{node.name}</span>
                    <span className="text-slate-600">{node.code}</span>
                  </div>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600 border border-slate-200">
                    {CATEGORY_LABELS[node.level]}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Amenities List */}
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="text-lg font-extrabold text-slate-900">Tiện nghi</h2>
              </div>
            </div>

            <details className="catalog-add">
              <summary>Thêm tiện nghi</summary>
              <form onSubmit={(e) => void handleCreateAmenity(e)} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={amCode}
                  onChange={(e) => setAmCode(e.target.value)}
                  placeholder="Mã (SPA_SAUNA)"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
                />
                <input
                  type="text"
                  required
                  value={amName}
                  onChange={(e) => setAmName(e.target.value)}
                  placeholder="Tên tiện ích"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
                <div className="flex gap-2">
                  <select
                    aria-label="Nhóm tiện ích"
                    value={amCategory}
                    onChange={(e) => setAmCategory(e.target.value as AmenityCategory)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                  >
                    <option value="GENERAL">Chung</option>
                    <option value="ROOM">Trong phòng</option>
                    <option value="DINING">Ăn uống</option>
                    <option value="WELLNESS">Thư giãn</option>
                    <option value="BUSINESS">Công tác</option>
                    <option value="ACCESSIBILITY">Hỗ trợ tiếp cận</option>
                  </select>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Thêm</span>
                  </button>
                </div>
              </form>
            </details>

            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {amenities.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5 text-xs"
                >
                  <div>
                    <span className="block font-semibold text-slate-900">{a.name}</span>
                    <span className="text-slate-600">{a.code}</span>
                  </div>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600 border border-slate-200">
                    {CATEGORY_LABELS[a.category]}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      {(locCache || amCache) && (
        <details className="stay-demo">
          <summary>Thông tin demo</summary>
          <div>
            {locCache && <span>Địa điểm <CacheTelemetryBadge {...locCache} /></span>}
            {amCache && <span>Tiện nghi <CacheTelemetryBadge {...amCache} /></span>}
          </div>
        </details>
      )}
    </div>
  );
}
