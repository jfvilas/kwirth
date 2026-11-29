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

# The sandbox needs user namespaces the pod does not have; the pod itself is the sandbox (its own user, no
# privileges, a NetworkPolicy that lets it out only to the internet).
while true; do
    chromium \
        --no-sandbox --disable-dev-shm-usage --disable-gpu \
        --no-first-run --no-default-browser-check --disable-features=Translate --disable-session-crashed-bubble \
        --window-position="0,${PARKING_TOP}" --window-size=320,80 \
        --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
        --user-data-dir=/home/browser/profile \
        about:blank || true
    sleep 1
done
