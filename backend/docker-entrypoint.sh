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
    exec setpriv --reuid=app --regid=app --init-groups -- "$@"
fi

exec "$@"
