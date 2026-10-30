# Password review and reconciliation

## Scope

Password Review is a user-started, local workflow for comparing password exports from Apple Passwords and Chrome. It helps the person choose one authoritative manager and prepare a reviewed export for manual import into that manager.

This milestone does not read either manager's live vault, provide continuous two-way sync, check breach databases, transfer credentials through Credential Exchange, sign in to websites, or change website passwords. It does not claim a credential has been verified with its website.

## Import and lifetime

The person chooses an Apple or Chrome CSV through a native file picker. The parser accepts bounded files with URL, username and password columns. It rejects malformed input as a whole. It counts skipped rows and reports incomplete imports. Imports are session-only. Importing a source again replaces that source only after the new file parses successfully.

Password values remain in Rust-owned buffers wrapped for zeroization. Clear, a successful source replacement, or quitting Talos drops these buffers. This is best effort cleanup of Talos-owned memory. The operating system, runtime and hardware can make copies Talos cannot find or erase. Passwords do not enter the webview, app settings, activity journal, report history, diagnostics, model context or network calls. The webview receives opaque ids and only the account metadata needed for review. The native layer resolves ids for selections and exports.

## Matching and findings

Talos groups records only when their conservatively normalized website URL and exact username match. URL paths and query parameters are retained for matching and export. URL fragments are removed. The review shows only the site's origin. It does not merge subdomains or distinct paths. Records with equal passwords are one variant associated with each source. Different password variants are a conflict. A conflict has no default selection.

Reuse is detected by comparing values in native memory across distinct account groups. The report shows counts and opaque variant ids, never passwords or password hashes. Weakness uses a small, local, authored heuristic. It is guidance, not an assurance that an unflagged password is strong. Exposure status is always **not checked** in this milestone.

The queue prioritizes unresolved conflicts and local weak or reused findings. It can open the account's HTTPS website from its imported record through a native, id-bound action. Opening a site does not establish the authenticity of a page or confirm a password change. The person must inspect the domain and complete sign-in, MFA, recovery and change steps with the website.

## Choosing and exporting a source

The person chooses Apple Passwords or Chrome as the target for a merged export. Talos does not update either vault in place. Export stays blocked while any conflict is unresolved. The person resolves a conflict by selecting a source variant for that account. This means "use this value for the prepared export". It does not mean the website accepted it or that it is current.

Export writes a plaintext CSV after a separate disclosure and affirmative choice. This is the intentional disk-storage exception. The interface must explain that the person needs to import the file into the selected manager, confirm the import there, and delete the file immediately afterwards. A successful file save means only that Talos wrote the reviewed export. It does not mean either password manager imported it. Talos retains no export copy after the operation.

The first milestone supports the documented CSV import and export paths. Apple also exposes a system-mediated credential exchange API to compatible apps on macOS 26 and later. That API is a future native adapter, not a live vault interface. The target system version and participating app must be checked before making a product claim about direct exchange.

## Future website remediation

Website password changes have no universal flow. A later milestone may add tested website-specific steps and a resumable queue. A website action must record its states separately: ready, user action required, submitted, verified by site response, and saved to the chosen manager. Launching a URL or filling a form is not proof of a completed password change. The person handles MFA, CAPTCHA, account recovery and any site-specific confirmation.

Automated password generation may create a unique replacement for a site that accepts it. Talos must not place that value in a general report, activity record, URL, log, or model request. It must be saved into the selected manager through an approved, tested flow before the task can be marked complete. If the site or save flow is uncertain, pause and ask the person to finish it.
