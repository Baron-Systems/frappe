// Baron UI — bar controls that live inside the tabs bar (no separate top bar,
// by the user's request): notifications + account at the end, and on phones a
// menu button at the start that opens Frappe's side bar as a drawer. On
// desktop the side bar is always shown; its bottom button collapses it to icons.

frappe.provide("frappe.ui.baron");

frappe.ui.baron.Topbar = class BaronTopbar {
	constructor() {
		this.make();
		this.bind();
		this.setup_responsive();
	}

	// Going to phone width and back (e.g. the browser's device toolbar) left the
	// side bar collapsed to nothing with its space still reserved: on phones
	// Frappe closes it, saves that as the user's choice and pins inline
	// heights. Put the desktop state back when we return to a wide window.
	setup_responsive() {
		const mq = window.matchMedia("(max-width: 767px)");
		const pref_key = `baron_sidebar_expanded:${frappe.session.user}`;
		$(document).on("sidebar-expand.baron_topbar", (e, data) => {
			if (!mq.matches && data) frappe.ui.baron.storage.set(pref_key, !!data.sidebar_expand);
		});
		const on_change = () => {
			if (!frappe.ui.baron.is_enabled()) return; // Frappe's own themes: untouched
			this.toggle_drawer(false);
			const sidebar = frappe.app?.sidebar;
			if (!sidebar?.wrapper) return;
			$(".body-sidebar, .body-sidebar-container .overlay").css("height", "");
			$(".main-section").css("overflow", "");
			document.body.style.overflow = "";
			if (mq.matches) return;
			sidebar.refresh(); // shows it again unless the page hides it
			const expanded = frappe.ui.baron.storage.get(pref_key, true);
			try {
				expanded ? sidebar.open() : sidebar.close();
			} catch (e) {
				// side bar not built for this page
			}
		};
		if (mq.addEventListener) mq.addEventListener("change", on_change);
		else mq.addListener(on_change);
	}

	user_menu_items() {
		const items = [
			{ label: __("حسابي"), icon: "user", run: () => frappe.ui.toolbar.route_to_user() },
			{ label: __("المظهر"), icon: "sun-moon", run: () => new frappe.ui.ThemeSwitcher().show() },
			{
				label: __("تغيير الخلفية"),
				icon: "image",
				run: () => new frappe.ui.baron.WallpaperPicker().show(),
			},
			{
				// Frappe's "Toggle Full Width" (per browser, off by default); it
				// used to sit in the side bar header menu
				label: __("العرض الكامل للصفحات"),
				icon: "maximize",
				run: () => {
					frappe.ui.toolbar.toggle_full_width();
					const on = document.body.classList.contains("full-width");
					frappe.show_alert(
						{ message: on ? __("العرض الكامل: مفعّل") : __("العرض الكامل: متوقف"), indicator: "blue" },
						2
					);
				},
			},
		];
		if ((frappe.boot.session_defaults || []).length) {
			items.push({
				label: __("Session Defaults"),
				icon: "sliders-horizontal",
				run: () => frappe.ui.toolbar.setup_session_defaults(),
			});
		}
		items.push({
			label: __("Reload"),
			icon: "rotate-ccw",
			run: () => frappe.ui.toolbar.clear_cache(),
		});

		// items configured in Navbar Settings → Settings Dropdown
		const seen = new Set(["my settings", "toggle theme", "log out", "logout", "reload", "toggle full width"]);
		(frappe.boot.navbar_settings?.settings_dropdown || []).forEach((item) => {
			const label = item.item_label || item.label;
			if (!label || item.hidden || seen.has(label.toLowerCase())) return;
			seen.add(label.toLowerCase());
			items.push({
				label: __(label),
				run: () => {
					if (item.route) frappe.ui.baron.go(item.route.startsWith("/") ? item.route : `/desk/${item.route}`);
					else if (item.action) frappe.utils.eval(item.action);
				},
			});
		});

		items.push({ divider: true });
		items.push({ label: __("Logout"), icon: "log-out", run: () => frappe.app.logout() });
		return items;
	}

	make() {
		this.menu_items = this.user_menu_items();
		const menu = this.menu_items
			.map((item, i) =>
				item.divider
					? `<div class="dropdown-divider"></div>`
					: `<a class="dropdown-item" href="#" data-index="${i}">
						${item.icon ? frappe.utils.icon(item.icon, "sm") : `<span class="baron-menu-icon-slot"></span>`}
						<span>${frappe.utils.escape_html(item.label)}</span>
					</a>`
			)
			.join("");
		const full_name = frappe.utils.escape_html(frappe.session.user_fullname || frappe.session.user);

		this.$bar = frappe.ui.baron.tabs.$bar;
		this.$menu_btn = $(`<button class="btn-reset baron-bar-btn baron-topbar-menu"
			aria-label="${__("القائمة الجانبية")}" title="${__("القائمة الجانبية")}">
			${frappe.utils.icon("menu", "sm")}
		</button>`).prependTo(this.$bar);
		this.$actions = $(`<div class="baron-bar-actions">
			<button class="btn-reset baron-bar-btn baron-topbar-bell" aria-label="${__("الإشعارات")}" title="${__("الإشعارات")}">
				${frappe.utils.icon("bell", "sm")}
				<span class="baron-bell-dot" hidden></span>
			</button>
			<div class="dropdown baron-user-menu">
				<button class="btn-reset baron-avatar-btn" data-toggle="dropdown" aria-haspopup="true"
					aria-expanded="false" aria-label="${__("حسابي")}" title="${full_name}">
					${frappe.avatar(frappe.session.user, "avatar-small")}
				</button>
				<div class="dropdown-menu dropdown-menu-right baron-user-dropdown">
					<div class="baron-user-head">
						<strong>${full_name}</strong>
						<small>${frappe.utils.escape_html(frappe.session.user_email || "")}</small>
					</div>
					<div class="dropdown-divider"></div>
					${menu}
				</div>
			</div>
			<div class="baron-notifications-host"></div>
		</div>`).appendTo(this.$bar);
		this.$backdrop = $(`<div class="baron-drawer-backdrop" aria-hidden="true"></div>`).appendTo(
			document.body
		);
		document.body.classList.add("baron-topbar-on");
	}

	bind() {
		// unread dot: follows Frappe's own seen / unseen state
		$(document).on("notifications-seen-change.baron_topbar", (e, seen) => {
			this.$bar.find(".baron-bell-dot").prop("hidden", !!seen);
		});

		this.$bar.on("click", ".baron-topbar-bell", (e) => {
			// keep frappe's "click outside closes notifications" handler from firing
			e.stopPropagation();
			this.toggle_notifications();
		});

		this.$bar.on("click", ".baron-user-dropdown .dropdown-item", (e) => {
			e.preventDefault();
			const item = this.menu_items[cint(e.currentTarget.getAttribute("data-index"))];
			if (item && item.run) item.run();
		});

		this.$bar.on("click", ".baron-topbar-menu", () => this.toggle_drawer());
		this.$backdrop.on("click", () => this.toggle_drawer(false));
		$(document).on("keydown.baron_topbar", (e) => {
			if (e.key === "Escape" && document.body.classList.contains("baron-drawer-open")) {
				this.toggle_drawer(false);
			}
		});
		// following a link inside the drawer closes it
		frappe.router.on("change", () => this.toggle_drawer(false));
	}

	// Frappe creates its notifications panel lazily, the first time its side
	// bar is set up — make sure it exists before we use it.
	ensure_standard_items() {
		const sidebar = frappe.app?.sidebar;
		if (sidebar?.wrapper && !sidebar.standard_items_setup && sidebar.add_standard_items) {
			try {
				sidebar.add_standard_items();
			} catch (e) {
				console.warn("Baron bar: could not set up notifications", e);
			}
		}
	}

	toggle_drawer(open) {
		const body = document.body;
		if (open === undefined) open = !body.classList.contains("baron-drawer-open");
		body.classList.toggle("baron-drawer-open", open);
		if (open && frappe.app?.sidebar?.wrapper && !frappe.app.sidebar.sidebar_expanded) {
			try {
				frappe.app.sidebar.open();
			} catch (e) {
				// sidebar not ready yet — it will render collapsed
			}
		}
	}

	toggle_notifications() {
		// Frappe renders the notifications panel inside its side bar; move it here
		// once so it drops down from the bell.
		const $host = this.$bar.find(".baron-notifications-host");
		let $dropdown = $host.children(".dropdown-notifications");
		if (!$dropdown.length) {
			this.ensure_standard_items();
			$dropdown = $(".body-sidebar .dropdown-notifications").first();
			if (!$dropdown.length) return;
			$dropdown.detach().appendTo($host);
		}
		$dropdown.toggleClass("hidden");
		if (!$dropdown.hasClass("hidden")) this.mark_notifications_seen();
	}

	// what Frappe does when its own bell opens: mark seen, clear the dot on
	// every open tab/device
	mark_notifications_seen() {
		const $dot = this.$bar.find(".baron-bell-dot");
		if ($dot.prop("hidden")) return;
		$dot.prop("hidden", true);
		frappe.call("frappe.desk.doctype.notification_settings.notification_settings.set_seen_value", {
			value: 1,
			user: frappe.session.user,
		});
		frappe.call("frappe.desk.doctype.notification_log.notification_log.trigger_indicator_hide");
	}
};
