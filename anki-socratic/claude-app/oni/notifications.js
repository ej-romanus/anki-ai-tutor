(function () {
    if (window.OnigiriNotifications) {
        return;
    }

    const STACK_ID = "onigiri-notification-stack";
    const SHADOW_HOST_ID = "onigiri-notification-shadow-host";
    const SHADOW_STYLE_ID = "onigiri-notification-shadow-style";
    const CARD_VISIBLE_CLASS = "is-visible";
    const DEFAULT_DURATION = 5200;

    function assetUrl(rel) {
        try {
            var host = window.OSRHostWin || window.parent || window;
            if (host.OSROnigiri && typeof host.OSROnigiri.assetUrl === "function") {
                return host.OSROnigiri.assetUrl(rel);
            }
        } catch (e) {}
        return rel;
    }

    function mochiIconUrl() {
        return assetUrl("oni/assets/games/mochi_messenger.webp");
    }

    // Notifications draw a Lucide glyph from oni/icons.js (the app's one
    // icon set). Older callers, and the games pack, still pass an emoji:
    // each maps to the closest glyph, so no emoji reaches the screen.
    const EMOJI_ICONS = {
        "🍅": "timer", "🍙": "brain", "🔑": "key-round", "🧩": "puzzle", "⚠️": "triangle-exclamation-point", "⚠": "triangle-exclamation-point",
        "🗑️": "trash", "🗑": "trash", "🎮": "gamepad-2", "🎨": "palette", "📦": "package", "🖼️": "image", "🖼": "image",
        "🐾": "paw-print", "⭐": "star", "★": "star", "🎉": "sparkles", "✨": "sparkles", "🏆": "trophy", "🏅": "trophy",
        "🔥": "flame", "⚡": "zap", "📌": "pin", "📝": "notebook-pen", "⏱": "timer", "🥐": "shopping-basket", "☕": "timer",
        "🍱": "cooking-pot", "🎁": "sparkles", "🎂": "sparkles", "🪙": "circle-dot", "✅": "circle-check", "❌": "x"
    };
    function iconName(data) {
        const name = data && (data.iconName || data.icon);
        if (!name || name === "On") return "brain";
        if (window.OSRIcon && window.OSRIcon.has(name)) return name;
        return EMOJI_ICONS[name] || EMOJI_ICONS[String(name).replace(/\uFE0F/g, "")] || "brain";
    }
    function defaultIconImage() { return null; }

    const pendingQueue = [];
    let domReady = document.readyState !== "loading" && !!document.body;

    function reviewerIsolationEnabled() {
        return window.onigiriIsReviewerCardWebview === true;
    }

    function isNightMode() {
        const root = document.documentElement;
        const body = document.body;
        if (root && (root.getAttribute("data-rf-theme") === "dark" || root.getAttribute("data-theme") === "dark")) {
            return true;
        }
        if (root && (root.getAttribute("data-rf-theme") === "light" || root.getAttribute("data-theme") === "light")) {
            return false;
        }
        if ([root, body].some((el) => el && (
            el.classList.contains("night-mode") ||
            el.classList.contains("nightMode") ||
            el.classList.contains("night_mode")
        ))) return true;
        try {
            return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
        } catch (e) {
            return false;
        }
    }

    function positionCssFor(pos) {
        const topOffset = "calc(var(--rf-reviewer-header-offset, 0px) + 12px)";
        let rules = "top: auto; bottom: auto; left: auto; right: auto; transform: none; ";
        if (pos === "top-left") {
            rules += "top: " + topOffset + "; left: 20px; align-items: flex-start; flex-direction: column;";
        } else if (pos === "top-center") {
            rules += "top: " + topOffset + "; left: 50%; transform: translateX(-50%); align-items: center; flex-direction: column;";
        } else if (pos === "bottom-left") {
            rules += "bottom: 20px; left: 20px; align-items: flex-start; flex-direction: column-reverse;";
        } else if (pos === "bottom-center") {
            rules += "bottom: 20px; left: 50%; transform: translateX(-50%); align-items: center; flex-direction: column-reverse;";
        } else if (pos === "bottom-right") {
            rules += "bottom: 20px; right: 20px; align-items: flex-end; flex-direction: column-reverse;";
        } else {
            rules += "top: " + topOffset + "; right: 20px; align-items: flex-end; flex-direction: column;";
        }
        return ".onigiri-notification-stack { " + rules + " }";
    }

    function readConfig() {
        try {
            var host = window.OSRHostWin || window.parent || window;
            if (host.OSROnigiri && typeof host.OSROnigiri.getConfig === "function") {
                return host.OSROnigiri.getConfig();
            }
        } catch (e) {}
        return {};
    }

    function positionCssText() {
        if (window.onigiriNotificationPositionCssText) return window.onigiriNotificationPositionCssText;
        const cfg = readConfig();
        return positionCssFor(cfg.onigiri_reviewer_notification_position || "top-center");
    }

    function ensurePosStyleOnDoc() {
        if (reviewerIsolationEnabled()) return;
        let st = document.getElementById("onigiri-notification-pos-style");
        if (!st) {
            st = document.createElement("style");
            st.id = "onigiri-notification-pos-style";
            document.head.appendChild(st);
        }
        const css = positionCssText();
        if (st.textContent !== css) st.textContent = css;
    }

    function reviewerHeaderOffset() {
        const offset = Number(window.onigiriReviewerHeaderOffsetPx);
        return Number.isFinite(offset) && offset >= 0 ? offset : 0;
    }

    function shadowCssText() {
        return `
            @media (prefers-reduced-motion: reduce) {
                *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
            }
            :host {
                --rf-notify-max-width: min(360px, calc(100vw - 32px));
                --rf-notify-bg-light: #ffffff;
                --rf-notify-bg-dark: #2c2c2c;
                --rf-notify-text-light: #2c2c2c;
                --rf-notify-text-dark: #ffffff;
                all: initial;
                position: fixed !important;
                inset: 0 !important;
                display: block !important;
                z-index: 2147483001 !important;
                pointer-events: none !important;
                contain: layout style paint !important;
            }
        ` + (window.onigiriNotificationCssText || "") + "\n" + positionCssText();
    }

    function ensureReviewerRoot() {
        let host = document.getElementById(SHADOW_HOST_ID);
        if (!host) {
            host = document.createElement("div");
            host.id = SHADOW_HOST_ID;
            document.body.appendChild(host);
        }
        host.style.cssText = [
            "all: initial !important",
            "position: fixed !important",
            "inset: 0 !important",
            "display: block !important",
            "width: auto !important",
            "height: auto !important",
            "margin: 0 !important",
            "padding: 0 !important",
            "border: 0 !important",
            "background: transparent !important",
            "z-index: 2147483001 !important",
            "pointer-events: none !important",
            "contain: layout style paint !important"
        ].join(";");
        host.classList.toggle("night-mode", isNightMode());

        const root = host.shadowRoot || host.attachShadow({ mode: "open" });
        let style = root.getElementById(SHADOW_STYLE_ID);
        if (!style) {
            style = document.createElement("style");
            style.id = SHADOW_STYLE_ID;
            root.prepend(style);
        }
        const css = shadowCssText();
        if (style.textContent !== css) {
            style.textContent = css;
        }
        return root;
    }

    function stackRoot(createIfMissing) {
        if (!reviewerIsolationEnabled()) {
            return document;
        }
        if (!createIfMissing && !document.getElementById(SHADOW_HOST_ID)) {
            return null;
        }
        return ensureReviewerRoot();
    }

    function findStack() {
        const root = stackRoot(false);
        return root && root.getElementById ? root.getElementById(STACK_ID) : null;
    }

    function syncReviewerState(stack) {
        if (!stack) return;
        const night = isNightMode();
        stack.classList.toggle("night-mode", night);
        stack.classList.toggle("nightMode", night);
        stack.style.setProperty("--rf-reviewer-header-offset", reviewerHeaderOffset() + "px");
    }

    function removeReviewerHostIfEmpty() {
        if (!reviewerIsolationEnabled()) return;
        const host = document.getElementById(SHADOW_HOST_ID);
        if (host && host.shadowRoot && !host.shadowRoot.getElementById(STACK_ID)) {
            host.remove();
        }
    }

    function displayDuration(data) {
        const cfg = readConfig();
        const configured = Number(window.onigiriNotificationDuration || cfg.onigiri_notification_duration_ms);
        if (Number.isFinite(configured) && configured > 0) {
            return Math.max(1000, Math.min(30000, configured));
        }
        const payloadDuration = Number(data && data.duration);
        if (Number.isFinite(payloadDuration) && payloadDuration > 0) {
            return Math.max(1000, Math.min(30000, payloadDuration));
        }
        return DEFAULT_DURATION;
    }

    function ensureDomReady(callback) {
        if (domReady) {
            callback();
            return;
        }
        pendingQueue.push(callback);
    }

    function flushPending() {
        if (!domReady) return;
        while (pendingQueue.length) {
            try {
                pendingQueue.shift()();
            } catch (err) {
                console.error("OnigiriNotifications: pending job failed", err);
            }
        }
    }

    if (!domReady) {
        window.addEventListener("DOMContentLoaded", () => {
            domReady = true;
            flushPending();
        }, { once: true });
        window.addEventListener("load", () => {
            domReady = true;
            flushPending();
        }, { once: true });
    }

    function ensureStack() {
        ensurePosStyleOnDoc();
        const root = stackRoot(true);
        let stack = root.getElementById(STACK_ID);
        if (!stack) {
            stack = document.createElement("div");
            stack.id = STACK_ID;
            stack.className = "onigiri-notification-stack";
            if (reviewerIsolationEnabled()) {
                root.appendChild(stack);
            } else {
                document.body.appendChild(stack);
            }
        }
        syncReviewerState(stack);
        return stack;
    }

    function updateForcedTopState(stack) {
        if (!stack) return;
        const hasForcedTop = !!stack.querySelector('[data-force-top="true"]');
        stack.classList.toggle("is-forced-top", hasForcedTop);
    }

    function removeCard(card) {
        const root = card.getRootNode && card.getRootNode();
        const stackBeforeRemove = root && root.getElementById ? root.getElementById(STACK_ID) : findStack();
        card.classList.remove(CARD_VISIBLE_CLASS);
        const duration = Math.max(160, parseFloat(getComputedStyle(card).transitionDuration || "0") * 1000);
        window.setTimeout(() => {
            card.remove();
            const stack = stackBeforeRemove || findStack();
            if (stack && stack.children.length === 0) {
                stack.remove();
                removeReviewerHostIfEmpty();
            } else {
                updateForcedTopState(stack);
            }
        }, duration);
    }

    function notificationVariant(data) {
        if (data.variant) return data.variant;
        return data.id === "mochi_message" ? "mochi" : "";
    }

    function resolveSrc(raw) {
        if (!raw) return raw;
        if (/^(data:|blob:|https?:)/.test(raw)) return raw;
        return assetUrl(raw.replace(/^\/+/, ""));
    }

    function notificationIconImage(data, variant) {
        let iconImageSrc = null;
        if (Object.prototype.hasOwnProperty.call(data, "iconImage")) {
            iconImageSrc = data.iconImage ? resolveSrc(data.iconImage) : null;
        } else if (variant === "mochi" || data.id === "mochi_message") {
            iconImageSrc = mochiIconUrl();
        } else if (data.icon && (data.icon.includes("/") || data.icon.includes("."))) {
            iconImageSrc = resolveSrc(data.icon);
        }
        return iconImageSrc || defaultIconImage(data);
    }

    function createNotificationIcon(data, className, variant) {
        const icon = document.createElement("div");
        icon.className = className;
        const iconImageSrc = notificationIconImage(data, variant);
        if (iconImageSrc) {
            const img = document.createElement("img");
            img.src = iconImageSrc;
            img.alt = data.iconAlt || "";
            const fallbacks = Array.isArray(data.iconFallbacks)
                ? data.iconFallbacks.map(resolveSrc).filter((src) => src && src !== iconImageSrc) : [];
            img.addEventListener("error", () => {
                if (fallbacks.length) img.src = fallbacks.shift();
                else img.style.display = "none";
            });
            icon.appendChild(img);
        } else {
            icon.innerHTML = window.OSRIcon ? window.OSRIcon(iconName(data)) : "";
        }
        return icon;
    }

    function createNotificationElement(payload, mode) {
        const data = payload || {};
        const variant = notificationVariant(data);

        if ((mode === "mini" || mode === "minimal")) {
            const card = document.createElement("div");
            card.className = "onigiri-mini-notification";
            if (data.textColorLight) card.style.setProperty("--rf-notify-text-light", data.textColorLight);
            if (data.textColorDark) card.style.setProperty("--rf-notify-text-dark", data.textColorDark);
            if (data.fontFamily) card.style.setProperty("--rf-notify-custom-font", data.fontFamily);
            if (!data.hideIcon) card.appendChild(createNotificationIcon(data, "onigiri-mini-notification-icon", variant));
            const content = document.createElement("div");
            content.className = "onigiri-mini-notification-content";
            content.textContent = data.description || data.name || "";
            card.appendChild(content);
            return card;
        }

        const card = document.createElement("article");
        card.className = "onigiri-notification-card";
        if (data.forceTop) card.dataset.forceTop = "true";
        if (variant) card.dataset.variant = variant;
        if (data.hideIcon) card.classList.add("has-no-icon");
        if (data.hideTitle) card.classList.add("has-no-title");
        if (data.centered) card.classList.add("is-centered");
        if (data.textColorLight) card.style.setProperty("--rf-notify-custom-text-light", data.textColorLight);
        if (data.textColorDark) card.style.setProperty("--rf-notify-custom-text-dark", data.textColorDark);
        if (data.fontFamily) card.style.setProperty("--rf-notify-custom-font", data.fontFamily);

        if (!data.hideIcon) card.appendChild(createNotificationIcon(data, "onigiri-notification-icon", variant));

        const content = document.createElement("div");
        content.className = "onigiri-notification-content";

        const title = document.createElement("p");
        title.className = "onigiri-notification-title";
        title.textContent = data.name || "Onigiri";

        const description = document.createElement("p");
        description.className = "onigiri-notification-description";
        description.textContent = data.description || "";

        if (!data.hideTitle) content.appendChild(title);
        if (description.textContent) content.appendChild(description);
        if (data.rewardItems && data.rewardItems.forEach) {
            const rewards = document.createElement("div");
            rewards.className = "onigiri-notification-rewards";
            data.rewardItems.forEach((item) => {
                const reward = document.createElement("span");
                reward.className = "onigiri-notification-reward";
                if (item.iconImage) {
                    const img = document.createElement("img");
                    img.src = resolveSrc(item.iconImage);
                    img.alt = item.iconAlt || "";
                    reward.appendChild(img);
                }
                const value = document.createElement("span");
                value.textContent = String(item.value || "");
                reward.appendChild(value);
                rewards.appendChild(reward);
            });
            content.appendChild(rewards);
        }

        card.appendChild(content);
        return card;
    }

    function activateNotification(card, data) {
        requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add(CARD_VISIBLE_CLASS)));
        const duration = displayDuration(data);
        let hideTimer = window.setTimeout(() => removeCard(card), duration);
        card.addEventListener("mouseenter", () => window.clearTimeout(hideTimer));
        card.addEventListener("mouseleave", () => { hideTimer = window.setTimeout(() => removeCard(card), duration); });
        card.addEventListener("click", () => removeCard(card));
    }

    function renderNotification(data) {
        const cfg = readConfig();
        const mode = window.onigiriNotificationMode || cfg.onigiri_reviewer_notification_mode || "classic";
        if (window.onigiriIsReviewerCardWebview &&
            window.onigiriReviewerDockMode === "island" &&
            window.OnigiriReviewerIsland &&
            typeof window.OnigiriReviewerIsland.notify === "function") {
            window.OnigiriReviewerIsland.notify(data);
            return;
        }
        if ((mode === "mini" || mode === "minimal")) {
            let headerBtnContainer = document.querySelector(".onigiri-reviewer-header-buttons, .ba-rv-top-right, .ba-rv-bar");
            if (headerBtnContainer) {
                const existing = headerBtnContainer.querySelector(".onigiri-mini-notification");
                if (existing) existing.remove();
                const card = createNotificationElement(data, "mini");
                headerBtnContainer.style.position = headerBtnContainer.style.position || "relative";
                headerBtnContainer.appendChild(card);
                activateNotification(card, data);
                return;
            }
        }

        const stack = ensureStack();
        if (data.forceTop) stack.classList.add("is-forced-top");
        const card = createNotificationElement(data, "classic");
        stack.appendChild(card);
        activateNotification(card, data);
    }

    const api = {
        show(payload) {
            const cfg = readConfig();
            if (window.onigiriSilentNotifications || cfg.onigiri_reviewer_silent_notifications) return;
            ensureDomReady(() => renderNotification(payload || {}));
        },
        showMany(items) {
            if (!items || !items.forEach) return;
            items.forEach((item) => api.show(item || {}));
        },
        clear() {
            if (window.OnigiriReviewerIsland && typeof window.OnigiriReviewerIsland.clear === "function") {
                window.OnigiriReviewerIsland.clear();
            }
            const stack = findStack();
            if (stack) {
                stack.remove();
                removeReviewerHostIfEmpty();
            }
        },
        createElement(payload, mode) {
            return createNotificationElement(payload || {}, (mode === "mini" || mode === "minimal") ? "mini" : "classic");
        },
        positionCssFor: positionCssFor,
    };

    window.addEventListener("onigiri-reviewer-header-offset", () => {
        syncReviewerState(findStack());
    });

    window.OnigiriNotifications = api;
    window.onigiriNotify = function (payload) { api.show(payload); };
})();
