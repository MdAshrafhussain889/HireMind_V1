import httpx
base = "http://127.0.0.1:2358"
for path in ["/", "/about", "/status", "/version", "/languages", "/submissions/?page=1&per_page=1"]:
    try:
        r = httpx.get(f"{base}{path}", timeout=5)
        print(f"{path}: {r.status_code}")
        if r.status_code == 200:
            text = str(r.text)[:300]
            print(f"  {text}")
    except Exception as e:
        print(f"{path}: ERROR - {e}")
