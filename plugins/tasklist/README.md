# KubernetesXP — a channel plugin for Kwirth

A small XP desktop inside a [Kwirth](https://kwirthmagnify.dev) tab — taskbar, Start menu, blue title bars and all —
whose computer is a **Kubernetes cluster**. Its main program is the classic **Task Manager**. Its processes are **pods**, its applications
**Deployments**, its CPUs and network adapters the **nodes**, and its users the **namespaces**. Sort the processes
by CPU, select one and press `End Process`; watch the cluster breathe on the Performance tab.

![Processes](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/processes.png)

- Kwirth: https://kwirthmagnify.dev — source at https://github.com/kwirthmagnify/kwirth
- Plugin source: https://github.com/jfvilas/kwirth (folder `plugins/tasklist`)
- License: MIT. The window is drawn from scratch in CSS with its own icons; the one exception is the Web Browser's
  icon, Internet Explorer's logo (from svgrepo.com), kept because this is a toy. No font of Microsoft's is used,
  and the plugin is not affiliated with Microsoft. The font is Wine's Tahoma replacement (LGPL-2.1, see
  `src/front/fonts/LICENSE-wine-tahoma.txt`).

## XP → Kubernetes

| Task Manager | Kubernetes |
|---|---|
| The computer | The cluster picked in Kwirth's cluster list |
| Process (`Image Name`) | Pod |
| `PID` | A number given to each pod while the channel is open (a multiple of 4, as Windows does) |
| `User Name` | Namespace |
| `CPU` | The pod's share of the whole cluster's CPU |
| `Mem Usage` / `Peak Mem Usage` | The pod's working set / the highest seen |
| `Threads` | Containers |
| `System Idle Process` | What the cluster's CPU is not doing |
| `Show processes from all users` | Unchecked hides the system's users: the `kube-*` namespaces |
| Application (`Task`) | Deployment, StatefulSet or DaemonSet (the `Controller` column) — `Not Responding` while fewer replicas are ready than wanted |
| CPU (`One Graph Per CPU`) | Node |
| `PF Usage` / Page File history | Memory in use in the cluster |
| `Physical Memory` (Total / Available / System Cache) | Nodes' capacity / capacity not in use / capacity not allocatable |
| `Commit Charge` (Total / Limit / Peak) | Memory requested by the pods / nodes' allocatable / highest requested |
| Network adapter | A node's default interface, at a nominal 1 Gbps (the kubelet does not give the real speed) |
| User (`Users` tab) | Namespace; `Session` is how many pods it runs |

`Handles` and `Kernel Memory` have no equivalent and stay empty.

CPU, memory and network figures come from Kwirth's `metrics` provider when it is installed; without it the window
works the same, with no figures.

## What you can do

| Where | What | In Kubernetes |
|---|---|---|
| Processes | `End Process` (or Delete) | Deletes the pod; its controller, if it has one, starts another |
| Processes | `End Process Tree` | Deletes the pod's controller (its Deployment, StatefulSet, DaemonSet or Job), and its pods with it |
| Processes | `Restart` | Replaces the pod: its controller starts another; a pod with none is created again from its own spec |
| Processes | `View Log` | The container's last 1000 lines, in Notepad (a submenu picks the container when there are several) |
| Processes, Applications | `Edit...` | The object's YAML in Notepad; `File → Save` (or Ctrl+S) replaces it, as `kubectl edit` |
| Processes | `Properties` | The pod: user, computer (node), parent, and its containers |
| Processes | `View → Select Columns...` | PID, CPU Time, Peak Mem Usage, Threads, I/O Read and Write Bytes |
| Applications | `End Task` | Deletes the Deployment, StatefulSet or DaemonSet |
| Applications | `Switch To` / `Go To Process` | The Processes tab with the application's pods selected |
| Applications, File | `New Task...` | Creates a pod from an image (`kubectl run`), in the namespace you choose |
| Users | `Logoff` | Deletes the namespace — everything in it |
| Shut Down | `Stand By` / `Turn Off` / `Restart` | Cordons / drains / uncordons the node you choose |
| View | `Update Speed`, `Refresh Now` | Refresh every 1, 2 or 4 seconds, or paused |

Everything that ends something asks first, with XP's warning. The headers sort the lists (a second click turns the
order round) and resize by their edge.

## The desktop

