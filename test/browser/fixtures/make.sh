#!/usr/bin/env bash
# Makes the videos and stills of the tests, every width from one picture: ./make.sh
# ffmpeg's test card places its digit by its size, so one card per width would seem to move at the switch to HD.
set -euo pipefail
cd "$(dirname "$0")"
card='testsrc=size=320x400:rate=30:duration=4'

for width in 64 128 320; do
  scale="scale=$width:-2:flags=area,format=yuv420p"
  ffmpeg -v error -y -f lavfi -i "$card" -vf "$scale" -c:v libvpx-vp9 -crf 40 -b:v 0 -g 60 "$width.webm"
  ffmpeg -v error -y -f lavfi -i "$card" -vf "$scale" -c:v libx264 -crf 30 -g 60 -bf 0 -movflags +faststart "$width.mp4"
done
for time in 0 2; do
  ffmpeg -v error -y -ss "$time" -f lavfi -i "$card" -vf 'scale=128:-2:flags=area' -frames:v 1 -q:v 4 "$time.jpg"
done
