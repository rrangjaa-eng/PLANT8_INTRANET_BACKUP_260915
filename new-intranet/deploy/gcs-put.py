"""버킷에 파일 하나를 올린다(HMAC 키, 표준 라이브러리만). EC2의 plant8-intranet-sync가 쓴다.
사용: GCS_HMAC_ID=.. GCS_HMAC_SECRET=.. python3 gcs-put.py <버킷> <객체이름> <파일>
"""
import datetime
import hashlib
import hmac
import os
import sys
import urllib.parse
import urllib.request

HOST = os.environ.get("GCS_HOST", "storage.googleapis.com")
SCHEME = os.environ.get("GCS_SCHEME", "https")


def _h(key, msg):
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def sign(method, bucket, key, payload_hash, access, secret, now):
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    day = now.strftime("%Y%m%d")
    uri = "/" + urllib.parse.quote(bucket, safe="") + "/" + urllib.parse.quote(key, safe="/~")
    headers = {"host": HOST, "x-amz-content-sha256": payload_hash, "x-amz-date": amz_date}
    signed = ";".join(sorted(headers))
    canonical = "\n".join([
        method, uri, "",
        "".join(f"{k}:{headers[k]}\n" for k in sorted(headers)),
        signed, payload_hash,
    ])
    scope = f"{day}/auto/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    k = _h(("AWS4" + secret).encode(), day)
    for part in ("auto", "s3", "aws4_request"):
        k = _h(k, part)
    sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
    headers["Authorization"] = f"AWS4-HMAC-SHA256 Credential={access}/{scope}, SignedHeaders={signed}, Signature={sig}"
    return uri, headers


def put(bucket, key, path):
    data = open(path, "rb").read()
    payload_hash = hashlib.sha256(data).hexdigest()
    uri, headers = sign("PUT", bucket, key, payload_hash, os.environ["GCS_HMAC_ID"], os.environ["GCS_HMAC_SECRET"],
                        datetime.datetime.now(datetime.timezone.utc))
    headers.pop("host")
    req = urllib.request.Request(f"{SCHEME}://{HOST}{uri}", data=data, method="PUT", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")[:500]
        sys.stderr.write(f"업로드 실패 {e.code}: {body}\n")
        sys.exit(1)


if __name__ == "__main__":
    put(sys.argv[1], sys.argv[2], sys.argv[3])
