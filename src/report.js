export function formatReport(results) {
  const items = Array.isArray(results) ? results : [];
  const width = items.reduce((max, item) => Math.max(max, String(item?.condition ?? '').length), 0);
  return items
    .map((item) => {
      const label = String(item?.condition ?? '').padEnd(width);
      const status = item?.ok ? 'PASS' : 'FAIL';
      const duration = Math.round(Number(item?.durationMs ?? 0));
      const line = `${label}  ${status}  ${duration}ms`;
      if (item?.ok) return line;
      const code = item?.code ?? 'IMPORT_FAILED';
      const message = typeof item?.error === 'string' ? item.error.replace(/\s+/g, ' ').trim() : '';
      return message ? `${line}  ${code}: ${message}` : `${line}  ${code}`;
    })
    .join('\n');
}

export function toJSON(results, dir) {
  const items = Array.isArray(results) ? results : [];
  return {
    dir,
    ok: items.every((item) => item?.ok === true),
    results: items.map((item) => ({
      condition: item?.condition,
      ok: item?.ok === true,
      error: item?.error ?? null,
      code: item?.code ?? null,
      durationMs: Math.round(Number(item?.durationMs ?? 0)),
    })),
  };
}
