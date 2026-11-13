export function Flash({ q }: { q: Record<string, string> }) {
  return (
    <>
      {q.msg && <div className="flash msg" role="status">{q.msg}</div>}
      {q.error && <div className="flash error" role="alert">{q.error}</div>}
    </>
  );
}
