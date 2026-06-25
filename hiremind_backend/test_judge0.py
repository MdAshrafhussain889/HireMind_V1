import httpx, time
base = "http://127.0.0.1:2358"

# Submit without wait (async)
r = httpx.post(f"{base}/submissions", params={"base64_encoded": "false"}, json={
    "source_code": "print(42)",
    "language_id": 71,
}, timeout=10)
print(f"Submit status: {r.status_code}")
token = r.json().get("token")
print(f"Token: {token}")

# Poll for result
if token:
    for i in range(20):
        r = httpx.get(f"{base}/submissions/{token}", params={"base64_encoded": "false"}, timeout=10)
        status = r.json().get("status", {})
        sid = status.get("id")
        desc = status.get("description", "")
        print(f"  Poll {i}: id={sid} desc={desc}")
        if sid and sid >= 3:  # finished
            print(f"  stdout: {r.json().get('stdout', '')}")
            break
        time.sleep(1)
