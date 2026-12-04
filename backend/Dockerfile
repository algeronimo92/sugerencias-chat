# Versión exacta: con `python:3.12-slim` cada build podía traer otro Python y
# otra Debian sin que nada en el repo cambiara.
FROM python:3.12.16-slim-trixie

WORKDIR /app

# ffmpeg: recomprime los videos que superan el límite antes de enviarlos
# (app/modules/media/media_storage.compress_video) y convierte las notas de voz
# grabadas en el navegador a Ogg/Opus, el único formato que Meta Cloud API
# reproduce como PTT (app/modules/media/media_storage.transcode_audio_to_ogg_opus).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# La app corre con un usuario sin privilegios: un fallo en el parseo de un
# adjunto (ffmpeg, Pillow) ya no da root dentro del contenedor. uid fijo para
# que los archivos del volumen de media tengan siempre el mismo dueño.
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --no-create-home --home-dir /app app

COPY . .
RUN mkdir -p /app/media && chown app:app /app/media \
    && chmod +x /app/docker-entrypoint.sh

EXPOSE 8000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
