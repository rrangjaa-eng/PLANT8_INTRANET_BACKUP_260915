/**
 * 구글 클라우드 REST 부르기 한 곳: 로그인 토큰과 주소.
 * 웹(첨부 파일)·가져오기 작업(scripts/sync-job.ts)·받는 곳(scripts/sync-upload.ts)이 함께 쓴다.
 * 시험은 STORAGE_BASE·METADATA_BASE·GCP_TOKEN 으로 가짜 서버(tests/fakeGcp.ts)를 가리킨다. 부를 때마다 읽는다(시험이 주소를 나중에 정하므로).
 */
export const storageBase = () => process.env.STORAGE_BASE || "https://storage.googleapis.com";
const metadataBase = () => process.env.METADATA_BASE || "http://metadata.google.internal";

let cached: { v: string; exp: number } | undefined;
export async function gcpToken(): Promise<string> {
  if (process.env.GCP_TOKEN) return process.env.GCP_TOKEN;
  if (cached && cached.exp > Date.now() + 60_000) return cached.v;
  const r = await fetch(`${metadataBase()}/computeMetadata/v1/instance/service-accounts/default/token`, { headers: { "Metadata-Flavor": "Google" } });
  if (!r.ok) throw new Error(`토큰 실패 ${r.status}`);
  const j = (await r.json()) as { access_token: string; expires_in: number };
  cached = { v: j.access_token, exp: Date.now() + (j.expires_in || 0) * 1000 };
  return j.access_token;
}

export async function gcpFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await gcpToken()}` } });
}

export const objectUrl = (bucket: string, name: string) => `${storageBase()}/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}`;
export const uploadUrl = (bucket: string, name: string, more: Record<string, string> = {}) =>
  `${storageBase()}/upload/storage/v1/b/${bucket}/o?${new URLSearchParams({ uploadType: "media", name, ...more })}`;
