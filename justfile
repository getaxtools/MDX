set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

tauri_manifest := "apps/desktop/src-tauri/Cargo.toml"
native_manifest := "apps/desktop/native-windows/Cargo.toml"
fuzz_folder := "apps/desktop/src-tauri/fuzz"
fuzz_toolchain := "nightly-2026-12-06"

# List all recipes
default:
    @just --list

# Install all dependencies
setup:
    pnpm install --frozen-lockfile
    cargo fetch --manifest-path {{ tauri_manifest }}

# Run the desktop app
dev:
    pnpm --filter @mdx/desktop tauri dev

# Run all unit tests (TypeScript and Rust)
test: test-ts test-rust

# Run TypeScript unit tests
test-ts:
    pnpm vitest run

# Build the web frontend that the desktop app embeds
build-frontend:
    pnpm --filter @mdx/desktop build:frontend

# List the third-party packages and licenses shown in About (also part of build-frontend)
licenses:
    node scripts/generate-third-party-licenses.mjs

# Run Rust unit and integration tests
test-rust: build-frontend
    cargo nextest run --manifest-path {{ tauri_manifest }}
    cargo nextest run --manifest-path {{ native_manifest }}

# Build the Windows installer
build:
    pnpm --filter @mdx/desktop tauri build

# Build the debug desktop app with the embedded UI test driver
build-ui-test-app:
    pnpm --filter @mdx/desktop tauri build --debug --no-bundle --features webdriver --config src-tauri/tauri.ui-test.conf.json

# Build the release-like UI test app: release optimisations with the UI test driver and identity, which keeps to the profile a test gives it
build-ui-test-app-release:
    pnpm --filter @mdx/desktop tauri build --no-bundle --features webdriver --config src-tauri/tauri.ui-test.conf.json

# Run the interface UI tests headless in the installed Edge, on in-memory back ends
test-web:
    pnpm test:web

# Run the desktop UI tests without the budget specs; name spec paths to run only those, e.g. just test-ui desktop/tabs
test-ui *specs: build-ui-test-app
    pnpm test:ui {{ specs }}

# Run the desktop specs that assert time, memory or CPU budgets, one file at a time; run it on an idle machine
test-budgets *specs: build-ui-test-app
    pnpm test:budgets {{ specs }}

# Run unit tests whose path contains the feature name, e.g. just test-feature favourites
test-feature name:
    pnpm vitest run {{ name }}

# Run unit tests with coverage gates
coverage:
    pnpm test:coverage

# Lint, check formatting and type-check everything
lint: build-frontend
    pnpm lint
    pnpm typecheck
    cargo fmt --manifest-path {{ tauri_manifest }} --check
    cargo clippy --manifest-path {{ tauri_manifest }} --all-targets --all-features -- -D warnings
    cargo fmt --manifest-path {{ native_manifest }} --check
    cargo clippy --manifest-path {{ native_manifest }} --all-targets -- -D warnings

# Format all code in place
fmt:
    pnpm fmt
    cargo fmt --manifest-path {{ tauri_manifest }}
    cargo fmt --manifest-path {{ native_manifest }}

# Audit dependencies for vulnerabilities and licenses
audit:
    pnpm audit --audit-level high
    osv-scanner scan source --config osv-scanner.toml --recursive .
    cargo deny --manifest-path {{ tauri_manifest }} check
    cargo deny --manifest-path {{ native_manifest }} check
    cargo deny --manifest-path {{ fuzz_folder }}/Cargo.toml --config {{ fuzz_folder }}/deny.toml check

# Fuzz the protected-notes readers for the seconds given per target; a crash fails the run and its input is kept in the fuzz folder's artifacts. Needs cargo-fuzz and the pinned nightly
fuzz-protected-notes seconds="60": build-frontend
    $asanRuntime = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -find "VC\Tools\MSVC\**\bin\Hostx64\x64\clang_rt.asan_dynamic-x86_64.dll" | Select-Object -First 1; $env:Path = (Split-Path $asanRuntime) + ";" + $env:Path; foreach ($target in (cargo +{{ fuzz_toolchain }} fuzz list --fuzz-dir {{ fuzz_folder }})) { $corpus = "{{ fuzz_folder }}/target/corpus/$target"; New-Item -ItemType Directory -Force $corpus | Out-Null; cargo +{{ fuzz_toolchain }} fuzz run --fuzz-dir {{ fuzz_folder }} $target $corpus "{{ fuzz_folder }}/corpus/$target" -- -max_total_time={{ seconds }} -timeout=10; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }

# What each task runs before its commit; add `just test-ui <feature>` when native, IPC or window behavior changed
check-task: lint test test-web

# What the nightly run covers: everything except the budget specs
check-nightly: lint coverage test-rust test-web test-ui

# Run everything CI runs
check: check-nightly test-budgets
