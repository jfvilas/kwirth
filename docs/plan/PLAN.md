# Wordmaster · PLAN

> Plan de ingeniería. El qué y el porqué están en [PRD.md](PRD.md) (D1–D26 cerradas el 2026-12-12); aquí solo
> el cómo, por fases. Cada fase termina en algo que se puede probar y se cierra con tests en verde.
> Append-only: lo que cambie se marca, no se borra.

## Punto de partida (verificado 2026-12-12)

- Scaffolder: `tools/create-kwirth-plugin.mjs --id wordmaster --publisher @jfvilas --tags game`. Genera un canal
  `resourced: true`, `sources: [KUBERNETES]` y los ficheros de front de un canal de pods. **Hay que quitar lo que
  sobra** (assets de pod, `addObject`, etc.): Wordmaster no toca el cluster.
- Rutas públicas: el core monta el `router` del canal **sin middleware de autenticación** cuando el canal declara
  `providesRouter = true` y `routerAlias` (`back/src/tools/ClusterRouting.ts:20-58`, `back/src/index.ts:2359-2365`,
  hot-install en `:2022-2030`, hot-reload en `:2497-2499`). URL: `<rootPath>/channel/wordmaster/…`.
  Referencias: `plugins/specula/src/back/api/SpeculaApi.ts` (API v1, openapi y router delegado para el
  hot-reload) y `plugins/iria-demo/src/back/index.ts:44-88`.
- Bundle del back: **express no puede ser external** (el back se carga desde un temporal sin `node_modules`). Hay
  que copiar el mapeo de `plugins/iria-demo/build.mjs` (`external: ['knex', 'pg']`).
- Postgres: `@kwirthmagnify/kwirth-common-sql/back` (`ensureDb`, `getDb`, `ensureSchemaOnce`). Plantilla:
  `plugins/iria-demo/src/back/db/`.
- Admin: comandos del canal por websocket, con la escalera `['', 'none', 'cluster', 'admin']` y
  `getScopeCatalog`, como iria-demo. **Ninguna operación de admin va por el router público.**

## Estructura

```
src/common/   tipos y motor puro del juego (normalizar, puntuar) — lo usan el back, la página y los tests
src/back/     canal, router público (api/), db/ (Connection, Schema, repositorios), calendario
src/public/   página del juego: TS + CSS, compilada por esbuild a un string que el back sirve incrustado
src/front/    consola de admin dentro de Kwirth
tests/        unitarios (node:test + c8)
e2e/          Playwright: jugador y admin
```

## Fases

### F0 — Esqueleto que arranca
- Limpiar el scaffold: canal autónomo (`cluster: false`, `resourced: false`, `endpoints: []`), sin assets de pod.
- `providesRouter` + `routerAlias = 'wordmaster'`, con el router delegado al estilo de Specula. `GET /health` → 200.
- `build.mjs`: express empaquetado, `knex`/`pg` external, y una entrada nueva para `src/public` que sale como string.
- `db/Connection.ts` y `db/Schema.ts` con `ensureSchemaOnce` (consumer `wordmaster`; `WORDMASTER_DB_CONSUMER` en tests).
- **Hecho cuando**: el plugin carga en el dev desde `dist`, `/channel/wordmaster/health` responde sin login y la
  base `kwirth_wordmaster` existe.

### F1 — Motor del juego (`src/common`)
- `normalizeWord`: mayúsculas, sin tildes ni diéresis, Ñ distinta de N, solo letras del alfabeto de 27 (D3).
- `scoreGuess(guess, solution) → EHint[]` con la regla de repetidas de D1. `EHint` es un enum en common.
- **Hecho cuando**: batería unitaria con repetidas (DEUDA/DUQUE, casos de letra presente dos veces), tildes, Ñ y
  longitudes incorrectas. Cobertura del motor al 100 %.

### F2 — Back: datos y API pública
- Tablas: `words` (palabra, `is_solution`), `calendar` (día, palabra, número; único por día y por palabra),
  `daily_stats` (día, empezadas, terminadas, aciertos, distribución), `settings`.
- Calendario (D5): asignar la palabra del día al primer acceso, de forma atómica, sin repetir; los días
  futuros fijados por el admin se respetan.
