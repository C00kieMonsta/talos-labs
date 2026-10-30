# Talos Password Companion

This local Chrome extension fills the account that you approve in Talos. It needs access to the active tab and the local Talos bridge. It has no background access to websites or Chrome's password vault. It never sends passwords to an AI provider. Filling does not submit. A separate checkbox and button can approve one clearly labelled password-change submission.

1. In Chrome, open `chrome://extensions`, turn on Developer mode and choose Load unpacked.
2. Select this folder. In the bundled Mac app, Passwords has an Open companion folder button.
3. In Talos, choose Copy pairing code. Open the extension and paste that code within 30 seconds.
4. Choose Start assisted change on an account in Talos. It prepares the replacement, approves filling and opens the password-change page.
5. In the extension, choose Fill login or Fill password change. Complete MFA yourself. Submit the form yourself, or use the separate approval checkbox and Fill and submit password change for a supported form.
6. Save the new credential in your manager. Confirm the result in Talos only after the website accepts it.

An approval lasts five minutes, permits three fill deliveries, and is restricted to the exact HTTPS origins shown in Talos. Google, Apple and Microsoft consumer accounts can have reviewed related account origins. An approved submit consumes the grant and cannot retry blindly. Pairing expires after thirty minutes or when the review is cleared. A redirect to another origin needs a matching saved account approval. Ambiguous forms, verification challenges and cross-origin submissions stay manual. Clipboard entries written by Talos clear after thirty seconds if the clipboard is unchanged.

This extension is a local development build. It is not published to the Chrome Web Store. No existing account is changed by loading it.
