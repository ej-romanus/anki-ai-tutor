/* Onigiri 1:1 Settings Schema for Socrates HTML App
   Declarative specification of every Onigiri settings page (Things/Kome only;
   Desktop-Qt/OS-only tweaks excluded) plus Socrates-native sections styled in `.osw-*`. */
(function (G) {
  "use strict";

  // Seven sections, in this order (blueprint 3B). SECTION_PAGES puts every page
  // in one of them; a page missing from it lands in Optional extras.
  var GROUPS = [
    { id: "sec_general", label: "General & profile" },
    { id: "sec_appearance", label: "Appearance & themes" },
    { id: "sec_study", label: "Studying & FSRS" },
    { id: "sec_tutor", label: "AI tutor & voice" },
    { id: "sec_sync", label: "Sync & backup" },
    { id: "sec_focus", label: "Focus & reminders" },
    { id: "sec_extras", label: "Optional extras" }
  ];
  var SECTION_PAGES = {
    sec_general: ["profile", "languages", "main_menu", "sidebar"],
    sec_appearance: ["themes", "appearance", "gallery", "modes"],
    sec_study: ["studying_fsrs", "reviewer", "overviewer", "hashi_notes"],
    sec_tutor: ["ai_tutor"],
    sec_sync: ["sync", "data_backup", "app_updates"],
    sec_focus: ["pomodoro", "focus_dango", "mochi_messages"],
    sec_extras: ["gamification", "nook_level", "onigimon", "hexagon_land", "bento_games", "addons"]
  };

  var LANGUAGES = [
    { id: "English (Default)", flag: "🇬🇧", greeting: "Welcome back!", nativeName: "English (Default)", sub: "ENGLISH", code: "en",
      pairs: [["Study Now", "Study Now"], ["Decks", "Decks"], ["Congratulations!", "Congratulations!"]] },
    { id: "Português", flag: "🇧🇷", greeting: "Olá! Pronto para estudar?", nativeName: "Português (Brasil)", sub: "PORTUGUESE", code: "pt_BR",
      pairs: [["Study Now", "Estudar agora"], ["Decks", "Baralhos"], ["Congratulations!", "Parabéns!"]] },
    { id: "Español", flag: "🇪🇸", greeting: "¡Hola! ¿Listo para repasar?", nativeName: "Español", sub: "SPANISH", code: "es",
      pairs: [["Study Now", "Estudiar ahora"], ["Decks", "Mazos"], ["Congratulations!", "¡Felicidades!"]] },
    { id: "Français", flag: "🇫🇷", greeting: "Bonjour ! Prêt à réviser ?", nativeName: "Français", sub: "FRENCH", code: "fr",
      pairs: [["Study Now", "Étudier"], ["Decks", "Paquets"], ["Congratulations!", "Félicitations !"]] },
    { id: "Deutsch", flag: "🇩🇪", greeting: "Hallo! Bereit zum Lernen?", nativeName: "Deutsch", sub: "GERMAN", code: "de",
      pairs: [["Study Now", "Jetzt lernen"], ["Decks", "Stapel"], ["Congratulations!", "Glückwunsch!"]] },
    { id: "日本語", flag: "🇯🇵", greeting: "おかえりなさい！", nativeName: "日本語", sub: "JAPANESE", code: "ja",
      pairs: [["Study Now", "今すぐ学習"], ["Decks", "デッキ"], ["Congratulations!", "おめでとうございます！"]] },
    { id: "简体中文", flag: "🇨🇳", greeting: "欢迎回来！准备好了吗？", nativeName: "简体中文", sub: "SIMPLIFIED CHINESE", code: "zh_CN",
      pairs: [["Study Now", "开始学习"], ["Decks", "牌组"], ["Congratulations!", "恭喜你！"]] },
    { id: "한국어", flag: "🇰🇷", greeting: "다시 오신 것을 환영해요!", nativeName: "한국어", sub: "KOREAN", code: "ko",
      pairs: [["Study Now", "지금 학습"], ["Decks", "덱"], ["Congratulations!", "축하합니다!"]] }
  ];

  // Study focus levels (Settings > Modes). What each one does is in
  // oni/reviewer_extras.css (data-oni-mode). "focus" is the everyday default;
  // the old "off" level looked the same, so it shows as Standard too.
  var IMMERSION_STEPS = [
    { id: "focus", label: "Standard", desc: "Everything on the review screen stays in view." },
    { id: "flow", label: "Calm", desc: "Counts and the progress bar fade back so the card stands out." },
    { id: "zen", label: "Zen", desc: "Only the card and your answer. The top bar returns when you point at it." }
  ];

  var SCENARIOS = [
    { label: "Meadow default", path: "oni/assets/games/onigimon/scenarios/nature/default.jpg" },
    { label: "Forest glade", path: "oni/assets/games/onigimon/scenarios/nature/nature 1.jpg" },
    { label: "Sunbeam woods", path: "oni/assets/games/onigimon/scenarios/nature/nature 2.jpg" },
    { label: "Emerald meadow", path: "oni/assets/games/onigimon/scenarios/nature/nature 3.jpg" },
    { label: "Sakura horizon", path: "oni/assets/games/onigimon/scenarios/nature/nature 4.jpg" },
    { label: "Cloud drift", path: "oni/assets/games/onigimon/scenarios/clouds/Clouds 1.jpg" },
    { label: "Golden sky", path: "oni/assets/games/onigimon/scenarios/clouds/Clouds 2.jpg" },
    { label: "Evening city", path: "oni/assets/games/onigimon/scenarios/cities/8.jpg" },
    { label: "Starlit skyline", path: "oni/assets/games/onigimon/scenarios/cities/10.jpg" }
  ];

  function toneOptions(which) {
    var O = G.OSROnigiri;
    var pairs = (O && O.pomodoro && O.pomodoro.TONE_PAIRS) || [
      ["soft_bell", "Soft Bell", "soft_start", "soft_bell"],
      ["classic_chime", "Classic Chime", "classic_chime_start", "classic_chime"],
      ["bamboo", "Bamboo", "bamboo_start", "bamboo_end"],
      ["glass", "Glass", "glass_start", "glass_end"],
      ["digital", "Digital", "digital_start", "digital_end"],
      ["warm_keys", "Warm Keys", "warm_keys_start", "warm_keys_end"],
      ["singing_bowl", "Singing Bowl", "singing_bowl_start", "singing_bowl_end"]
    ];
    return pairs.map(function (t) {
      if (Array.isArray(t)) return [which === "start" ? t[2] : t[3], t[1]];
      return [t.id, t.label];
    });
  }

  function buildPages() {
    var O = G.OSROnigiri;
    var cfg = O ? O.getConfig() : {};
    var lang = cfg.language || "English (Default)";
    var tMode = (O && O.tr) ? function (k, d) { return O.tr(k, d); } : function (k, d) { return d; };

    var list = [
      // ── GENERAL ───────────────────────────────────────────────────────
      {
        id: "profile", group: "general", navGroup: "General", title: tMode("nav.profile", "Profile"), icon: "user",
        desc: "Your name, picture and level, and how they show in the sidebar.",
        subtabs: [
          { id: "picture", label: "Profile picture" },
          { id: "sidebar", label: "Profile sidebar" },
          { id: "level", label: "Profile level" }
        ],
        sections: [
          {
            id: "profile_preview_sec", subtab: "picture", title: "",
            fields: [
              { id: "profile_preview_card", type: "profile_preview" }
            ]
          },
          {
            id: "profile_preview_sec_sb", subtab: "sidebar", title: "",
            fields: [
              { id: "profile_preview_card_sb", type: "profile_preview" }
            ]
          },
          {
            id: "profile_preview_sec_lv", subtab: "level", title: "",
            fields: [
              { id: "profile_preview_card_lv", type: "profile_preview" }
            ]
          },
          {
            id: "profile_picture_cfg", subtab: "picture", title: "Profile picture",
            fields: [
              { id: "profilePictureMode", type: "segmented", label: "Picture mode", path: "profilePictureMode", options: [["image", "Image"], ["color", "Color only"], ["accent", "Accent Color"]] },
              { id: "profile_pic_picker", type: "profile_pic_picker", label: "Profile picture" },
              { id: "profilePictureContentType", type: "segmented", label: "Content type", path: "profilePictureContentType", options: [["image", "Image"], ["letter", "Letter"], ["icon", "Icon"]] },
              { id: "profilePictureLetter", type: "text", label: "Custom avatar letter", path: "profilePictureLetter", placeholder: "U" },
              { id: "profilePictureColorLight", type: "color", label: "Background color (light)", path: "profilePictureColorLight" },
              { id: "profilePictureColorDark", type: "color", label: "Background color (dark)", path: "profilePictureColorDark", advanced: true }
            ]
          },
          {
            id: "profile_identity", subtab: "picture", title: "Profile information & ring",
            fields: [
              { id: "userName", type: "text", label: "Display name", path: "userName", placeholder: "Your name" },
              { id: "profile_bio", type: "text", label: "Study motto / bio", path: "profile_bio", placeholder: "e.g. OCR Biology A-Level" },
              { id: "userBirthday", type: "text", label: "Birthday (MM-DD)", path: "userBirthday", placeholder: "MM-DD, e.g. 04-21", advanced: true },
              { id: "studyMusicUrl", type: "text", label: "Music link", path: "studyMusicUrl", placeholder: "https://open.spotify.com/... | https://music.apple.com/...", advanced: true },
              { id: "profileRingColorLight", type: "color", label: "Ring / accent color (light)", path: "profileRingColorLight" },
              { id: "profileRingColorDark", type: "color", label: "Ring / accent color (dark)", path: "profileRingColorDark", advanced: true },
              { id: "profileNameFont", type: "select", label: "Name font", path: "profileNameFont", advanced: true, options: [["sync", "Sync with theme"], ["poppins", "Poppins"], ["rounded", "SF Rounded"], ["serif", "Editorial Serif"], ["mono", "Monospace"]] },
              { id: "profileNameSize", type: "number", label: "Name font size (px)", path: "profileNameSize", min: 10, max: 32, advanced: true }
            ]
          },
          { id: "profile_socrates", subtab: "picture", title: "Avatar & milestones", type: "socrates_slot", bundle: "profile" },

          {
            id: "profile_panel_toggles", subtab: "sidebar", title: "Show in profile sidebar",
            fields: [
              { id: "pp_active", type: "toggle", label: "Active cards", path: "onigiriProfilePanel.show_active_cards" },
              { id: "pp_today", type: "toggle", label: "Today's study stats", path: "onigiriProfilePanel.show_today_stats" },
              { id: "pp_weekly", type: "toggle", label: "Weekly study chart", path: "onigiriProfilePanel.show_weekly_chart" },
              { id: "pp_nook", type: "toggle", label: "Nook Level progress", path: "onigiriProfilePanel.show_nook_level" },
              { id: "pp_hex", type: "toggle", label: "Hexagon Land count", path: "onigiriProfilePanel.show_hexagon_land" },
              { id: "pp_mon", type: "toggle", label: "Onigimon HP", path: "onigiriProfilePanel.show_onigimon_hp" }
            ]
          },
          {
            id: "profile_page_bg", subtab: "sidebar", title: "Profile page & bar background",
            fields: [
              { id: "profilePageBgMode", type: "segmented", label: "Page background mode", path: "profilePageBgMode", options: [["color", "Color only"], ["gradient", "Gradient"]] },
              { id: "profileBgMode", type: "segmented", label: "Bar background mode", path: "profileBgMode", options: [["color", "Color"], ["image", "Image"]] },
              { id: "profileBgColorLight", type: "color", label: "Profile surface (light)", path: "profileBgColorLight" },
              { id: "profileBgColorDark", type: "color", label: "Profile surface (dark)", path: "profileBgColorDark" },
              { id: "profileBgOpacity", type: "slider", label: "Profile bar opacity", path: "profileBgOpacity", min: 20, max: 100, step: 5, unit: "%" },
              { id: "profileBgBlur", type: "slider", label: "Profile bar blur", path: "profileBgBlur", min: 0, max: 30, step: 1, unit: " px", advanced: true }
            ]
          },

          {
            id: "profile_level_cfg", subtab: "level", title: "Profile level bar & actions",
            fields: [
              { id: "profileLevelBarMode", type: "segmented", label: "Level bar style", path: "profileLevelBarMode", options: [["accent", "Theme Accent"], ["custom", "Custom Color"], ["nook", "Nook Style"]] },
              { id: "profileLevelBarCustomColor", type: "color", label: "Custom level bar color", path: "profileLevelBarCustomColor" },
              { id: "profileLevelSize", type: "number", label: "Level font size (px)", path: "profileLevelSize", min: 9, max: 20, advanced: true },
              { id: "g_nook_profile_bar", type: "toggle", label: "Show profile bar on decks & study screens", path: "g_nook_profile_bar" },
              { id: "g_nook_profile_page", type: "toggle", label: "Show sidebar profile level widget", path: "g_nook_profile_page" },
              { id: "open_bday_preview", needsPack: true, type: "action", label: "Birthday celebration preview", desc: "Preview the interactive birthday celebration confetti card.", buttonText: "Preview Birthday", action: "open:birthday" },
              { id: "open_tour_btn", type: "action", label: "Quick tour", desc: "A one-minute walk through studying, the tutor and sync.", buttonText: "Show the tour", action: "open:tour" }
            ]
          }
        ]
      },
      {
        id: "sync", group: "general", navGroup: "General", dataGroup: "Sync", title: tMode("nav.sync", "Sync"), icon: "refresh",
        desc: window.OSRDesktopApp && window.OSRDesktopApp()
          ? "Sign in to AnkiWeb to keep your cards in step with Anki on all your devices."
          : "Keep your collection in step with Anki: AnkiWeb, AnkiConnect, AnkiMCP or a .colpkg file.",
        sections: [
          { id: "sync_socrates", title: "Sync with Anki", type: "socrates_slot", bundle: "sync" },
          ...(window.OSRNative?.ankiWeb ? [] : [{
            id: "sync_categories", title: "What else to sync",
            fields: [
              { id: "sync_include_games", type: "toggle", label: "Sync games progress (Nook, Hexagon, Onigimon, Kitchen)", path: "syncCategories.games", defaultVal: true },
              { id: "sync_include_tools", type: "toggle", label: "Sync Hashi Notes and Pomodoro settings", path: "syncCategories.tools", defaultVal: true },
              { id: "sync_include_looks", type: "toggle", label: "Sync layout, flag names and notifications", path: "syncCategories.appearance", defaultVal: true }
            ]
          }])
        ]
      },
      {
        id: "modes", group: "general", navGroup: "General", title: tMode("nav.modes", "Modes"), icon: "sliders",
        desc: "How much of the review screen stays on show while you study.",
        sections: [
          {
            id: "focus_levels", title: "Study focus",
            fields: [
              { id: "immersionMode", type: "focus_levels", steps: IMMERSION_STEPS }
            ]
          },
          {
            id: "modes_window", title: "Window", macOnly: true,
            fields: [
              { id: "hideMacTitleBar", type: "toggle", label: "Hide the window title bar", desc: "The close, minimise and zoom buttons stay in the corner.", path: "hideMacTitleBar" }
            ]
          }
        ]
      },
      {
        id: "languages", group: "general", navGroup: "General", title: tMode("nav.languages", "Language"), icon: "globe",
        desc: "The language of menus, buttons and Settings.",
        sections: [
          {
            id: "language_picker", title: "",
            fields: [
              { id: "language", type: "language_selector", path: "language", languages: LANGUAGES }
            ]
          }
        ]
      },
      {
        id: "themes", group: "general", navGroup: "General", title: tMode("nav.themes", "Themes"), icon: "palette",
        desc: "Ready-made colour palettes, plus importing and exporting your own.",
        sections: [
          {
            id: "theme_color_mode_sec", title: "Color mode",
            fields: [
              { id: "onigiriThemeMode", type: "segmented", label: "Theme polarity", path: "onigiriThemeMode", options: [["system", "Sync with System"], ["light", "Light"], ["dark", "Dark"]] }
            ]
          },
          {
            id: "theme_gallery_sec", title: "",
            fields: [
              { id: "theme_gallery_widget", type: "theme_gallery" }
            ]
          }
        ]
      },
      {
        id: "gallery", group: "general", navGroup: "General", title: tMode("nav.gallery", "Gallery"), icon: "fileText",
        desc: "Pictures you've uploaded for your profile and backgrounds.",
        sections: [
          {
            id: "image_gallery_sec", title: "",
            fields: [
              { id: "image_gallery_widget", type: "image_gallery" }
            ]
          }
        ]
      },
      {
        id: "appearance", group: "general", navGroup: "General", dataGroup: "Appearance", title: tMode("nav.appearance", "Appearance"), icon: "sliders",
        desc: "Colours, wallpaper, corner roundness, glass and fonts.",
        sections: [
          { id: "appearance_socrates", title: "", type: "socrates_slot", bundle: "appearance" }
        ]
      },

      // ── MENU ──────────────────────────────────────────────────────────
      {
        id: "main_menu", group: "menu", navGroup: "Menu", title: tMode("nav.main_menu", "Main menu"), icon: "home",
        desc: "What Home shows: greeting, deck counts, heatmap and charts.",
        sections: [
          {
            id: "main_menu_widgets", title: "Dashboard widgets",
            fields: [
              { id: "statsTitle", type: "text", label: "Welcome title", path: "statsTitle", placeholder: "Welcome back!" },
              { id: "studyNowText", type: "text", label: "Study button label", path: "studyNowText", placeholder: "Study Now" },
              { id: "hideWelcomeMessage", type: "toggle", label: "Hide welcome heading", path: "hideWelcomeMessage" },
              { id: "hideDeckCounts", type: "toggle", label: "Hide new/learning/due counts on deck rows", path: "hideDeckCounts" },
              { id: "show_heatmap", type: "toggle", label: "Show activity heatmap", path: "things_theme.show_heatmap" },
              { id: "heatmap_particles", type: "toggle", label: "Interactive heatmap particle physics", path: "things_theme.heatmap_particles", defaultVal: true },
              { id: "show_review_chart", type: "toggle", label: "Show review forecast / summary widget", path: "things_theme.show_review_chart" },
              { id: "deck_drag_move", type: "toggle", label: "Allow deck drag-and-drop reordering", path: "things_theme.deck_drag_move", advanced: true },
              { id: "cmdk", type: "toggle", label: "Enable command palette (" + (window.OSRIcon ? window.OSRIcon.keys("Mod+K") : "Cmd/Ctrl+K") + ")", path: "things_theme.cmdk", advanced: true }
            ]
          },
          {
            id: "kome_main_surface", title: "Surface & charts",
            fields: [
              { id: "main_bg_light", type: "color", label: "Main background (light)", path: "things_theme.background_light" },
              { id: "main_bg_dark", type: "color", label: "Main background (dark)", path: "things_theme.background_dark" },
              { id: "heatmap_color", type: "color", label: "Heatmap accent color", path: "things_theme.heatmap_color" },
              { id: "weekly_reviews_color", type: "color", label: "Weekly chart color", path: "things_theme.weekly_reviews_color" },
              { id: "deck_opacity", type: "slider", label: "Deck list opacity", path: "things_theme.surface_effects.deck.opacity", min: 20, max: 100, step: 5, unit: "%", advanced: true },
              { id: "deck_blur", type: "slider", label: "Deck list glass blur", path: "things_theme.surface_effects.deck.blur", min: 0, max: 30, step: 1, unit: " px", advanced: true }
            ]
          }
        ]
      },
      {
        id: "sidebar", group: "menu", navGroup: "Menu", title: tMode("nav.sidebar", "Sidebar"), icon: "sidebar",
        desc: "Which side the sidebar sits on and what it shows.",
        sections: [
          {
            id: "sidebar_layout", title: "Placement & appearance",
            fields: [
              { id: "sidebarPosition", type: "segmented", label: "Sidebar side", path: "sidebarPosition", options: [["left", "Left"], ["right", "Right"]] },
              { id: "sidebarCollapsed", type: "toggle", label: "Collapse the sidebar to icons", path: "sidebarCollapsed" },
              { id: "sidebar_hero", type: "toggle", label: "Show hero standing counter", path: "things_theme.sidebar_hero" },
              { id: "sidebar_hero_stat", type: "segmented", label: "Hero stat focus", path: "things_theme.sidebar_hero_stat", options: [["all", "To Study"], ["due", "Due"], ["new", "New"], ["learn", "Learning"]], advanced: true }
            ]
          },
          {
            id: "sidebar_widgets", title: "Widgets",
            fields: [
              { id: "sidebar_donut", type: "toggle", label: "Active cards donut chart", path: "things_theme.sidebar_donut" },
              { id: "sidebar_tasks", type: "toggle", label: "Study tasks / ready to go strip", path: "things_theme.sidebar_tasks" },
              { id: "sidebar_progress", type: "toggle", label: "Daily progress & streak row", path: "things_theme.sidebar_progress" },
              { id: "sidebar_games_strip", type: "toggle", label: "Show Pomodoro & game quick-launchers", path: "things_theme.sidebar_games_strip", defaultVal: false }
            ]
          },
          {
            id: "kome_sidebar_surface", title: "Sidebar colours & surface",
            fields: [
              { id: "sb_bg_light", type: "color", label: "Sidebar background (light)", path: "things_theme.sidebar_background_light" },
              { id: "sb_bg_dark", type: "color", label: "Sidebar background (dark)", path: "things_theme.sidebar_background_dark" },
              { id: "sb_opacity", type: "slider", label: "Sidebar opacity", path: "things_theme.surface_effects.sidebar.opacity", min: 20, max: 100, step: 5, unit: "%", advanced: true },
              { id: "sb_blur", type: "slider", label: "Sidebar blur", path: "things_theme.surface_effects.sidebar.blur", min: 0, max: 30, step: 1, unit: " px", advanced: true },
              { id: "sb_prog_col", type: "color", label: "Progress bar color", path: "things_theme.progress_color" },
              { id: "ac_new_col", type: "color", label: "Active cards: new", path: "things_theme.active_cards_colors.new", advanced: true },
              { id: "ac_lrn_col", type: "color", label: "Active cards: learning", path: "things_theme.active_cards_colors.learning", advanced: true },
              { id: "ac_rlrn_col", type: "color", label: "Active cards: relearning", path: "things_theme.active_cards_colors.relearning", advanced: true },
              { id: "ac_yng_col", type: "color", label: "Active cards: young", path: "things_theme.active_cards_colors.young", advanced: true },
              { id: "ac_mat_col", type: "color", label: "Active cards: mature", path: "things_theme.active_cards_colors.mature", advanced: true }
            ]
          }
        ]
      },

      // ── STUDY PAGES ───────────────────────────────────────────────────
      {
        id: "overviewer", group: "study", navGroup: "Study pages", title: tMode("nav.overviewer", "Overview & congrats"), icon: "checkCircle",
        desc: "Customize deck overview notices and the congratulations screen.",
        sections: [
          {
            id: "overviewer_fields", title: "Overview & congrats screen",
            fields: [
              { id: "skip_overview", type: "toggle", label: "Skip deck overview and start reviewing immediately", path: "things_theme.skip_overview" },
              { id: "showOverviewProfileBar", type: "toggle", label: "Show profile strip on overview", path: "showOverviewProfileBar" },
              { id: "showCongratsProfileBar", type: "toggle", label: "Show profile strip on congrats", path: "showCongratsProfileBar" },
              { id: "showNextLearningCardNoticeOnOverview", type: "toggle", label: "Show 'due later today' learning notice on overview", path: "showNextLearningCardNoticeOnOverview", advanced: true },
              { id: "showNextLearningCardNoticeOnCongrats", type: "toggle", label: "Show 'due later today' learning notice on congrats", path: "showNextLearningCardNoticeOnCongrats", advanced: true },
              { id: "congratsMessage", type: "text", label: "Congratulations headline", path: "congratsMessage" }
            ]
          }
        ]
      },
      {
        id: "reviewer", group: "study", navGroup: "Study pages", title: tMode("nav.reviewer", "Reviewer"), icon: "bookOpen",
        desc: "How cards look while you review, flag names and colours, and the progress bar.",
        sections: [
          {
            id: "reviewer_canvas", title: "Card canvas & controls",
            fields: [
              { id: "click_to_reveal", type: "toggle", label: "Click anywhere on front card to reveal answer", path: "things_theme.click_to_reveal" },
              { id: "show_progress", type: "toggle", label: "Show top session progress bar", path: "things_theme.show_progress" },
              { id: "reviewer_card_styling", type: "toggle", label: "Centered editorial serif card styling", path: "things_theme.reviewer_card_styling" },
              { id: "reviewer_card_width", type: "segmented", label: "Card width", path: "things_theme.reviewer_card_width", options: [["narrow", "Narrow"], ["medium", "Medium"], ["wide", "Wide"], ["full", "Full"]] },
              { id: "reviewer_font_size", type: "segmented", label: "Card text size", path: "things_theme.reviewer_font_size", options: [["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["x-large", "XL"]] }
            ]
          },
          {
            id: "reviewer_bars_sec", title: "Progress bar & bottom bar colors",
            fields: [
              { id: "prog_col_en", type: "toggle", label: "Custom session progress bar colors", path: "things_theme.reviewer_progress_bar_colors.enabled" },
              { id: "prog_col_fg", type: "color", label: "Progress fill color", path: "things_theme.reviewer_progress_bar_colors.fg" },
              { id: "bar_col_en", type: "toggle", label: "Custom bottom answer bar colors", path: "things_theme.reviewer_bottom_bar_colors.enabled" },
              { id: "bar_col_bg", type: "color", label: "Bottom bar surface color", path: "things_theme.reviewer_bottom_bar_colors.bg" },
              { id: "open_tutor_sec", type: "action", label: "Hashi note & reviewer scratchpad", desc: "Open your floating study scratchpad right beside cards.", buttonText: "Open Hashi Notes", action: "open:hashi" }
            ]
          },
          {
            id: "custom_flags_sec", title: "7 custom flags",
            fields: [
              { id: "flags_editor", type: "flags_editor" }
            ]
          }
        ]
      },

      // ── STUDY TOOLS ───────────────────────────────────────────────────
      {
        id: "hashi_notes", group: "tools", navGroup: "Study tools", title: tMode("nav.hashi_notes", "Hashi Notes"), icon: "fileText",
        desc: "Quick notes, on their own or linked to a card.",
        sections: [
          {
            id: "hashi_actions", title: "Quick Notes & gallery",
            fields: [
              { id: "open_hashi_btn", type: "action", label: "Hashi Notes scratchpad", desc: "Write or pin study notes linked directly to decks or cards.", buttonText: "Open Hashi Notes", action: "open:hashi" },
              { id: "open_hashi_gal_btn", type: "action", label: "Hashi gallery", desc: "Browse, search, and restore notes across your collection.", buttonText: "Open Gallery", action: "open:hashi_gallery" },
              { id: "hashi_sort", type: "segmented", label: "Default sort order", path: "hashi_notes.sort", options: [["updated", "Recent"], ["title", "Title"], ["pinned", "Pinned"]] }
            ]
          }
        ]
      },
      {
        id: "pomodoro", group: "tools", navGroup: "Study tools", title: tMode("nav.pomodoro", "Pomodoro"), icon: "clock",
        desc: "Focus and break lengths, chimes, and the timer on the review screen.",
        sections: [
          {
            id: "pomo_timers", title: "Durations & flow",
            fields: [
              { id: "pomo_work", type: "slider", label: "Focus session", path: "pomodoro.work_minutes", min: 5, max: 90, step: 5, unit: " min" },
              { id: "pomo_short", type: "slider", label: "Short break", path: "pomodoro.short_break_minutes", min: 1, max: 30, step: 1, unit: " min" },
              { id: "pomo_long", type: "slider", label: "Long break", path: "pomodoro.long_break_minutes", min: 5, max: 45, step: 5, unit: " min" },
              { id: "pomo_interval", type: "number", label: "Sessions before long break", path: "pomodoro.long_break_interval", min: 2, max: 8 },
              { id: "pomo_auto_brk", type: "toggle", label: "Auto-start breaks", path: "pomodoro.auto_start_breaks" },
              { id: "pomo_auto_wrk", type: "toggle", label: "Auto-start next focus session", path: "pomodoro.auto_start_work" },
              { id: "pomo_chip", type: "toggle", label: "Show Pomodoro pill in reviewer dock & sidebar", path: "pomodoro.show_reviewer_chip" }
            ]
          },
          {
            id: "pomo_audio", title: "Chimes & sound (7 tone pairs)",
            fields: [
              { id: "pomo_sound_en", type: "toggle", label: "Play chime when intervals start/finish", path: "pomodoro.sound_enabled" },
              { id: "pomo_start_tone", type: "select", label: "Session start chime", path: "pomodoro.start_sound", options: toneOptions("start") },
              { id: "pomo_end_tone", type: "select", label: "Session complete chime", path: "pomodoro.end_sound", options: toneOptions("end") },
              { id: "pomo_vol", type: "slider", label: "Chime volume", path: "pomodoro.volume", min: 0, max: 100, scale: 0.01, step: 5, unit: "%" },
              { id: "pomo_test_sound", type: "action", label: "Preview sound", desc: "Play the selected end chime right now.", buttonText: "Test Sound", action: "pomo:test" },
              { id: "pomo_controls", type: "action", label: "Start or pause timer", desc: "Begin a Pomodoro focus interval immediately.", buttonText: "Start Focus Session", action: "pomo:start" }
            ]
          }
        ]
      },

      // ── GAMES ─────────────────────────────────────────────────────────
      {
        id: "gamification", group: "games", navGroup: "Games", title: tMode("nav.gamification", "Gamification"), icon: "gamepad",
        desc: "Optional games, review pop-ups and what your level counts.",
        subtabs: [
          { id: "select_games", label: "Select Games" },
          { id: "notifications", label: "Notifications" },
          { id: "profile_level", label: "Profile level" }
        ],
        sections: [
          {
            id: "games_pack_sec", subtab: "select_games", title: "Games pack",
            fields: [
              { id: "games_pack", type: "games_pack" }
            ]
          },
          {
            id: "games_gallery_sec", subtab: "select_games", title: "Games & store",
            fields: [
              { id: "games_launcher", type: "games_launcher" },
              { id: "open_store_row", needsPack: true, type: "action", label: "Mr. Taiyaki's store", desc: "Spend Taiyaki Coins on characters, badges, and Onigiri-san items.", buttonText: "Open Store", action: "open:store" }
            ]
          },
          {
            id: "notif_sec", subtab: "notifications", title: "Reviewer notification overlay",
            fields: [
              { id: "notif_mode", type: "segmented", label: "Toast visual style", path: "onigiri_reviewer_notification_mode", options: [["classic", "Pill"], ["minimal", "Compact"]] },
              { id: "notif_pos", type: "notification_position", path: "onigiri_reviewer_notification_position" },
              { id: "notif_dur", type: "slider", label: "Display duration", path: "onigiri_notification_duration_ms", min: 2000, max: 10000, step: 400, unit: " ms" },
              { id: "notif_silent", type: "toggle", label: "Mute non-critical game notifications during review", path: "onigiri_reviewer_silent_notifications" },
              { id: "notif_test", type: "action", label: "Send a live test notification", desc: "Previews the active anchor position on screen.", buttonText: "Test Toast", action: "notif:test" }
            ]
          },
          {
            id: "profile_lvl_sec", subtab: "profile_level", title: "Profile level source",
            fields: [
              { id: "profile_level_game", type: "profile_level_picker", path: "profile_level_game" }
            ]
          }
        ]
      },
      {
        needsPack: true, id: "nook_level", group: "games", navGroup: "Games", title: "Nook Level", icon: "sparkles",
        desc: "Earn XP and coins for reviews, with a daily goal and a store.",
        sections: [
          {
            id: "nook_hero", title: "",
            fields: [
              { id: "nook_enable", type: "game_hero", title: "Enable Nook Level", desc: "Earn XP and Taiyaki Coins for every review, complete Daily Specials, and level up your cozy Nook.", path: "restaurant_level.enabled", thumb: "oni/assets/games/nook_folder/sushi/onigiri_stand.jpg", actionText: "Open Nook", action: "open:nook" }
            ]
          },
          {
            id: "nook_visibility", title: "Where to display",
            fields: [
              { id: "nook_notifs", type: "toggle", label: "Level-up alerts", path: "restaurant_level.notifications_enabled" },
              { id: "nook_bar", type: "toggle", label: "Deck screen chip", path: "g_nook_profile_bar" },
              { id: "nook_page", type: "toggle", label: "Sidebar level card", path: "g_nook_profile_page" }
            ]
          },
          {
            id: "nook_goal", title: "Progression & daily special",
            fields: [
              { id: "nook_diff", type: "segmented", label: "XP difficulty", path: "restaurant_level.difficulty", options: [["Apprendice", "Apprentice (1x)"], ["Chef", "Chef (1.2x)"], ["Master", "Master (1.5x)"]] },
              { id: "nook_target", type: "slider", label: "Daily special card target", path: "restaurant_level.daily_special.target", min: 10, max: 300, step: 5, unit: " cards" },
              { id: "nook_name", type: "text", label: "Custom Nook name (unlocks at Lv 5)", path: "restaurant_level.name", placeholder: "Nook Level" },
              { id: "nook_store", type: "action", label: "Mr. Taiyaki's store", desc: "Buy companions, badges, and themes with Taiyaki Coins.", buttonText: "Visit Store", action: "open:store" }
            ]
          },
          {
            id: "nook_resets", title: "Reset", advanced: true,
            fields: [
              { id: "nook_reset_prog", type: "action", label: "Reset XP & level to 0", desc: "Keeps purchases.", buttonText: "Reset Level", danger: true, action: "nook:reset_progress" },
              { id: "nook_reset_coins", type: "action", label: "Reset Taiyaki Coins", desc: "Sets coin balance back to 0.", buttonText: "Reset Coins", danger: true, action: "nook:reset_coins" }
            ]
          }
        ]
      },
      {
        needsPack: true, id: "onigimon", group: "games", navGroup: "Games", title: "Onigimon", icon: "paw",
        desc: "Raise your Ankimon companion while you study. Requires the Ankimon add-on (1908235722).",
        sections: [
          {
            id: "onigimon_dep", title: "Ankimon add-on status",
            fields: [
              { id: "onigimon_status_banner", type: "addon_status_banner", addonId: "1908235722", gameTitle: "Onigimon", openAction: "open:onigimon" }
            ]
          },
          {
            id: "onigimon_hero", title: "",
            fields: [
              { id: "onigimon_enable", type: "game_hero", title: "Enable Onigimon", desc: "Care for your Ankimon companion, feed berries, earn Pokécoins, and display the live Reviewer HUD.", path: "onigimon.enabled", thumb: "oni/assets/pokesprite/items/ball-poke.png", actionText: "Open Care & PC", action: "open:onigimon" }
            ]
          },
          {
            id: "onigimon_prefs", title: "Gameplay & HUD",
            fields: [
              { id: "onigimon_hud", type: "toggle", label: "Show Onigimon HUD during review", path: "onigimon.show_reviewer_hud" },
              { id: "onigimon_notifs", type: "toggle", label: "Mood & item notifications", path: "onigimon.notifications_enabled" },
              { id: "onigimon_diff", type: "segmented", label: "Care pacing", path: "onigimon.difficulty", options: [["pichu", "Casual"], ["pikachu", "Balanced"], ["raichu", "Dedicated"]] },
              { id: "onigimon_tone", type: "segmented", label: "Notification tone", path: "onigimon.tone", options: [["skitty", "Cheerful"], ["herdier", "Gentle"], ["absol", "Calm"]] },
              { id: "onigimon_nick", type: "text", label: "Active companion nickname", path: "onigimon.nickname", placeholder: "Optional nickname" }
            ]
          },
          {
            id: "onigimon_scenes", title: "Scenario backdrop",
            fields: [
              { id: "onigimon_scenario_pick", type: "scenario_picker", path: "onigimon.scenario", scenarios: SCENARIOS }
            ]
          }
        ]
      },
      {
        needsPack: true, id: "hexagon_land", group: "games", navGroup: "Games", title: "Hexagon Land", icon: "hexagon",
        desc: "Turn reviews into Hexagon Coins and craft a modular SVG island tile by tile.",
        sections: [
          {
            id: "hex_hero", title: "",
            fields: [
              { id: "hex_enable", type: "game_hero", title: "Enable Hexagon Land", desc: "Earn Hexagon Coins per card review, expand adjacent tiles, paint terrains, and decorate your island.", path: "hexagon_land.enabled", thumb: "oni/assets/games/hexagon_land/onigiri_san.svg", actionText: "Open Island Builder", action: "open:hexagon" }
            ]
          },
          {
            id: "hex_keys", title: "Keys of the Island",
            fields: [
              { id: "hex_notifs", type: "toggle", label: "Level-up & coin notifications", path: "hexagon_land.notifications_enabled" },
              { id: "hex_name", type: "text", label: "Island name (keys of the Island)", path: "hexagon_land.island_name", placeholder: "Hexagon Land" },
              { id: "hex_buy_keys", type: "action", label: "Keys of the Island (5,000 Hexagon Coins)", desc: "Permanent upgrade: earn +0.5 extra Hexagon Coin per review and unlock custom island naming.", buttonText: "Unlock Keys / Check", action: "hex:keys" }
            ]
          }
        ]
      },
      {
        needsPack: true, id: "bento_games", group: "games", navGroup: "Games", title: "Bento Games", icon: "grid",
        desc: "Mini-games that come with supported add-ons.",
        sections: [
          {
            id: "bento_list", title: "Add-on powered Games",
            fields: [
              { id: "bento_cards", type: "bento_cards" }
            ]
          }
        ]
      },
      {
        id: "focus_dango", group: "games", navGroup: "Games", title: "Focus Dango", icon: "shield",
        desc: "Encouragement guard before leaving an unfinished review session.",
        sections: [
          {
            id: "dango_hero", title: "",
            fields: [
              { id: "dango_enable", type: "game_hero", title: "Enable Focus Dango", desc: "Pause and show sweet motivation or require a 6-digit PIN when backing out before cards finish.", path: "focus_dango.enabled", thumb: "oni/assets/games/nook_folder/restaurants/focus_dango.jpg" }
            ]
          },
          {
            id: "dango_rules", title: "Lock behavior",
            fields: [
              { id: "dango_strict", type: "toggle", label: "Strict self-sabotage lock (require 6-digit PIN instead of 3 attempts)", path: "focus_dango.self_sabotage" },
              { id: "dango_pin", type: "text", label: "6-digit strict lock PIN", path: "focus_dango.pin", placeholder: "e.g. 123456" },
              { id: "dango_msgs", type: "message_list", label: "Encouragement messages", path: "focus_dango.messages", placeholder: "Add a Focus Dango encouragement message..." }
            ]
          }
        ]
      },
      {
        id: "mochi_messages", group: "games", navGroup: "Games", title: "Mochi Messages", icon: "message",
        desc: "Friendly study affirmations triggered every N reviews during sessions.",
        sections: [
          {
            id: "mochi_hero", title: "",
            fields: [
              { id: "mochi_enable", type: "game_hero", title: "Enable Mochi Messages", desc: "Receive gentle cheering nudges right inside the reviewer after every review milestone.", path: "mochi_messages.enabled", thumb: "oni/assets/games/nook_folder/restaurants/motivated_mochi.jpg", actionText: "Test Mochi", action: "mochi:test" }
            ]
          },
          {
            id: "mochi_cfg", title: "Schedule & copy",
            fields: [
              { id: "mochi_interval", type: "slider", label: "Show every N reviews", path: "mochi_messages.interval", min: 3, max: 60, step: 1, unit: " cards" },
              { id: "mochi_msgs", type: "message_list", label: "Custom messages", path: "mochi_messages.messages", placeholder: "Add an encouraging message…" }
            ]
          }
        ]
      },

      // ── SOCRATES ──────────────────────────────────────────────────────
      {
        id: "ai_tutor", group: "socrates", navGroup: "Neurogenesis", dataGroup: "AI", title: "AI & tutor", icon: "sparkles",
        desc: "Which AI the tutor uses, how hard it thinks, voice, and its rules.",
        sections: [
          { id: "ai_tutor_slots", title: "AI tutor & voice", type: "socrates_slot", bundle: "ai_tutor" },
          {
            id: "tutor_rules_sec", title: "Tutor rules & offline hints",
            fields: [
              { id: "tutor_check", type: "toggle", label: "Check understanding before revealing answer", path: "tutorRules.preCheck", defaultVal: false, storeIn: "osr" },
              { id: "tutor_restate", type: "toggle", label: "Prompt restatement after reveal", path: "tutorRules.restate", defaultVal: true, storeIn: "osr" },
              { id: "tutor_help_again", type: "toggle", label: "Count tutor-assisted cards as Again", path: "tutorRules.helpAsAgain", defaultVal: true, storeIn: "osr" },
              { id: "tutor_depth", type: "toggle", label: "Bring cards back sooner when the tutor finds recall without understanding", path: "tutorRules.depthSchedule", defaultVal: true, storeIn: "osr" }
            ]
          }
        ]
      },
      {
        id: "studying_fsrs", group: "socrates", navGroup: "Neurogenesis", dataGroup: "Studying", title: "Studying & FSRS", icon: "chart",
        desc: "Scheduling, daily limits, the study plan and collection tools.",
        sections: [
          { id: "studying_slots", title: "Studying & collection tools", type: "socrates_slot", bundle: "studying_fsrs" }
        ]
      },
      {
        needsPack: true, id: "addons", group: "socrates", navGroup: "Neurogenesis", title: "Add-ons & extensions", icon: "plug",
        desc: "Install supported Anki add-ons.",
        sections: [
          {
            id: "addons_manager_sec", title: "Installed & supported add-ons",
            fields: [
              { id: "addons_manager", type: "addons_manager" }
            ]
          }
        ]
      },
      {
        id: "data_backup", group: "socrates", navGroup: "Neurogenesis", dataGroup: "Data", title: "Data & backup", icon: "database",
        desc: "Export decks, back up and restore your collection, or start over.",
        sections: [
          { id: "data_slots", title: "Collection data & backups", type: "socrates_slot", bundle: "data_backup" }
        ]
      },
      {
        id: "app_updates", group: "socrates", navGroup: "Neurogenesis", title: "App updates & about", icon: "download",
        desc: "Updates for the desktop apps, the build you're running, and credits.",
        sections: [
          { id: "updates_slots", title: "Updates & credits", type: "socrates_slot", bundle: "app_updates" }
        ]
      }
    ];
    return sectioned(list);
  }

  function sectioned(list) {
    var rank = {}, n = 0;
    GROUPS.forEach(function (g) { (SECTION_PAGES[g.id] || []).forEach(function (id) { rank[id] = { g: g, i: n++ }; }); });
    var extras = GROUPS[GROUPS.length - 1];
    list.forEach(function (p) {
      var r = rank[p.id] || (rank[p.id] = { g: extras, i: n++ });
      p.group = r.g.id;
      p.navGroup = r.g.label;
    });
    return list.sort(function (a, b) { return rank[a.id].i - rank[b.id].i; });
  }

  G.OSROnigiriSettingsSchema = {
    GROUPS: GROUPS,
    LANGUAGES: LANGUAGES,
    IMMERSION_STEPS: IMMERSION_STEPS,
    SCENARIOS: SCENARIOS,
    buildPages: buildPages
  };
})(window);
