**api_key**: your Claude API key from console.anthropic.com. Stored in plain text in this add-on's folder on this computer. If empty, the `ANTHROPIC_API_KEY` environment variable is used, or you are asked on first use.

**model**: the Claude model that tutors you. `claude-opus-5-5` (default) is the strongest; `claude-sonnet-5-5` is faster and cheaper; `claude-haiku-5-5` is cheapest.

**effort**: how hard the model thinks before each reply: `low`, `medium` (default), `high`. Lower is faster; higher grades more carefully.

**replace_deck_click**: when true, clicking a deck in the deck list starts Socratic review instead of the flashcard screen. Hold Shift while clicking to get flashcards. Also toggled from Tools > Socratic Review.

**working_set_size**: how many cards the tutor has in play at once (it can link related cards into one question). New cards are pulled from Anki's own queue as cards are graded.

**send_images**: send card images (diagrams) to the tutor.

**skill_path**: optional path to a different SKILL.md to use as the tutoring method.
