# SSOView

SSOView is a Chrome extension for inspecting single sign-on (SSO) flows.
It detects SSO flows and shows the messages exchanged.

Currently, only SAML is supported.

## Known issues

### Conflicts with other extensions

Some extensions, such as 1Password, add their own content to web pages, for example a prompt to save a password.
While a page shows this content, you may not be able to start or stop recording.
If this content appears while you are recording, recording may stop unexpectedly.

To avoid these problems, use SSOView in an Incognito window.
In Incognito, other extensions are off unless you turn them on.
To use SSOView in Incognito, go to `chrome://extensions`, click "Details" for SSOView, and turn on "Allow in Incognito".
