# KubernetesXP's remote Web Browser (D33): one pod per key, its windows seen through VNC inside the XP windows.
#   Chromium on a virtual X display (Xvfb): one Chromium window per XP window, each in a slot of a 3x3 grid, and one
#   x11vnc per XP window showing only its own (-clip). KubernetesXP's back reaches it with exec, never through the
#   network: x11vnc -inetd speaks VNC on its stdin and stdout, socat bridges Chromium's DevTools (the windows, the
#   navigation) and curl reads its pages' addresses and titles. Openbox, with nothing of it showing, gives a clicked
#   window the keyboard; xsetroot gives the display an arrow, not X's cross.
FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        chromium xvfb x11vnc socat curl dumb-init ca-certificates openbox x11-xserver-utils \
        fonts-dejavu-core fonts-liberation fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 browser

COPY --chmod=755 start.sh /usr/local/bin/start.sh
COPY --chown=1000:1000 openbox-rc.xml /home/browser/.config/openbox/rc.xml

USER 1000
WORKDIR /home/browser
# 3x3 slots of 2560x1440 (down to 4320), and below them a strip where Chromium's first window is parked: tall enough
# for its smallest size (about 508x147), or the window manager would move it up, into the slots
ENV DISPLAY=:0 \
    SCREEN_WIDTH=7680 \
    SCREEN_HEIGHT=4800 \
    PARKING_TOP=4480

ENTRYPOINT ["dumb-init", "--"]
CMD ["/usr/local/bin/start.sh"]
