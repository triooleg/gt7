#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case "${1:-all}" in
  --python) exec python -B -m unittest discover -v ;;
  --node)
    for test in test*.cjs test*.js; do
      [ -f "$test" ] || continue
      case "$test" in
        test-apex6-pit.cjs|test-install-remote.cjs) continue ;; # Playwright is installed by the portrait job
        test-dynamics318.cjs|test-apex6.cjs|test-portrait.cjs|test-dashboard-browser.cjs|test-en-panel.cjs|test-controls310.cjs|test-duel.cjs|test-pilot.cjs|test-profile311.cjs|test-voice-commands.cjs|test-voice-setup.cjs|test-win-press312.cjs) continue ;;
        test_guide.js)
          if [ ! -f runtime/sugo107376/guide.json ]; then
            echo "SKIP $test (private replay unavailable)"
            continue
          fi ;;
      esac
      echo "RUN $test"
      node "$test"
    done
    exit 0 ;;
  --portrait)
    node licensing/test-site-analytics.cjs
    node licensing/test-tour.cjs
    node test-apex6.cjs
    node test-apex6-pit.cjs
    node test-install-remote.cjs
    node test-dynamics318.cjs
    node test-portrait.cjs
    node test-dashboard-browser.cjs
    node test-en-panel.cjs
    for test in test-controls310.cjs test-duel.cjs test-pilot.cjs test-profile311.cjs test-voice-commands.cjs test-voice-setup.cjs test-win-press312.cjs; do node "$test"; done
    for test in test-team.cjs test-discord-control.cjs test-presets.cjs test-review.cjs test-reconnect.cjs test-callouts.cjs test-plan.cjs test-recordings.cjs test-mp3.cjs; do
      node "$test" --browser
    done
    exit 0 ;;
  all) ;;
  *) echo 'Usage: sh scripts/test.sh [--python|--node|--portrait]' >&2; exit 2 ;;
esac

sh scripts/test.sh --node
if [ "${SKIP_PORTRAIT:-0}" = 1 ]; then
  echo "SKIP portrait (separate browser job)"
else
  sh scripts/test.sh --portrait
fi
# Use the same inputs as the installer, never the previously deployed src.
fresh=$(mktemp -d "$PWD/.verify.XXXXXXXX")
trap 'rm -rf "$fresh"' EXIT
sh scripts/copy-src.sh "$fresh"
docker run --rm --label com.docker.compose.project=apex-temporary --network none --cpus=1.5 --memory=850m \
  -v "$fresh:/app:ro" -v "${MODEL_DIR:-$PWD/model}:/model:ro" -e HOME=/tmp \
  homecat80:voice sh -ec 'python -B -m unittest discover -v; python -B loadtest.py; python -B smoke.py'
