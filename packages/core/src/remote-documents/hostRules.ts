export interface RuleInput {
  readonly hostname: string;
  readonly segments: readonly string[];
  readonly query: URLSearchParams;
}

export interface RuleOutput {
  /** Set when the address moves to another host; the port is then dropped. */
  readonly hostname?: string;
  readonly segments: readonly string[];
  /** Empty or starting with "?". */
  readonly query: string;
}

/** What one host family knows about its file pages, its raw files and its repository homes. */
export interface HostRule {
  readonly name: string;
  readonly pageToRaw: (input: RuleInput) => RuleOutput | undefined;
  readonly rawToPage: (input: RuleInput) => RuleOutput | undefined;
  readonly readmeFiles: (input: RuleInput) => readonly RuleOutput[];
}

const README_FILE_NAMES = ['README.md', 'readme.md'] as const;
const DEFAULT_BRANCH = 'HEAD';
const KIND_INDEX = 2;
const REF_INDEX = 3;
const OWNER_AND_REPOSITORY = 2;
const GITHUB_HOSTNAME = 'github.com';
const GITHUB_RAW_HOSTNAME = 'raw.githubusercontent.com';
const GITLAB_HOSTNAME = 'gitlab.com';
const BITBUCKET_HOSTNAME = 'bitbucket.org';
const GITEA_HOME_HOSTNAMES = ['codeberg.org', 'gitea.com'];
const GITEA_REF_KINDS = ['branch', 'tag', 'commit'];
const AZURE_HOSTNAME = 'dev.azure.com';
const AZURE_HOSTNAME_SUFFIX = '.visualstudio.com';
const AZURE_API_VERSION = '7.1';
const AZURE_ITEMS_TAIL = ['_apis', 'git', 'repositories'];
const AZURE_VERSION_PREFIX = /^G([BTC])(.+)$/;
const AZURE_VERSION_LETTER_BY_TYPE: Readonly<Record<string, string>> = { branch: 'B', tag: 'T', commit: 'C' };
const AZURE_TYPE_BY_VERSION_LETTER: Readonly<Record<string, string>> = { B: 'branch', T: 'tag', C: 'commit' };
const GITHUB_RESERVED_OWNERS = new Set([
  'about',
  'apps',
  'codespaces',
  'collections',
  'enterprise',
  'explore',
  'features',
  'issues',
  'join',
  'login',
  'marketplace',
  'new',
  'notifications',
  'orgs',
  'organizations',
  'pricing',
  'pulls',
  'search',
  'security',
  'sessions',
  'settings',
  'sponsors',
  'topics',
  'trending',
  'users',
]);
const GITLAB_RESERVED_OWNERS = new Set([
  'admin',
  'api',
  'dashboard',
  'explore',
  'groups',
  'help',
  'profile',
  'users',
]);
const GITEA_RESERVED_OWNERS = new Set([
  'admin',
  'api',
  'explore',
  'issues',
  'login',
  'notifications',
  'org',
  'pulls',
  'repo',
  'user',
]);

function replaceAt(segments: readonly string[], index: number, replacement: string): string[] {
  return [...segments.slice(0, index), replacement, ...segments.slice(index + 1)];
}

function withoutTrailingSlash(segments: readonly string[]): readonly string[] {
  return segments.length > 1 && segments[segments.length - 1] === '' ? segments.slice(0, -1) : segments;
}

function plain(segments: readonly string[]): RuleOutput {
  return { segments, query: '' };
}

interface KindSwap {
  readonly from: string;
  readonly to: string;
  readonly minimumSegments: number;
}

function swapKindSegment(segments: readonly string[], swap: KindSwap): RuleOutput | undefined {
  if (segments.length < swap.minimumSegments || segments[KIND_INDEX] !== swap.from) return undefined;
  return plain(replaceAt(segments, KIND_INDEX, swap.to));
}

function readmesIn(base: readonly string[], rawFolder: readonly string[]): readonly RuleOutput[] {
  return README_FILE_NAMES.map((fileName) => plain([...base, ...rawFolder, DEFAULT_BRANCH, fileName]));
}

const OWN_HOST_FAMILIES = [GITHUB_HOSTNAME, GITHUB_RAW_HOSTNAME, BITBUCKET_HOSTNAME, ...GITEA_HOME_HOSTNAMES];

/** Hosts whose layout is fixed: only their own rule reads them; the path-shape rules are for other hosts. */
function isKnownHost(hostname: string): boolean {
  return OWN_HOST_FAMILIES.includes(hostname) || hostname === GITLAB_HOSTNAME || isAzureHostname(hostname);
}

