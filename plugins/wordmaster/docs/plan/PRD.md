# Wordmaster — la palabra del día como juego · PRD

> Documento de definición de producto. **Previo al diseño técnico**: describe qué tiene que pasar y por qué,
> no cómo se implementa. El desglose en fases y streams vivirá en `PLAN.md`, junto a este documento.
>
> Estado: **decisiones D1–D26 CERRADAS** (validadas por el usuario el 2026-12-12). El 2026-12-12 el usuario
> cambió la entrada a la party (token en vez de emails, §11): D18, D19, D22 y D24 revisadas, D23 retirada.
> **Abierto: P4** (código corto para teclear el token).
>
> Plugin **OSS de jfvilas**: scope `@jfvilas`, licencia MIT, repo `github.com/jfvilas/kwirth`
> (`plugins/wordmaster`). Repo anidado propio, rama `master`, gitignorado en el core.

---

## 1. Resumen ejecutivo

Wordmaster es un **juego diario de adivinar una palabra**: un Mastermind con letras. Cada día hay una
palabra secreta de 5 letras, la misma para todo el mundo. El jugador tiene 6 intentos, y tras cada
intento sabe, letra a letra, si está **en su sitio**, si **está en la palabra pero en otro sitio**, o si
**no está**.

El plugin tiene tres caras:

```
  jugadores (cualquiera, sin login)          administrador (dentro de Kwirth)
          │                                              │
          ▼                                              ▼
  ┌───────────────────┐  ┌─────────────────┐   ┌────────────────────┐
  │ página del juego  │  │  API pública    │   │  consola de admin  │
  │ HTML, móvil y PC  │  │  JSON (v1)      │   │  (front del plugin)│
  └─────────┬─────────┘  └────────┬────────┘   └─────────┬──────────┘
            └──────────┬──────────┘                      │
                       ▼                                 ▼
               ┌──────────────────────────────────────────────┐
               │      back de Wordmaster  ──►  Postgres       │
               └──────────────────────────────────────────────┘
```

**Criterio de éxito**: una persona sin cuenta en Kwirth abre una URL, juega la partida del día desde el
móvil o el PC, y en ningún momento puede leer la solución en la página ni en el tráfico antes de terminar.
El administrador carga un diccionario y el juego funciona solo, día tras día, sin tocar nada más.

### Qué NO es

| No es | Qué es en realidad |
|---|---|
| Una copia de un juego concreto | La mecánica (Mastermind, Lingo, Jotto) es de dominio público. Nombre, aspecto, colores y textos son **propios** |
| Un diccionario o una "palabra del día" con definición | Es un **juego**. No hay definiciones (abierto A3) |
| Un juego con cuentas o rankings globales | La palabra del día se juega solo y sin identificarse. Para jugar con otros está el **modo party** (§11), con salas por invitación y sin cuentas |
| Algo que use el cluster | No lee ni escribe nada en Kubernetes. Kwirth es solo el sitio donde vive |

---

## 2. El problema

Kwirth ya sirve páginas y APIs a usuarios de fuera (Specula, llm-router), pero no tiene nada **ligero y
público** que sirva de ejemplo de plugin "back + página pública + API + admin" de principio a fin. Wordmaster
es eso: un producto pequeño y completo, útil por sí mismo (un juego diario para una intranet, una comunidad
o una web) y que sirve de plantilla de referencia para ese patrón.

---

## 3. Personas

| Persona | Qué quiere | Dónde |
|---|---|---|
| **Jugador** | Jugar la partida del día en un minuto, en el móvil, sin registrarse | Página pública |
| **Integrador** | Meter el juego en su web o app con su propia interfaz | API pública |
| **Administrador** | Cargar las palabras, ver qué sale mañana, cambiar una palabra, ver cuánta gente juega | Consola en Kwirth |

---

## 4. Objetivos y no-objetivos

