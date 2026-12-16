// Only the HTTPS fetcher may name an HTTP client or open a socket, and the fixture fetcher may be
// compiled only into test builds and the UI test app. Runs its own self-test first and fails closed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const NETWORK_FILE = 'apps/desktop/src-tauri/src/remote_documents/https_fetcher.rs';
const NETWORK_NAMES = [
  /\breqwest\b/,
  /\bhyper(_\w+)?\b/,
  /\bureq\b/,
  /\bisahc\b/,
  /\battohttpc\b/,
  /\bcurl\b/,
  /\b(tokio_)?rustls(_\w+)?\b/,
  /\b(tokio_)?native_tls\b/,
  /\bsocket2\b/,
  /\bTcpStream\b/,
  /\bTcpListener\b/,
  /\bUdpSocket\b/,
  /\bToSocketAddrs\b/,
  /\bto_socket_addrs\b/,
  /\blookup_host\b/,
  /\btokio::net\b/,
  /\bNetworking\b/,
  /\bWSAStartup\b/,
  /\bInternetOpen\w*/,
];
// Windows network libraries are matched with strings kept, so `#[link(name = "winhttp")]` is seen.
const WINDOWS_NETWORK_LIBRARIES = /\bwin(http|inet)\w*|\bws2_32\b/i;
const NETWORK_CRATE =
  /^(reqwest|hyper(-[\w-]+)?|ureq|isahc|attohttpc|curl(-sys)?|socket2|(tokio-)?rustls(-[\w-]+)?|(tokio-)?native-tls)$/;