const MIN_GITHUB_FILE_SEGMENTS = 5;

const githubRule: HostRule = {
  name: 'GitHub',
  pageToRaw: ({ hostname, segments }) =>
    hostname === GITHUB_HOSTNAME
      ? swapKindSegment(segments, { from: 'blob', to: 'raw', minimumSegments: MIN_GITHUB_FILE_SEGMENTS })
      : undefined,
  rawToPage: ({ hostname, segments }) => {
    if (hostname === GITHUB_RAW_HOSTNAME && segments.length > REF_INDEX) {
      const [owner = '', repository = '', ...refAndPath] = segments;
      return { hostname: GITHUB_HOSTNAME, segments: [owner, repository, 'blob', ...refAndPath], query: '' };
    }
    return hostname === GITHUB_HOSTNAME
      ? swapKindSegment(segments, { from: 'raw', to: 'blob', minimumSegments: MIN_GITHUB_FILE_SEGMENTS })
      : undefined;
  },
  readmeFiles: ({ hostname, segments }) => {
    const home = withoutTrailingSlash(segments);
    const isHome =
      hostname === GITHUB_HOSTNAME &&
      home.length === OWNER_AND_REPOSITORY &&
      !GITHUB_RESERVED_OWNERS.has((home[0] ?? '').toLowerCase());
    return isHome ? readmesIn(home, ['raw']) : [];
  },
};

function gitlabSplit(
  segments: readonly string[],
  kind: string,
): { before: string[]; after: string[] } | undefined {
  const dashIndex = segments.indexOf('-');
  const hasRefAndFile = segments.length > dashIndex + REF_INDEX;
  if (dashIndex < 1 || segments[dashIndex + 1] !== kind || !hasRefAndFile) return undefined;
  return { before: segments.slice(0, dashIndex), after: segments.slice(dashIndex + KIND_INDEX) };
}

function gitlabSwap(segments: readonly string[], from: string, to: string): RuleOutput | undefined {
  const parts = gitlabSplit(segments, from);
  return parts ? plain([...parts.before, '-', to, ...parts.after]) : undefined;
}

const gitlabRule: HostRule = {
  name: 'GitLab',
  pageToRaw: ({ hostname, segments }) =>
    hostname === GITLAB_HOSTNAME || !isKnownHost(hostname) ? gitlabSwap(segments, 'blob', 'raw') : undefined,
  rawToPage: ({ hostname, segments }) =>
    hostname === GITLAB_HOSTNAME || !isKnownHost(hostname) ? gitlabSwap(segments, 'raw', 'blob') : undefined,
  readmeFiles: ({ hostname, segments }) => {
    const home = withoutTrailingSlash(segments);
    const isHome =
      hostname === GITLAB_HOSTNAME &&
      home.length >= OWNER_AND_REPOSITORY &&
      !home.includes('-') &&
      !GITLAB_RESERVED_OWNERS.has((home[0] ?? '').toLowerCase());
    return isHome ? readmesIn(home, ['-', 'raw']) : [];
  },
};

const MIN_BITBUCKET_FILE_SEGMENTS = 5;

const bitbucketRule: HostRule = {
  name: 'Bitbucket Cloud',
  pageToRaw: ({ hostname, segments }) =>
    hostname === BITBUCKET_HOSTNAME
      ? swapKindSegment(segments, { from: 'src', to: 'raw', minimumSegments: MIN_BITBUCKET_FILE_SEGMENTS })
      : undefined,
  rawToPage: ({ hostname, segments }) =>
    hostname === BITBUCKET_HOSTNAME
      ? swapKindSegment(segments, { from: 'raw', to: 'src', minimumSegments: MIN_BITBUCKET_FILE_SEGMENTS })
      : undefined,
  readmeFiles: ({ hostname, segments }) => {
    const home = withoutTrailingSlash(segments);
    return hostname === BITBUCKET_HOSTNAME && home.length === OWNER_AND_REPOSITORY
      ? readmesIn(home, ['raw'])
      : [];
  },
};

const MIN_GITEA_FILE_SEGMENTS = 6;

function giteaSwap(segments: readonly string[], from: string, to: string): RuleOutput | undefined {
  return GITEA_REF_KINDS.includes(segments[REF_INDEX] ?? '')
    ? swapKindSegment(segments, { from: from, to: to, minimumSegments: MIN_GITEA_FILE_SEGMENTS })
    : undefined;
}

