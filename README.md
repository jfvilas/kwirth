# Kwirth extensions by jfvilas

This repository is the **index and the marketplace** of the **open source extensions for
[Kwirth](https://kwirthmagnify.dev)** by jfvilas, the Kubernetes observability and operations platform: plugins
(channels) and any other kind of Kwirth extension (providers, routers, DCEs…), published to npm under the
**`@jfvilas`** scope. Each extension lives in **its own repository**, linked below: to work on one, clone that one.

> **Looking for Kwirth itself?** The core — back end, front end, the common libraries and the official
> extensions — lives at **[github.com/kwirthmagnify/kwirth](https://github.com/kwirthmagnify/kwirth)**.
> This repository used to host an early copy of Kwirth, and later a copy of every extension's code; its history
> is kept, but the code is in the repositories below.

## Extensions

| Extension | Type | Packages | What it does | Plan |
|---|---|---|---|---|
| [Chapete](https://github.com/jfvilas/chapete) | plugin | `@jfvilas/kwirth-plugin-chapete` | A plain chat with an LLM, using the LLMs configured in Kwirth | [closed](https://github.com/jfvilas/chapete/blob/master/docs/plan/PLAN.md) |
| [Webamp](https://github.com/jfvilas/webamp) | plugin + guide | `@jfvilas/kwirth-plugin-webamp`, `@jfvilas/kwirth-docs-webamp` | A Winamp 2 music player in a Kwirth tab, with drag-and-drop audio and skins | [closed](https://github.com/jfvilas/webamp/blob/master/docs/plan/PLAN.md) |
| [Rally-X](https://github.com/jfvilas/rallyx) | plugin | `@jfvilas/kwirth-plugin-rallyx` | The 1980s rally maze arcade game, with a cluster-wide high-score table | [closed](https://github.com/jfvilas/rallyx/blob/master/docs/plan/PLAN.md) |
| [Pac-Man](https://github.com/jfvilas/pacman) | plugin + guide | `@jfvilas/kwirth-plugin-pacman`, `@jfvilas/kwirth-docs-pacman` | The classic arcade game, with a cluster-wide high-score table (GPL v3) | [closed](https://github.com/jfvilas/pacman/blob/master/docs/plan/PLAN.md) |
| [Asteroids](https://github.com/jfvilas/asteroids) | plugin + guide + login | `@jfvilas/kwirth-plugin-asteroids`, `@jfvilas/kwirth-docs-asteroids`, `@jfvilas/kwirth-login-asteroids` | A vector asteroid shooter, with a cluster-wide high-score table and its own login page | [closed](https://github.com/jfvilas/asteroids/blob/master/docs/plan/PLAN.md) |
| [Depth Charge](https://github.com/jfvilas/depthcharge) | plugin | `@jfvilas/kwirth-plugin-depthcharge` | A retro destroyer-versus-submarines arcade game: drop depth charges on the submarines below, the deeper the more they are worth, against the clock | [closed](https://github.com/jfvilas/depthcharge/blob/master/README.md) |
| [V16 Map](https://github.com/jfvilas/v16map) | plugin | `@jfvilas/kwirth-plugin-v16map` | DGT traffic incidents on a map, with V16 beacons highlighted, fed by the V16 provider | [closed](https://github.com/jfvilas/v16map/blob/master/docs/plan/PLAN.md) |
| [Flight Map](https://github.com/jfvilas/flightmap) | plugin | `@jfvilas/kwirth-plugin-flightmap` | Live aircraft over an area on a map, with route and delays for the flights you follow, fed by the Flight Status provider | [closed](https://github.com/jfvilas/flightmap/blob/master/docs/plan/PLAN.md) |
| [SDSF](https://github.com/jfvilas/sdsf) | plugin | `@jfvilas/kwirth-plugin-sdsf` | z/OS SDSF on an IBM 3270 terminal (24x80, 32x80 or 27x132, colour or green phosphor), with pods as address spaces: DA (with the z/OS parameters), ST/I/O/H (Jobs and CronJobs as batch jobs), ULOG (the operator's session log), INIT (nodes as initiators: start, halt, drain), JC (priority classes as job classes), SR (pending CSRs as system requests), RES (resource quotas), SP (volumes as spool volumes), LOG (the events as the SYSLOG), log browse, containers, describe and cancel, on the 3270 keyboard. Its terminal is the Block Terminal DCE | [closed](https://github.com/jfvilas/sdsf/blob/master/docs/plan/PLAN.md) |
| [WRKACTJOB](https://github.com/jfvilas/wrkactjob) | plugin | `@jfvilas/kwirth-plugin-wrkactjob` | IBM i Work with Active Jobs on a 5250 terminal (24x80 or 27x132, colour or green screen), with namespaces as subsystems and pods as jobs: MSGW for the failing ones, 4 (ENDJOB), 5 (WRKJOB: attributes and job log), 7 (why it waits), 8 (containers as spooled files, DSPSPLF), the Main Menu and a CL command line, on the 5250 keyboard; and WRKSYSSTS (nodes as storage pools), WRKSBS and DSPSBSD, DSPMSG QSYSOPR (the cluster's warnings) and WRKJOBSCDE (CronJobs as job schedule entries: hold, release, submit). Its terminal is the Block Terminal DCE | [closed](https://github.com/jfvilas/wrkactjob/blob/master/docs/plan/PLAN.md) |
| [KubernetesXP](https://github.com/jfvilas/tasklist) | plugin | `@jfvilas/kwirth-plugin-tasklist` | A small XP desktop over the cluster, with a taskbar and a Start menu: the Task Manager (pods as processes with End Process, End Process Tree, Restart, View Log, Edit and Properties; Deployments, StatefulSets and DaemonSets as applications; nodes as CPUs and network adapters on Performance and Networking; namespaces as users) and Notepad, where logs and YAML open and are saved back; 3270 and 5250 terminals (SDSF, WRKACTJOB); a real web browser — your own Chromium in a pod — with your web apps in windows of their own; Kwirth programs in windows (Magnify, the games, Webamp); a Recycle Bin, movable desktop icons, XP's Start menu and a Control Panel | [closed](https://github.com/jfvilas/tasklist/blob/master/docs/plan/PLAN.md) |
| [Wordmaster](https://github.com/jfvilas/wordmaster) | plugin | `@jfvilas/kwirth-plugin-wordmaster` | A daily Spanish word game served to anyone over HTTP (no Kwirth login, made for phones): one five-letter word a day for every player, party rooms to play matches with friends live (five modes, rounds per mode, standings after every round), a public JSON API, and an admin console in Kwirth for the dictionary, the calendar, the statistics and the rooms | [open](https://github.com/jfvilas/wordmaster/blob/master/docs/plan/PLAN.md) |
| [Block Terminal](https://github.com/jfvilas/blockterm) | DCE | `@jfvilas/kwirth-dce-blockterm` | The IBM block-mode terminal shared by SDSF and WRKACTJOB: the 3270 and 5250 engines without DOM, and the screen, font and keyboard that paint them | [closed](https://github.com/jfvilas/blockterm/blob/master/README.md) |
| [V16](https://github.com/jfvilas/v16) | provider | `@jfvilas/kwirth-provider-v16` | Spanish DGT traffic incidents (DATEX2), dispatched by differences, with V16 emergency beacons flagged | [closed](https://github.com/jfvilas/v16/blob/master/docs/plan/BACKLOG.md) |
| [Flight Status](https://github.com/jfvilas/flight-status) | provider | `@jfvilas/kwirth-provider-flight-status` | Live ADS-B aircraft positions from OpenSky, enriched with AviationStack and FlightAware AeroAPI under quota | [closed](https://github.com/jfvilas/flight-status/blob/master/docs/plan/BACKLOG.md) |
| [Bridge](https://github.com/jfvilas/bridge) | router | `@jfvilas/kwirth-router-bridge` | Two Kwirths that reach each other through one outbound link, each seeing the other in its cluster list — the reference router | [closed](https://github.com/jfvilas/bridge/blob/master/docs/plan/PLAN.md) |

## Installing them in Kwirth

Every extension is listed in this repository's marketplace manifest, **[`manifest.json`](manifest.json)**.
Add it to Kwirth as a marketplace and its extensions show up in the extension managers, ready to install:

```
https://raw.githubusercontent.com/jfvilas/kwirth/master/manifest.json
```

The packages themselves come from npm (`@jfvilas/...`): the manifest points at them.

## Layout

```
manifest.json          the marketplace: one entry per published version, of every extension type
README.md              this index
```

Each extension's repository carries its own `README.md`, its tests (`tests/`, `e2e/`) and its plan and guide
(`docs/`).

## License

See each extension's package for its license. Kwirth is at [kwirthmagnify.dev](https://kwirthmagnify.dev).
