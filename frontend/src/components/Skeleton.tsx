export const PAGE_SIZE = 30;

export function LoadMoreBar({
  shownCount,
  totalCount,
  pageSize = PAGE_SIZE,
  itemLabel = 'registros',
  onLoadMore,
}: {
  shownCount: number;
  totalCount: number;
  pageSize?: number;
  itemLabel?: string;
  onLoadMore: () => void;
}) {
  if (totalCount <= PAGE_SIZE && shownCount >= totalCount) return null;
  const remaining = Math.max(0, totalCount - shownCount);
  const nextBatch = Math.min(pageSize, remaining);

  return (
    <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl bg-white border border-stone-200 px-4 py-3 shadow-sm">
      <p className="text-xs text-stone-500">
        Mostrando <strong className="text-stone-900">{Math.min(shownCount, totalCount)}</strong> de{' '}
        <strong className="text-stone-900">{totalCount}</strong> {itemLabel}
      </p>
      {remaining > 0 && (
        <button
          type="button"
          onClick={onLoadMore}
          className="px-4 py-2.5 rounded-xl bg-stone-900 text-white text-xs sm:text-sm font-semibold hover:bg-stone-800 active:scale-[0.99] transition"
        >
          Mostrar {nextBatch} más (quedan {remaining})
        </button>
      )}
    </div>
  );
}

export function PosGridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl bg-white border border-stone-200 p-3.5 min-h-[104px] flex flex-col justify-between animate-pulse"
        >
          <div className="space-y-2">
            <div className="h-3 w-16 rounded-md bg-stone-200" />
            <div className="h-4 w-4/5 rounded-md bg-stone-200" />
          </div>
          <div className="mt-3 flex items-center justify-between">
            <div className="h-4 w-12 rounded-md bg-stone-200" />
            <div className="h-7 w-7 rounded-xl bg-stone-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CardsGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-4 animate-pulse"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="h-3 w-20 rounded-md bg-stone-200" />
              <div className="h-5 w-3/4 rounded-md bg-stone-200" />
              <div className="h-3 w-1/2 rounded-md bg-stone-100" />
            </div>
            <div className="h-6 w-20 rounded-full bg-stone-100" />
          </div>
          <div className="space-y-2 pt-2 border-t border-stone-100">
            <div className="h-3.5 w-full rounded-md bg-stone-100" />
            <div className="h-3.5 w-5/6 rounded-md bg-stone-100" />
          </div>
          <div className="flex gap-2 pt-2">
            <div className="h-10 flex-1 rounded-xl bg-stone-100" />
            <div className="h-10 w-24 rounded-xl bg-stone-200" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function StatementsListSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4 animate-pulse"
        >
          <div className="space-y-2.5 flex-1">
            <div className="flex items-center gap-2">
              <div className="h-5 w-16 rounded-full bg-stone-200" />
              <div className="h-5 w-48 rounded-md bg-stone-200" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="h-8 rounded-xl bg-stone-100" />
              <div className="h-8 rounded-xl bg-stone-100" />
              <div className="h-8 rounded-xl bg-stone-100" />
              <div className="h-8 rounded-xl bg-stone-200" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 lg:w-72">
            <div className="h-10 flex-1 rounded-xl bg-stone-100" />
            <div className="h-10 flex-1 rounded-xl bg-stone-200" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="rounded-3xl bg-white border border-stone-200 shadow-sm overflow-hidden animate-pulse">
      <div className="border-b border-stone-200 bg-stone-50 px-4 py-3 grid grid-cols-5 gap-4">
        <div className="h-3.5 w-16 rounded bg-stone-200" />
        <div className="h-3.5 w-32 rounded bg-stone-200" />
        <div className="h-3.5 w-24 rounded bg-stone-200" />
        <div className="h-3.5 w-16 rounded bg-stone-200" />
        <div className="h-3.5 w-20 rounded bg-stone-200 ml-auto" />
      </div>
      <div className="divide-y divide-stone-100">
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="px-4 py-3.5 grid grid-cols-5 gap-4 items-center">
            <div className="h-4 w-20 rounded bg-stone-200" />
            <div className="h-4 w-4/5 rounded bg-stone-200" />
            <div className="h-6 w-24 rounded-full bg-stone-100" />
            <div className="h-4 w-14 rounded bg-stone-200" />
            <div className="h-8 w-20 rounded-xl bg-stone-100 ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReportsKpiSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-3xl bg-white border border-stone-200 p-4 sm:p-5 space-y-2.5"
          >
            <div className="h-3 w-24 rounded bg-stone-200" />
            <div className="h-7 w-28 rounded-md bg-stone-200" />
            <div className="h-3 w-20 rounded bg-stone-100" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-3xl bg-white border border-stone-200 p-5 space-y-3">
          <div className="h-5 w-44 rounded bg-stone-200" />
          <div className="h-12 rounded-2xl bg-stone-100" />
          <div className="h-12 rounded-2xl bg-stone-100" />
        </div>
        <div className="rounded-3xl bg-white border border-stone-200 p-5 space-y-3">
          <div className="h-5 w-40 rounded bg-stone-200" />
          <div className="h-12 rounded-2xl bg-stone-100" />
          <div className="h-12 rounded-2xl bg-stone-100" />
        </div>
      </div>
    </div>
  );
}
