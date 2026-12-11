"""Las imágenes se construyen siempre igual y la API no corre como root.

`python:3.12-slim`, `node:22-alpine` y `nginx:alpine` se movían solas: dos
builds del mismo commit podían traer otro Python, otro Node u otra Debian.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILES = sorted(
    path for path in ROOT.glob("**/Dockerfile")
    if "node_modules" not in path.parts and ".git" not in path.parts
)
COMPOSE_FILES = sorted(ROOT.glob("compose*.yml")) + sorted((ROOT / "traefik").glob("*.yml"))
# Versión con parche (1.30.6, 3.12.16, v0.33.1). La variante (-slim-trixie,
# -alpine3.24) puede seguir, pero la versión no puede faltar.
EXACT = re.compile(r":v?\d+\.\d+\.\d+")
# PostgreSQL numera solo mayor.menor desde la 10: 16.14 ya es exacta.
POSTGRES_EXACT = re.compile(r"^postgres:\d+\.\d+-")


def _pinned(image: str) -> bool:
    return bool(EXACT.search(image) or POSTGRES_EXACT.search(image))


def _stages(text: str) -> set[str]:
    return {match.group(1) for match in re.finditer(r"^FROM\s+\S+\s+AS\s+(\S+)", text, re.M | re.I)}


@pytest.mark.parametrize("dockerfile", DOCKERFILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_every_base_image_has_an_exact_version(dockerfile: Path) -> None:
    text = dockerfile.read_text(encoding="utf-8")
    stages = _stages(text)
    floating = [
        image for image in re.findall(r"^FROM\s+(\S+)", text, re.M | re.I)
        if image not in stages and not _pinned(image)
    ]

    assert floating == []


def test_compose_images_have_an_exact_version() -> None:
    floating = []
    for compose in COMPOSE_FILES:
        for image in re.findall(r"^\s*image:\s*(\S+)", compose.read_text(encoding="utf-8"), re.M):
            # Las que se construyen acá llevan el tag que les pone el deploy.
            if image.startswith("cliniventas-"):
                continue
            if not _pinned(image):
                floating.append(f"{compose.name}: {image}")

    assert floating == []


def test_the_api_drops_root_before_starting() -> None:
    dockerfile = (ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    entrypoint = (ROOT / "backend" / "docker-entrypoint.sh").read_text(encoding="utf-8")

    assert 'ENTRYPOINT ["/app/docker-entrypoint.sh"]' in dockerfile
    assert "useradd --system --uid 10001" in dockerfile
    # Lo último que hace como root es entregar el proceso al usuario `app`.
    assert re.search(r"exec setpriv --reuid=app --regid=app --init-groups -- \"\$@\"", entrypoint)
    # Con HOME=/root, asyncpg no puede leer ~/.postgresql/root.crt y ninguna
    # conexión TLS a la base abre (el deploy del 2026-12-04 falló así).
    assert re.search(r"export HOME=/app\n\s*exec setpriv", entrypoint)
