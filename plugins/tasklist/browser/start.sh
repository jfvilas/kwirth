#!/bin/sh
# The browser's display (D33): one big virtual screen where KubernetesXP's back places one Chromium window per XP
# window (a 3x3 grid of slots, by DevTools), and each XP window's VNC shows only its own (x11vnc -clip, run by the
# back through exec, speaking RFB on its stdin and stdout). Chromium starts with one small window, parked below the
# slots: closing every other window must not end it.
set -e

Xvfb "$DISPLAY" -screen 0 "${SCREEN_WIDTH}x${SCREEN_HEIGHT}x24" -nolisten tcp &

# the display's socket, before anything draws on it
for _ in $(seq 1 100); do
    [ -e /tmp/.X11-unix/X0 ] && break
    sleep 0.1
done

# an arrow where there is no window (X's own is a cross), and the window manager: a click gives a window the keyboard
xsetroot -cursor_name left_ptr || true
openbox --config-file /home/browser/.config/openbox/rc.xml &

# Light on memory (the pod has a ceiling; Teams and Outlook are heavy): no site isolation (a process per site of every
# page; the pod itself is already the user's sandbox), a few renderer processes shared by the pages, no back/forward
# cache (pages left kept alive), no spare renderer, and none of what runs in the background (sync, component updates,
# extensions, background networking) that a desktop Chromium has and this one does not need.
# Chromium paints all the time: on a virtual display with no compositor it may take its windows for hidden (behind
# one another, or not shown) and stop painting them, and the screens would freeze until a resize made it paint again.
# The sandbox needs user namespaces the pod does not have; the pod itself is the sandbox (its own user, no
# privileges, a NetworkPolicy that lets it out only to the internet).
while true; do
    chromium \
        --no-sandbox --disable-dev-shm-usage --disable-gpu \
        --no-first-run --no-default-browser-check --disable-session-crashed-bubble \
        --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling \
        --disable-site-isolation-trials --renderer-process-limit=4 --disable-back-forward-cache \
        --disable-features=Translate,CalculateNativeWinOcclusion,BackForwardCache,SpareRendererForSitePerProcess,MediaRouter,OptimizationHints \
        --disable-extensions --disable-component-extensions-with-background-pages --disable-default-apps \
        --disable-sync --disable-background-networking --disable-component-update --no-pings --disable-breakpad \
        --window-position="0,${PARKING_TOP}" --window-size=320,80 \
        --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
        --user-data-dir=/home/browser/profile \
        about:blank || true
    sleep 1
done
