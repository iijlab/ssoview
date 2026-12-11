# SSOView

SSOView is a browser extension that visualizes the Single Sign-On process.

## ⚠️ Not Ready for Use

This project is in early development.
Installation and usage are not yet straightforward, and no documentation is available at this time.
We will improve these in the future.

## Known issues

### Conflicts with other extensions

Some extensions, such as 1Password, add their own content to web pages, for example a prompt to save a password.
While a page shows this content, you may not be able to start or stop recording.
If this content appears while you are recording, recording may stop unexpectedly.

To avoid these problems, use SSOView in an Incognito window.
In Incognito, other extensions are off unless you turn them on.
To use SSOView in Incognito, go to `chrome://extensions`, click "Details" for SSOView, and turn on "Allow in Incognito".
