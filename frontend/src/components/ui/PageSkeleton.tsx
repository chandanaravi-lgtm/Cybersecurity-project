/** Layout placeholder shown while a screen's code chunk loads. It shows no progress or data. */
export function PageSkeleton() {
  const bar = 'animate-pulse rounded-md bg-ink-750';
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading page</span>
      <div className={`${bar} h-8 w-56 max-w-full`} />
      <div className={`${bar} h-4 w-96 max-w-full`} />
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="space-y-3 rounded-xl border border-line bg-ink-800 p-4"><div className={`${bar} h-4 w-1/2`} /><div className={`${bar} h-16`} /></div>)}
      </div>
      <div className="space-y-3 rounded-xl border border-line bg-ink-800 p-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className={`${bar} h-10`} />)}
      </div>
    </div>
  );
}
