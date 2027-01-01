"""
Kodsuz kodlama arayüzünü başlatır:  python run.py [--port 8000] [--no-browser]

Uygulama dimag_server/ klasöründedir. Arayüz derlenmemişse (dimag_server/ui/dist yok) önce derler (npm gerekir), sunucuyu açar ve tarayıcıda gösterir.
Port doluysa sıradaki boş portu kullanır.
"""

import argparse
import os
import shutil
import socket
import subprocess
import sys
import threading
import webbrowser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dimag_server")   # arayüz uygulaması (sunucu + ui) bu klasörde
UI = os.path.join(ROOT, "ui")
HOST = "127.0.0.1"   # kullanıcı kodu sandbox'sız çalışır: yalnız bu makineden erişilir (SOP §14)


def build_ui() -> None:
    npm = shutil.which("npm")
    if npm is None:
        sys.exit("Arayüz derlenmemiş (ui/dist yok) ve npm bulunamadı. Node.js kurup yeniden deneyin.")
    if not os.path.isdir(os.path.join(UI, "node_modules")):
        subprocess.run([npm, "install", "--no-audit", "--no-fund"], cwd=UI, check=True)
    subprocess.run([npm, "run", "build"], cwd=UI, check=True)


def free_port(start: int) -> int:
    for port in range(start, start + 50):
        with socket.socket() as s:
            if s.connect_ex((HOST, port)) != 0:   # kimse dinlemiyor
                return port
    sys.exit(f"{start}–{start + 49} arasında boş port yok")


def main() -> None:
    ap = argparse.ArgumentParser(description="Kodsuz kodlama arayüzünü başlatır")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true", help="tarayıcıyı açma")
    ap.add_argument("--build", action="store_true", help="arayüzü yeniden derle")
    args = ap.parse_args()

    try:
        import uvicorn
    except ImportError:
        sys.exit("Bağımlılıklar kurulu değil:  python -m pip install -r dimag_server/requirements.txt")
    if args.build or not os.path.isfile(os.path.join(UI, "dist", "index.html")):
        build_ui()

    os.chdir(ROOT)
    sys.path.insert(0, ROOT)
    port = free_port(args.port)
    url = f"http://{HOST}:{port}/"
    print(f"Kodsuz Kodlama: {url}   (durdurmak için Ctrl+C)", flush=True)
    if not args.no_browser:
        threading.Timer(1.5, webbrowser.open, args=(url,)).start()
    uvicorn.run("server.app:app", host=HOST, port=port)


if __name__ == "__main__":
    main()
