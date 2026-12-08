**backend**: how the add-on reaches Claude. `auto` (default) uses Claude Code if it is installed, otherwise the API. `claude_code` uses only Claude Code: turns run through the `claude` command and count against your Claude subscription's usage limits, with no API billing. `api` uses only the paid API with `api_key`.

**claude_path**: full path to the `claude` command, if the add-on can't find it (it looks on PATH, then `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin` and `/usr/local/bin`).

**api_key**: only for the API backend: your Claude API key from console.anthropic.com. Stored in plain text in this add-on's folder on this computer. If empty, the `ANTHROPIC_API_KEY` environment variable is used, or you are asked on first use.

**model**: the Claude model that tutors you. `claude-opus-5-5` (default) is the strongest; `claude-sonnet-5-5` is faster and cheaper; `claude-haiku-5-5` is cheapest.

**effort**: how hard the model thinks before each reply: `low`, `medium` (default), `high`. Lower is faster; higher grades more carefully.

**replace_deck_click**: when true, clicking a deck in the deck list starts Socratic review instead of the flashcard screen. Hold Shift while clicking to get flashcards. Also toggled from Tools > Socratic Review.

**working_set_size**: how many cards the tutor has in play at once (it can link related cards into one question). New cards are pulled from Anki's own queue as cards are graded.

**send_images**: send card diagrams to the tutor so it can see them and show them to you (default true). Images use more of your plan's usage or API tokens than text.

**skill_path**: optional path to a different SKILL.md to use as the tutoring method.

**outside_sources**: let the tutor go beyond your cards when it helps: its own knowledge, web searches and web pages (default true). Also switched from the session's sidebar. Off: the tutor uses only your cards' content. With the API backend, web searches are billed per search.

**phone_access**: run the small web server that lets you use Socratic Review from your phone (default true). See Tools > Socratic Review > Use on your phone.

**phone_port**: the port the phone server listens on (default 27701).

**phone_token**: the secret in the phone link. Made automatically; "New link" in the phone dialog replaces it.

**sync_after_phone_session**: sync with AnkiWeb when you end a session on the phone, so the grades reach your other devices (default true). Needs Anki on the Mac to be logged in to AnkiWeb.
