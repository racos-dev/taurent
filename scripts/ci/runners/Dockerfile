FROM ghcr.io/actions/actions-runner@sha256:c42d2486c3e48af611257202bf1616cceaa916d5b56d5a1c84a5a138d206e84f
RUN sudo apt-get update && sudo apt-get install -y --no-install-recommends \
    libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
    patchelf build-essential curl wget file python3 unzip zip zstd git jq clang
ENV PATH="/home/runner/.cargo/bin:${PATH}" CARGO_BUILD_JOBS=3
RUN curl -fsSL https://sh.rustup.rs -o /tmp/rustup.sh && sh /tmp/rustup.sh -y --default-toolchain 1.94.0
CMD ["bash", "-ec", "until test -f .ready; do sleep 2; done; exec ./run.sh"]
