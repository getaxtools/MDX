import { ViewerSession } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import {
  InMemoryAppState,
  InMemoryDesktopShell,
  InMemoryDocumentFiles,
  InMemoryDocumentLinks,
  InMemoryDocumentRequests,
  InMemoryRemoteDocuments,
  RemoteCacheError,
  RemoteDocumentError,
  viewLocation,
  type RemoteDocumentFailure,
} from '@mdx/platform';
import { createMarkdownRenderer } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { ViewerController, type ViewerSnapshot } from './ViewerController';

const GUIDE_KEY = 'https://docs.example.org/guide.md';
const OTHER_KEY = 'https://docs.example.org/other.md';
const REPOSITORY_HOME = 'https://github.com/owner/repo';
const HOME_README_KEY = 'https://github.com/owner/repo/raw/HEAD/README.md';
const LOCAL_PATH = String.raw`C:\Docs\local.md`;
const LOCAL_OTHER_PATH = String.raw`C:\Docs\other.md`;

function fetchedAnswer(address: string, text: string) {
  return {
    outcome: 'fetched',
    finalAddress: address,
    text,
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  } as const;
}

/** A viewer restarted with one web tab whose offline copy links a picture and a document beside it. */
async function viewerOfWebTab() {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, {
    outcome: 'fetched',
    finalAddress: GUIDE_KEY,
    text: '# Guide\n\n![Diagram](images/diagram.png)\n\n[Other](other.md)\n',
    encoding: 'utf-8',
    hasByteOrderMark: false,
    hasDecodingErrors: false,
    lineEnding: 'lf',
    fetchedAtMs: 0,
  });
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const documentFiles = new InMemoryDocumentFiles({});
  const first = newSession();
  await first.openWebDocument(GUIDE_KEY, 'open-guide');
  await first.save();
  const links = new InMemoryDocumentLinks();
  const imageUrl = vi.fn((documentPath: string, source: string) => `image://${documentPath}/${source}`);
  const session = newSession();
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    resources: { imageUrl },
    links,
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  return {
    controller,
    links,
    documentFiles,
    imageUrl,
    remoteDocuments,
    snapshot: () => latest,
    html: () => latest?.activeDocument?.html ?? '',
  };
}

