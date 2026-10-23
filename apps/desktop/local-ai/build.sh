#!/bin/sh
set -eu
# Pinned upstream source. Model weights are downloaded separately, never bundled here.
TALOS_LLAMA_REV=b6c83aad55a4ce17ec96fced7770cd1be8758193
TALOS_LOCAL_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TALOS_LLAMA_CACHE="$TALOS_LOCAL_ROOT/src-tauri/target-check/local-runtime"
TALOS_LLAMA_SOURCE="$TALOS_LLAMA_CACHE/source"
mkdir -p "$TALOS_LLAMA_CACHE" "$TALOS_LOCAL_ROOT/src-tauri/binaries"
if [ ! -d "$TALOS_LLAMA_SOURCE/.git" ]; then
  git clone --quiet --depth 1 --branch b8390 https://github.com/ggml-org/llama.cpp.git "$TALOS_LLAMA_SOURCE"
fi
[ "$(git -C "$TALOS_LLAMA_SOURCE" rev-parse HEAD)" = "$TALOS_LLAMA_REV" ] || { echo 'Unexpected llama.cpp source revision' >&2; exit 1; }
TALOS_LOCAL_TARGET=${TAURI_ENV_TARGET_TRIPLE:-$(uname -m)}
case "$TALOS_LOCAL_TARGET" in
  universal-apple-darwin) TALOS_LOCAL_ARCHES='arm64 x86_64' ;;
  aarch64-apple-darwin|arm64) TALOS_LOCAL_ARCHES=arm64 ;;
  x86_64-apple-darwin|x86_64) TALOS_LOCAL_ARCHES=x86_64 ;;
  *) echo 'The embedded local runtime currently supports macOS.' >&2; exit 1 ;;
esac
for TALOS_LOCAL_ARCH in $TALOS_LOCAL_ARCHES; do
  TALOS_LOCAL_BUILD="$TALOS_LLAMA_CACHE/build-$TALOS_LOCAL_ARCH"
  cmake -S "$TALOS_LLAMA_SOURCE" -B "$TALOS_LOCAL_BUILD" \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES="$TALOS_LOCAL_ARCH" \
    -DGGML_NATIVE=OFF -DCMAKE_OSX_DEPLOYMENT_TARGET=26.0 -DBUILD_SHARED_LIBS=OFF -DGGML_METAL_EMBED_LIBRARY=ON -DGGML_METAL=ON \
    -DLLAMA_CURL=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_TESTS=OFF \
    -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_TOOLS=ON
  cmake --build "$TALOS_LOCAL_BUILD" --config Release --target llama-completion --parallel 4
  case "$TALOS_LOCAL_ARCH" in arm64) TALOS_LOCAL_TRIPLE=aarch64-apple-darwin ;; *) TALOS_LOCAL_TRIPLE=x86_64-apple-darwin ;; esac
  cp "$TALOS_LOCAL_BUILD/bin/llama-completion" "$TALOS_LOCAL_ROOT/src-tauri/binaries/talos-local-$TALOS_LOCAL_TRIPLE"
done
if [ "$TALOS_LOCAL_TARGET" = universal-apple-darwin ]; then
  lipo -create "$TALOS_LOCAL_ROOT/src-tauri/binaries/talos-local-aarch64-apple-darwin" "$TALOS_LOCAL_ROOT/src-tauri/binaries/talos-local-x86_64-apple-darwin" -output "$TALOS_LOCAL_ROOT/src-tauri/binaries/talos-local-universal-apple-darwin"
fi