const NETWORK_FEATURE = /Networking/;
const MAX_METADATA_BYTES = 67_108_864;
const FIXTURE_GATE = '#[cfg(any(test, feature = "webdriver"))]';
const FIXTURE_DECLARATION = /(?:\bpub(?:\s*\([^)]*\))?\s+)?\bmod\s+(?:r#)?fixture_fetcher\s*;/g;
const FIXTURE_ELSEWHERE = [
  /\bmod\s+(?:r#)?fixture_fetcher\s*\{/g,
  /#\s*!?\s*\[\s*path\s*=[^\]]*fixture_fetcher/g,
  /\binclude\w*\s*!\s*[([{][^)\]}]*fixture_fetcher/g,
];
// Comments, strings (plain, raw, byte and C) and char literals; lifetimes are left alone. A nested
// block comment ends early here, which only shows more text as code, so nothing can hide behind it.
const COMMENT_OR_LITERAL =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<!\w)[bc]?r(#*)"[\s\S]*?"\1|(?<!\w)[bc]?"(?:\\[\s\S]|[^"\\])*"|(?<!\w)b?'(?:\\[\s\S][^'\n]*|[^'\\\n])'/g;

const blankedOut = (text) => text.replace(/[^\n]/g, ' ');
const isComment = (match) => match.startsWith('/');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function codeOnly(text) {
  return text.replace(COMMENT_OR_LITERAL, blankedOut);
}

function codeWithStrings(text) {
  return text.replace(COMMENT_OR_LITERAL, (match) => (isComment(match) ? blankedOut(match) : match));
}

function findNetworkNames(file, text) {
  if (file === NETWORK_FILE) return [];
  const withStrings = codeWithStrings(text).split('\n');
  return codeOnly(text)
    .split('\n')
    .flatMap((line, index) => {
      const found =
        NETWORK_NAMES.find((name) => name.test(line)) ??
        (WINDOWS_NETWORK_LIBRARIES.test(withStrings[index]) ? WINDOWS_NETWORK_LIBRARIES : undefined);
      return found
        ? [
            `${file}:${index + 1}: only ${NETWORK_FILE} may name an HTTP client or open a socket (${found.source})`,
          ]
        : [];
    });
}

function findUngatedFixtureFetcher(file, text) {
  const code = codeWithStrings(text);
  const ungated = [...code.matchAll(FIXTURE_DECLARATION)]
    .filter((match) => !code.slice(0, match.index).trimEnd().endsWith(FIXTURE_GATE))
    .map(
      (match) =>
        `${file}:${lineOf(code, match.index)}: the fixture fetcher must be declared behind ${FIXTURE_GATE}`,
    );
  const elsewhere = FIXTURE_ELSEWHERE.flatMap((pattern) => [...code.matchAll(pattern)]).map(
    (match) =>
      `${file}:${lineOf(code, match.index)}: the fixture fetcher must stay in its own file, declared by name`,
  );
  return [...ungated, ...elsewhere];
}

export function findSourceProblems(sources) {
  return sources.flatMap(({ file, text }) => [
    ...findNetworkNames(file, text),
    ...findUngatedFixtureFetcher(file, text),
  ]);
}

/** Dependencies from `cargo metadata`, so quoting, escapes or multi-line strings in TOML hide nothing. */
export function findManifestProblems(manifest, metadata) {
  return metadata.packages.flatMap((cratePackage) =>
    cratePackage.dependencies.flatMap((dependency) => {
      const problems = [];
      if (NETWORK_CRATE.test(dependency.name) && dependency.rename) {
        problems.push(
          `${manifest}: ${dependency.name} may not be added under another name (${dependency.rename})`,
        );
      }
      if ((dependency.features ?? []).some((feature) => NETWORK_FEATURE.test(feature))) {
        problems.push(`${manifest}: ${dependency.name} may not enable Windows networking features`);
      }
      return problems;
    }),
  );
}

const PLANTED = 'apps/desktop/src-tauri/src/notes/planted.rs';
const MODULES = 'apps/desktop/src-tauri/src/remote_documents/mod.rs';
const NATIVE = 'apps/desktop/native-windows/src/planted.rs';
const SOURCE_CASES = [
  { file: PLANTED, text: 'use reqwest::Client;\n', fails: true },
  { file: PLANTED, text: 'let s = std::net::TcpStream::connect(a)?;', fails: true },
  { file: PLANTED, text: 'let a = ("x", 0).to_socket_addrs();', fails: true },
  { file: NATIVE, text: 'use windows::Win32::Networking::WinHttp::*;', fails: true },
  { file: NATIVE, text: 'use windows::Win32::Networking as net;', fails: true },
  { file: NATIVE, text: '#[link(name = "winhttp")]\nextern "system" {}', fails: true },
  { file: NATIVE, text: '#[link(name = "WinINet")]', fails: true },
  { file: NATIVE, text: '#[link(name = "ws2_32")]', fails: true },
  { file: NATIVE, text: 'unsafe { WSAStartup(2, &mut data) };', fails: true },
  { file: NATIVE, text: 'let handle = unsafe { InternetOpenW(agent, 0, null, null, 0) };', fails: true },
  {
    file: 'apps/desktop/src-tauri/tests/planted.rs',
    text: 'let c = hyper_util::client::legacy::Client;',
    fails: true,
  },
  { file: PLANTED, text: 'use rustls_platform_verifier::Verifier;', fails: true },
  { file: PLANTED, text: 'let u = "https://x"; let c = reqwest::Client::new();', fails: true },
  { file: PLANTED, text: "let c = '/'; let d = '/'; use reqwest::Client;", fails: true },
  { file: PLANTED, text: 'let u = r#"a "// b"#; use reqwest::Client;', fails: true },
  { file: PLANTED, text: 'let u = "a \\" // b"; use reqwest::Client;', fails: true },
  { file: PLANTED, text: 'let a = c"x "; use reqwest::Client; let b = "y";', fails: true },
  { file: PLANTED, text: 'let a = cr#"x "#; use reqwest::Client; let b = "y";', fails: true },
  { file: PLANTED, text: "fn f<'a>(x: &'a str) { let s = TcpStream::connect(x); }", fails: true },
  { file: PLANTED, text: '/* a */ use reqwest::Client; /* b */', fails: true },
  { file: 'tests/fixtures/remote/planted.rs', text: 'use reqwest::Client;', fails: true },
  { file: PLANTED, text: 'let hyperlink = "https://example.org";', fails: false },
  { file: PLANTED, text: 'let text = "uses reqwest and a TcpStream";', fails: false },
  { file: PLANTED, text: '/* reqwest\n TcpStream */ let x = 1;', fails: false },
  { file: NETWORK_FILE, text: 'use reqwest::Client;\nlet a = ("x", 0).to_socket_addrs();', fails: false },
  { file: PLANTED, text: '// the fetcher uses reqwest\nlet socket_address = 1;', fails: false },
  { file: MODULES, text: 'mod fixture_fetcher;\n', fails: true },
  { file: MODULES, text: 'mod\nfixture_fetcher\n;\n', fails: true },
  { file: MODULES, text: '#[cfg(feature = "other")]\npub(crate) mod fixture_fetcher;\n', fails: true },
  { file: MODULES, text: `${FIXTURE_GATE}\nmod fixture_fetcher {\n}\n`, fails: true },
  { file: MODULES, text: '#[path = "fixture_fetcher.rs"]\nmod fixtures;\n', fails: true },
  { file: MODULES, text: 'pub(crate) mod r#fixture_fetcher;\n', fails: true },
  { file: MODULES, text: `${FIXTURE_GATE}\nmod r#fixture_fetcher {\n}\n`, fails: true },
  {
    file: MODULES,
    text: 'mod fixtures {\n    include!(\n        "fixture_fetcher.rs"\n    );\n}\n',
    fails: true,
  },
  { file: MODULES, text: `${FIXTURE_GATE}\nmod fixture_fetcher;\n`, fails: false },
  { file: MODULES, text: `${FIXTURE_GATE}\npub(crate) mod\n    fixture_fetcher;\n`, fails: false },
];
const dependency = (name, rename = null, features = []) => ({ name, rename, features });
const MANIFEST_CASES = [
  { dependencies: [dependency('reqwest', 'web')], fails: true },
  { dependencies: [dependency('tokio-rustls', 'tls')], fails: true },
  { dependencies: [dependency('windows', null, ['Win32_Networking_WinHttp'])], fails: true },
  { dependencies: [dependency('reqwest'), dependency('serde', 'json_serde')], fails: false },
  { dependencies: [dependency('windows', null, ['Win32_Foundation'])], fails: false },
];

function failedSelfTestCases() {
  const brokenSources = SOURCE_CASES.filter(
    ({ file, text, fails }) => findSourceProblems([{ file, text }]).length > 0 !== fails,
  );
  const brokenManifests = MANIFEST_CASES.filter(
    ({ dependencies, fails }) =>
      findManifestProblems('Cargo.toml', { packages: [{ dependencies }] }).length > 0 !== fails,
  ).map(({ dependencies }) => ({ file: 'Cargo.toml', text: JSON.stringify(dependencies) }));
  return [...brokenSources, ...brokenManifests];
}

function metadataOf(manifest) {
  const cargo = process.env.CARGO ?? 'cargo';
  try {
    const output = execFileSync(
      cargo,
      ['metadata', '--format-version', '1', '--no-deps', '--offline', '--manifest-path', manifest],
      { encoding: 'utf8', maxBuffer: MAX_METADATA_BYTES, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(output);
  } catch (error) {
    console.error(`check-network-boundary: cargo metadata failed for ${manifest}, so the check cannot run:`);
    console.error(`  ${error.message.split('\n')[0]}`);
    process.exit(1);
  }
}

const brokenCases = failedSelfTestCases();
if (brokenCases.length > 0) {
  console.error('check-network-boundary: the self-test failed, so the check cannot be trusted:');
  console.error(brokenCases.map(({ file, text }) => `  ${file}: ${JSON.stringify(text)}`).join('\n'));
  process.exit(1);
}

// Every tracked or new file, fixtures included, so no folder name keeps a file out of the check.
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);
const sources = files
  .filter((file) => file.endsWith('.rs'))
  .map((file) => ({ file, text: readFileSync(file, 'utf8') }));
const manifests = files.filter((file) => /(^|\/)Cargo\.toml$/.test(file));
const problems = [
  ...findSourceProblems(sources),
  ...manifests.flatMap((manifest) => findManifestProblems(manifest, metadataOf(manifest))),
];

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