/** A viewer restarted after the guide was opened, kept in recent files and favourites, and its tab closed. */
async function viewerWithClosedWebEntry({ isFavourite = false } = {}) {
  const appState = new InMemoryAppState();
  const remoteDocuments = new InMemoryRemoteDocuments();
  remoteDocuments.answers.set(GUIDE_KEY, fetchedAnswer(GUIDE_KEY, '# Guide'));
  const documentFiles = new InMemoryDocumentFiles({});
  const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
  const first = newSession();
  const opened = await first.openWebDocument(GUIDE_KEY, 'open-guide');
  if (isFavourite) first.updateFavourites((favourites) => favourites.toggle(opened.location, 'file'));
  first.updateTabs((tabStrip) => tabStrip.close(GUIDE_KEY));
  await first.save();
  remoteDocuments.requests.splice(0);
  const session = newSession();
  const requests = new InMemoryDocumentRequests([]);
  const desktopShell = new InMemoryDesktopShell();
  const controller = new ViewerController({
    session,
    requests,
    desktopShell,
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  return {
    controller,
    session,
    documentFiles,
    remoteDocuments,
    requests,
    desktopShell,
    notice: () => latest?.notice,
    snapshot: () => latest,
  };
}

/** A viewer showing one web document, with every web document its links lead to available. */
async function viewerWithOpenGuide({ guideKey = GUIDE_KEY, guideText = '' } = {}) {
  const remoteDocuments = new InMemoryRemoteDocuments();
  for (const key of [
    guideKey,
    OTHER_KEY,
    'https://docs.example.org/guide/setup.md',
    'https://github.com/owner/repo/raw/main/docs/a.md',
  ]) {
    remoteDocuments.answers.set(key, fetchedAnswer(key, '# Linked\n\n## Install\n'));
  }
  if (guideText) remoteDocuments.answers.set(guideKey, fetchedAnswer(guideKey, guideText));
  const documentFiles = new InMemoryDocumentFiles({});
  const session = new ViewerSession({
    documentFiles,
    appState: new InMemoryAppState(),
    now: () => 0,
    remoteDocuments,
  });
  const links = new InMemoryDocumentLinks();
  const paintedChecks: (() => void)[] = [];
  const controller = new ViewerController({
    session,
    requests: new InMemoryDocumentRequests([]),
    renderer: createMarkdownRenderer({ window }),
    translator: createTranslator(),
    links,
    afterPaint: (run) => paintedChecks.push(run),
  });
  let latest: ViewerSnapshot | undefined;
  controller.subscribe((snapshot) => (latest = snapshot));
  await controller.start();
  await controller.execute({ kind: 'openWebAddress', address: guideKey });
  const paint = () => {
    for (const run of paintedChecks.splice(0)) run();
  };
  return { controller, session, remoteDocuments, links, documentFiles, paint, snapshot: () => latest };
}

function onlyEntryOf<Entry>(entries: readonly Entry[]): Entry {
  const [entry] = entries;
  if (entry === undefined || entries.length !== 1) throw new Error('expected exactly one entry');
  return entry;
}

const activeKeyOf = (session: ViewerSession) =>
  session.currentState().tabStrip.activeTab()?.location.canonicalKey;

/** The open guide beside a local document whose folder holds a file named like the guide's linked one. */
async function viewerWithGuideAndLocalDocument() {
  const viewer = await viewerWithOpenGuide();
  viewer.documentFiles.write(LOCAL_PATH, '# Local\n\n[Other](other.md)\n');
  viewer.documentFiles.write(LOCAL_OTHER_PATH, '# Local other');
  await viewer.controller.openDocuments([LOCAL_PATH]);
  const localKey = activeKeyOf(viewer.session) ?? '';
  return { ...viewer, localKey };
}

describe('ViewerController web documents', () => {
  it('cache over its limit: tells the restored settings before anything can fetch a web document', async () => {
    const appState = new InMemoryAppState();
    const remoteDocuments = new InMemoryRemoteDocuments();
    remoteDocuments.answers.set(GUIDE_KEY, fetchedAnswer(GUIDE_KEY, '# Guide'));
    const documentFiles = new InMemoryDocumentFiles({});
    const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
    const first = newSession();
    await first.openWebDocument(GUIDE_KEY, 'open-guide');
    first.updateViewSettings((settings) => ({ ...settings, webDocumentCacheLimitMegabytes: 500 }));
    await first.save();
    const session = newSession();
    const requests = new InMemoryDocumentRequests([]);
    const events: string[] = [];
    const fetch = remoteDocuments.fetch.bind(remoteDocuments);
    remoteDocuments.fetch = (request) => (events.push('fetch'), fetch(request));
    const takeStartupDocuments = requests.takeStartupDocuments.bind(requests);
    requests.takeStartupDocuments = () => (events.push('startup documents'), takeStartupDocuments());
    const controller = new ViewerController({
      session,
      requests,
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
    });

    await controller.start(() =>
      events.push(
        `restored at ${String(session.currentState().viewSettings.webDocumentCacheLimitMegabytes)} MB`,
      ),
    );

    expect(events[0]).toBe('restored at 500 MB');
    expect(events).toContain('startup documents');
  });

  it('fetched copy checked: checks a fetched web document once it is shown, without asking again', async () => {
    const { remoteDocuments, snapshot, paint } = await viewerWithOpenGuide({
      guideText: '# Guide\n\nHello\u{E0068}\u{E0069}',
    });
    const requestsWhenShown = remoteDocuments.requests.length;

    paint();

    await vi.waitFor(() => expect(snapshot()?.injectionCheck?.status).toBe('checked'));
    expect(snapshot()?.injectionCheck?.result?.findings.length).toBeGreaterThan(0);
    expect(remoteDocuments.requests).toHaveLength(requestsWhenShown);
  });

  it('checks a fetched web document whose address holds an escape that is not text', async () => {
    const { snapshot, paint } = await viewerWithOpenGuide({
      guideKey: 'https://docs.test/%FF/guide.md',
      guideText: '# Guide\n\nHello\u{E0068}\u{E0069}',
    });

    paint();

    await vi.waitFor(() => expect(snapshot()?.injectionCheck?.status).toBe('checked'));
    expect(snapshot()?.injectionCheck?.result?.findings.length).toBeGreaterThan(0);
  });

  it('leaves a fetched web document unchecked while the automatic check is off', async () => {
    const { controller, snapshot, paint } = await viewerWithOpenGuide({
      guideText: '# Guide\n\nHello\u{E0068}\u{E0069}',
    });
    await controller.execute({ kind: 'setAutomaticInjectionCheck', check: 'off' });

    paint();

    expect(snapshot()?.injectionCheck).toBeUndefined();
  });

  it('a relative image in a web document resolves to nothing local', async () => {
    const { html, imageUrl } = await viewerOfWebTab();

    await vi.waitFor(() => expect(html()).toContain('<img'));

    expect(imageUrl).not.toHaveBeenCalled();
    expect(html()).not.toContain('image://');
    expect(html()).not.toContain('images/diagram.png');
  });

  it('counts a held-back relative picture, so the reader is offered the choice', async () => {
    const { html, snapshot } = await viewerOfWebTab();

    await vi.waitFor(() => expect(html()).toContain('<img'));

    expect(snapshot()?.activeDocument?.blockedImageCount).toBe(1);
  });

  it('stops counting held-back pictures once the reader allows them', async () => {
    const { controller, html, snapshot } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('<img'));

    await controller.execute({ kind: 'allowWebDocumentImages', canonicalKey: GUIDE_KEY });

    await vi.waitFor(() => expect(snapshot()?.activeDocument?.blockedImageCount).toBe(0));
  });

  it('a web document loads its pictures once the reader allows them', async () => {
    const { controller, html, imageUrl } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('Guide'));

    await controller.execute({ kind: 'allowWebDocumentImages', canonicalKey: GUIDE_KEY });

    await vi.waitFor(() => expect(html()).toContain('image://'));
    expect(imageUrl).toHaveBeenCalledWith(GUIDE_KEY, 'https://docs.example.org/images/diagram.png');
  });

  it('allowing pictures is remembered with the offline copy', async () => {
    const { controller, remoteDocuments, html } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('Guide'));

    await controller.execute({ kind: 'allowWebDocumentImages', canonicalKey: GUIDE_KEY });

    expect(remoteDocuments.copies.get(GUIDE_KEY)?.imagesAllowed).toBe(true);
  });

  it('says so when the organisation blocks the pictures of a web document', async () => {
    const { controller, remoteDocuments, html, imageUrl, snapshot } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('Guide'));
    remoteDocuments.areImagesBlockedByOrganisation = true;

    await controller.execute({ kind: 'allowWebDocumentImages', canonicalKey: GUIDE_KEY });

    expect(snapshot()?.notice).toBeDefined();
    expect(imageUrl).not.toHaveBeenCalled();
    expect(remoteDocuments.copies.get(GUIDE_KEY)?.imagesAllowed).toBe(false);
  });

  it('a relative link in a web document opens nothing local', async () => {
    const { controller, links, documentFiles, html } = await viewerOfWebTab();
    await vi.waitFor(() => expect(html()).toContain('Guide'));
    const resolving = vi.spyOn(links, 'resolveDocumentLink');
    const inspecting = vi.spyOn(links, 'inspectDocumentLink');

    await controller.openLink({ kind: 'document', href: 'other.md' }, GUIDE_KEY);

    expect(resolving).not.toHaveBeenCalled();
    expect(inspecting).not.toHaveBeenCalled();
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('relative markdown link: opens the linked file in a web document tab', async () => {
    const { controller, session, remoteDocuments, documentFiles } = await viewerWithOpenGuide();

    await controller.openLink({ kind: 'document', href: 'guide/setup.md' }, GUIDE_KEY);

    expect(activeKeyOf(session)).toBe('https://docs.example.org/guide/setup.md');
    expect(remoteDocuments.requests.at(-1)).toMatchObject({
      address: 'https://docs.example.org/guide/setup.md',
    });
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('opens an absolute link to a markdown file on a known host as its raw file', async () => {
    const { controller, session } = await viewerWithOpenGuide();

    await controller.openLink(
      {
        kind: 'external',
        href: 'https://github.com/owner/repo/blob/main/docs/a.md',
      },
      GUIDE_KEY,
    );

    expect(activeKeyOf(session)).toBe('https://github.com/owner/repo/raw/main/docs/a.md');
  });

  it('link to a source file: asks before the browser opens its page', async () => {
    const { controller, session, remoteDocuments, links, snapshot } = await viewerWithOpenGuide({
      guideKey: HOME_README_KEY,
    });
    const requestCount = remoteDocuments.requests.length;

    await controller.openLink({ kind: 'document', href: 'src/main.rs' }, HOME_README_KEY);

    expect(snapshot()?.externalLinkRequest).toBe('https://github.com/owner/repo/blob/HEAD/src/main.rs');
    expect(links.openedExternalLinks).toEqual([]);
    controller.answerExternalLink(true);
    expect(links.openedExternalLinks).toEqual(['https://github.com/owner/repo/blob/HEAD/src/main.rs']);
    expect(remoteDocuments.requests).toHaveLength(requestCount);
    expect(activeKeyOf(session)).toBe(HOME_README_KEY);
  });

  it.each(['mailto:someone@example.org', 'http://example.org/page'])(
    'asks before the browser opens %s, as in local documents',
    async (href) => {
      const { controller, remoteDocuments, snapshot } = await viewerWithOpenGuide();
      const requestCount = remoteDocuments.requests.length;

      await controller.openLink({ kind: 'external', href }, GUIDE_KEY);

      expect(snapshot()?.externalLinkRequest).toBe(href);
      expect(remoteDocuments.requests).toHaveLength(requestCount);
    },
  );

  it.each([
    '../../../Windows/win.ini',
    '/C:/Users/secret.md',
    'C:/Users/secret.md',
    'file:///C:/Users/secret.md',
    String.raw`\\server\share\secret.md`,
    '%2e%2e/secret.md',
    '//127.0.0.1/secret.md',
  ])('reaches no local file and fetches nothing local for the link %j', async (href) => {
    const { controller, session, remoteDocuments, links, documentFiles } = await viewerWithOpenGuide();
    const resolving = vi.spyOn(links, 'resolveDocumentLink');

    await controller.openLink({ kind: 'document', href }, GUIDE_KEY);

    expect(resolving).not.toHaveBeenCalled();
    expect(documentFiles.openedPaths).toEqual([]);
    for (const request of remoteDocuments.requests)
      expect(request.address).toMatch(/^https:\/\/docs\.example\.org\//);
    expect(activeKeyOf(session)?.startsWith('https://')).toBe(true);
  });

  it('opens a linked web document at the heading its fragment names', async () => {
    const { controller, snapshot } = await viewerWithOpenGuide();

    await controller.openLink({ kind: 'document', href: 'other.md#install' }, GUIDE_KEY);

    expect(snapshot()?.linkedHeadingRequest).toMatchObject({ canonicalKey: OTHER_KEY, fragment: 'install' });
  });

  it('a link in a web document opens a web document while a local tab is active', async () => {
    const { controller, session, links, documentFiles } = await viewerWithGuideAndLocalDocument();
    const resolving = vi.spyOn(links, 'resolveDocumentLink');
    const inspecting = vi.spyOn(links, 'inspectDocumentLink');

    await controller.openLink({ kind: 'document', href: 'other.md' }, GUIDE_KEY);

    expect(resolving).not.toHaveBeenCalled();
    expect(inspecting).not.toHaveBeenCalled();
    expect(documentFiles.openedPaths).not.toContain(LOCAL_OTHER_PATH);
    expect(activeKeyOf(session)).toBe(OTHER_KEY);
  });

  it('a link in a local document opens the local file while a web tab is active', async () => {
    const { controller, session, remoteDocuments, localKey } = await viewerWithGuideAndLocalDocument();
    controller.activateTab(GUIDE_KEY);
    const requestCount = remoteDocuments.requests.length;

    await controller.openLink({ kind: 'document', href: 'other.md' }, localKey);

    expect(session.currentState().tabStrip.activeTab()?.location.displayPath).toBe(LOCAL_OTHER_PATH);
    expect(remoteDocuments.requests).toHaveLength(requestCount);
  });

  it.each(['ftp://docs.example.org/notes.md', 'https://docs.example.org/my notes.md'])(
    'a link %j refused as a web address only asks before the browser, as in a local document',
    async (href) => {
      const { controller, session, remoteDocuments, links, documentFiles, snapshot, localKey } =
        await viewerWithGuideAndLocalDocument();
      await controller.openLink({ kind: 'external', href }, localKey);
      const localOutcome = { request: snapshot()?.externalLinkRequest, notice: snapshot()?.notice };
      controller.answerExternalLink(false);
      controller.activateTab(GUIDE_KEY);
      const requestCount = remoteDocuments.requests.length;
      const openedPaths = [...documentFiles.openedPaths];

      await controller.openLink({ kind: 'external', href }, GUIDE_KEY);

      expect({ request: snapshot()?.externalLinkRequest, notice: snapshot()?.notice }).toEqual(localOutcome);
      expect(localOutcome.request).toBe(href);
      expect(links.openedExternalLinks).toEqual([]);
      expect(remoteDocuments.requests).toHaveLength(requestCount);
      expect(documentFiles.openedPaths).toEqual(openedPaths);
      expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    },
  );

  it('a link in a document whose tab was closed opens nothing', async () => {
    const { controller, session, remoteDocuments, links, localKey } = await viewerWithGuideAndLocalDocument();
    await controller.execute({ kind: 'closeTab', canonicalKey: GUIDE_KEY });
    const resolving = vi.spyOn(links, 'resolveDocumentLink');
    const requestCount = remoteDocuments.requests.length;

    await controller.openLink({ kind: 'document', href: 'other.md' }, GUIDE_KEY);

    expect(resolving).not.toHaveBeenCalled();
    expect(remoteDocuments.requests).toHaveLength(requestCount);
    expect(activeKeyOf(session)).toBe(localKey);
  });

  it('a link to the document itself with a fragment moves to that heading without a request', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerWithOpenGuide();
    const requestCount = remoteDocuments.requests.length;

    await controller.openLink({ kind: 'external', href: `${GUIDE_KEY}#usage` }, GUIDE_KEY);

    expect(snapshot()?.linkedHeadingRequest).toMatchObject({ canonicalKey: GUIDE_KEY, fragment: 'usage' });
    expect(remoteDocuments.requests).toHaveLength(requestCount);
  });

  it('opening a recent web document shows its tab and reads no local file', async () => {
    const { controller, session, documentFiles, remoteDocuments } = await viewerWithClosedWebEntry();
    const recentFile = onlyEntryOf(session.currentState().recentFiles.entries());

    await controller.openRecentFile(recentFile);

    expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    expect(remoteDocuments.requests).toHaveLength(1);
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('opening a favourite web document shows its tab and reads no local file', async () => {
    const { controller, session, documentFiles } = await viewerWithClosedWebEntry({ isFavourite: true });
    const favourite = onlyEntryOf(session.currentState().favourites.favourites());

    await controller.openFavourite(favourite);

    expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    expect(documentFiles.openedPaths).toEqual([]);
  });

  it('opening a recent web document whose tab is open focuses it without a request', async () => {
    const { controller, session, remoteDocuments } = await viewerWithClosedWebEntry();
    const recentFile = onlyEntryOf(session.currentState().recentFiles.entries());
    await controller.openRecentFile(recentFile);
    session.openView(viewLocation('settings', 'Settings'));

    await controller.openRecentFile(recentFile);

    expect(activeKeyOf(session)).toBe(GUIDE_KEY);
    expect(remoteDocuments.requests).toHaveLength(1);
  });

  it('checks no path status for web entries in the lists', async () => {
    const documentFiles = vi.spyOn(InMemoryDocumentFiles.prototype, 'checkPathStatuses');

    await viewerWithClosedWebEntry({ isFavourite: true });

    const checkedKeys = documentFiles.mock.calls.flatMap(([locations]) =>
      locations.map((location) => location.canonicalKey),
    );
    expect(checkedKeys).not.toContain(GUIDE_KEY);
    documentFiles.mockRestore();
  });

  it('locating a recent web entry asks for no file', async () => {
    const { controller, requests } = await viewerWithClosedWebEntry();
    const picking = vi.spyOn(requests, 'pickDocuments');

    await controller.execute({ kind: 'locateRecentFile', canonicalKey: GUIDE_KEY });

    expect(picking).not.toHaveBeenCalled();
  });

  it('a recent web document whose opening was cancelled shows no notice', async () => {
    const { controller, session, notice } = await viewerWithClosedWebEntry();
    vi.spyOn(session, 'openWebDocument').mockRejectedValue(new RemoteDocumentError('cancelled'));

    await controller.openRecentFile(onlyEntryOf(session.currentState().recentFiles.entries()));

    expect(notice()).toBeUndefined();
  });

  it('open a raw markdown address', async () => {
    const { controller, session, snapshot } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'showOpenWebAddress' });
    expect(snapshot()?.openDialog).toBe('openWebAddress');

    await controller.execute({ kind: 'openWebAddress', address: ` ${GUIDE_KEY} ` });

    expect(snapshot()?.openDialog).toBeUndefined();
    expect(snapshot()?.webAddressOpening).toBeUndefined();
    expect(session.currentState().tabStrip.activeTab()?.location).toMatchObject({
      canonicalKey: GUIDE_KEY,
      fileName: 'guide.md',
    });
  });

  it('shows the web address being fetched until its tab opens', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    remoteDocuments.isHeld = true;

    const opening = controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    await vi.waitFor(() => expect(snapshot()?.webAddressOpening).toBe(GUIDE_KEY));
    remoteDocuments.release();
    await opening;

    expect(snapshot()?.webAddressOpening).toBeUndefined();
  });

  it('user cancels', async () => {
    const { controller, session, remoteDocuments, snapshot, notice } = await viewerWithClosedWebEntry();
    remoteDocuments.isHeld = true;
    const opening = controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    await vi.waitFor(() => expect(snapshot()?.webAddressOpening).toBe(GUIDE_KEY));

    await controller.execute({ kind: 'cancelWebAddressOpen' });
    await opening;

    expect(snapshot()?.webAddressOpening).toBeUndefined();
    expect(activeKeyOf(session)).not.toBe(GUIDE_KEY);
    expect(notice()).toBeUndefined();
  });

  it('a new web address cancels the one still being fetched', async () => {
    const { controller, session, remoteDocuments, snapshot, notice } = await viewerWithClosedWebEntry();
    remoteDocuments.answers.set(OTHER_KEY, fetchedAnswer(OTHER_KEY, '# Other'));
    remoteDocuments.isHeld = true;
    const firstOpening = controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    await vi.waitFor(() => expect(snapshot()?.webAddressOpening).toBe(GUIDE_KEY));

    const secondOpening = controller.execute({ kind: 'openWebAddress', address: OTHER_KEY });
    await firstOpening;
    expect(snapshot()?.webAddressOpening).toBe(OTHER_KEY);
    await vi.waitFor(() => expect(remoteDocuments.requests).toHaveLength(2));
    remoteDocuments.release();
    await secondOpening;

    const openKeys = session
      .currentState()
      .tabStrip.tabs()
      .map((tab) => tab.location.canonicalKey);
    expect(openKeys).toContain(OTHER_KEY);
    expect(openKeys).not.toContain(GUIDE_KEY);
    expect(snapshot()?.webAddressOpening).toBeUndefined();
    expect(notice()).toBeUndefined();
  });

  it.each([
    ['https://github.com/owner/repo/blob/main/README.md', 'https://github.com/owner/repo/raw/main/README.md'],
    ['https://docs.example.org/<b>notes</b>.md', 'https://docs.example.org/%3Cb%3Enotes%3C/b%3E.md'],
  ])('shows %s as the address being fetched, %s', async (address, fetchedAddress) => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    remoteDocuments.isHeld = true;

    const opening = controller.execute({ kind: 'openWebAddress', address });
    await vi.waitFor(() => expect(snapshot()?.webAddressOpening).toBe(fetchedAddress));
    await controller.execute({ kind: 'cancelWebAddressOpen' });
    await opening;
  });

  it('repository home with a readme: opens the README of a typed repository home', async () => {
    const { controller, session, remoteDocuments, notice } = await viewerWithClosedWebEntry();
    remoteDocuments.answers.set(HOME_README_KEY, fetchedAnswer(HOME_README_KEY, '# Repo'));

    await controller.execute({ kind: 'openWebAddress', address: REPOSITORY_HOME });

    expect(activeKeyOf(session)).toBe(HOME_README_KEY);
    expect(notice()).toBeUndefined();
  });

  it('repository home with a readme: shows the README address being fetched', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    remoteDocuments.isHeld = true;

    const opening = controller.execute({ kind: 'openWebAddress', address: REPOSITORY_HOME });
    await vi.waitFor(() => expect(snapshot()?.webAddressOpening).toBe(HOME_README_KEY));
    await controller.execute({ kind: 'cancelWebAddressOpen' });
    await opening;

    expect(remoteDocuments.requests).toHaveLength(1);
  });

  it('repository without a readme: says so and asks for the markdown file address', async () => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();

    await controller.execute({ kind: 'openWebAddress', address: REPOSITORY_HOME });

    expect(notice()).toBe(
      'No README was found in this repository. Enter the address of the Markdown file to open.',
    );
    expect(remoteDocuments.requests).toHaveLength(2);
  });

  it('refuses a plain http address with its reason and sends no request', async () => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();

    await controller.execute({ kind: 'openWebAddress', address: 'http://docs.example.org/guide.md' });

    expect(notice()).toBe('Only secure (https) addresses can be opened.');
    expect(remoteDocuments.requests).toEqual([]);
  });

  it('copies and reveals no web address as a path', async () => {
    const { controller, desktopShell } = await viewerWithClosedWebEntry();

    await controller.execute({ kind: 'copyPath', path: GUIDE_KEY });
    await controller.execute({ kind: 'revealInFileManager', path: GUIDE_KEY });

    expect(desktopShell.clipboardText).toBe('');
    expect(desktopShell.revealedPaths).toEqual([]);
  });

  it('copies the address of an open web tab', async () => {
    const { controller, desktopShell } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });

    await controller.execute({ kind: 'copyWebAddress', canonicalKey: GUIDE_KEY });

    expect(desktopShell.clipboardText).toBe(GUIDE_KEY);
  });

  it.each([
    ['a byte order mark', '\uFEFF'],
    ['a line separator', '\u2028'],
  ])('copies the address without %s typed in front of it', async (_, prefix) => {
    const { controller, desktopShell } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: `${prefix}${GUIDE_KEY}` });

    await controller.execute({ kind: 'copyWebAddress', canonicalKey: GUIDE_KEY });

    expect(desktopShell.clipboardText).toBe(GUIDE_KEY);
  });

  it('says when the address could not be copied', async () => {
    const { controller, desktopShell, notice } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    desktopShell.isClipboardBlocked = true;

    await controller.execute({ kind: 'copyWebAddress', canonicalKey: GUIDE_KEY });

    expect(notice()).toBe('The address could not be copied to the clipboard.');
  });

  it('marker and source shown: the active web document carries its fetch time', async () => {
    const { controller, snapshot } = await viewerWithClosedWebEntry();

    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });

    await vi.waitFor(() =>
      expect(snapshot()?.activeDocument).toMatchObject({ canonicalKey: GUIDE_KEY, fetchedAtMs: 0 }),
    );
  });

  it('adds the active web tab to favourites', async () => {
    const { controller, session } = await viewerWithClosedWebEntry();
    const recentFile = onlyEntryOf(session.currentState().recentFiles.entries());
    await controller.openRecentFile(recentFile);

    await controller.execute({ kind: 'toggleFavourite' });

    expect(session.currentState().favourites.favourites()).toMatchObject([
      { location: { canonicalKey: GUIDE_KEY }, kind: 'file' },
    ]);
  });

  it.each<[string, RemoteDocumentFailure, string]>([
    ['expired certificate', 'certificateProblem', "The site's certificate could not be trusted"],
    [
      'public name that resolves to a private address',
      'localNetwork',
      "Local network addresses can't be opened",
    ],
    ['too many redirects', 'tooManyRedirects', 'The address redirected too many times'],
    ['redirect to plain http', 'notHttps', 'Only secure (https) addresses can be opened'],
    ['oversized document', 'tooLarge', 'The document is too large'],
    ['slow server', 'timedOut', 'The site took too long to answer'],
    ['web page instead of markdown', 'webPage', 'This address is a web page, not a Markdown file'],
    ['not found', 'notFound', 'The document was not found at that address'],
    ['offline', 'unreachable', 'The site could not be reached'],
    ['offline, when the name lookup fails', 'hostNotFound', 'The site could not be reached'],
    ['domain not allowed', 'notAllowedDomain', 'Your organisation does not allow this site'],
    ['web documents turned off', 'turnedOffByOrganisation', 'turned off by your organisation'],
  ])('%s', async (_scenario, failure, message) => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();
    remoteDocuments.answers.set(GUIDE_KEY, failure);

    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });

    expect(notice()).toContain(message);
  });

  it('loopback address refused', async () => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();

    await controller.execute({ kind: 'openWebAddress', address: 'https://127.0.0.1:8443/notes.md' });

    expect(notice()).toContain('Local network addresses');
    expect(remoteDocuments.requests).toEqual([]);
  });

  it.each(['recent file', 'favourite'])('says why a web %s could not be reopened', async (list) => {
    const { controller, session, remoteDocuments, notice } = await viewerWithClosedWebEntry({
      isFavourite: true,
    });
    remoteDocuments.answers.set(GUIDE_KEY, 'notFound');
    const { recentFiles, favourites } = session.currentState();

    if (list === 'favourite') await controller.openFavourite(onlyEntryOf(favourites.favourites()));
    else await controller.openRecentFile(onlyEntryOf(recentFiles.entries()));

    expect(notice()).toBe('The document was not found at that address.');
  });

  it('shows no raw error text when opening a web document fails unexpectedly', async () => {
    const { controller, session, notice } = await viewerWithClosedWebEntry();
    vi.spyOn(session, 'openWebDocument').mockRejectedValue(new Error('os error 5'));

    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });

    expect(notice()).toBe('The web document could not be opened.');
  });

  it('offline copy missing', async () => {
    const appState = new InMemoryAppState();
    const remoteDocuments = new InMemoryRemoteDocuments();
    remoteDocuments.answers.set(GUIDE_KEY, fetchedAnswer(GUIDE_KEY, '# Guide'));
    const documentFiles = new InMemoryDocumentFiles({});
    const newSession = () => new ViewerSession({ documentFiles, appState, now: () => 0, remoteDocuments });
    const first = newSession();
    await first.openWebDocument(GUIDE_KEY, 'open-guide');
    await first.save();
    remoteDocuments.copies.delete(GUIDE_KEY);
    remoteDocuments.requests.splice(0);
    const controller = new ViewerController({
      session: newSession(),
      requests: new InMemoryDocumentRequests([]),
      renderer: createMarkdownRenderer({ window }),
      translator: createTranslator(),
    });
    let latest: ViewerSnapshot | undefined;
    controller.subscribe((snapshot) => (latest = snapshot));

    await controller.start();

    await vi.waitFor(() => expect(latest?.notice).toBe('This document is not stored on this PC.'));
    expect(remoteDocuments.requests).toEqual([]);
    const fetchAgain = onlyEntryOf(latest?.noticeActions ?? []);
    expect(fetchAgain.label).toBe('Fetch Again');

    await controller.runNoticeAction(fetchAgain);

    expect(remoteDocuments.requests).toMatchObject([{ address: GUIDE_KEY }]);
    await vi.waitFor(() => expect(latest?.activeDocument?.html).toContain('Guide'));
  });

  it('edit attempt', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });

    await controller.execute({ kind: 'toggleEditing' });

    expect(snapshot()?.notice).toBe('Web documents are read-only. Save a copy to edit it.');
    expect(snapshot()?.isActiveDocumentEditing).toBeUndefined();
    await controller.runNoticeAction(onlyEntryOf(snapshot()?.noticeActions ?? []));
    expect(remoteDocuments.savedCopies).toMatchObject([{ documentKey: GUIDE_KEY, text: '# Guide' }]);
  });

  it('saves a copy where the user chose and offers to open it', async () => {
    const { controller, session, documentFiles, snapshot } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    const copyPath = String.raw`C:\Copies\document.md`;
    documentFiles.write(copyPath, '# Guide');

    await controller.execute({ kind: 'saveWebDocumentCopy', canonicalKey: GUIDE_KEY });

    expect(snapshot()?.notice).toBe(`Saved a copy to ${copyPath}.`);
    const openCopy = onlyEntryOf(snapshot()?.noticeActions ?? []);
    expect(openCopy.label).toBe('Open Copy');
    await controller.runNoticeAction(openCopy);
    expect(session.currentState().tabStrip.activeTab()?.location.displayPath).toBe(copyPath);
  });

  it('says nothing when saving a copy is cancelled', async () => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    remoteDocuments.copyDestination = undefined;

    await controller.execute({ kind: 'saveWebDocumentCopy', canonicalKey: GUIDE_KEY });

    expect(notice()).toBeUndefined();
    expect(remoteDocuments.savedCopies).toEqual([]);
  });

  it.each([
    {
      reason: 'another window stored a newer version',
      notice: 'The copy on this PC is not the version shown. Fetch the document again, then save a copy.',
      leaveCopy: (remoteDocuments: InMemoryRemoteDocuments) =>
        remoteDocuments.fetch({ requestId: 'other-window', address: GUIDE_KEY, openTabKeys: [] }),
    },
    {
      reason: 'the offline copy is gone',
      notice: 'This document is not stored on this PC.',
      leaveCopy: (remoteDocuments: InMemoryRemoteDocuments) => remoteDocuments.copies.delete(GUIDE_KEY),
    },
  ])('offers fetch again without validators when $reason before a copy is saved', async (setup) => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    remoteDocuments.answers.set(GUIDE_KEY, { ...fetchedAnswer(GUIDE_KEY, '# Guide'), etag: '"v1"' });
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    remoteDocuments.answers.set(GUIDE_KEY, { ...fetchedAnswer(GUIDE_KEY, '# Guide v2'), fetchedAtMs: 9_000 });
    await setup.leaveCopy(remoteDocuments);

    await controller.execute({ kind: 'saveWebDocumentCopy', canonicalKey: GUIDE_KEY });

    expect(snapshot()?.notice).toBe(setup.notice);
    expect(remoteDocuments.savedCopies).toEqual([]);
    const fetchAgain = onlyEntryOf(snapshot()?.noticeActions ?? []);
    expect(fetchAgain.label).toBe('Fetch Again');
    await controller.runNoticeAction(fetchAgain);
    expect(remoteDocuments.requests.at(-1)).not.toHaveProperty('etag');
    await controller.execute({ kind: 'saveWebDocumentCopy', canonicalKey: GUIDE_KEY });
    expect(remoteDocuments.savedCopies).toMatchObject([{ text: '# Guide v2' }]);
  });

  it('a failed fetch again still offers fetch again', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    remoteDocuments.answers.set(GUIDE_KEY, 'unreachable');

    await controller.execute({ kind: 'fetchWebDocumentAgain', canonicalKey: GUIDE_KEY });

    expect(snapshot()?.notice).toContain('The site could not be reached');
    const fetchAgain = onlyEntryOf(snapshot()?.noticeActions ?? []);
    expect(fetchAgain.label).toBe('Fetch Again');
    remoteDocuments.answers.set(GUIDE_KEY, fetchedAnswer(GUIDE_KEY, '# Guide, reached'));
    await controller.runNoticeAction(fetchAgain);
    await vi.waitFor(() => expect(snapshot()?.activeDocument?.html).toContain('reached'));
  });

  it('says why a copy could not be saved', async () => {
    const { controller, remoteDocuments, snapshot } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    vi.spyOn(remoteDocuments, 'saveCopy').mockRejectedValue(new RemoteCacheError('notSaved'));

    await controller.execute({ kind: 'saveWebDocumentCopy', canonicalKey: GUIDE_KEY });

    expect(snapshot()?.notice).toBe('The copy could not be saved there. Choose another folder.');
    expect(snapshot()?.noticeActions ?? []).toEqual([]);
  });

  it('no changes', async () => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();
    const fetchedAtMs = Date.UTC(2026, 5, 15, 12);
    remoteDocuments.answers.set(GUIDE_KEY, {
      ...fetchedAnswer(GUIDE_KEY, '# Guide'),
      etag: '"v1"',
      fetchedAtMs,
    });
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    remoteDocuments.answers.set(GUIDE_KEY, { outcome: 'notModified' });

    await controller.execute({ kind: 'reloadActiveDocument' });

    expect(remoteDocuments.requests.at(-1)).toMatchObject({ address: GUIDE_KEY, etag: '"v1"' });
    expect(notice()).toMatch(/^No changes since Jun 15, 2026 at .+\.$/);
  });

  it('changed document', async () => {
    const { controller, remoteDocuments, notice, snapshot } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    await vi.waitFor(() => expect(snapshot()?.activeDocument?.html).toContain('Guide'));
    remoteDocuments.answers.set(GUIDE_KEY, fetchedAnswer(GUIDE_KEY, '# Guide, second edition'));

    await controller.execute({ kind: 'reloadActiveDocument' });

    await vi.waitFor(() => expect(snapshot()?.activeDocument?.html).toContain('second edition'));
    expect(notice()).toBeUndefined();
  });

  it('says why a web document could not be refreshed', async () => {
    const { controller, remoteDocuments, notice } = await viewerWithClosedWebEntry();
    await controller.execute({ kind: 'openWebAddress', address: GUIDE_KEY });
    remoteDocuments.answers.set(GUIDE_KEY, 'unreachable');

    await controller.execute({ kind: 'reloadActiveDocument' });

    expect(notice()).toContain('The site could not be reached');
  });
});
