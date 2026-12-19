/* Onigiri 1:1 Settings Schema for Socrates HTML App
   Declarative specification of every Onigiri settings page (Things/Kome only;
   Desktop-Qt/OS-only tweaks excluded) plus Socrates-native sections styled in `.osw-*`. */
(function (G) {
  "use strict";

  var GROUPS = [
    { id: "general", label: "General" },
    { id: "menu", label: "Menu" },
    { id: "study", label: "Study pages" },
    { id: "tools", label: "Study tools" },
    { id: "games", label: "Games" },
    { id: "socrates", label: "Neurogenesis" }
  ];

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

  var IMMERSION_STEPS = [
    { id: "off", label: "Standard", subtitle: "All bars visible", caption: "Full workspace with sidebar, welcome card, and deck counts visible.", notes: ["All toolbars stay visible", "Standard Neurogenesis & Anki layout"] },
    { id: "focus", label: "Focus", subtitle: "Hide native Anki bars", caption: "Replaces top bar with a calm streamlined header during study.", notes: ["Replaces top bar by a modern one", "The best Onigiri experience"] },
    { id: "flow", label: "Flow", subtitle: "Everything in focus", caption: "Conceals deck bars and peripheral counts so only your active focus remains.", notes: ["Hides Onigiri top bar & side distractions", "Clean distraction-free desk"] },
    { id: "zen", label: "Zen Mode", subtitle: "Everything in flow", caption: "Pure card canvas: hides every chrome bar and distraction until you leave review.", notes: ["Hides reviewer bottom bar & chrome", "Pure card-and-canvas focus"] }
  ];

  var SCENARIOS = [
    { label: "Meadow Default", path: "oni/assets/games/onigimon/scenarios/nature/default.jpg" },
    { label: "Forest Glade", path: "oni/assets/games/onigimon/scenarios/nature/nature 1.jpg" },
    { label: "Sunbeam Woods", path: "oni/assets/games/onigimon/scenarios/nature/nature 2.jpg" },
    { label: "Emerald Meadow", path: "oni/assets/games/onigimon/scenarios/nature/nature 3.jpg" },
    { label: "Sakura Horizon", path: "oni/assets/games/onigimon/scenarios/nature/nature 4.jpg" },
    { label: "Cloud Drift", path: "oni/assets/games/onigimon/scenarios/clouds/Clouds 1.jpg" },
    { label: "Golden Sky", path: "oni/assets/games/onigimon/scenarios/clouds/Clouds 2.jpg" },
    { label: "Evening City", path: "oni/assets/games/onigimon/scenarios/cities/8.jpg" },
    { label: "Starlit Skyline", path: "oni/assets/games/onigimon/scenarios/cities/10.jpg" }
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

    return [
      // ── GENERAL ───────────────────────────────────────────────────────
      {
        id: "profile", group: "general", navGroup: "General", title: tMode("nav.profile", "Profile"), icon: "user",
        desc: "Live preview your Profile Bar, Ring, Picture Mode, Sidebar modules, Level bar styling, and Neurogenesis milestones.",
        subtabs: [
          { id: "picture", label: "Profile Picture" },
          { id: "sidebar", label: "Profile Sidebar" },
          { id: "level", label: "Profile Level" }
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
            id: "profile_picture_cfg", subtab: "picture", title: "Profile Picture",
            fields: [
              { id: "profilePictureMode", type: "segmented", label: "Picture Mode", path: "profilePictureMode", options: [["image", "Image"], ["color", "Color only"], ["accent", "Accent Color"]] },
              { id: "profile_pic_picker", type: "profile_pic_picker", label: "Profile Picture" },
              { id: "profilePictureContentType", type: "segmented", label: "Content Type", path: "profilePictureContentType", options: [["image", "Image"], ["letter", "Letter"], ["icon", "Icon"]] },
              { id: "profilePictureLetter", type: "text", label: "Custom Avatar Letter", path: "profilePictureLetter", placeholder: "U" },
              { id: "profilePictureColorLight", type: "color", label: "Background Color (Light)", path: "profilePictureColorLight" },
              { id: "profilePictureColorDark", type: "color", label: "Background Color (Dark)", path: "profilePictureColorDark", advanced: true }
            ]
          },
          {
            id: "profile_identity", subtab: "picture", title: "Profile Information & Ring",
            fields: [
              { id: "userName", type: "text", label: "Display name", path: "userName", placeholder: "Your name" },
              { id: "profile_bio", type: "text", label: "Study motto / bio", path: "profile_bio", placeholder: "e.g. OCR Biology A-Level" },
              { id: "userBirthday", type: "text", label: "Birthday (MM-DD)", path: "userBirthday", placeholder: "MM-DD (triggers Birthday Mail!)", advanced: true },
              { id: "studyMusicUrl", type: "text", label: "Music Link", path: "studyMusicUrl", placeholder: "https://open.spotify.com/... | https://music.apple.com/...", advanced: true },
              { id: "profileRingColorLight", type: "color", label: "Ring / Accent Color (Light)", path: "profileRingColorLight" },
              { id: "profileRingColorDark", type: "color", label: "Ring / Accent Color (Dark)", path: "profileRingColorDark", advanced: true },
              { id: "profileNameFont", type: "select", label: "Name Font", path: "profileNameFont", advanced: true, options: [["sync", "Sync with theme"], ["poppins", "Poppins"], ["rounded", "SF Rounded"], ["serif", "Editorial Serif"], ["mono", "Monospace"]] },
              { id: "profileNameSize", type: "number", label: "Name Font Size (px)", path: "profileNameSize", min: 10, max: 32, advanced: true }
            ]
          },
          { id: "profile_socrates", subtab: "picture", title: "Avatar & Milestones", type: "socrates_slot", bundle: "profile" },

          {
            id: "profile_panel_toggles", subtab: "sidebar", title: "Show in Profile Sidebar",
            fields: [
              { id: "pp_active", type: "toggle", label: "Active Cards", path: "onigiriProfilePanel.show_active_cards" },
              { id: "pp_today", type: "toggle", label: "Today's Study Stats", path: "onigiriProfilePanel.show_today_stats" },
              { id: "pp_weekly", type: "toggle", label: "Weekly Study Chart", path: "onigiriProfilePanel.show_weekly_chart" },
              { id: "pp_nook", type: "toggle", label: "Nook Level Progress", path: "onigiriProfilePanel.show_nook_level" },
              { id: "pp_hex", type: "toggle", label: "Hexagon Land Count", path: "onigiriProfilePanel.show_hexagon_land" },
              { id: "pp_mon", type: "toggle", label: "Onigimon HP", path: "onigiriProfilePanel.show_onigimon_hp" }
            ]
          },
          {
            id: "profile_page_bg", subtab: "sidebar", title: "Profile Page & Bar Background",
            fields: [
              { id: "profilePageBgMode", type: "segmented", label: "Page Background Mode", path: "profilePageBgMode", options: [["color", "Color only"], ["gradient", "Gradient"]] },
              { id: "profileBgMode", type: "segmented", label: "Bar Background Mode", path: "profileBgMode", options: [["color", "Color"], ["image", "Image"]] },
              { id: "profileBgColorLight", type: "color", label: "Profile Surface (Light)", path: "profileBgColorLight" },
              { id: "profileBgColorDark", type: "color", label: "Profile Surface (Dark)", path: "profileBgColorDark" },
              { id: "profileBgOpacity", type: "slider", label: "Profile Bar Opacity", path: "profileBgOpacity", min: 20, max: 100, step: 5, unit: "%" },
              { id: "profileBgBlur", type: "slider", label: "Profile Bar Blur", path: "profileBgBlur", min: 0, max: 30, step: 1, unit: " px", advanced: true }
            ]
          },

          {
            id: "profile_level_cfg", subtab: "level", title: "Profile Level Bar & Actions",
            fields: [
              { id: "profileLevelBarMode", type: "segmented", label: "Level Bar Style", path: "profileLevelBarMode", options: [["accent", "Theme Accent"], ["custom", "Custom Color"], ["nook", "Nook Style"]] },
              { id: "profileLevelBarCustomColor", type: "color", label: "Custom Level Bar Color", path: "profileLevelBarCustomColor" },
              { id: "profileLevelSize", type: "number", label: "Level Font Size (px)", path: "profileLevelSize", min: 9, max: 20, advanced: true },
              { id: "g_nook_profile_bar", type: "toggle", label: "Show profile bar on decks & study screens", path: "g_nook_profile_bar" },
              { id: "g_nook_profile_page", type: "toggle", label: "Show sidebar profile level widget", path: "g_nook_profile_page" },
              { id: "open_profile_stats", type: "action", label: "Milestones & Study Life", desc: "View announcements, redeem codes, or preview Birthday mail.", buttonText: "Open Comms", action: "open:communications" },
              { id: "open_bday_preview", needsPack: true, type: "action", label: "Birthday Celebration Preview", desc: "Preview the interactive birthday celebration confetti card.", buttonText: "Preview Birthday", action: "open:birthday" },
              { id: "open_guide_btn", type: "action", label: "Onigiri Guide & Feature Tour", desc: "Interactive 4-step walkthrough of every game and study tool.", buttonText: "Open Guide", action: "open:guide" }
            ]
          }
        ]
      },
      {
        id: "sync", group: "general", navGroup: "General", dataGroup: "Sync", title: tMode("nav.sync", "Sync"), icon: "refresh",
        desc: "Headless AnkiWeb Cloud VM sync, AnkiConnect, AnkiMCP, .colpkg packages, and Onigiri sync categories.",
        sections: [
          { id: "sync_socrates", title: "Neurogenesis Sync & AnkiWeb Bridge", type: "socrates_slot", bundle: "sync" },
          {
            id: "sync_categories", title: "Onigiri Collection Sync Categories",
            fields: [
              { id: "sync_include_games", type: "toggle", label: "Sync Onigiri games state (Nook, Hexagon, Onigimon, Kitchen)", path: "syncCategories.games", defaultVal: true },
              { id: "sync_include_tools", type: "toggle", label: "Sync Hashi Notes, Prep Station plans, & Pomodoro prefs", path: "syncCategories.tools", defaultVal: true },
              { id: "sync_include_looks", type: "toggle", label: "Sync Things layout, custom flags, & notifications", path: "syncCategories.appearance", defaultVal: true }
            ]
          }
        ]
      },
      {
        id: "modes", group: "general", navGroup: "General", title: tMode("nav.modes", "Modes"), icon: "sliders",
        desc: "Choose your immersion level and toggle independent Full or Seamless macOS window modes.",
        sections: [
          {
            id: "immersion_ladder", title: "",
            fields: [
              { id: "immersionMode", type: "immersion_ladder", steps: IMMERSION_STEPS }
            ]
          },
          {
            id: "modes_independent", title: "Independent",
            fields: [
              { id: "fullHideMode", type: "mode_card", icon: "cup", label: "Full", desc: "Hide the top menu bar", notes: ["Focused deck & reviewer top bar dimmer", "Hover top edge to reveal anytime"], path: "fullHideMode" },
              { id: "hideMacTitleBar", type: "mode_card", icon: "window", label: "Seamless", desc: "Hide the window title bar", notes: ["Close, minimise and zoom buttons stay", "Works on macOS & Neurogenesis Desktop"], path: "hideMacTitleBar" }
            ]
          }
        ]
      },
      {
        id: "languages", group: "general", navGroup: "General", title: tMode("nav.languages", "Language"), icon: "globe",
        desc: "Switch interface language across 8 full Onigiri localizations.",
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
        desc: "Choose from 30 official Onigiri color palettes or import/export custom .onigiri themes.",
        sections: [
          {
            id: "theme_color_mode_sec", title: "Color Mode",
            fields: [
              { id: "onigiriThemeMode", type: "segmented", label: "Theme Polarity", path: "onigiriThemeMode", options: [["system", "Sync with System"], ["light", "Light"], ["dark", "Dark"]] }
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
        desc: "Manage uploaded images for your profile picture, backgrounds, and wallpapers.",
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
        desc: "Things (Kome) color presets, wallpaper blur/opacity, corner radius, glass depth, typography, and theme export.",
        sections: [
          { id: "appearance_socrates", title: "", type: "socrates_slot", bundle: "appearance" }
        ]
      },

      // ── MENU ──────────────────────────────────────────────────────────
      {
        id: "main_menu", group: "menu", navGroup: "Menu", title: tMode("nav.main_menu", "Main menu"), icon: "home",
        desc: "Customize your Things (Kome) home dashboard, heatmap, advanced stats, and greeting.",
        sections: [
          {
            id: "main_menu_widgets", title: "Dashboard Widgets",
            fields: [
              { id: "statsTitle", type: "text", label: "Welcome title", path: "statsTitle", placeholder: "Welcome to Onigiri!" },
              { id: "studyNowText", type: "text", label: "Study button label", path: "studyNowText", placeholder: "Study Now" },
              { id: "hideWelcomeMessage", type: "toggle", label: "Hide welcome heading", path: "hideWelcomeMessage" },
              { id: "hideDeckCounts", type: "toggle", label: "Hide new/learning/due counts on deck rows", path: "hideDeckCounts" },
              { id: "show_heatmap", type: "toggle", label: "Show activity heatmap", path: "things_theme.show_heatmap" },
              { id: "heatmap_particles", type: "toggle", label: "Interactive heatmap particle physics", path: "things_theme.heatmap_particles", defaultVal: true },
              { id: "show_review_chart", type: "toggle", label: "Show review forecast / summary widget", path: "things_theme.show_review_chart" },
              { id: "advanced_stats", type: "toggle", label: "Things Advanced Stats card on Home", desc: "Detailed retention, forecast, velocity, and maturity breakdown.", path: "things_theme.advanced_stats" },
              { id: "deck_drag_move", type: "toggle", label: "Allow deck drag-and-drop reordering", path: "things_theme.deck_drag_move", advanced: true },
              { id: "cmdk", type: "toggle", label: "Enable Command Palette (Cmd/Ctrl + K)", path: "things_theme.cmdk", advanced: true }
            ]
          },
          {
            id: "kome_main_surface", title: "Kome Main Surface & Charts",
            fields: [
              { id: "main_bg_light", type: "color", label: "Main Background (Light)", path: "things_theme.background_light" },
              { id: "main_bg_dark", type: "color", label: "Main Background (Dark)", path: "things_theme.background_dark" },
              { id: "heatmap_color", type: "color", label: "Heatmap Accent Color", path: "things_theme.heatmap_color" },
              { id: "weekly_reviews_color", type: "color", label: "Weekly Chart Color", path: "things_theme.weekly_reviews_color" },
              { id: "deck_opacity", type: "slider", label: "Deck List Opacity", path: "things_theme.surface_effects.deck.opacity", min: 20, max: 100, step: 5, unit: "%", advanced: true },
              { id: "deck_blur", type: "slider", label: "Deck List Glass Blur", path: "things_theme.surface_effects.deck.blur", min: 0, max: 30, step: 1, unit: " px", advanced: true }
            ]
          }
        ]
      },
      {
        id: "sidebar", group: "menu", navGroup: "Menu", title: tMode("nav.sidebar", "Sidebar"), icon: "sidebar",
        desc: "Configure the left/right navigation rail, Active Cards donut, Ready to Go, and game chips.",
        sections: [
          {
            id: "sidebar_layout", title: "Placement & Appearance",
            fields: [
              { id: "sidebarPosition", type: "segmented", label: "Sidebar side", path: "sidebarPosition", options: [["left", "Left"], ["right", "Right"]] },
              { id: "sidebarCollapsed", type: "toggle", label: "Collapse the sidebar to icons", path: "sidebarCollapsed" },
              { id: "sidebar_hero", type: "toggle", label: "Show Hero Standing counter", path: "things_theme.sidebar_hero" },
              { id: "sidebar_hero_stat", type: "segmented", label: "Hero stat focus", path: "things_theme.sidebar_hero_stat", options: [["all", "To Study"], ["due", "Due"], ["new", "New"], ["learn", "Learning"]], advanced: true }
            ]
          },
          {
            id: "sidebar_widgets", title: "Widgets",
            fields: [
              { id: "sidebar_donut", type: "toggle", label: "Active Cards donut chart", path: "things_theme.sidebar_donut" },
              { id: "sidebar_tasks", type: "toggle", label: "Study Tasks / Ready to Go strip", path: "things_theme.sidebar_tasks" },
              { id: "sidebar_progress", type: "toggle", label: "Daily Progress & streak row", path: "things_theme.sidebar_progress" },
              { id: "sidebar_games_strip", type: "toggle", label: "Show Pomodoro & Game quick-launchers", path: "things_theme.sidebar_games_strip", defaultVal: false }
            ]
          },
          {
            id: "kome_sidebar_surface", title: "Kome Sidebar Colors & Surface",
            fields: [
              { id: "sb_bg_light", type: "color", label: "Sidebar Background (Light)", path: "things_theme.sidebar_background_light" },
              { id: "sb_bg_dark", type: "color", label: "Sidebar Background (Dark)", path: "things_theme.sidebar_background_dark" },
              { id: "sb_opacity", type: "slider", label: "Sidebar Opacity", path: "things_theme.surface_effects.sidebar.opacity", min: 20, max: 100, step: 5, unit: "%", advanced: true },
              { id: "sb_blur", type: "slider", label: "Sidebar Blur", path: "things_theme.surface_effects.sidebar.blur", min: 0, max: 30, step: 1, unit: " px", advanced: true },
              { id: "sb_prog_col", type: "color", label: "Progress Bar Color", path: "things_theme.progress_color" },
              { id: "ac_new_col", type: "color", label: "Active Cards: New", path: "things_theme.active_cards_colors.new", advanced: true },
              { id: "ac_lrn_col", type: "color", label: "Active Cards: Learning", path: "things_theme.active_cards_colors.learning", advanced: true },
              { id: "ac_rlrn_col", type: "color", label: "Active Cards: Relearning", path: "things_theme.active_cards_colors.relearning", advanced: true },
              { id: "ac_yng_col", type: "color", label: "Active Cards: Young", path: "things_theme.active_cards_colors.young", advanced: true },
              { id: "ac_mat_col", type: "color", label: "Active Cards: Mature", path: "things_theme.active_cards_colors.mature", advanced: true }
            ]
          }
        ]
      },

      // ── STUDY PAGES ───────────────────────────────────────────────────
      {
        id: "overviewer", group: "study", navGroup: "Study pages", title: tMode("nav.overviewer", "Overview & Congrats"), icon: "checkCircle",
        desc: "Customize deck overview notices and the congratulations screen.",
        sections: [
          {
            id: "overviewer_fields", title: "Overview & Congrats Screen",
            fields: [
              { id: "skip_overview", type: "toggle", label: "Skip deck overview and start reviewing immediately", path: "things_theme.skip_overview" },
              { id: "showOverviewProfileBar", type: "toggle", label: "Show profile strip on Overview", path: "showOverviewProfileBar" },
              { id: "showCongratsProfileBar", type: "toggle", label: "Show profile strip on Congrats", path: "showCongratsProfileBar" },
              { id: "showNextLearningCardNoticeOnOverview", type: "toggle", label: "Show 'due later today' learning notice on Overview", path: "showNextLearningCardNoticeOnOverview", advanced: true },
              { id: "showNextLearningCardNoticeOnCongrats", type: "toggle", label: "Show 'due later today' learning notice on Congrats", path: "showNextLearningCardNoticeOnCongrats", advanced: true },
              { id: "congratsMessage", type: "text", label: "Congratulations headline", path: "congratsMessage" }
            ]
          }
        ]
      },
      {
        id: "reviewer", group: "study", navGroup: "Study pages", title: tMode("nav.reviewer", "Reviewer"), icon: "bookOpen",
        desc: "Card canvas styling, 7 Custom Flags, progress & bottom bar colors, and Neurogenesis tutoring.",
        sections: [
          {
            id: "reviewer_canvas", title: "Card Canvas & Controls",
            fields: [
              { id: "click_to_reveal", type: "toggle", label: "Click anywhere on front card to reveal answer", path: "things_theme.click_to_reveal" },
              { id: "show_progress", type: "toggle", label: "Show top session progress bar", path: "things_theme.show_progress" },
              { id: "reviewer_card_styling", type: "toggle", label: "Centered editorial serif card styling", path: "things_theme.reviewer_card_styling" },
              { id: "reviewer_card_width", type: "segmented", label: "Card width", path: "things_theme.reviewer_card_width", options: [["narrow", "Narrow"], ["medium", "Medium"], ["wide", "Wide"], ["full", "Full"]] },
              { id: "reviewer_font_size", type: "segmented", label: "Card text size", path: "things_theme.reviewer_font_size", options: [["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["x-large", "XL"]] }
            ]
          },
          {
            id: "reviewer_bars_sec", title: "Progress Bar & Bottom Bar Colors",
            fields: [
              { id: "prog_col_en", type: "toggle", label: "Custom session progress bar colors", path: "things_theme.reviewer_progress_bar_colors.enabled" },
              { id: "prog_col_fg", type: "color", label: "Progress fill color", path: "things_theme.reviewer_progress_bar_colors.fg" },
              { id: "bar_col_en", type: "toggle", label: "Custom bottom answer bar colors", path: "things_theme.reviewer_bottom_bar_colors.enabled" },
              { id: "bar_col_bg", type: "color", label: "Bottom bar surface color", path: "things_theme.reviewer_bottom_bar_colors.bg" },
              { id: "open_tutor_sec", type: "action", label: "Hashi Note & Reviewer Scratchpad", desc: "Open your floating study scratchpad right beside cards.", buttonText: "Open Hashi Notes", action: "open:hashi" }
            ]
          },
          {
            id: "custom_flags_sec", title: "7 Custom Flags",
            fields: [
              { id: "flags_editor", type: "flags_editor" }
            ]
          }
        ]
      },

      // ── STUDY TOOLS ───────────────────────────────────────────────────
      {
        id: "prep_station", group: "tools", navGroup: "Study tools", title: tMode("nav.prep_station", "Prep Station"), icon: "target",
        desc: "Exam readiness planner powered by FSRS workload & retention projections.",
        sections: [
          {
            id: "prep_actions", title: "Exam & Deck Readiness",
            fields: [
              { id: "open_prep_btn", type: "action", label: "Launch Prep Station", desc: "Project daily review load and retention toward an exam date.", buttonText: "Open Prep Station", action: "open:prep" }
            ]
          }
        ]
      },
      {
        id: "hashi_notes", group: "tools", navGroup: "Study tools", title: tMode("nav.hashi_notes", "Hashi Notes"), icon: "fileText",
        desc: "Fast study scratchpad, card-linked notes, and filterable Hashi Gallery.",
        sections: [
          {
            id: "hashi_actions", title: "Quick Notes & Gallery",
            fields: [
              { id: "open_hashi_btn", type: "action", label: "Hashi Notes Scratchpad", desc: "Write or pin study notes linked directly to decks or cards.", buttonText: "Open Hashi Notes", action: "open:hashi" },
              { id: "open_hashi_gal_btn", type: "action", label: "Hashi Gallery", desc: "Browse, search, and restore notes across your collection.", buttonText: "Open Gallery", action: "open:hashi_gallery" },
              { id: "hashi_sort", type: "segmented", label: "Default sort order", path: "hashi_notes.sort", options: [["updated", "Recent"], ["title", "Title"], ["pinned", "Pinned"]] }
            ]
          }
        ]
      },
      {
        id: "pomodoro", group: "tools", navGroup: "Study tools", title: tMode("nav.pomodoro", "Pomodoro"), icon: "clock",
        desc: "Focus intervals with 7 synthesized Onigiri chime tone pairs and live reviewer countdown.",
        sections: [
          {
            id: "pomo_timers", title: "Durations & Flow",
            fields: [
              { id: "pomo_work", type: "slider", label: "Focus session", path: "pomodoro.work_minutes", min: 5, max: 90, step: 5, unit: " min" },
              { id: "pomo_short", type: "slider", label: "Short break", path: "pomodoro.short_break_minutes", min: 1, max: 30, step: 1, unit: " min" },
              { id: "pomo_long", type: "slider", label: "Long break", path: "pomodoro.long_break_minutes", min: 5, max: 45, step: 5, unit: " min" },
              { id: "pomo_interval", type: "number", label: "Sessions before long break", path: "pomodoro.long_break_interval", min: 2, max: 8 },
              { id: "pomo_auto_brk", type: "toggle", label: "Auto-start breaks", path: "pomodoro.auto_start_breaks" },
              { id: "pomo_auto_wrk", type: "toggle", label: "Auto-start next focus session", path: "pomodoro.auto_start_work" },
              { id: "pomo_chip", type: "toggle", label: "Show Pomodoro pill in Reviewer Dock & Sidebar", path: "pomodoro.show_reviewer_chip" }
            ]
          },
          {
            id: "pomo_audio", title: "Chimes & Sound (7 Tone Pairs)",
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
        desc: "All Onigiri games, notifications anchor positioning, Profile Level source, and rewards.",
        subtabs: [
          { id: "select_games", label: "Select Games" },
          { id: "notifications", label: "Notifications" },
          { id: "profile_level", label: "Profile Level" }
        ],
        sections: [
          {
            id: "games_pack_sec", subtab: "select_games", title: "Games pack",
            fields: [
              { id: "games_pack", type: "games_pack" }
            ]
          },
          {
            id: "games_gallery_sec", subtab: "select_games", title: "Games & Store",
            fields: [
              { id: "games_launcher", type: "games_launcher" },
              { id: "open_store_row", needsPack: true, type: "action", label: "Mr. Taiyaki's Store", desc: "Spend Taiyaki Coins on characters, badges, and Onigiri-san items.", buttonText: "Open Store", action: "open:store" },
              { id: "open_comms_row", type: "action", label: "Communications & Reward Codes", desc: "Read Onigiri mail, Birthday greetings, and redeem gift codes.", buttonText: "Open Mail", action: "open:communications" }
            ]
          },
          {
            id: "notif_sec", subtab: "notifications", title: "Reviewer Notification Overlay",
            fields: [
              { id: "notif_mode", type: "segmented", label: "Toast visual style", path: "onigiri_reviewer_notification_mode", options: [["classic", "Pill"], ["minimal", "Compact"]] },
              { id: "notif_pos", type: "notification_position", path: "onigiri_reviewer_notification_position" },
              { id: "notif_dur", type: "slider", label: "Display duration", path: "onigiri_notification_duration_ms", min: 2000, max: 10000, step: 400, unit: " ms" },
              { id: "notif_silent", type: "toggle", label: "Mute non-critical game notifications during review", path: "onigiri_reviewer_silent_notifications" },
              { id: "notif_test", type: "action", label: "Send a live test notification", desc: "Previews the active anchor position on screen.", buttonText: "Test Toast", action: "notif:test" }
            ]
          },
          {
            id: "profile_lvl_sec", subtab: "profile_level", title: "Profile Level Source",
            fields: [
              { id: "profile_level_game", type: "profile_level_picker", path: "profile_level_game" }
            ]
          }
        ]
      },
      {
        needsPack: true, id: "nook_level", group: "games", navGroup: "Games", title: "Nook Level", icon: "sparkles",
        desc: "Onigiri-san's XP progression, Taiyaki Coins, Daily Special goal, and Mr. Taiyaki's Store.",
        sections: [
          {
            id: "nook_hero", title: "",
            fields: [
              { id: "nook_enable", type: "game_hero", title: "Enable Nook Level", desc: "Earn XP and Taiyaki Coins for every review, complete Daily Specials, and level up your cozy Nook.", path: "restaurant_level.enabled", thumb: "oni/assets/games/nook_folder/sushi/onigiri_stand.jpg", actionText: "Open Nook", action: "open:nook" }
            ]
          },
          {
            id: "nook_visibility", title: "Where to Display",
            fields: [
              { id: "nook_notifs", type: "toggle", label: "Level-up alerts", path: "restaurant_level.notifications_enabled" },
              { id: "nook_bar", type: "toggle", label: "Deck screen chip", path: "g_nook_profile_bar" },
              { id: "nook_page", type: "toggle", label: "Sidebar level card", path: "g_nook_profile_page" }
            ]
          },
          {
            id: "nook_goal", title: "Progression & Daily Special",
            fields: [
              { id: "nook_diff", type: "segmented", label: "XP Difficulty", path: "restaurant_level.difficulty", options: [["Apprendice", "Apprentice (1x)"], ["Chef", "Chef (1.2x)"], ["Master", "Master (1.5x)"]] },
              { id: "nook_target", type: "slider", label: "Daily Special card target", path: "restaurant_level.daily_special.target", min: 10, max: 300, step: 5, unit: " cards" },
              { id: "nook_name", type: "text", label: "Custom Nook Name (Unlocks at Lv 5)", path: "restaurant_level.name", placeholder: "Nook Level" },
              { id: "nook_store", type: "action", label: "Mr. Taiyaki's Store", desc: "Buy companions, badges, and themes with Taiyaki Coins.", buttonText: "Visit Store", action: "open:store" }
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
            id: "onigimon_dep", title: "Ankimon Add-on Status",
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
            id: "onigimon_scenes", title: "Scenario Backdrop",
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
              { id: "hex_name", type: "text", label: "Island name (Keys of the Island)", path: "hexagon_land.island_name", placeholder: "Hexagon Land" },
              { id: "hex_buy_keys", type: "action", label: "Keys of the Island (5,000 Hexagon Coins)", desc: "Permanent upgrade: earn +0.5 extra Hexagon Coin per review and unlock custom island naming.", buttonText: "Unlock Keys / Check", action: "hex:keys" }
            ]
          }
        ]
      },
      {
        needsPack: true, id: "bento_games", group: "games", navGroup: "Games", title: "Bento Games", icon: "grid",
        desc: "Partner & add-on powered mini-games. Install any supported add-on right inside Socrates.",
        sections: [
          {
            id: "bento_list", title: "Add-on Powered Games",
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
            id: "dango_rules", title: "Lock Behavior",
            fields: [
              { id: "dango_strict", type: "toggle", label: "Strict Self-Sabotage Lock (require 6-digit PIN instead of 3 attempts)", path: "focus_dango.self_sabotage" },
              { id: "dango_pin", type: "text", label: "6-digit Strict Lock PIN", path: "focus_dango.pin", placeholder: "e.g. 123456" },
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
            id: "mochi_cfg", title: "Schedule & Copy",
            fields: [
              { id: "mochi_interval", type: "slider", label: "Show every N reviews", path: "mochi_messages.interval", min: 3, max: 60, step: 1, unit: " cards" },
              { id: "mochi_msgs", type: "message_list", label: "Custom messages", path: "mochi_messages.messages", placeholder: "Add a Mochi affirmation..." }
            ]
          }
        ]
      },

      // ── SOCRATES ──────────────────────────────────────────────────────
      {
        id: "ai_tutor", group: "socrates", navGroup: "Neurogenesis", dataGroup: "AI", title: "AI & Tutor", icon: "sparkles",
        desc: "Zero-API local CLI sign-in providers, model & thinking effort, voice mode, and Tutor rules.",
        sections: [
          { id: "ai_tutor_slots", title: "AI Tutor & Voice", type: "socrates_slot", bundle: "ai_tutor" },
          {
            id: "tutor_rules_sec", title: "Tutor Rules & Offline Hints",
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
        desc: "FSRS-6 scheduling, Daily Plan, Backlog Rescue, Review Report, Spec Coverage, and Note Types.",
        sections: [
          { id: "studying_slots", title: "Studying & Collection Tools", type: "socrates_slot", bundle: "studying_fsrs" }
        ]
      },
      {
        needsPack: true, id: "addons", group: "socrates", navGroup: "Neurogenesis", title: "Add-ons & Extensions", icon: "plug",
        desc: "Install real Anki add-ons (Ankimon, Onigiri Kitchen, Focumon, Lofi Town, Senchado) directly into Socrates.",
        sections: [
          {
            id: "addons_manager_sec", title: "Installed & Supported Add-ons",
            fields: [
              { id: "addons_manager", type: "addons_manager" }
            ]
          }
        ]
      },
      {
        id: "data_backup", group: "socrates", navGroup: "Neurogenesis", dataGroup: "Data", title: "Data & Backup", icon: "database",
        desc: "Export .apkg packages, download JSON collection backups, restore backups, or reset.",
        sections: [
          { id: "data_slots", title: "Collection Data & Backups", type: "socrates_slot", bundle: "data_backup" }
        ]
      },
      {
        id: "app_updates", group: "socrates", navGroup: "Neurogenesis", title: "App Updates & About", icon: "download",
        desc: "Check for Neurogenesis desktop updates, build info, and credits.",
        sections: [
          { id: "updates_slots", title: "Updates & Credits", type: "socrates_slot", bundle: "app_updates" }
        ]
      }
    ];
  }

  G.OSROnigiriSettingsSchema = {
    GROUPS: GROUPS,
    LANGUAGES: LANGUAGES,
    IMMERSION_STEPS: IMMERSION_STEPS,
    SCENARIOS: SCENARIOS,
    buildPages: buildPages
  };
})(window);
