#!/usr/bin/env bash
set -euo pipefail

# Run from a full Git checkout of the branch to visualize.
output_dir=${1:-project-trace}
mkdir -p "$output_dir"
gource --output-custom-log "$output_dir/gource.log" .
args=(-960x540 --title "ADR / Development history" --date-format "%d %b %Y %H:%M UTC"
      --seconds-per-day 5 --auto-skip-seconds 1 --file-idle-time 0 --stop-at-end
      --hide mouse,progress --background-colour 102338 --font-size 18
      --dir-font-size 16 --user-font-size 15 --file-extensions --disable-input
      --output-framerate 25 --output-ppm-stream - --log-format custom)
if [[ -s "$output_dir/captions.txt" ]]; then
    args+=(--caption-file "$output_dir/captions.txt" --caption-size 16 --caption-duration 3)
fi
runner=(gource)
if [[ -z ${DISPLAY:-} && ${SDL_VIDEODRIVER:-} != offscreen ]]; then
    runner=(xvfb-run -a -s "-screen 0 960x540x24" gource)
fi
TZ=UTC LIBGL_ALWAYS_SOFTWARE=1 "${runner[@]}" "${args[@]}" "$output_dir/gource.log" |
    ffmpeg -hide_banner -loglevel error -y -f image2pipe -framerate 25 -vcodec ppm -i - \
        -c:v libx264 -preset veryfast -crf 21 -threads 2 -pix_fmt yuv420p -movflags +faststart "$output_dir/adr-history.mp4"
