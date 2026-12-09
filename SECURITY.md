# Security policy

## Supported versions

Only the latest release gets security fixes. Please update before reporting.

## Reporting a vulnerability

**Please don't open a public issue.** Report privately through GitHub: go to the repository's **Security** tab, then **Report a vulnerability**. That opens a private advisory only the maintainer can see.

Please include:

- the MDX version and Windows version
- what an attacker can do, and steps or a sample file that shows it
- whether you've shared the issue with anyone else

## What to expect

This is a personal open-source project maintained on a best-effort basis:

- acknowledgement within 7 days
- for confirmed issues, a fix target of 7 days for Critical and 30 days for High severity
- credit in the advisory and release notes, unless you prefer to stay anonymous

Please give us a reasonable chance to release a fix before disclosing publicly. We won't take legal action against good-faith research that respects users' privacy and doesn't degrade the service for others.

## Scope

In scope:

- the MDX desktop application and its installer
- the Markdown rendering pipeline (for example script execution or HTML injection through a crafted document)
- file access outside what the user opened
- opening web documents (for example a request MDX should have refused, data sent that the user didn't ask for, or a web document reaching local files)

Out of scope:

- vulnerabilities in Windows, WebView2 or other third-party software that MDX doesn't control (report those upstream; tell us if MDX should mitigate)
- issues that require an attacker who already controls the user's account or machine

## How releases are protected

- Releases are code-signed and published with `SHA256SUMS.txt`, a software bill of materials (CycloneDX) and build provenance attestations.
- Every pull request runs dependency audits, static analysis (CodeQL) and the test suite, including a corpus of malicious Markdown documents.
- MDX collects no data. It connects to the internet only when the user opens a web address, follows a link to another web document, opens a web document from recent files or favourites, or refreshes or fetches one again. Those requests come from one module in the app's Rust core, never from the window that shows documents. They use HTTPS only, go to public addresses only (local-network addresses need an organisation policy; through a proxy, the proxy looks up the host name itself, so only the rules that need no lookup apply), check every redirect again, stop at a size and time limit, and send no cookies, credentials, referrer or language. A refresh sends back the version tag or date (`If-None-Match`, `If-Modified-Since`) the site gave for the stored copy, and only to that site. To check a site's certificate, Windows may download the issuer certificates and revocation data that the certificate names, and requests go through the system proxy when one is set.
- Copies of opened web documents are kept in `%LOCALAPPDATA%\getaxtools\MDX\Cache\remote`. Once they pass 100 MB the least recently used are removed, but copies for open tabs are always kept. Clear All Data removes them all.
