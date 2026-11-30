export function TableLoadingRows({ columns, label }: { columns: number; label: string }) {
  return (
    <>
      {[0, 1, 2].map((row) => (
        <tr key={row}>
          <td className="px-4 py-4" colSpan={columns}>
            {row === 0 && (
              <span className="sr-only" role="status">
                {label}
              </span>
            )}
            <div aria-hidden="true" className="flex animate-pulse gap-4">
              <span className="h-4 w-1/5 rounded bg-slate-200" />
              <span className="h-4 w-1/4 rounded bg-slate-100" />
              <span className="h-4 flex-1 rounded bg-slate-100" />
            </div>
          </td>
        </tr>
      ))}
    </>
  )
}
