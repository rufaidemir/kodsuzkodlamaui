"""python -m server  →  arayüzü http://127.0.0.1:8000 adresinde açar."""

import uvicorn

if __name__ == "__main__":
    uvicorn.run("server.app:app", host="127.0.0.1", port=8000)
