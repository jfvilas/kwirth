# Wordmaster (plugin) — histórico de métricas de test

> Registro **incremental** de la suite del plugin, una fila por **CL9 / tag**. En cada cierre se **añade**
> una fila arriba (punto 2 de la CL9); **no se sobrescribe**, porque es un histórico.
>
> **De dónde sale cada dato:**
> - **Harness**: los tests que cuenta `npm test` (`node --test` sobre los bundles de esbuild) en `plugins/wordmaster/`,
>   contra el Postgres de pruebas (`KWIRTH_SQL_PORT=5433`).
> - **Cobertura**: `COVERAGE=1 npm test`, medida con **c8** y llevada a `src/` con los source maps.
> - **e2e**: `plugins/wordmaster/e2e/`, un Playwright aislado contra el dev en marcha (consola de Kwirth y página
>   pública). No es destructivo: sus palabras entran y salen del diccionario, sus salas quedan cerradas y los ajustes
>   que cambia vuelven a su valor.

| Fecha | Versión / tag | Harness | Cobertura (líneas / ramas / funcs) | e2e (specs / casos) | Notas |
|---|---|---|---|---|---|
| 2026-12-14 | `plugin/wordmaster@0.1.2` | **111** | **94,88% / 91,86% / 89,34%** | 2 / 16 | Carga automática del diccionario al arrancar (vacío → RLA-ES + Wiktionary); soluciones por lema de Wiktionary y frecuencia configurable (`solutionMinZipf`, *Regenerate solutions*); marca a mano que se respeta (`manual_solution`, «by hand»); tabla del diccionario con salto a la RAE y filtro Solutions / Valid guesses / All words, en `useStandardTable` de common-front; calendario en dos tablas y estadísticas con la palabra del día. 0.1.1 quitó el comprobador del DLE (sin fila propia). |
| 2026-12-14 | `plugin/wordmaster@0.1.0` | **113** | **94,77% / 91,27% / 89,01%** | 2 / 16 | **Primera versión (F0–F7).** Juego del día en español (RLA-ES con soluciones curadas por frecuencia, Wiktionary como intentos válidos, sin conjugaciones ni plurales como solución), API pública con OpenAPI, consola de admin (diccionario, calendario, salas, ajustes) y modo party: salas con código y enlace, *Your rooms*, matches por bloques de cinco modos (rondas por modo, Shrinking con los intentos elegidos, Your word que puntúa como Base), jugar solo, salir de una sala y celda tocable en el tablero. |