- API v1: `GET /api/v1/today`, `POST /api/v1/guess`, `GET /api/v1/solution/:date`, `GET /api/v1/openapi.json`.
  Las estadísticas se cuentan desde `guess` (1.er intento = empezada; acierto o 6.º = terminada).
- Límite de peticiones por IP en memoria; interruptor de juego público → 503.
- **Hecho cuando**: tests de integración contra Postgres (base desechable) cubren los RF10–RF14 y ninguna
  respuesta anterior al final de la partida contiene la solución.

### F3 — Página pública
- `GET /` sirve el HTML con el CSS y el JS incrustados. Tablero 5×6, teclado español con Ñ, teclado físico,
  estado del día y estadísticas propias en `localStorage`, compartir con rejilla de emojis (RF1–RF9).
- Paleta, tipografía y logo propios (D10). Textos en inglés (D11).
- **Hecho cuando**: e2e del jugador (acierto, fallo, intento inválido, recarga a mitad de partida, compartir) en
  móvil y escritorio.

### F4 — Consola de admin
- Pestañas (enum) Dictionary · Calendar · Statistics · Settings. Comandos de canal con scope `admin`.
- Dictionary: cargar y exportar las dos listas, buscar, añadir y quitar (RF15). Calendar: pasados y próximos 30,
  fijar o cambiar días futuros (RF16). Statistics: tabla y gráfico por día, un punto por día (RF17).
  Settings: zona horaria (con aviso, PRD §8), fecha de inicio, título, interruptor; URLs copiables (RF18–RF19).
- Tablas ordenables y redimensionables, como el resto de Kwirth.
- **Hecho cuando**: e2e del admin cubre los criterios 6 y 7 del PRD.

### F5 — Diccionario RLA-ES + comprobación DLE (PRD D17)
- Importador de RLA-ES (hunspell `.dic` + `.aff`): palabras de 5 letras, normalizadas, separadas en
  *soluciones* (formas base) e *intentos válidos* (todas). Licencia y atribución en el paquete.
- Comprobador DLE: cola lenta (una petición cada pocos segundos), resultado `verified | missing | unknown` y
  forma con tilde por palabra. Solo entran en el calendario las `verified`. Interruptor en Ajustes.
- Consola: estado de la comprobación (pendientes, verificadas, ausentes) y botón para lanzarla.
- **Hecho cuando**: tests del importador con un `.dic` de muestra y del comprobador contra un servidor falso
  (los tests nunca llaman a `dle.rae.es`).

### F6 — Modo party (PRD §11)
- Tablas: `rooms`, `room_players` (email, nombre, token del enlace personal, palabra propuesta),
  `room_rounds`, `room_results`. Borrado a los 30 días (D24) en un barrido periódico.
- Verificación del anfitrión e invitaciones por el sender de email elegido en Ajustes
  (`backChannelObject.senders`, referencia: `plugins/asteroids/src/back/index.ts`). Límites de D22.
- Motor de sala: orden de turnos al azar, turno de propuesta con tiempo limitado y paso al siguiente si no hay
  palabra válida (D19), quien propone o pierde su turno no juega esa ronda (D21), los cuatro modos de juego
  (D20). Las soluciones nunca salen antes de tiempo (D26).
- API pública `/api/v1/rooms/…` autenticada por el token del enlace personal; marcador por SSE (D25).
- Página: crear sala, sala de espera, proponer palabra, jugar ronda, clasificación.
- Consola: lista de salas, cancelar, límites, sender (RF27).
- **Hecho cuando**: tests del motor de sala (modos, desempates, ventana que cierra) y e2e de una sala de 3
  jugadores en directo y otra en ventana. **El e2e nunca manda emails reales**: usa un sender de pruebas.

### F7 — Publicación
- README (qué es, cómo exponer la ruta, API con ejemplos `curl`), guía en `docs/`, icono SVG propio.
- Publicar `@jfvilas/kwirth-plugin-wordmaster`, añadir su entrada al `manifest.json` raíz de jfvilas/kwirth, crear
  el tag y subir con subtree.

## Abierto
- D15 (enlace a la RAE) obliga a que `words` guarde la forma original además de la normalizada: entra en F2.
  D16 (cabeceras anti-iframe) entra en F3.
- PRD P3 (cómo se gana en cada modo de juego). Solo afecta a F6.
