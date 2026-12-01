// Baron UI — bar controls that live inside the tabs bar (no separate top bar,
// by the user's request): notifications + account at the end, and on phones a
// menu button at the start that opens Frappe's side bar as a drawer. On
// desktop the side bar is always shown; its bottom button collapses it to icons.

frappe.provide("frappe.ui.baron");

frappe.ui.baron.Topbar = class BaronTopbar {
	constructor() {
		this.make();
		this.bind();
	}

	user_menu_items() {
		const items = [
			{ label: __("حسابي"), icon: "user", run: () => frappe.ui.toolbar.route_to_user() },
			{ label: __("المظهر"), icon: "sun-moon", run: () => new frappe.ui.ThemeSwitcher().show() },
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
		const seen = new Set(["my settings", "toggle theme", "log out", "logout", "reload"]);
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
						${item.icon ? frappe.utils.icon(item.icon, "sm") : ""}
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
	}
};
