#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
unset NODE_OPTIONS NODE_PATH
case "$(uname -m)" in
    x86_64) arch=x64; hash=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2 ;;
    aarch64|arm64) arch=arm64; hash=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152 ;;
    *) echo "Use 64-bit Linux on x86 or ARM."; exit 1 ;;
esac
if [ ! -x .cem/node/bin/node ]; then
    mkdir -p .cem/node
    curl -fLSs --retry 3 "https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-$arch.tar.xz" -o .cem/node.tar.xz
    echo "$hash  .cem/node.tar.xz" | sha256sum -c -
    tar -xJf .cem/node.tar.xz -C .cem/node --strip-components=1
fi
exec .cem/node/bin/node launch.mjs "$@"
