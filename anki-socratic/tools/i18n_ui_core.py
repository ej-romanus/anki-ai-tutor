#!/usr/bin/env python3
"""Interface phrases for the Language switcher (menus, sidebar, Settings, review
buttons, first-run tour) plus the rest of the interface from tools/i18n/ui_*.txt
(one phrase a line: English|es-ES|fr-FR|de-DE|pt-BR|ja-JP|zh-CN|ko-KR). Writes them into claude-app/oni/assets/i18n/<code>.json
under "__ui" (English phrase -> translation; "{n}" placeholders allowed).
Names (Hashi Notes, Focus Dango, Pomodoro, FSRS, AnkiWeb...) stay in English.

    python3 anki-socratic/tools/i18n_ui_core.py
"""
import json
import os

LANGS = ["es-ES", "fr-FR", "de-DE", "pt-BR", "ja-JP", "zh-CN", "ko-KR"]

# English: [Spanish, French, German, Portuguese (Brazil), Japanese, Chinese (Simplified), Korean]
UI = {
    # Settings sections
    "General & profile": ["General y perfil", "Général et profil", "Allgemein & Profil", "Geral e perfil", "一般とプロフィール", "常规与个人资料", "일반 및 프로필"],
    "Appearance & themes": ["Apariencia y temas", "Apparence et thèmes", "Darstellung & Designs", "Aparência e temas", "外観とテーマ", "外观与主题", "모양 및 테마"],
    "Studying & FSRS": ["Estudio y FSRS", "Étude et FSRS", "Lernen & FSRS", "Estudo e FSRS", "学習と FSRS", "学习与 FSRS", "학습 및 FSRS"],
    "AI tutor & voice": ["Tutor IA y voz", "Tuteur IA et voix", "KI-Tutor & Sprache", "Tutor IA e voz", "AI チューターと音声", "AI 导师与语音", "AI 튜터 및 음성"],
    "Sync & backup": ["Sincronización y copia", "Synchronisation et sauvegarde", "Sync & backup", "Sincronização e backup", "同期とバックアップ", "同步与备份", "동기화 및 백업"],
    "Focus & reminders": ["Concentración y avisos", "Concentration et rappels", "Fokus & Erinnerungen", "Foco e lembretes", "集中とリマインダー", "专注与提醒", "집중 및 알림"],
    "Optional extras": ["Extras opcionales", "Extras facultatifs", "Optionale Extras", "Extras opcionais", "オプション機能", "可选附加功能", "선택 기능"],
    # Settings pages
    "Profile": ["Perfil", "Profil", "Profil", "Perfil", "プロフィール", "个人资料", "프로필"],
    "Language": ["Idioma", "Langue", "Sprache", "Idioma", "言語", "语言", "언어"],
    "Main menu": ["Menú principal", "Menu principal", "Hauptmenü", "Menu principal", "メインメニュー", "主菜单", "메인 메뉴"],
    "Sidebar": ["Barra lateral", "Barre latérale", "Seitenleiste", "Barra lateral", "サイドバー", "侧边栏", "사이드바"],
    "Themes": ["Temas", "Thèmes", "Designs", "Temas", "テーマ", "主题", "테마"],
    "Appearance": ["Apariencia", "Apparence", "Darstellung", "Aparência", "外観", "外观", "모양"],
    "Gallery": ["Galería", "Galerie", "Galerie", "Galeria", "ギャラリー", "图库", "갤러리"],
    "Modes": ["Modos", "Modes", "Modi", "Modos", "モード", "模式", "모드"],
    "Reviewer": ["Repaso", "Révision", "Abfrage", "Revisão", "復習画面", "复习界面", "복습 화면"],
    "Overview & congrats": ["Resumen y felicitación", "Aperçu et félicitations", "Übersicht & Glückwunsch", "Visão geral e parabéns", "概要とお祝い", "概览与祝贺", "개요 및 축하"],
    "AI & tutor": ["IA y tutor", "IA et tuteur", "KI & Tutor", "IA e tutor", "AI とチューター", "AI 与导师", "AI 및 튜터"],
    "Sync": ["Sincronizar", "Synchroniser", "Synchronisieren", "Sincronizar", "同期", "同步", "동기화"],
    "Data & backup": ["Datos y copia", "Données et sauvegarde", "Daten & Backup", "Dados e backup", "データとバックアップ", "数据与备份", "데이터 및 백업"],
    "App updates & about": ["Actualizaciones e información", "Mises à jour et à propos", "Updates & Info", "Atualizações e sobre", "アップデートと情報", "更新与关于", "업데이트 및 정보"],
    "Gamification": ["Juegos", "Jeux", "Spiele", "Jogos", "ゲーム", "游戏化", "게임"],
    # Page descriptions
    "Your name, picture and level, and how they show in the sidebar.": ["Tu nombre, foto y nivel, y cómo aparecen en la barra lateral.", "Votre nom, votre photo et votre niveau, et leur affichage dans la barre latérale.", "Dein Name, Bild und Level und wie sie in der Seitenleiste erscheinen.", "Seu nome, foto e nível, e como aparecem na barra lateral.", "名前・写真・レベルと、サイドバーでの表示。", "你的名字、头像和等级，以及它们在侧边栏中的显示方式。", "이름, 사진, 레벨과 사이드바 표시 방식."],
    "The language of menus, buttons and Settings.": ["El idioma de los menús, botones y ajustes.", "La langue des menus, des boutons et des réglages.", "Die Sprache von Menüs, Schaltflächen und Einstellungen.", "O idioma dos menus, botões e configurações.", "メニュー、ボタン、設定の言語。", "菜单、按钮和设置使用的语言。", "메뉴, 버튼, 설정의 언어."],
    "What Home shows: greeting, deck counts, heatmap and charts.": ["Lo que muestra Inicio: saludo, recuentos de mazos, mapa de actividad y gráficos.", "Ce qu'affiche l'accueil : message, compteurs des paquets, carte d'activité et graphiques.", "Was die Startseite zeigt: Begrüßung, Stapelzahlen, Aktivitätskarte und Diagramme.", "O que o Início mostra: saudação, contagens dos baralhos, mapa de atividade e gráficos.", "ホームに表示する内容：あいさつ、デッキの枚数、ヒートマップ、グラフ。", "主页显示的内容：问候语、牌组计数、热力图和图表。", "홈에 표시할 내용: 인사말, 덱 개수, 히트맵, 차트."],
    "Which side the sidebar sits on and what it shows.": ["En qué lado está la barra lateral y qué muestra.", "De quel côté se trouve la barre latérale et ce qu'elle affiche.", "Auf welcher Seite die Seitenleiste ist und was sie zeigt.", "Em que lado fica a barra lateral e o que ela mostra.", "サイドバーの位置と表示内容。", "侧边栏的位置和显示内容。", "사이드바 위치와 표시 내용."],
    "Ready-made colour palettes, plus importing and exporting your own.": ["Paletas de colores listas, y para importar y exportar las tuyas.", "Palettes de couleurs prêtes à l'emploi, et import/export des vôtres.", "Fertige Farbpaletten sowie Import und Export eigener Paletten.", "Paletas de cores prontas, além de importar e exportar as suas.", "既製のカラーパレットと、自作パレットの読み込み・書き出し。", "现成的配色方案，以及导入和导出你自己的配色。", "기본 색상 팔레트와 내 팔레트 가져오기·내보내기."],
    "Colours, wallpaper, corner roundness, glass and fonts.": ["Colores, fondo, redondeo de esquinas, cristal y fuentes.", "Couleurs, fond d'écran, arrondi des coins, verre et polices.", "Farben, Hintergrund, Eckenrundung, Glas und Schriften.", "Cores, papel de parede, arredondamento dos cantos, vidro e fontes.", "色、壁紙、角の丸み、ガラス効果、フォント。", "颜色、壁纸、圆角、玻璃效果和字体。", "색상, 배경화면, 모서리 둥글기, 유리 효과, 글꼴."],
    "Pictures you've uploaded for your profile and backgrounds.": ["Imágenes que has subido para tu perfil y fondos.", "Images importées pour votre profil et vos fonds.", "Bilder, die du für Profil und Hintergründe hochgeladen hast.", "Imagens que você enviou para o perfil e os fundos.", "プロフィールや背景用にアップロードした画像。", "你为个人资料和背景上传的图片。", "프로필과 배경용으로 올린 사진."],
    "How much of the review screen stays on show while you study.": ["Cuánto de la pantalla de repaso queda a la vista mientras estudias.", "Ce qui reste visible sur l'écran de révision pendant l'étude.", "Wie viel vom Abfragebildschirm beim Lernen sichtbar bleibt.", "Quanto da tela de revisão fica visível enquanto você estuda.", "学習中に復習画面をどこまで表示するか。", "学习时复习界面显示多少内容。", "학습 중 복습 화면에 무엇을 표시할지."],
    "Scheduling, daily limits, the study plan and collection tools.": ["Programación, límites diarios, plan de estudio y herramientas de la colección.", "Planification, limites quotidiennes, plan d'étude et outils de collection.", "Planung, Tageslimits, Lernplan und Sammlungswerkzeuge.", "Agendamento, limites diários, plano de estudo e ferramentas da coleção.", "スケジュール、1日の上限、学習計画、コレクションのツール。", "排程、每日上限、学习计划和收藏工具。", "일정, 하루 한도, 학습 계획, 컬렉션 도구."],
    "How cards look while you review, flag names and colours, and the progress bar.": ["Cómo se ven las tarjetas al repasar, nombres y colores de las marcas, y la barra de progreso.", "L'aspect des cartes en révision, les noms et couleurs des drapeaux et la barre de progression.", "Wie Karten beim Abfragen aussehen, Markierungsnamen und -farben und der Fortschrittsbalken.", "Como os cartões aparecem na revisão, nomes e cores das marcações e a barra de progresso.", "復習中のカードの見た目、フラグの名前と色、進捗バー。", "复习时卡片的外观、旗标名称和颜色，以及进度条。", "복습 중 카드 모양, 깃발 이름과 색상, 진행 막대."],
    "Customize deck overview notices and the congratulations screen.": ["Personaliza los avisos del resumen del mazo y la pantalla de felicitación.", "Personnalisez les messages d'aperçu des paquets et l'écran de félicitations.", "Passe Stapelübersicht und Glückwunschbildschirm an.", "Personalize os avisos da visão geral do baralho e a tela de parabéns.", "デッキ概要の表示とお祝い画面をカスタマイズします。", "自定义牌组概览提示和祝贺界面。", "덱 개요 알림과 축하 화면을 설정합니다."],
    "Quick notes, on their own or linked to a card.": ["Notas rápidas, sueltas o vinculadas a una tarjeta.", "Notes rapides, seules ou liées à une carte.", "Schnelle Notizen, einzeln oder mit einer Karte verknüpft.", "Notas rápidas, avulsas ou ligadas a um cartão.", "単独またはカードに紐づけたクイックメモ。", "快速笔记，可单独使用或关联到卡片。", "단독으로 또는 카드에 연결해 쓰는 빠른 메모."],
    "Which AI the tutor uses, how hard it thinks, voice, and its rules.": ["Qué IA usa el tutor, cuánto razona, la voz y sus reglas.", "L'IA utilisée par le tuteur, son niveau de réflexion, la voix et ses règles.", "Welche KI der Tutor nutzt, wie gründlich er denkt, Sprache und Regeln.", "Qual IA o tutor usa, quanto ele pensa, voz e regras.", "チューターが使う AI、思考の深さ、音声、ルール。", "导师使用的 AI、思考深度、语音及规则。", "튜터가 쓰는 AI, 사고 깊이, 음성, 규칙."],
    "Keep your collection in step with Anki: AnkiWeb, AnkiConnect, AnkiMCP or a .colpkg file.": ["Mantén tu colección al día con Anki: AnkiWeb, AnkiConnect, AnkiMCP o un archivo .colpkg.", "Gardez votre collection en phase avec Anki : AnkiWeb, AnkiConnect, AnkiMCP ou un fichier .colpkg.", "Halte deine Sammlung mit Anki abgeglichen: AnkiWeb, AnkiConnect, AnkiMCP oder eine .colpkg-Datei.", "Mantenha sua coleção em dia com o Anki: AnkiWeb, AnkiConnect, AnkiMCP ou um arquivo .colpkg.", "コレクションを Anki と同期：AnkiWeb、AnkiConnect、AnkiMCP、または .colpkg ファイル。", "让你的收藏与 Anki 保持同步：AnkiWeb、AnkiConnect、AnkiMCP 或 .colpkg 文件。", "컬렉션을 Anki와 맞춥니다: AnkiWeb, AnkiConnect, AnkiMCP 또는 .colpkg 파일."],
    "Export decks, back up and restore your collection, or start over.": ["Exporta mazos, haz copias y restaura tu colección, o empieza de cero.", "Exportez des paquets, sauvegardez et restaurez votre collection, ou recommencez.", "Stapel exportieren, Sammlung sichern und wiederherstellen oder neu anfangen.", "Exporte baralhos, faça backup e restaure sua coleção, ou recomece.", "デッキの書き出し、コレクションのバックアップと復元、または初期化。", "导出牌组、备份和恢复收藏，或重新开始。", "덱 내보내기, 컬렉션 백업·복원 또는 처음부터 시작."],
    "Updates for the desktop apps, the build you're running, and credits.": ["Actualizaciones de las apps de escritorio, la versión que usas y los créditos.", "Mises à jour des applis de bureau, la version utilisée et les crédits.", "Updates der Desktop-Apps, deine Version und Danksagungen.", "Atualizações dos apps de desktop, a versão que você usa e créditos.", "デスクトップアプリの更新、実行中のビルド、クレジット。", "桌面应用更新、当前版本和致谢。", "데스크톱 앱 업데이트, 실행 중인 빌드, 크레딧."],
    "Focus and break lengths, chimes, and the timer on the review screen.": ["Duración de concentración y descansos, avisos sonoros y el temporizador en el repaso.", "Durées de concentration et de pause, carillons et minuteur à l'écran de révision.", "Fokus- und Pausenlängen, Töne und der Timer beim Abfragen.", "Duração de foco e pausas, sons e o cronômetro na tela de revisão.", "集中と休憩の長さ、チャイム、復習画面のタイマー。", "专注和休息时长、提示音以及复习界面的计时器。", "집중·휴식 시간, 알림음, 복습 화면 타이머."],
    "Optional games, review pop-ups and what your level counts.": ["Juegos opcionales, avisos durante el repaso y qué cuenta tu nivel.", "Jeux facultatifs, fenêtres de révision et ce que compte votre niveau.", "Optionale Spiele, Hinweise beim Abfragen und was dein Level zählt.", "Jogos opcionais, avisos na revisão e o que seu nível conta.", "オプションのゲーム、復習中のポップアップ、レベルの基準。", "可选游戏、复习弹窗以及等级的计算方式。", "선택 게임, 복습 팝업, 레벨 기준."],
    # Section titles
    "Study focus": ["Concentración", "Concentration", "Lernfokus", "Foco no estudo", "学習フォーカス", "学习专注", "학습 집중"],
    "Window": ["Ventana", "Fenêtre", "Fenster", "Janela", "ウインドウ", "窗口", "창"],
    "Sync with Anki": ["Sincronizar con Anki", "Synchroniser avec Anki", "Mit Anki synchronisieren", "Sincronizar com o Anki", "Anki と同期", "与 Anki 同步", "Anki와 동기화"],
    "What else to sync": ["Qué más sincronizar", "Quoi d'autre synchroniser", "Was noch synchronisiert wird", "O que mais sincronizar", "その他の同期対象", "其他同步内容", "추가 동기화 항목"],
    "Notifications": ["Notificaciones", "Notifications", "Benachrichtigungen", "Notificações", "通知", "通知", "알림"],
    "Games pack": ["Paquete de juegos", "Pack de jeux", "Spielepaket", "Pacote de jogos", "ゲームパック", "游戏包", "게임 팩"],
    "Reset": ["Restablecer", "Réinitialiser", "Zurücksetzen", "Redefinir", "リセット", "重置", "초기화"],
    "Widgets": ["Widgets", "Widgets", "Widgets", "Widgets", "ウィジェット", "小组件", "위젯"],
    # Modes
    "Standard": ["Estándar", "Standard", "Standard", "Padrão", "標準", "标准", "기본"],
    "Calm": ["Tranquilo", "Calme", "Ruhig", "Calmo", "落ち着き", "平静", "차분"],
    "Everything on the review screen stays in view.": ["Todo lo de la pantalla de repaso sigue a la vista.", "Tout l'écran de révision reste visible.", "Alles auf dem Abfragebildschirm bleibt sichtbar.", "Tudo na tela de revisão continua visível.", "復習画面のすべてを表示したままにします。", "复习界面上的所有内容都保持可见。", "복습 화면의 모든 것이 그대로 보입니다."],
    "Counts and the progress bar fade back so the card stands out.": ["Los recuentos y la barra de progreso se atenúan para que destaque la tarjeta.", "Les compteurs et la barre de progression s'estompent pour mettre la carte en avant.", "Zähler und Fortschrittsbalken treten zurück, damit die Karte hervorsticht.", "As contagens e a barra de progresso ficam suaves para o cartão se destacar.", "枚数と進捗バーを控えめにして、カードを目立たせます。", "计数和进度条变淡，让卡片更突出。", "개수와 진행 막대가 흐려져 카드가 돋보입니다."],
    "Only the card and your answer. The top bar returns when you point at it.": ["Solo la tarjeta y tu respuesta. La barra superior vuelve al señalarla.", "Seulement la carte et votre réponse. La barre du haut revient quand vous la pointez.", "Nur die Karte und deine Antwort. Die obere Leiste erscheint, wenn du darauf zeigst.", "Só o cartão e sua resposta. A barra superior volta quando você aponta para ela.", "カードと解答だけ。上部バーはポインタを合わせると戻ります。", "只显示卡片和你的回答。指向顶部栏时它会重新出现。", "카드와 답만 보입니다. 위쪽 막대는 가리키면 다시 나타납니다."],
    "Hide the window title bar": ["Ocultar la barra de título", "Masquer la barre de titre", "Titelleiste ausblenden", "Ocultar a barra de título", "ウインドウのタイトルバーを隠す", "隐藏窗口标题栏", "창 제목 표시줄 숨기기"],
    # Settings chrome
    "Simple": ["Sencillo", "Simple", "Einfach", "Simples", "シンプル", "简洁", "간단히"],
    "Advanced": ["Avanzado", "Avancé", "Erweitert", "Avançado", "詳細", "高级", "고급"],
    "Auto-saved": ["Guardado automático", "Enregistré automatiquement", "Automatisch gespeichert", "Salvo automaticamente", "自動保存", "已自动保存", "자동 저장됨"],
    "Saved": ["Guardado", "Enregistré", "Gespeichert", "Salvo", "保存しました", "已保存", "저장됨"],
    "Search settings…": ["Buscar ajustes…", "Rechercher dans les réglages…", "Einstellungen durchsuchen…", "Pesquisar configurações…", "設定を検索…", "搜索设置…", "설정 검색…"],
    "Inbox": ["Bandeja de entrada", "Boîte de réception", "Eingang", "Caixa de entrada", "受信箱", "收件箱", "받은 편지함"],
    "Warm up": ["Calentamiento", "Échauffement", "Aufwärmen", "Aquecimento", "ウォームアップ", "热身", "워밍업"],
    "Cool-Down": ["Repaso final", "Retour au calme", "Ausklang", "Desaquecimento", "クールダウン", "放松", "쿨다운"],
    "Search settings": ["Buscar ajustes", "Rechercher dans les réglages", "Einstellungen durchsuchen", "Pesquisar configurações", "設定を検索", "搜索设置", "설정 검색"],
    "Settings category": ["Categoría de ajustes", "Catégorie de réglages", "Einstellungsbereich", "Categoria de configurações", "設定のカテゴリ", "设置类别", "설정 분류"],
    # Sidebar and navigation
    "Your profile": ["Tu perfil", "Votre profil", "Dein Profil", "Seu perfil", "あなたのプロフィール", "你的资料", "내 프로필"],
    "Level {n}": ["Nivel {n}", "Niveau {n}", "Level {n}", "Nível {n}", "レベル {n}", "等级 {n}", "레벨 {n}"],
    "Collapse sidebar": ["Contraer barra lateral", "Réduire la barre latérale", "Seitenleiste einklappen", "Recolher barra lateral", "サイドバーを折りたたむ", "收起侧边栏", "사이드바 접기"],
    "Sidebar shortcuts": ["Accesos de la barra lateral", "Raccourcis de la barre latérale", "Seitenleisten-Kurzbefehle", "Atalhos da barra lateral", "サイドバーのショートカット", "侧边栏快捷方式", "사이드바 바로가기"],
    "Decks": ["Mazos", "Paquets", "Stapel", "Baralhos", "デッキ", "牌组", "덱"],
    "Add": ["Añadir", "Ajouter", "Hinzufügen", "Adicionar", "追加", "添加", "추가"],
    "Browse": ["Explorar", "Parcourir", "Durchsuchen", "Explorar", "閲覧", "浏览", "탐색"],
    "Stats": ["Estadísticas", "Statistiques", "Statistiken", "Estatísticas", "統計", "统计", "통계"],
    "Exam practice": ["Práctica de examen", "Entraînement à l'examen", "Prüfungsübung", "Prática de prova", "試験練習", "考试练习", "시험 연습"],
    "Settings": ["Ajustes", "Réglages", "Einstellungen", "Configurações", "設定", "设置", "설정"],
    "Reading": ["Lectura", "Lecture", "Lesen", "Leitura", "読書", "阅读", "읽기"],
    "More": ["Más", "Plus", "Mehr", "Mais", "その他", "更多", "더보기"],
    "To study today": ["Para estudiar hoy", "À étudier aujourd'hui", "Heute zu lernen", "Para estudar hoje", "今日の学習", "今日待学", "오늘 학습할 카드"],
    "cards": ["tarjetas", "cartes", "Karten", "cartões", "枚", "张卡片", "장"],
    "Open command palette": ["Abrir la paleta de comandos", "Ouvrir la palette de commandes", "Befehlspalette öffnen", "Abrir a paleta de comandos", "コマンドパレットを開く", "打开命令面板", "명령 팔레트 열기"],
    "Search anything…": ["Buscar cualquier cosa…", "Rechercher…", "Alles durchsuchen…", "Pesquisar qualquer coisa…", "何でも検索…", "搜索任何内容…", "무엇이든 검색…"],
    "New deck": ["Nuevo mazo", "Nouveau paquet", "Neuer Stapel", "Novo baralho", "新しいデッキ", "新建牌组", "새 덱"],
    "Name a deck…": ["Nombre del mazo…", "Nom du paquet…", "Stapelname…", "Nome do baralho…", "デッキ名…", "牌组名称…", "덱 이름…"],
    "Import file": ["Importar archivo", "Importer un fichier", "Datei importieren", "Importar arquivo", "ファイルを読み込む", "导入文件", "파일 가져오기"],
    "Tasks": ["Tareas", "Tâches", "Aufgaben", "Tarefas", "タスク", "任务", "할 일"],
    "Add task": ["Añadir tarea", "Ajouter une tâche", "Aufgabe hinzufügen", "Adicionar tarefa", "タスクを追加", "添加任务", "할 일 추가"],
    "New task…": ["Nueva tarea…", "Nouvelle tâche…", "Neue Aufgabe…", "Nova tarefa…", "新しいタスク…", "新任务…", "새 할 일…"],
    "No tasks yet.": ["Aún no hay tareas.", "Aucune tâche pour l'instant.", "Noch keine Aufgaben.", "Nenhuma tarefa ainda.", "タスクはまだありません。", "还没有任务。", "아직 할 일이 없습니다."],
    "Active cards": ["Tarjetas activas", "Cartes actives", "Aktive Karten", "Cartões ativos", "アクティブなカード", "活跃卡片", "활성 카드"],
    "Active cards by state": ["Tarjetas activas por estado", "Cartes actives par état", "Aktive Karten nach Status", "Cartões ativos por estado", "状態別のアクティブなカード", "按状态划分的活跃卡片", "상태별 활성 카드"],
    "New": ["Nuevas", "Nouvelles", "Neu", "Novos", "新規", "新卡片", "새 카드"],
    "Learning": ["Aprendiendo", "En apprentissage", "Lernen", "Aprendendo", "学習中", "学习中", "학습 중"],
    "Relearning": ["Reaprendiendo", "Réapprentissage", "Neu lernen", "Reaprendendo", "再学習", "重新学习", "재학습"],
    "Young": ["Recientes", "Jeunes", "Jung", "Recentes", "若い", "新近", "어린 카드"],
    "Mature": ["Maduras", "Matures", "Ausgereift", "Maduros", "成熟", "成熟", "성숙"],
    "{state}: {n} cards — click to browse": ["{state}: {n} tarjetas — haz clic para verlas", "{state} : {n} cartes — cliquez pour parcourir", "{state}: {n} Karten — zum Durchsuchen klicken", "{state}: {n} cartões — clique para explorar", "{state}：{n} 枚 — クリックで閲覧", "{state}：{n} 张卡片 — 点击浏览", "{state}: {n}장 — 클릭해서 보기"],
    "Progress": ["Progreso", "Progression", "Fortschritt", "Progresso", "進捗", "进度", "진행"],
    "d streak": ["d de racha", "j de série", "T Serie", "d seguidos", "日連続", "天连续", "일 연속"],
    "{n} days ago": ["hace {n} días", "il y a {n} jours", "vor {n} Tagen", "há {n} dias", "{n} 日前", "{n} 天前", "{n}일 전"],
    "Today": ["Hoy", "Aujourd'hui", "Heute", "Hoje", "今日", "今天", "오늘"],
    "Link to Anki": ["Vincular con Anki", "Lier à Anki", "Mit Anki verbinden", "Vincular ao Anki", "Anki と連携", "关联 Anki", "Anki 연결"],
    "{n} cards": ["{n} tarjetas", "{n} cartes", "{n} Karten", "{n} cartões", "{n} 枚", "{n} 张卡片", "{n}장"],
    # Review screen
    "Show answer": ["Mostrar respuesta", "Afficher la réponse", "Antwort zeigen", "Mostrar resposta", "答えを表示", "显示答案", "정답 보기"],
    "Again": ["Otra vez", "À revoir", "Nochmal", "De novo", "もう一度", "重来", "다시"],
    "Hard": ["Difícil", "Difficile", "Schwer", "Difícil", "難しい", "困难", "어려움"],
    "Good": ["Bien", "Correct", "Gut", "Bom", "正解", "良好", "좋음"],
    "Easy": ["Fácil", "Facile", "Einfach", "Fácil", "簡単", "简单", "쉬움"],
    "Sure": ["Seguro", "Sûr", "Sicher", "Certeza", "確信", "确定", "확신"],
    "Unsure": ["Dudoso", "Pas sûr", "Unsicher", "Incerto", "自信なし", "不确定", "불확실"],
    "Guess": ["Adivinando", "Au hasard", "Geraten", "Chute", "推測", "猜测", "추측"],
    "Ask the tutor": ["Preguntar al tutor", "Demander au tuteur", "Tutor fragen", "Perguntar ao tutor", "チューターに聞く", "询问导师", "튜터에게 묻기"],
    "Back to decks": ["Volver a los mazos", "Retour aux paquets", "Zurück zu den Stapeln", "Voltar aos baralhos", "デッキに戻る", "返回牌组", "덱으로 돌아가기"],
    # Common buttons
    "Cancel": ["Cancelar", "Annuler", "Abbrechen", "Cancelar", "キャンセル", "取消", "취소"],
    "Save": ["Guardar", "Enregistrer", "Speichern", "Salvar", "保存", "保存", "저장"],
    "Done": ["Listo", "Terminé", "Fertig", "Concluído", "完了", "完成", "완료"],
    "Delete": ["Eliminar", "Supprimer", "Löschen", "Excluir", "削除", "删除", "삭제"],
    "Close": ["Cerrar", "Fermer", "Schließen", "Fechar", "閉じる", "关闭", "닫기"],
    "Next": ["Siguiente", "Suivant", "Weiter", "Próximo", "次へ", "下一步", "다음"],
    "Back": ["Atrás", "Retour", "Zurück", "Voltar", "戻る", "返回", "뒤로"],
    "Skip": ["Omitir", "Passer", "Überspringen", "Pular", "スキップ", "跳过", "건너뛰기"],
    # First-run tour
    "Welcome to Neurogenesis": ["Bienvenido a Neurogenesis", "Bienvenue dans Neurogenesis", "Willkommen bei Neurogenesis", "Boas-vindas ao Neurogenesis", "Neurogenesis へようこそ", "欢迎使用 Neurogenesis", "Neurogenesis에 오신 것을 환영합니다"],
    "A one-minute tour": ["Un recorrido de un minuto", "Une visite d'une minute", "Eine Tour in einer Minute", "Um tour de um minuto", "1 分間のツアー", "一分钟导览", "1분 둘러보기"],
    "Step {n} of {m}": ["Paso {n} de {m}", "Étape {n} sur {m}", "Schritt {n} von {m}", "Passo {n} de {m}", "ステップ {n}/{m}", "第 {n} 步，共 {m} 步", "{m}단계 중 {n}단계"],
    "Start studying": ["Empezar a estudiar", "Commencer à étudier", "Mit dem Lernen beginnen", "Começar a estudar", "学習を始める", "开始学习", "학습 시작"],
    "Open Sync settings": ["Abrir ajustes de sincronización", "Ouvrir les réglages de synchronisation", "Sync-Einstellungen öffnen", "Abrir configurações de sincronização", "同期の設定を開く", "打开同步设置", "동기화 설정 열기"],
    "Study what's due": ["Estudia lo pendiente", "Étudiez ce qui est dû", "Lerne, was fällig ist", "Estude o que está pendente", "期限のカードを学習", "学习到期卡片", "복습할 카드 학습"],
    "Explain it to the tutor": ["Explícaselo al tutor", "Expliquez-le au tuteur", "Erkläre es dem Tutor", "Explique para o tutor", "チューターに説明する", "向导师解释", "튜터에게 설명하기"],
    "Grade honestly": ["Califica con sinceridad", "Notez honnêtement", "Bewerte ehrlich", "Avalie com sinceridade", "正直に評価する", "诚实评分", "솔직하게 평가하기"],
    "Keep Anki in sync": ["Mantén Anki sincronizado", "Gardez Anki synchronisé", "Halte Anki synchron", "Mantenha o Anki sincronizado", "Anki と同期しておく", "与 Anki 保持同步", "Anki와 동기화 유지"],
    "Pick a deck on Home and press Study. FSRS brings each card back just before you'd forget it, so a short daily session is enough.": [
        "Elige un mazo en Inicio y pulsa Estudiar. FSRS te devuelve cada tarjeta justo antes de que la olvides, así que basta con una sesión corta al día.",
        "Choisissez un paquet sur l'accueil et appuyez sur Étudier. FSRS ramène chaque carte juste avant que vous l'oubliiez : une courte séance par jour suffit.",
        "Wähle auf der Startseite einen Stapel und tippe auf Lernen. FSRS zeigt jede Karte kurz bevor du sie vergessen würdest, daher reicht eine kurze tägliche Sitzung.",
        "Escolha um baralho no Início e toque em Estudar. O FSRS traz cada cartão de volta pouco antes de você esquecê-lo, então uma sessão curta por dia basta.",
        "ホームでデッキを選び、学習を押します。FSRS は忘れる直前にカードを出すので、毎日短い時間で十分です。",
        "在主页选择一个牌组并点按学习。FSRS 会在你快要忘记时再次展示每张卡片，所以每天学一小会儿就够了。",
        "홈에서 덱을 고르고 학습을 누르세요. FSRS가 잊기 직전에 카드를 다시 보여 주므로 매일 짧게 공부하면 충분합니다."],
    "On a card, answer in your own words. The tutor asks direct follow-up questions until it can tell whether you really understand, then suggests a grade.": [
        "En una tarjeta, responde con tus propias palabras. El tutor hace preguntas directas hasta saber si de verdad lo entiendes y luego sugiere una calificación.",
        "Sur une carte, répondez avec vos propres mots. Le tuteur pose des questions directes jusqu'à savoir si vous avez vraiment compris, puis propose une note.",
        "Antworte auf einer Karte in eigenen Worten. Der Tutor stellt direkte Rückfragen, bis er weiß, ob du es wirklich verstehst, und schlägt dann eine Bewertung vor.",
        "Em um cartão, responda com suas palavras. O tutor faz perguntas diretas até saber se você realmente entendeu e então sugere uma avaliação.",
        "カードでは自分の言葉で答えます。チューターは本当に理解しているか分かるまで質問し、評価を提案します。",
        "在卡片上用自己的话作答。导师会直接追问，直到能判断你是否真正理解，然后建议一个评分。",
        "카드에서 자기 말로 답하세요. 튜터는 정말 이해했는지 알 때까지 질문한 뒤 평가를 제안합니다."],
    "Press Again, Hard, Good or Easy (keys 1 to 4). The button you press is what schedules the card, so pick the one that matches how well you recalled it.": [
        "Pulsa Otra vez, Difícil, Bien o Fácil (teclas 1 a 4). El botón que pulses programa la tarjeta, así que elige el que refleje lo bien que la recordaste.",
        "Appuyez sur À revoir, Difficile, Correct ou Facile (touches 1 à 4). C'est ce bouton qui planifie la carte : choisissez celui qui reflète votre rappel.",
        "Tippe auf Nochmal, Schwer, Gut oder Einfach (Tasten 1 bis 4). Diese Taste plant die Karte, wähle also die, die zu deiner Erinnerung passt.",
        "Toque em De novo, Difícil, Bom ou Fácil (teclas 1 a 4). O botão escolhido agenda o cartão, então escolha o que reflete o quanto você lembrou.",
        "もう一度・難しい・正解・簡単（キー 1〜4）を押します。押したボタンで次の出題が決まるので、思い出せた度合いに合うものを選びましょう。",
        "点按重来、困难、良好或简单（按键 1 到 4）。你按的按钮决定卡片的排程，所以请选择与回忆程度相符的那个。",
        "다시, 어려움, 좋음, 쉬움(키 1~4)을 누르세요. 누른 버튼이 다음 일정을 정하니 기억한 정도에 맞게 고르세요."],
    "Settings > Sync links AnkiWeb, AnkiConnect or a .colpkg file, so your reviews and new cards reach Anki on your other devices.": [
        "Ajustes > Sincronizar conecta AnkiWeb, AnkiConnect o un archivo .colpkg para que tus repasos y tarjetas nuevas lleguen a Anki en tus otros dispositivos.",
        "Réglages > Synchroniser relie AnkiWeb, AnkiConnect ou un fichier .colpkg pour que vos révisions et nouvelles cartes arrivent dans Anki sur vos autres appareils.",
        "Einstellungen > Synchronisieren verbindet AnkiWeb, AnkiConnect oder eine .colpkg-Datei, damit Abfragen und neue Karten Anki auf deinen anderen Geräten erreichen.",
        "Configurações > Sincronizar conecta AnkiWeb, AnkiConnect ou um arquivo .colpkg para suas revisões e novos cartões chegarem ao Anki nos outros dispositivos.",
        "設定 > 同期 で AnkiWeb、AnkiConnect、または .colpkg ファイルにつなぐと、復習と新しいカードが他の端末の Anki に届きます。",
        "在 设置 > 同步 中关联 AnkiWeb、AnkiConnect 或 .colpkg 文件，你的复习记录和新卡片就会同步到其他设备上的 Anki。",
        "설정 > 동기화에서 AnkiWeb, AnkiConnect 또는 .colpkg 파일을 연결하면 복습 기록과 새 카드가 다른 기기의 Anki에 전달됩니다."],
}