**Objetivos**
- Partida diaria jugable en móvil y en PC: teclado en pantalla y teclado físico.
- La solución no se filtra al navegador antes de acabar la partida.
- El administrador gestiona diccionario, calendario y ajustes sin tocar ficheros.
- Estadísticas agregadas y anónimas del día y del histórico.

**No-objetivos (por ahora)**
- Cuentas de jugador, rankings globales, ligas. (Las partidas entre amigos son el modo party, §11.)
- Modos alternativos: longitudes distintas de 5, partidas ilimitadas, modo difícil (abierto A2).
- Varias instancias del juego (varios idiomas a la vez) en el mismo plugin (abierto A1).

---

## 5. Conceptos

| Concepto | Definición |
|---|---|
| **Soluciones** | Lista de palabras que pueden salir como palabra del día: comunes y reconocibles |
| **Intentos válidos** | Lista más amplia de palabras que se aceptan como intento. Incluye todas las soluciones |
| **Día de juego** | Fecha en la zona horaria configurada. Cambia a medianoche de esa zona |
| **Número de partida** | Contador desde la fecha de inicio del juego (#1, #2…). Es lo que se comparte |
| **Calendario** | Qué palabra toca cada día. Se genera solo y el admin puede fijar o cambiar días futuros |
| **Pista** | Resultado de una letra: `correct` (en su sitio), `present` (en otro sitio) o `absent` (no está) |

---

## 6. Requisitos funcionales

### Página pública (jugador)
- **RF1** Tablero de 5 columnas × 6 filas. La casilla activa se resalta.
- **RF2** Teclado en pantalla con disposición española: tres filas QWERTY con **Ñ**, *enviar* a la izquierda y
  *borrar* a la derecha de la fila inferior. Las teclas toman el color de la mejor pista que haya tenido esa letra.
- **RF3** Teclado físico: letras, Enter y Retroceso.
- **RF4** Un intento que no está en *intentos válidos*, o que tiene menos de 5 letras, se rechaza con un
  aviso y **no gasta intento**.
- **RF5** Al acabar la partida, con acierto o tras el 6.º fallo, se muestra la solución, el resultado y las
  estadísticas propias del jugador.
- **RF6** Al volver a entrar el mismo día se ve la partida tal y como estaba, en curso o terminada.
- **RF7** Estadísticas propias del jugador, guardadas en su navegador: partidas jugadas, % de aciertos, racha
  actual, mejor racha y distribución de intentos.
- **RF8** Botón **compartir**: copia un texto con el número de partida y la rejilla de pistas en emojis, sin
  letras. No desvela la palabra.
- **RF9** Diseño adaptable (móvil primero) y tema oscuro por defecto.

### API pública (integrador)
- **RF10** `GET  /api/v1/today`: fecha, número de partida, longitud e intentos máximos. **Nunca la palabra.**
- **RF11** `POST /api/v1/guess`: recibe el intento y devuelve las pistas letra a letra. Si la partida
  termina (acierto o 6.º intento), devuelve también la solución.
- **RF12** `GET  /api/v1/solution/{fecha}`: solución de un día **ya pasado**. Para hoy o el futuro devuelve 403.
- **RF13** `GET  /api/v1/openapi.json`: contrato de la API.
- **RF14** La API no pide autenticación y tiene un límite de peticiones por IP.

### Consola de admin (dentro de Kwirth)
- **RF15** **Diccionario**: cargar y exportar *soluciones* e *intentos válidos* (texto, una palabra por línea),
  buscar, añadir y quitar palabras. Al cargar se normaliza (RF de D3) y se rechaza lo que no tenga 5 letras.
- **RF16** **Calendario**: ver los días pasados y los próximos 30 con su palabra, y fijar o cambiar la de un
  día **futuro**. Hoy y los días pasados no se pueden cambiar.
- **RF17** **Estadísticas**: por día, partidas empezadas y terminadas, % de aciertos y distribución de intentos.
- **RF18** **Ajustes**: zona horaria, fecha de inicio (partida #1), título de la página pública y activar o
  desactivar el juego público.
- **RF19** La URL pública del juego y de la API, visible y copiable desde la consola.

---

## 7. Decisiones (cerradas)

- **D1 — Mecánica fija**: 5 letras, 6 intentos. Las letras repetidas siguen la regla habitual: primero se
  marcan las `correct`, y después cada letra se marca `present` solo tantas veces como aparezca en la solución
  y no esté ya marcada.
- **D2 — Una palabra al día, la misma para todos**. El día cambia a medianoche de la zona horaria configurada
  (por defecto `Europe/Madrid`).
- **D3 — Alfabeto español de 27 letras**. Se ignoran las tildes y la diéresis (á→a, ü→u). La **Ñ es una letra
  distinta** de la N. Todo se guarda en mayúsculas.
- **D4 — La solución vive solo en el back**. El navegador manda intentos y recibe pistas. La solución solo
  viaja cuando la partida termina (RF11) o cuando el día ya ha pasado (RF12).
- **D5 — Calendario sin repeticiones**: la palabra de cada día se elige al azar entre las *soluciones* que no
  han salido nunca, y se guarda en cuanto se asigna. Así el día queda fijado aunque luego cambie el diccionario.
- **D6 — Sin cuentas ni datos personales**. El progreso y las estadísticas del jugador viven en su navegador
  (`localStorage`). El back solo guarda contadores agregados por día, sin IP, sin cookies y sin identificador
  de jugador.
- **D7 — Rutas públicas en el router propio del plugin**, con un alias fijo (`wordmaster`): la página en
  `<raíz>/channel/wordmaster/` y la API en `<raíz>/channel/wordmaster/api/v1/…`. Es el mismo mecanismo que
  usan Specula e iria-demo. La página y sus recursos van incrustados en el bundle del back, sin leer disco.
- **D8 — Consola de admin como canal autónomo** (`cluster: false`): no necesita nada del cluster.
- **D9 — Datos en Postgres** (`kwirth-common-sql`, base propia `kwirth_wordmaster`): diccionario, calendario,
  estadísticas y ajustes. Nada en ConfigMaps.
- **D10 — Identidad visual propia**: colores de las pistas, tipografía, logo y textos de Wordmaster. No se usa
  el nombre ni el aspecto reconocible de ningún juego existente.
- **D11 — Textos de la interfaz en inglés**, como el resto de Kwirth. Las palabras del juego son las del
  diccionario cargado (español).
- **D12 — OSS**: `@jfvilas/kwirth-plugin-wordmaster`, MIT, entrada en el `manifest.json` raíz de jfvilas/kwirth.

---

## 8. Lo que hay que decir en voz alta

- **Sin cuentas no hay forma de impedir del todo las trampas.** Quien quiera ver la solución puede llamar a la
  API inventándose intentos, o borrar su `localStorage` y volver a jugar. Solo se estropea su propia
  partida, pero **las estadísticas agregadas no son fiables al 100 %**: sirven para ver tendencias, no
  para medir con exactitud.
- **El diccionario es lo que hace bueno o malo el juego**, y su licencia importa. Resuelto en D17: la lista viene
  de RLA-ES y se comprueba contra el DLE (con el riesgo que allí se explica).
- **La API pública es un punto expuesto a internet.** Lleva límite de peticiones y un interruptor para
  apagarla (RF18), pero quien publique Kwirth hacia fuera tiene que exponer esa ruta concreta, y eso es
  configuración de su ingress, no del plugin.
- **Cambiar la zona horaria con el juego en marcha** puede saltarse o repetir un día. La consola avisará antes
  de aplicarlo.

---

## 9. Criterios de aceptación

1. Sin login de Kwirth, la página pública carga y permite jugar la partida del día completa, en móvil y en PC.
2. Ni el HTML, ni el JS, ni ninguna respuesta de la API contiene la solución del día antes de que la partida
   termine.
3. Un intento fuera de *intentos válidos* se rechaza y no gasta intento.
4. Las pistas son correctas con letras repetidas, con tildes en la entrada y con Ñ (batería de tests unitarios
   de D1 y D3).
5. Recargar a mitad de partida deja el tablero igual. Al día siguiente sale una partida nueva.
6. Desde la consola: cargar el diccionario, ver el calendario, cambiar la palabra de mañana y ver las
   estadísticas de hoy.
7. Con el juego público desactivado, la página y la API responden 503.
8. Tests e2e del flujo del jugador y del admin.

---

## 10. Abierto

Cerrados por el usuario el 2026-12-12 (antes A1, A2, A3 y A5):

- **D13 — Un solo idioma**: español. Un juego por instalación. (A1)
- **D14 — Sin modo difícil.** (A2)
- **D15 — Al terminar la partida, enlace a la RAE**: `https://dle.rae.es/<palabra>`. Para que el enlace funcione,
  cada palabra se guarda en dos formas: la **normalizada** (para jugar, D3) y la **original**, con tildes y en
  minúscula (para el enlace y para mostrarla al final). No se guardan definiciones. (A3)
- **D16 — No embebible**: la página pública responde con `Content-Security-Policy: frame-ancestors 'none'` y
  `X-Frame-Options: DENY`. (A5)

- **D17 — Las palabras salen de la RAE así** (antes A4, decidido el 2026-12-12):
  1. **Lista de partida libre**: el diccionario ortográfico **RLA-ES** (el de LibreOffice/hunspell, licencia libre
     y conforme a la norma académica), filtrado a 5 letras. Como *soluciones* solo entran las formas base (sin
     plurales ni formas verbales conjugadas). Como *intentos válidos*, todas las de 5 letras.
  2. ~~**Comprobación contra el DLE**~~ — **quitada en 0.1.1 (usuario, 2026-12-14)**: el DLE contesta 403 a
     cualquier servidor y nunca comprobó una palabra; las soluciones son la lista curada de RLA-ES por frecuencia
     (P6). Queda solo el enlace de D15. Lo que se diseñó: cada palabra candidata a *solución* se comprueba en `dle.rae.es` antes de
     poder salir en el calendario. Solo se guarda el resultado (está / no está) y la forma con tilde para el
     enlace (D15). Nunca se guardan definiciones. La comprobación se hace a ritmo lento (una petición cada pocos
     segundos), cuando el admin la lanza o cuando entra una palabra nueva, y no cuando juega un jugador.
  3. La opción de que el admin cargue la lista él solo, sin esto, **queda descartada**.

  ⚠️ **En voz alta**: consultar `dle.rae.es` de forma automatizada **va contra sus condiciones de uso**, aunque sea
  a poco volumen y sin guardar su contenido. El usuario lo asume. Si la RAE lo bloquea o lo reclama, la
  comprobación se apaga desde Ajustes y el juego sigue con las palabras ya verificadas. El paquete publicado
  lleva la lista RLA-ES (con su licencia y su atribución), **nunca** una lista extraída del DLE.

---

## 11. Modo party

Añadido el 2026-12-12. Un jugador crea una **sala**, que genera un **token**; los demás entran con ese token.
Se juega **por turnos**: en cada ronda le toca a un participante proponer la palabra, y la juegan los demás.
Convive con la palabra del día, que no cambia.

> **Revisado el 2026-12-12 (usuario)**: no hay invitaciones por email. Crear la sala genera un token (un UID);
> el anfitrión lo comparte y los invitados lo introducen en la página, o lo reciben ya puesto en una URL con un
> query parameter. Cambian RF20–RF22, RF26, RF27, D18, D19, D22, D24 y desaparece D23 (sender de email).

> **Rediseñado el 2026-12-13 (usuario): sala y partidas.** La sala es el sitio donde está la gente; dentro se
> juegan **partidas**, una detrás de otra. Cinco modos (D20), rondas que elige el anfitrión, puntos por partida.
> Cambian el flujo, RF20, RF21, RF23–RF27, D19–D21 y D24; desaparecen *A la vez* y *Tiempo limitado* (ventana).

> **Revisado el 2026-12-14 (usuario): rondas por modo.** El anfitrión elige cuántas rondas de cada modo y se
> juegan por bloques, sin rotar; en Reducción progresiva marca qué rondas (6, 5, 4, 3, 2 intentos) se juegan.
> Configurado y lanzado, el match se juega entero sin volver a configurar nada; al acabar puede configurar otro.
> El anfitrión **puede lanzarlo solo**, sin nadie más en la sala; *Tu palabra* solo se habilita con **dos
> jugadores o más**. Cambian el flujo (4, 5), RF20b y D20.

### Flujo

1. El anfitrión crea la sala en la página pública con su nombre visible. Wordmaster le devuelve el **token** y un
   **código corto**.
2. El anfitrión lo comparte como quiera: el código, el token o la **URL** `<página pública>?room=<token>`.
3. Cada invitado entra con el código o la URL y elige su nombre visible. **Se puede entrar siempre**: quien entra
   con una partida en marcha juega desde la siguiente.
4. Cuando lo ve oportuno, el anfitrión **configura una partida**: cuántas rondas de cada modo (Base, Menos
   intentos, Más rápido y Tu palabra; en Reducción progresiva, qué rondas de 6, 5, 4, 3 y 2 intentos) y los
   tiempos. Luego la **lanza**. Juegan los que están en la sala en ese momento.
5. Se juega todo lo configurado **hasta el final, sin volver a configurar nada**: las rondas van por bloques, un
   bloque por modo, en el orden de la tabla de D20. Al acabar cada ronda se ve la **clasificación** durante una
   pausa fija y la siguiente ronda empieza sola.
6. Al acabar la última ronda, la **clasificación final**. La sala sigue abierta: el anfitrión puede lanzar otra
   partida (con la configuración anterior ya puesta). La sala guarda el **historial** de partidas.

### Requisitos

- **RF20** Crear sala desde la página pública con el nombre visible del anfitrión. Al crearla se genera su
  **token** y su código corto, que la página muestra con dos acciones: copiar y compartir la URL
  (`?room=<token>`; en el móvil, la hoja de compartir del sistema).
- **RF20b** Configurar y lanzar una partida (solo el anfitrión): rondas de cada modo (D20; 0 lo deja fuera; en
  Reducción progresiva, las rondas de 6, 5, 4, 3 y 2 intentos que marque; de 1 a 50 rondas en total; se puede
  lanzar con el anfitrión solo, pero las rondas de *Tu palabra* piden dos jugadores al menos),
  tiempo de juego por ronda (30 s–1 h, por defecto 3 min), tiempo para proponer (15 s–1 h, por defecto 60 s) y
  pausa entre rondas (3–120 s, por defecto 10 s). El anfitrión puede **parar** la partida en curso.
- **RF21** Entrar en una sala: con el código, el token o la URL con `?room=<token>`, que lo deja puesto. El
  jugador elige su nombre visible (único dentro de la sala). Se puede entrar mientras la sala esté abierta; con
  una partida en marcha, se juega desde la siguiente.
- **RF22** Al entrar, el back le da al jugador un **identificador propio** que la página guarda en el navegador
  (localStorage): es su identidad en la sala, la que le deja volver si recarga o se le cierra la pestaña. No hay
  cuentas ni contraseñas. El anfitrión es el jugador que creó la sala.
- **RF23** En los modos 1–4 la palabra la **sortea la plataforma** al lanzar la partida (soluciones que no sean
  `missing`, que no estén en el calendario ni se hayan jugado ya en la sala; primero las verificadas). En el modo
  *Tu palabra* la propone un participante por turno (D19). Nadie más la ve antes de tiempo (D26).
- **RF24** La ronda la juegan todos los de la partida menos quien propone (D21) y quien perdió su turno.
- **RF25** Clasificación de la partida al final de cada ronda y al final, visible para todos los de la sala. Cada
  ronda muestra su palabra en cuanto se puede (D26), con quién la propuso y el enlace a la RAE.
- **RF26** El anfitrión puede quitar a un participante, parar la partida en curso y cerrar la sala. Un invitado
  puede **salir** de la sala (como si le quitaran: su nombre queda libre); el anfitrión no sale, la cierra. En
  la página, «Your rooms» lista las salas abiertas del navegador: abrir, cerrar (anfitrión) o salir (invitado)
  (usuario, 2026-12-14).
- **RF27** Admin: lista de salas (abiertas y cerradas, con partida en juego o no), cerrar una sala y límites
  (D22).

### Decisiones

- **D18 — Cualquiera puede crear sala, sin registrarse ni dar un email** (revisado por el usuario el
  2026-12-12; antes pedía verificar el email). El abuso lo frenan los límites de D22.
- **D19 — En *Tu palabra*, propuestas por turnos con tiempo limitado.** Al lanzar la partida se sortea el orden,
  que da la vuelta por todos los jugadores de la partida. A quien le toca se le avisa en pantalla y tiene el
  tiempo para proponer (por defecto **60 s**). Escribe la palabra **sin sugerencias del diccionario**; la
  plataforma la valida (intento válido de 5 letras). Si no propone a tiempo, **pierde su turno, no juega la
  siguiente ronda que se juegue** y propone el siguiente del orden.
- **D20 — Cinco modos de juego** (usuario, 2026-12-13; **rondas por modo** desde el 2026-12-14). El anfitrión
  elige cuántas rondas de cada modo; se juegan **por bloques en el orden de la tabla** (primero todas las de Base,
  luego las de Menos intentos…). Todas las rondas son en directo y acaban cuando todos han terminado o se agota
  el tiempo de juego.

  | # | Modo | Palabra | Intentos | Puntos |
  |---|------|---------|----------|--------|
  | 1 | **Base** | la sortea la plataforma | 6 | fijos: N a cada acertante |
  | 2 | **Menos intentos** | la sortea la plataforma | 6 | por puestos, según intentos |
  | 3 | **Más rápido** | la sortea la plataforma | 6 | por puestos, solo por tiempo (la ronda espera a todos) |
  | 4 | **Reducción progresiva** | la sortea la plataforma | una ronda por cada número que marque el anfitrión entre 6, 5, 4, 3 y 2, de más a menos | por puestos, según intentos |
  | 5 | **Tu palabra** | la propone un participante por turno (D19) | 6 | fijos, como Base: N a cada acertante (usuario, 2026-12-14: «el juego es el mismo, solo cambia quién pone la palabra») |

  Puntos por puestos: 1.º = N, 2.º = N−1… (N = jugadores de la ronda); quien falla, 0; los empates **comparten
  puesto**. Los puntos son **por partida**; la sala guarda el historial de partidas con sus ganadores.
- **D21 — Quien propone no juega su ronda** y no suma ni resta en ella (respuesta del usuario).
- **D27 — Una sala abierta sin partida durante 24 h se cierra sola.** Cerrada, ya no se puede entrar ni jugar.
- **D22 — Límites contra el abuso**, configurables por el admin: jugadores por sala (por defecto 20), salas
  creadas por cliente y día (por defecto 3; el cliente es el mismo que el del límite de peticiones, la IP real
  tras el proxy), salas abiertas a la vez (por defecto 50).
- ~~**D23 — El email lo envía un sender de Kwirth**~~ — **retirada** el 2026-12-12: sin invitaciones por email,
  el modo party no envía correo y no depende de ningún sender.
- **D24 — D6 cambia para el modo party**: la sala guarda el nombre visible de cada participante (no su email: no
  se pide), sus palabras y sus resultados. **Se borra todo a los 30 días** de cerrar la sala (configurable). La palabra del día sigue sin guardar nada personal.
- **D25 — Marcador en vivo** por eventos del servidor (SSE) en el router público. No hace falta websocket
  público.
- **D26 — La solución de cada ronda tampoco llega al navegador** hasta que el jugador termina esa ronda o la
  ronda se cierra (como D4). Quien la propuso la ve siempre.

### En voz alta

- **El token es la única llave de la sala**: quien lo tenga entra, como el código de una reunión. Por eso no se
  puede adivinar (un UUID v4: 122 bits al azar) y el anfitrión puede quitar a quien no reconozca (RF26). Como
  ahora se puede entrar siempre, el código corto vale mientras la sala esté abierta.
- **La identidad del jugador vive en su navegador** (RF22): si cambia de dispositivo o borra los datos del
  navegador, entra como otro jugador (con otro nombre). Para un juego entre conocidos es aceptable.
- **En directo también se puede hacer trampa** (buscar ayuda en otra pestaña). El tiempo de juego lo limita,
  pero no lo impide.
- **Ya no guardamos datos de terceros**: sin emails, la sala solo tiene los nombres visibles que cada uno eligió.

### Abierto (party)

- ~~P1~~ — cerrado en D19 (turnos con tiempo limitado).
- ~~P2~~ — cerrado en D20 (son modos de juego; cinco desde el 2026-12-13).
- ~~P3~~ — confirmada la tabla de D20 (rediseñada por el usuario el 2026-12-13).
- **P4** — **Teclear el token en el móvil**. Un UUID tiene 36 caracteres: compartido por URL no importa, pero
  dictado o tecleado es incómodo. Opciones: (a) solo el UUID, y la URL como camino normal; (b) además del UUID,
  un **código corto** de la sala (p. ej. 6 letras, válido solo mientras se puede entrar), que es lo que se
  teclea. Propuesta: (b).

## 12. Jugadores y cuentas — **V2**

> **Feature de V2 (usuario, 2026-12-14)**: no entra en la versión actual (F0–F7); D6 sigue en vigor hasta
> entonces. Lo que sigue es el borrador para cuando se aborde.

> **Pedido el 2026-12-14 (usuario)**: un proceso de *signup* con validación por email **opcional**, enviada por
> un **sender** de Kwirth; y que se borren los jugadores sin *signup* que lleven **1 año** inactivos. Revisa D6
> (sin cuentas): pasa a haber jugadores en el back. **BORRADOR: las D marcadas *(propuesta)* esperan tu OK.**

### Dos modos de jugador (usuario)

| | **Anónimo** (el de hoy) | **Con cuenta** (email validado) |
|---|---|---|
| Identidad | un id que el back da al navegador y este guarda (como RF22) | la cuenta: su email validado |
| Entra desde otro dispositivo | no: otro navegador es otro jugador | sí: con un código al email, o con un **IdP de Kwirth** |
| Estadísticas del día | en el back, ligadas al id | en el back, ligadas a la cuenta |
| Nombre visible | libre (único solo dentro de cada sala) | **reservado**: nadie más puede usarlo |
| Sus salas (*Your rooms*) e historial de party | los de ese navegador | los de la cuenta, en cualquier dispositivo |
| Borrado | a **1 año sin actividad** se borra todo lo suyo | nunca por inactividad; él puede borrar su cuenta |

### Flujo

1. Quien juega por primera vez (el día o la party) recibe un **id de jugador** del back: es un anónimo. Lo que
   ya tuviera en el navegador (estadísticas, salas) se sube con él.
2. **Signup**: elige su nombre visible (que queda reservado) y, **si quiere**, da un email. Sin email, la cuenta
   sigue ligada a ese navegador.
3. Con email, Wordmaster le manda un **enlace de validación** por el sender configurado. Al abrirlo, el email
   queda validado y la cuenta se puede usar desde cualquier dispositivo.
4. **Entrar en otro dispositivo** (solo cuentas validadas): un **código de 6 cifras** al email, o un **IdP de
   Kwirth** (Google, Entra…) cuyo email coincida y venga verificado. Lo jugado como anónimo en ese navegador se
   une a la cuenta.

### Requisitos

- **RF30** Id de jugador para todo navegador que juega (RF22 se generaliza): el back lo crea, el navegador lo
  guarda; cada petición del jugador actualiza su **última actividad** (como mucho una escritura por día).
- **RF31** Estadísticas del día **en el back**, por jugador (RF4 deja de depender solo del navegador).
- **RF32** Signup: nombre visible **único** entre las cuentas; email opcional.
- **RF33** Validación por email: enlace de un solo uso que **caduca** (24 h), enviado por el sender y la
  configuración que el admin elige en los ajustes. Se puede pedir otra vez (con límite).
- **RF34** Login en otro dispositivo: código de 6 cifras al email validado (caduca a los 10 min, 5 intentos) o
  IdP de Kwirth.
- **RF35** Cuenta en cualquier dispositivo: estadísticas, *Your rooms* (su sitio en cada sala) e historial de
  matches.
- **RF36** El jugador puede **cerrar sesión** en un dispositivo y **borrar su cuenta** (se borra todo lo suyo).
- **RF37** Limpieza: un anónimo con **1 año sin actividad** se borra con todo lo suyo. Las cuentas no caducan.
- **RF38** Admin (consola): sender y configuración del email, si el signup está abierto, IdPs admitidos, días de
  inactividad (365 por defecto), y una lista de cuentas (buscar, borrar).

### Decisiones

- **D30 — Dos modos: anónimo y con cuenta** (usuario). El anónimo es el modo de hoy.
- **D31 — La validación del email la decide el jugador** (usuario): puede tener cuenta sin email; entonces vale
  solo en ese navegador.
- **D32 — Entrar con cuenta: email validado o IdP de Kwirth** (usuario). *(propuesta)* Sin contraseñas: un
  código al email, para no guardar ni gestionar contraseñas.
- **D33 — Se borran los anónimos con 1 año sin actividad** (usuario): todo navegador que juega es un jugador del
  back (usuario). *(propuesta)* El plazo, configurable.
- **D34 — D6 cambia** *(propuesta)*: Wordmaster guarda un id por navegador, sus estadísticas y su última
  actividad, y de las cuentas el nombre y el email. Nada más (ni IP ni dispositivo).
- **D35 — Los emails salen por un sender de Kwirth** (usuario), elegido en los ajustes; sin sender configurado
  no hay validación ni login por código (el signup sin email sigue funcionando).
- **D36 — Los IdP son los de Kwirth** (usuario). ⚠️ Hoy el core no los ofrece a los plugins (solo los usa su
  login): hace falta un **cambio en el core**, un acceso a los IdP para los plugins como el de los senders
  (listar los habilitados, construir la URL de autorización con la redirect URI de Wordmaster, procesar la
  vuelta). Es otro producto (Kwirth) y otra sesión.

### En voz alta

- **Deja de ser «sin datos personales»**: un email es un dato personal. Hace falta decirlo en la página
  (qué se guarda, para qué, cómo borrarlo).
- **Un sender de email real manda correos a personas reales**: los e2e no pueden pasar por ahí; el contrato se
  prueba con un sender falso.
- **Un IdP necesita su redirect URI registrada** en el proveedor (la de Wordmaster, además de la del core).
- **Nombre reservado**: un anónimo con ese nombre en una sala abierta lo conserva hasta que salga.

### Abierto (cuentas)

- **P10** — ¿El código de 6 cifras al email, o un enlace mágico? Propuesta: código (sirve igual en el móvil y
  no depende de abrir el correo en el mismo dispositivo).
- **P11** — Al entrar con cuenta en un navegador que ya era un anónimo con estadísticas: ¿se suman a la cuenta o
  se descartan? Propuesta: se suman (las partidas del día no se repiten: si hay conflicto, gana la de la cuenta).
- **P12** — ¿Ranking entre cuentas? Fuera de este alcance salvo que lo pidas.
