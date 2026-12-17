interface Props {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
}

export function Pagination({ page, pageSize, total, onChange }: Props) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between border-t border-chalk-line px-4 py-3 text-sm text-ink-soft">
      <span>
        {from}-{to} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-2">
        <button type="button" className="btn-ghost px-3 py-1.5" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </button>
        <span className="hidden sm:inline">
          Page {page} of {pages}
        </span>
        <button type="button" className="btn-ghost px-3 py-1.5" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
