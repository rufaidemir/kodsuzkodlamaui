"""Kodsuz kodlama sunucusu: uçlar (server/kodsuz.py) + derlenmiş arayüz (ui/dist)."""

import os

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from . import kodsuz
from .kodsuz_graph import ROOT

UI_DIST = os.path.join(ROOT, "ui", "dist")


def create_app(serve_ui: bool = False) -> FastAPI:
    app = FastAPI(title="Dimag kodsuz kodlama")
    app.include_router(kodsuz.router)   # docs/KODSUZ_SOZLESME.md
    if serve_ui and os.path.isdir(UI_DIST):
        app.mount("/", StaticFiles(directory=UI_DIST, html=True), name="ui")
    return app


app = create_app(serve_ui=True)