The tab is a small XP desktop: a taskbar along the bottom with the green **start** button (Kubernetes' helm), one
button per window and the tray's CPU meter and clock. It starts empty, as XP did: the programs are opened from
**start**. Windows move by their title bar, resize by their edges, maximise, minimise to the taskbar and come to the
front with a click; dialogs move too. **Notepad** is a window of its own — the logs and the YAML open in it, and
`start → Notepad` opens a blank one. The Task Manager can be closed (it then asks the cluster nothing) and opened
again as it was. A double click on the Task Manager's graphs leaves only them, as XP's tiny footprint did.
Everything is remembered while the channel is open.

The **start** menu has your Kwirth user at the top; the programs on the left (Web Browser, Task Manager, Notepad,
3270 Terminal); the places on the right — **My Cluster** (the Task Manager on Performance), **My Namespaces** (on
Users), the **Control Panel**, **Run...** (Create New Task) and About; and at the foot **Turn Off Computer**. Log Off
is there, disabled, until Kwirth lets a channel close its own tab. **All Programs** has XP's groups, each a folder
with its own submenu — **Accessories** (Notepad, 3270 Terminal, 5250 Terminal), **Games** and **Web Apps** — and the
programs.

![The start menu](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/start-menu.png)

**Turn Off Computer** opens XP's dialog, the screen greyed behind it: **Turn Off** stops the channel, **Restart**
stops it and starts it again; Stand By has no equivalent and is greyed.

![Turn off computer](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/turn-off.png)

The tray's chevron shows and hides its inactive icons (Kwirth's, disabled).

The **Control Panel** is an Explorer window with XP's applets in their classic view. One of them works: **Add or
Remove Programs** (double click), where you add your own web applications. The rest are there, disabled.

![The Control Panel](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/control-panel.png)

### The Recycle Bin

In the desktop's bottom right corner — or wherever you drag it: desktop icons move, and KubernetesXP remembers where
you left them (in your Kwirth preferences). What you delete from KubernetesXP in this session goes into it — End Process
the pod, End Process Tree its controller, End Task the application — and its icon is full while it holds something.
A double click opens it: an Explorer window with what was deleted, where from (its namespace), when, and what it was.
**Empty Recycle Bin** (in its File menu, or on the icon's context menu) asks and forgets it all. There is no Restore:
what Kubernetes deleted does not come back.

![The Recycle Bin](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/recycle-bin.png)

### The terminals

**3270 Terminal** runs the **SDSF** plugin, and **5250 Terminal** the **WRKACTJOB** plugin, each in a terminal
emulator's window: Session → Connect (Open, on the 5250) asks the model (24x80, 32x80 or 27x132; 24x80 or 27x132 on
the 5250) and colour or green phosphor; Disconnect, or closing the window, stops it. They need those plugins
installed; without them they are greyed in the menu.

![3270 Terminal](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/terminal.png)

![5250 Terminal](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/tn5250.png)

### The Web Browser and your web applications

**Web Browser** is a real browser: your own **Chromium, running in a pod of the cluster**, its screen drawn in the
window (noVNC). Every site loads — Google and Microsoft's logins too, which refuse to be shown in a frame. The window
has an address bar (only http and https addresses are taken), Back, Forward and Refresh; the title and the address
follow the page. In **Add or Remove Programs** you add web applications (a name and an address): they are yours —
saved in your Kwirth preferences —, they appear in All Programs → **Web Apps**, and each opens in a window of its
own, showing only its page. Several can be open at once (nine browser windows at most), with the Web Browser
(File → New Window opens another); they are windows of the same Chromium, so a login made in one is there for the
others. Each window's page is the window's size: resize or maximise it and the page is laid out again for it.
A window a page opens (opening a mail in Outlook, a login popup...) opens as another window of the desktop, showing
only its page; it goes away when the page closes it. If the connection to a window's screen drops, the window
reconnects by itself.

How it works:

- The first time, KubernetesXP creates the namespace `kubernetesxp-browsers`, a NetworkPolicy and a pod for you from
  the image `jfvilasoutlook/kubernetesxp-browser` on Docker Hub (Debian, Chromium, Xvfb, Openbox, x11vnc). The pod
  has no service account token, no privileges, requests of 250m CPU and 512 MiB and limits of 4 CPUs and 6 GiB
  (enough for a browser with Teams and Outlook open); the NetworkPolicy lets nothing in and lets it out only to the internet
  (not to the cluster, nor to private networks).
- Each window is a Chromium window of its own, and its screen shows only that window's page. The pointer is your
  own browser's; the keyboard goes to the window you click.
