# Neurogenesis

Flashcards with a Socratic tutor. It schedules cards with FSRS, works offline,
syncs with Anki, and can question you on a card instead of just flipping it.
The tutor asks, presses on anything vague, then grades the card from what you
actually said.

## Get it

Every [release](https://github.com/ej-romanus/anki-ai-tutor/releases/latest)
has one build for every device. The files keep the app's old name, Socrates.

| Device | File | First step |
|---|---|---|
| Any browser | `Socratic-Review.html` | Open the file. Nothing to install. |
| Mac (macOS 13 or later) | `Socrates-Mac.zip` | Unzip, move to Applications, open. It updates itself. |
| Windows | `Socrates-Windows.zip` | Unzip it all and run `Socrates.exe`. Settings says when a newer version is out. |
| iPad, iPhone | `Socrates.ipa` | Re-sign it first: see [ios-app/README.md](ios-app/README.md). |
| Your own server | `Socratic-Bridge.zip` | Run `deploy-to-cloud-vm.sh`: see [RELEASING.md](RELEASING.md). |

The apps aren't signed with a paid developer certificate, so your computer warns
you the first time:

- **Mac:** open the app once and let macOS block it. Then go to **System Settings >
  Privacy & Security**, scroll down and choose **Open Anyway**
  ([Apple's steps](https://support.apple.com/102445)).
- **Windows:** if a blue "Windows protected your PC" box appears, choose **More info**,
  then **Run anyway**.

Then:

1. The app opens on a small starter collection, so you can try it at once.
2. Bring in your cards from **Import**: `.apkg`, `.colpkg` or CSV. Or connect
   AnkiWeb under **Sync**.
3. Press **T** on any card for the tutor. Connect an AI provider when asked, or
   choose **Start without AI**: that tutor checks your answer against the
   card's key terms on your device.

| AI account | Mac and Windows | iPad and iPhone |
|---|---|---|
| ChatGPT | Any plan: press ChatGPT and sign in | Plus or Pro: **Continue with ChatGPT**. Otherwise a shortcut or an API key |
| Claude | A paid plan: press Claude and sign in | A shortcut or an API key |
| Gemini | Press Gemini and sign in | A shortcut, copy and paste, or an API key |

On a Mac or PC the first sign-in installs that company's own free helper.

Your cards stay in the app on your device, with a copy made each day under
**Settings > Data & Backup**.

## The Anki add-on

`anki-socratic/addon/` is an add-on that puts the same tutor inside Anki
itself. Install steps and settings are in its
[README](anki-socratic/README.md).

## What's here

| Path | What it is |
|---|---|
| `anki-socratic/claude-app/` | The app: one page used on every device |
| `anki-socratic/companion/` | The build, the sync and AI bridge |
| `mac-app/`, `ios-app/`, `win-app/` | The native apps around the page |
| `anki-socratic/tests/` | Tests, including checks against the real Anki |
| `anki-socratic/addon/` | The Anki add-on |
| `socratic-tutor/` | The tutoring skill it builds on, from Jane Street's [agent_skills](https://github.com/janestreet/agent_skills) |

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to work on it and
[RELEASING.md](RELEASING.md) how a build reaches each device.

## Licence

MIT. See [LICENSE](LICENSE). The `socratic-tutor` skill and the repository
files it came with are Jane Street's, also MIT: see [LICENSE.md](LICENSE.md).
