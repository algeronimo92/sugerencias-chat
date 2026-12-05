#!/bin/sh
# Arranca como root solo para dejar la carpeta de media en manos del usuario
# `app` y enseguida le pasa el proceso (uvicorn, el worker o lo que diga el
# `command` de compose) sin privilegios.
#
# Por qué el chown y no solo `USER app`: en producción ./data/media está
# montada desde el host y todo lo que hay adentro lo escribió root mientras
# la app corría como root. Sin esto, el primer deploy no podría guardar ni
# borrar un adjunto. Durante el blue-green el color viejo (todavía root) puede
# dejar algún archivo suyo; el próximo arranque lo vuelve a corregir.
set -eu

if [ "$(id -u)" = "0" ] && [ "${RUN_AS_ROOT:-0}" != "1" ]; then
    if [ -d /app/media ]; then
        # Solo lo que no es de `app`: en arranques siguientes no toca nada.
        find /app/media ! -user app -exec chown app:app {} +
    fi
    # setpriv cambia el usuario pero no HOME, que seguía en /root. asyncpg
    # busca ~/.postgresql/root.crt en cada conexión TLS y tolera que no
    # exista, no que no se pueda leer: con /root cerrado para `app` toda
    # conexión a la base fallaba con PermissionError y el primer deploy no
    # pasó de las migraciones (2026-12-04).
    export HOME=/app
    exec setpriv --reuid=app --regid=app --init-groups -- "$@"
fi

exec "$@"
