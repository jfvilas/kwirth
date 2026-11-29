# KubernetesXP's remote Web Browser (D33): one pod per key, its windows seen through VNC inside the XP windows.
#   Chromium on a virtual X display (Xvfb): one Chromium window per XP window, each in a slot of a 3x3 grid, and one
#   x11vnc per XP window showing only its own (-clip). KubernetesXP's back reaches it with exec, never through the
#   network: x11vnc -inetd speaks VNC on its stdin and stdout, socat bridges Chromium's DevTools (the windows, the
#   navigation) and curl reads its pages' addresses and titles.
FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        chromium xvfb x11vnc socat curl dumb-init ca-certificates \
        fonts-dejavu-core fonts-liberation fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 browser

COPY --chmod=755 start.sh /usr/local/bin/start.sh

USER 1000
WORKDIR /home/browser
# 3x3 slots of 2560x1440, and below them a strip where Chromium's first window is parked
ENV DISPLAY=:0 \
    SCREEN_WIDTH=7680 \
    SCREEN_HEIGHT=4400 \
    PARKING_TOP=4320

ENTRYPOINT ["dumb-init", "--"]
CMD ["/usr/local/bin/start.sh"]