function isGiteaHostname(hostname: string): boolean {
  return GITEA_HOME_HOSTNAMES.includes(hostname) || !isKnownHost(hostname);
}

const giteaRule: HostRule = {
  name: 'Codeberg, Gitea and Forgejo',
  pageToRaw: ({ hostname, segments }) =>
    isGiteaHostname(hostname) ? giteaSwap(segments, 'src', 'raw') : undefined,
  rawToPage: ({ hostname, segments }) =>
    isGiteaHostname(hostname) ? giteaSwap(segments, 'raw', 'src') : undefined,
  readmeFiles: ({ hostname, segments }) => {
    const home = withoutTrailingSlash(segments);
    const isHome =
      GITEA_HOME_HOSTNAMES.includes(hostname) &&
      home.length === OWNER_AND_REPOSITORY &&
      !GITEA_RESERVED_OWNERS.has((home[0] ?? '').toLowerCase());
    return isHome ? readmesIn(home, ['raw']) : [];
  },
};

export function isAzureHostname(hostname: string): boolean {
  return hostname === AZURE_HOSTNAME || hostname.endsWith(AZURE_HOSTNAME_SUFFIX);
}

export function encodedQuery(pairs: readonly (readonly [string, string])[]): string {
  const encoded = pairs.map(([name, value]) => `${name}=${encodeURIComponent(value).replace(/%2F/gi, '/')}`);
  return `?${encoded.join('&')}`;
}

function azureRepositoryPrefix(segments: readonly string[]): readonly string[] | undefined {
  const gitIndex = segments.length - KIND_INDEX;
  const isRepositoryPage = gitIndex >= 1 && segments[gitIndex] === '_git' && !segments.includes('_apis');
  return isRepositoryPage ? segments.slice(0, gitIndex) : undefined;
}

interface AzureRepository {
  readonly prefix: readonly string[];
  readonly name: string;
}

function azureItems(repository: AzureRepository, filePath: string, version?: string): RuleOutput {
  const versionPairs = [] as [string, string][];
  const match = version === undefined ? null : AZURE_VERSION_PREFIX.exec(version);
  if (match) {
    versionPairs.push(
      ['versionDescriptor.version', match[2] ?? ''],
      ['versionDescriptor.versionType', AZURE_TYPE_BY_VERSION_LETTER[match[1] ?? ''] ?? 'branch'],
    );
  }
  return {
    segments: [...repository.prefix, ...AZURE_ITEMS_TAIL, repository.name, 'items'],
    query: encodedQuery([['path', filePath], ...versionPairs, ['api-version', AZURE_API_VERSION]]),
  };
}

const azureRule: HostRule = {
  name: 'Azure DevOps',
  pageToRaw: ({ hostname, segments, query }) => {
    const prefix = azureRepositoryPrefix(segments);
    const filePath = query.get('path');
    if (!isAzureHostname(hostname) || !prefix || filePath === null) return undefined;
    const repository = { prefix, name: segments[segments.length - 1] ?? '' };
    return azureItems(repository, filePath, query.get('version') ?? undefined);
  },
  rawToPage: ({ hostname, segments, query }) => {
    const tailStart = segments.length - AZURE_ITEMS_TAIL.length - KIND_INDEX;
    const filePath = query.get('path');
    const isItems =
      tailStart >= 1 &&
      segments[segments.length - 1] === 'items' &&
      AZURE_ITEMS_TAIL.every((name, index) => segments[tailStart + index] === name);
    if (!isAzureHostname(hostname) || !isItems || filePath === null) return undefined;
    const version = query.get('versionDescriptor.version');
    const letter = AZURE_VERSION_LETTER_BY_TYPE[query.get('versionDescriptor.versionType') ?? 'branch'];
    const pairs: [string, string][] = [['path', filePath]];
    if (version !== null && letter !== undefined) pairs.push(['version', `G${letter}${version}`]);
    return {
      segments: [...segments.slice(0, tailStart), '_git', segments[segments.length - KIND_INDEX] ?? ''],
      query: encodedQuery(pairs),
    };
  },
  readmeFiles: ({ hostname, segments, query }) => {
    const home = withoutTrailingSlash(segments);
    const prefix = azureRepositoryPrefix(home);
    if (!isAzureHostname(hostname) || !prefix || query.has('path')) return [];
    return [azureItems({ prefix, name: home[home.length - 1] ?? '' }, `/${README_FILE_NAMES[0]}`)];
  },
};

export const HOST_RULES: readonly HostRule[] = [githubRule, gitlabRule, bitbucketRule, giteaRule, azureRule];