def load_extra(here):
    """Rows from tools/i18n/ui_*.txt; the phrases above win where both have one."""
    import glob, re
    extra, bad = {}, []
    for path in sorted(glob.glob(os.path.join(here, "i18n", "ui_*.txt"))):
        with open(path, encoding="utf-8") as f:
            for no, line in enumerate(f, 1):
                line = line.rstrip("\n")
                if not line.strip() or line.startswith("#"):
                    continue
                cols = line.split("|")
                where = "%s:%d" % (os.path.basename(path), no)
                if len(cols) != 1 + len(LANGS):
                    bad.append(where + " has %d columns" % len(cols)); continue
                want = sorted(set(re.findall(r"\{\w+\}", cols[0])))
                for c in cols[1:]:
                    if sorted(set(re.findall(r"\{\w+\}", c))) != want:
                        bad.append(where + " placeholders differ: " + c[:60])
                extra[cols[0]] = cols[1:]
    if bad:
        raise SystemExit("\n".join(bad))
    return extra


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    rows = load_extra(here)
    rows.update(UI)
    out_dir = os.path.join(here, "..", "claude-app", "oni", "assets", "i18n")
    for i, code in enumerate(LANGS):
        path = os.path.join(out_dir, code + ".json")
        table = {}
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                table = json.load(f)
        table["__ui"] = {en: row[i] for en, row in rows.items()}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(table, f, ensure_ascii=False, indent=1, sort_keys=True)
            f.write("\n")
        print(code, len(table["__ui"]), "phrases")


if __name__ == "__main__":
    main()
