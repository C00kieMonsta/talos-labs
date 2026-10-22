#!/bin/sh
set -eu

# Seal local macOS bundles, including their icon and helper. Keep explicit
# identities and imported release certificates under Tauri's control.
if [ "$(uname -s)" = Darwin ] && [ -z "${APPLE_SIGNING_IDENTITY+x}" ] && [ -z "${APPLE_CERTIFICATE+x}" ]; then
  export APPLE_SIGNING_IDENTITY=-
fi

exec pnpm tauri build "$@"
