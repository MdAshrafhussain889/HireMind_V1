import httpx

# Test exactly like the backend does
url = "http://127.0.0.1:2358/submissions"
try:
    with httpx.Client(timeout=120.0) as client:
        response = client.post(
            url,
            params={"base64_encoded": "false", "wait": "true"},
            json={
                "source_code": "print(sum([1,2,3]))",
                "language_id": 71,
            },
        )
        print(f"Status: {response.status_code}")
        print(f"Body: {response.text[:500]}")
except Exception as e:
    print(f"Error: {type(e).__name__}: {e}")
