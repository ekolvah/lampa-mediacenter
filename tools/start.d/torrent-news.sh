#!/bin/bash
# Сервис новинок на торрентах tools/torrent_news.py в Debian-chroot (docs/jacred-on-ugoos.md).
# Кладётся в /data/debian/root/start.d/, запускается boot-хуком chroot-boot.sh или вручную:
#
#   adb shell '/system/bin/sh /data/local/tmp/chroot-debian.sh /root/start.d/torrent-news.sh'
#
# Андроидный TMPDIR=/data/local/tmp протекает в chroot, где такого каталога нет.
export TMPDIR=/tmp
exec bash /root/chroot-start.sh torrent-news /opt/torrent-news \
  /usr/bin/python3 /opt/torrent-news/torrent_news.py
