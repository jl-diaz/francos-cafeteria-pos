import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Edit3,
  FileSpreadsheet,
  FolderCog,
  Plus,
  Search,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from 'lucide-react';
import { ApiError, api } from '../api/client';
import type { Product, ProductCategory, ProductCategoryRow } from '../types';
import { dollarsToCents, formatCents, getCategoryLabel } from '../utils/format';
import { ConfirmModal } from '../components/ConfirmModal';
import { ImportModal } from '../components/ImportModal';
import { Modal } from '../components/Modal';
import { LoadMoreBar, PAGE_SIZE, TableSkeleton } from '../components/Skeleton';

export function ProductsPage({
  onRequireAdmin,
  onNotify,
}: {
  onRequireAdmin: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategoryRow[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<ProductCategory | 'ALL'>('ALL');
  const [loading, setLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [modalOpen, setModalOpen] = useState(false);
  const [categoriesModalOpen, setCategoriesModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [deletingCategory, setDeletingCategory] = useState<ProductCategoryRow | null>(null);
  const [deletingCatId, setDeletingCatId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('PUPUSAS_SNACKS');
  const [price, setPrice] = useState('');
  const [sortOrder, setSortOrder] = useState('1');
  const [isQuickButton, setIsQuickButton] = useState(true);
  const [active, setActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const [data, cats] = await Promise.all([
        api.listProducts({
          q: search,
          category: categoryFilter,
          includeInactive: true,
        }),
        api.listCategories(),
      ]);
      setProducts(data);
      setCategories(cats);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al cargar catálogo.');
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, onNotify]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    const timer = window.setTimeout(loadProducts, 120);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  const visibleProducts = products.slice(0, visibleCount);

  function openCreate() {
    setEditingProduct(null);
    setCode('');
    setName('');
    setCategory(categories[0]?.slug || 'PUPUSAS_SNACKS');
    setPrice('');
    setSortOrder(String(products.length + 1));
    setIsQuickButton(true);
    setActive(true);
    setModalOpen(true);
  }

  async function handleCreateCategory(e: FormEvent) {
    e.preventDefault();
    if (!newCategoryName.trim() || savingCategory) return;
    setSavingCategory(true);
    try {
      const created = await api.createCategory(newCategoryName.trim());
      setNewCategoryName('');
      onNotify('success', `Categoría "${created.name}" agregada.`);
      loadProducts();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'No se pudo crear la categoría.');
    } finally {
      setSavingCategory(false);
    }
  }

  async function handleDeleteCategory(cat: ProductCategoryRow) {
    setDeletingCatId(cat.id);
    try {
      await api.deleteCategory(cat.id);
      if (categoryFilter === cat.slug) {
        setCategoryFilter('ALL');
      }
      onNotify('success', `Categoría "${cat.name}" eliminada.`);
      loadProducts();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'No se pudo eliminar la categoría.');
    } finally {
      setDeletingCatId(null);
    }
  }

  function openEdit(product: Product) {
    setEditingProduct(product);
    setCode(product.code);
    setName(product.name);
    setCategory(product.category);
    setPrice((product.price_cents / 100).toFixed(2));
    setSortOrder(String(product.sort_order));
    setIsQuickButton(product.is_quick_button === 1);
    setActive(product.active === 1);
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!price.trim() || !Number.isFinite(Number(price))) {
      onNotify('error', 'Ingresa un precio numérico válido.');
      return;
    }
    const priceCents = dollarsToCents(price);
    if (priceCents < 0) {
      onNotify('error', 'El precio no puede ser negativo.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingProduct) {
        await api.updateProduct(editingProduct.id, {
          code,
          name,
          category,
          price_cents: priceCents,
          sort_order: Number(sortOrder) || 0,
          is_quick_button: isQuickButton,
          active,
        });
        onNotify('success', `Producto [${code.toUpperCase()}] actualizado.`);
      } else {
        await api.upsertProduct({
          code,
          name,
          category,
          price_cents: priceCents,
          sort_order: Number(sortOrder) || 0,
          is_quick_button: isQuickButton,
          active,
        });
        onNotify('success', `Producto [${code.toUpperCase()}] agregado al catálogo.`);
      }
      setModalOpen(false);
      loadProducts();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al guardar producto.');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(product: Product) {
    setTogglingId(product.id);
    try {
      await api.updateProduct(product.id, { active: product.active === 0 });
      loadProducts();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ADMIN_PIN_REQUIRED') {
        onRequireAdmin();
      }
      onNotify('error', err instanceof Error ? err.message : 'Error al cambiar estado.');
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">Catálogo de Productos por Código</h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Configura códigos cortos (01, 02, 15...), precios exactos y botones rápidos del POS (protegido por PIN Admin)
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCategoriesModalOpen(true)}
            className="min-h-[46px] px-4 rounded-2xl bg-[#FBF7EB] hover:bg-[#F5ECD2] border border-[#DFCFA3] text-[#6E5312] text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm"
          >
            <FolderCog className="w-4 h-4 text-[#9A761D]" /> Categorías ({categories.length})
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="min-h-[46px] px-4 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" /> Importar Excel / CSV
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[46px] px-4 rounded-2xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold flex items-center gap-2 active:scale-95 transition shadow-sm"
          >
            <Plus className="w-4 h-4" /> Nuevo Producto
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por código o nombre..."
            className="w-full min-h-[46px] pl-11 pr-4 rounded-2xl bg-white border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as ProductCategory | 'ALL')}
          aria-label="Filtrar por categoría"
          className="min-h-[46px] px-4 py-2.5 rounded-2xl bg-white border border-stone-200 text-sm font-medium text-stone-800 cursor-pointer"
        >
          <option value="ALL">Todas las categorías</option>
          {categories.map((cat) => (
            <option key={cat.slug} value={cat.slug}>
              {cat.name}
            </option>
          ))}
        </select>
      </div>

      {/* Product table */}
      {loading ? (
        <TableSkeleton rows={8} />
      ) : products.length === 0 ? (
        <div className="rounded-3xl bg-white border border-stone-200 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-stone-600">
            No se encontraron productos con los filtros actuales.
          </p>
          {(search || categoryFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCategoryFilter('ALL');
              }}
              className="min-h-[38px] px-4 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-semibold text-stone-700"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="rounded-3xl bg-white border border-stone-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-stone-50 border-b border-stone-200 text-xs font-semibold text-stone-600">
                    <th className="py-3.5 px-4">Código</th>
                    <th className="py-3.5 px-4">Producto</th>
                    <th className="py-3.5 px-4">Categoría</th>
                  <th className="py-3.5 px-4">Precio</th>
                  <th className="py-3.5 px-4">Estado</th>
                  <th className="py-3.5 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-sm">
                {visibleProducts.map((p) => (
                  <tr key={p.id} className={p.active ? 'hover:bg-stone-50/70' : 'opacity-55 bg-stone-50'}>
                    <td className="py-3 px-4">
                      <span className="px-2.5 py-1 rounded-lg bg-stone-900 text-white text-xs font-bold">
                        {p.code}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-semibold text-stone-900">
                      <span>{p.name}</span>
                      {p.is_quick_button === 1 && (
                        <span className="ml-2 px-1.5 py-0.5 rounded-md bg-[#EEF6EA] text-[#477C31] border border-[#C9DFBF] text-[10px] font-bold">
                          Rápido
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-stone-600">
                      {getCategoryLabel(p.category, categories)}
                    </td>
                    <td className="py-3 px-4 font-bold text-[#9A761D]">
                      {formatCents(p.price_cents)}
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={togglingId === p.id}
                        onClick={() => toggleActive(p)}
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-xl disabled:opacity-50 ${
                          p.active
                            ? 'bg-[#EEF6EA] text-[#477C31]'
                            : 'bg-stone-200 text-stone-600'
                        }`}
                      >
                        {p.active ? (
                          <>
                            <ToggleRight className="w-4 h-4" /> Activo
                          </>
                        ) : (
                          <>
                            <ToggleLeft className="w-4 h-4" /> Inactivo
                          </>
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-4 pr-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>
          <LoadMoreBar
            shownCount={visibleProducts.length}
            totalCount={products.length}
            itemLabel="productos"
            onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
          />
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingProduct ? `Editar Producto [${editingProduct.code}]` : 'Nuevo Producto'}
        maxWidthClass="max-w-lg"
        closeOnBackdrop={false}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Código *</label>
              <input
                required
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Ej. 16"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-bold uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Precio ($) *</label>
              <input
                required
                type="number"
                step="0.05"
                min="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Ej. 1.25"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-bold"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Nombre del Producto *
            </label>
            <input
              required
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Licuado de Fresa"
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Categoría</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductCategory)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white"
              >
                {categories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Orden</label>
              <input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
              <input
                type="checkbox"
                checked={isQuickButton}
                onChange={(e) => setIsQuickButton(e.target.checked)}
                className="w-4 h-4 accent-[#5B9A40]"
              />
              Mostrar botón rápido en Caja POS
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 accent-[#5B9A40]"
              />
              Producto activo
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2.5 rounded-xl border border-stone-200 text-sm font-semibold text-stone-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold disabled:opacity-50"
            >
              {submitting ? 'Guardando...' : 'Guardar Producto'}
            </button>
          </div>
        </form>
      </Modal>

      <ImportModal
        open={importOpen}
        mode="products"
        onClose={() => setImportOpen(false)}
        onImported={loadProducts}
        onRequireAdmin={onRequireAdmin}
        onNotify={onNotify}
      />

      {/* Categories Management Modal */}
      <Modal
        open={categoriesModalOpen}
        onClose={() => setCategoriesModalOpen(false)}
        title="Categorías de Alimentos"
        subtitle="Agrega o elimina categorías visibles en Caja POS y Menú (requiere PIN Admin)"
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <form onSubmit={handleCreateCategory} className="flex flex-col sm:flex-row gap-2">
            <input
              required
              type="text"
              minLength={2}
              maxLength={50}
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="Nueva categoría (ej. Postres, Panadería)..."
              className="w-full min-w-0 sm:flex-1 px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#5B9A40]"
            />
            <button
              type="submit"
              disabled={savingCategory}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#5B9A40] hover:bg-[#477C31] text-white text-sm font-semibold disabled:opacity-50 shrink-0"
            >
              {savingCategory ? 'Creando...' : 'Agregar'}
            </button>
          </form>

          <p className="text-[11px] text-stone-500 bg-stone-50 border border-stone-200 rounded-xl px-3 py-2">
            Solo se pueden eliminar categorías con <strong>0 producto(s)</strong> asignados. Si una categoría tiene productos, cámbialos de categoría primero.
          </p>

          <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200 overflow-hidden">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-3 px-3.5 py-3 bg-white"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-sm text-stone-900 truncate">{cat.name}</p>
                  <p className="text-[11px] text-stone-500 break-words">
                    Código: <span className="font-mono">{cat.slug}</span> •{' '}
                    {cat.product_count ?? 0} producto(s)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={deletingCatId === cat.id || (cat.product_count ?? 0) > 0}
                  onClick={() => setDeletingCategory(cat)}
                  className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-40 shrink-0"
                  title={
                    (cat.product_count ?? 0) > 0
                      ? 'Reasigna o mueve los productos antes de eliminar'
                      : 'Eliminar categoría'
                  }
                >
                  <Trash2 className="w-3.5 h-3.5" /> Eliminar
                </button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={Boolean(deletingCategory)}
        onCancel={() => setDeletingCategory(null)}
        onConfirm={async () => {
          if (!deletingCategory) return;
          const target = deletingCategory;
          try {
            await handleDeleteCategory(target);
          } finally {
            setDeletingCategory(null);
          }
        }}
        title="Eliminar categoría"
        message={
          deletingCategory
            ? `¿Seguro que deseas eliminar la categoría "${deletingCategory.name}"? Esta acción requiere PIN Admin.`
            : ''
        }
        confirmLabel="Sí, eliminar"
        tone="danger"
        loading={Boolean(deletingCategory && deletingCatId === deletingCategory.id)}
      />
    </div>
  );
}
