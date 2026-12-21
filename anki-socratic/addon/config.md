**backend**: how the add-on reaches Claude. `auto` (default) uses Claude Code if it is installed, otherwise the API. `claude_code` uses only Claude Code: turns run through the `claude` command and count against your Claude subscription's usage limits, with no API billing. `api` uses only the paid API with `api_key`.

**claude_path**: full path to the `claude` command, if the add-on can't find it (it looks on PATH, then `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin` and `/usr/local/bin`).

**api_key**: only for the API backend: your Claude API key from console.anthropic.com. Stored in plain text in this add-on's folder on this computer. If empty, the `ANTHROPIC_API_KEY` environment variable is used, or you are asked on first use.

**model**: the Claude model that tutors you. `claude-opus-5-5` (default) is the strongest; `claude-sonnet-5-5` is faster and cheaper; `claude-haiku-5-5` is cheapest.

**effort**: how hard the model thinks before each reply: `low`, `medium` (default), `high`. Lower is faster; higher grades more carefully.

**replace_deck_click**: when true, clicking a deck in the deck list starts Socratic review instead of the flashcard screen. Hold Shift while clicking to get flashcards. Also toggled from Tools > Socratic Review.

**working_set_size**: how many cards the tutor has in play at once (it can link related cards into one question). New cards are pulled from Anki's own queue as cards are graded.

**send_images**: send card diagrams to the tutor so it can see them and show them to you (default true). Images use more of your plan's usage or API tokens than text.

**skill_path**: optional path to a different SKILL.md to use as the tutoring method.

**answer_mode**: what the tutor may use besides the flashcard, which is always the anchor and the answer key. `card`: only the flashcard. `sources`: the flashcard plus the sources and data you've added to the deck (Make flashcards › Your sources). `web` (default): the flashcard, your sources, the tutor's own knowledge, and web searches and pages. Also switched in the session's sidebar. With the API backend, web searches are billed per search.

**learner_level**: `NOVICE`, `INTERMEDIATE` (default) or `ADVANCED`. The tutoring method scaffolds beginners more gently and lets intermediate and advanced students predict before it explains new material.

**tutor_style**: `SOCRATIC_BALANCED` (default), `RIGOROUS_EXAM`, `FAST_REVIEW` or `DEEP_CONCEPTUAL`.

**probe_frequency**: how often the tutor checks understanding after a correct answer: `ADAPTIVE` (default: conceptual and weak cards, not easy mature facts), `ALWAYS` or `MINIMAL`.

**ask_confidence**: ask you to add low / med / high confidence to your first answer, to calibrate your self-judgement (default false).

**suggest_deck_changes**: let the tutor suggest changes to your deck after a card (a clearer rewrite, splitting an overloaded card, a card on a misconception you showed, a contrast card, adding your own example). Nothing changes unless you tap Apply (default true).

**phone_access**: run the small web server that lets you use Socratic Review from your phone (default true). See Tools > Socratic Review > Use on your phone.

**phone_lan**: let phones on your network reach the phone server (default false: it only answers this computer). The phone dialog's "Let phones connect" button sets it.

**phone_port**: the port the phone server listens on (default 27701).

**phone_token**: the secret in the phone link. Made automatically; "New link" in the phone dialog replaces it.

**sync_after_phone_session**: sync with AnkiWeb when you end a session on the phone, so the grades reach your other devices (default true). Needs Anki on the computer to be logged in to AnkiWeb.

**whisper_model**: Where whisper.cpp does the transcribing (Windows, Macs before macOS 26, Linux). The speech recognition model used to transcribe spoken answers and recordings, downloaded the first time it's needed and checked against its SHA-256: `base.en` (default, about 150 MB, quick) or `small.en` (about 490 MB, more accurate, slower). On macOS 26 or later, the speech recognition built into macOS is used instead.

**transcribe_language**: The language you speak: `en` (default), another code such as `es`, `fr`, `de` or `pt-BR`, or `auto` to detect it. Any language other than English uses the multilingual version of the whisper model (same size). On macOS 26 it picks the language of Apple's recogniser.