- Nothing reaches the pod through the network: the screens and the navigation go through Kwirth and the Kubernetes
  API (exec). Your web browser never talks to the pod.
- **Closing the last browser window deletes the pod.** One left behind (the Kwirth tab closed, the session gone) is
  deleted after **30 minutes** unused. Its pages, cookies and logins live in it, and are lost when it goes (there is
  no volume).
- The pod belongs to the key you opened KubernetesXP with — for a login, that login (a new login, a new pod).

![Web Browser](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/browser.png)

![Add or Remove Programs](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/add-remove.png)

### Games and other programs

Other Kwirth plugins run as programs, each in a window of its own, after its own setup: **Magnify** (with Kwirth's
'K', Ben-Day dots and all), **Games** — Asteroids, Pac-Man, Rally-X, Depth Charge —, **Webamp** and the **ZX Spectrum
emulator**. A program whose plugin is not installed is greyed. Closing the window stops it. A program gets from
KubernetesXP what Kwirth gives a tab of its own (the cluster, its metrics, the channels, your preferences...), but
for Exit: it cannot log you out of Kwirth.

![Magnify](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/magnify.png)

![Asteroids](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/game.png)

![Webamp](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/webamp.png)

![The desktop, with Notepad](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/notepad.png)

Edit, on a Deployment:

![Edit](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/edit.png)

## Installing it in Kwirth

It is published on npmjs as `@jfvilas/kwirth-plugin-tasklist` and listed in the jfvilas marketplace. If your
Kwirth does not list it yet, add it as a marketplace with this manifest URL:

```
https://raw.githubusercontent.com/jfvilas/kwirth/master/manifest.json
```

Then install KubernetesXP (its id is `tasklist`) from the plugin manager. No restart is needed. It **uses** Kwirth's `metrics` provider for
the figures when it is installed, and runs these plugins when they are: Magnify, SDSF and WRKACTJOB (the terminals),
Asteroids, Pac-Man, Rally-X and Depth Charge (Games), Webamp and the ZX Spectrum emulator.

## Permissions

| Scope | Allows |
|---|---|
| `tasklist$read` | Open the Task Manager, see everything in it and read the processes' logs |
| `tasklist$browser` | Use the Web Browser and the web applications (a Chromium pod of your own, out to the internet) |
| `tasklist$end` | End, restart and edit processes; end process trees; end and edit tasks; run new tasks |
| `admin` | `Logoff` (delete a namespace) and `Shut Down` (cordon, drain, uncordon a node) |

What a key sees is limited, as everywhere in Kwirth, by the namespaces and pods it reaches; a controller is matched
by its name against the key's pod patterns. The nodes are the cluster's: below the `cluster` scope, the
Performance tab shows the key's own processes and the Networking tab has no adapters.

## Screenshots

The desktop: the Task Manager on Performance, the taskbar under it:

![The desktop](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/desktop.png)

Performance:

![Performance](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/performance.png)

Networking, one adapter per node:

![Networking](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/networking.png)

Applications, one that answers and one that does not:

![Applications](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/applications.png)

End Process:

![End Process](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/end-process.png)

A process's containers, in its Properties:

![Properties](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/properties.png)

Create New Task:

![Create New Task](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/new-task.png)

Users, the namespaces:

![Users](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/users.png)

The tiny footprint, after a double click on the graphs:

![Tiny footprint](https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/tasklist/docs/screenshots/tiny-footprint.png)

## Building

```
npm install --legacy-peer-deps
npm run build      # typecheck + dist/
npm test           # unit tests; COVERAGE=1 npm test for c8 coverage
```

The browser's image is built from `browser/` (`docker build -t jfvilasoutlook/kubernetesxp-browser:0.2.2 browser`) and
published on Docker Hub; to try a new one on a local k3d cluster before publishing it,
`k3d image import jfvilasoutlook/kubernetesxp-browser:<version> -c <cluster>`.

The e2e (`e2e/`, Playwright) runs against a live Kwirth with its own `.creds.json`; it creates the `tasklist-e2e`
and `tasklist-e2e-logoff` namespaces and deletes them at the end. Everything it ends, creates or logs off is its
own; Shut Down is only opened and cancelled. The Processes, Applications and Users captures show only the
fixture's rows. The Web Browser's tests use the key's browser pod (made, and deleted when its window is closed) and
load public pages (example.com, example.org, wikipedia.org, google.com); the PWAs it adds are removed at the end.
