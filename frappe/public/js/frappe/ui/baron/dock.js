// Baron UI — bottom app dock + "all apps" launcher.
// Active only while <html data-brand="baron"> (Baron / Baron Night themes); the
// elements stay in the DOM and CSS hides them for other themes.

frappe.provide("frappe.ui.baron");

frappe.ui.baron.is_enabled = () => document.documentElement.getAttribute("data-brand") === "baron";

frappe.ui.baron.is_home_route = (route) => {
	route = route || frappe.get_route() || [];
	return !route.length || route[0] === "" || route[0] === "desktop";
};

frappe.ui.baron.storage = {
	get(key, fallback = null) {
		try {
			const value = localStorage.getItem(key);
			return value === null ? fallback : JSON.parse(value);
		} catch (e) {
			return fallback;
		}
	},
	set(key, value) {
		try {
			localStorage.setItem(key, JSON.stringify(value));
		} catch (e) {
			// storage full or blocked — dock/tabs still work for this session
		}
	},
};

// Navigate inside the desk without a full reload. Accepts "/desk/..." urls (with
// an optional query string) or absolute external urls.
frappe.ui.baron.go = (url) => {
	if (!url) return;
	if (url.startsWith("http://") || url.startsWith("https://")) {
		window.open(url, "_blank", "noopener");
		return;
	}
	if (window.location.pathname + window.location.search === url) return;
	window.history.pushState(null, null, url);
	frappe.router.route();
};

// ---------------------------------------------------------------------------
// Desktop icon data
// ---------------------------------------------------------------------------
frappe.ui.baron.get_all_icons = () => {
	let icons = frappe.desktop_icons;
	if (!Array.isArray(icons) || !icons.length) icons = frappe.boot.desktop_layout;
	if (!Array.isArray(icons) || !icons.length) icons = frappe.boot.desktop_icons;
	return Array.isArray(icons) ? icons : [];
};

// Returns top-level icons in desktop order, each with `children` (for folders /
// apps that group workspaces). Hidden and empty entries are dropped.
frappe.ui.baron.get_icon_tree = () => {
	const visible = frappe.ui.baron.get_all_icons().filter((icon) => icon && icon.hidden != 1);
	const by_label = {};
	visible.forEach((icon) => {
		by_label[icon.label] = Object.assign({}, icon, { children: [] });
	});
	const top = [];
	Object.values(by_label).forEach((icon) => {
		if (icon.parent_icon && by_label[icon.parent_icon]) {
			by_label[icon.parent_icon].children.push(icon);
		} else {
			top.push(icon);
		}
	});
	const by_idx = (a, b) => (a.idx === b.idx ? a.label.localeCompare(b.label) : a.idx - b.idx);
	top.sort(by_idx);
	top.forEach((icon) => icon.children.sort(by_idx));

	return top.filter((icon) => {
		if (icon.icon_type === "Folder") return icon.children.length > 0;
		if (icon.label === "My Workspaces") {
			const sidebar = frappe.boot.workspace_sidebar_item?.["my workspaces"];
			return sidebar && sidebar.items && sidebar.items.length > 0;
		}
		return true;
	});
};

// Same resolution the desktop page uses (desktop.js get_route), available on
// every page.
frappe.ui.baron.get_icon_route = (icon) => {
	if (!icon) return null;
	try {
		if (icon.link_type == "External" && icon.link) {
			return icon.link.startsWith("http") ? icon.link : window.location.origin + icon.link;
		}
		const sidebar = frappe.boot.workspace_sidebar_item?.[icon.label.toLowerCase()];
		if (icon.link_type != "Workspace Sidebar" || !sidebar) return null;
		const first_link = (sidebar.items || []).find((i) => i.type == "Link");
		if (!first_link) return null;

		if (first_link.link_type === "Report") {
			const args = { type: first_link.link_type, name: first_link.link_to };
			if (first_link.report) {
				args.is_query_report =
					first_link.report.report_type === "Query Report" ||
					first_link.report.report_type == "Script Report";
				args.report_ref_doctype = first_link.report.ref_doctype;
			}
			return frappe.utils.generate_route(args);
		}
		if (first_link.link_type == "Workspace") {
			const workspace = frappe.workspaces[frappe.router.slug(first_link.link_to)];
			if (!workspace) return null;
			return frappe.utils.generate_route({
				type: "workspace",
				name: workspace.title,
				public: workspace.public ? 1 : 0,
				route_options: { sidebar: icon.label },
			});
		}
		if (first_link.link_type === "URL") return first_link.url;
		if (first_link.link_type == "Page" && first_link.route_options) {
			return frappe.utils.generate_route({
				type: first_link.link_type,
				name: first_link.link_to,
				route_options: JSON.parse(first_link.route_options),
			});
		}
		return frappe.utils.generate_route({
			type: first_link.link_type,
			name: first_link.link_to,
			tab: first_link.tab,
			route_options: { sidebar: icon.label },
		});
	} catch (e) {
		console.warn("Baron dock: could not resolve route for", icon.label, e);
		return null;
	}
};

// The desk scrolls inside .main-section (100vh, overflow: scroll), not the window.
frappe.ui.baron.scroller = () => document.querySelector(".main-section") || document.scrollingElement;
frappe.ui.baron.scroll_top = () => frappe.ui.baron.scroller()?.scrollTop || 0;
frappe.ui.baron.scroll_to = (y) => {
	const el = frappe.ui.baron.scroller();
	if (el) el.scrollTop = y;
};

// Each app gets its own colour (hue) for its tile, like the prototype. Known
// modules get fixed hues; anything else gets a stable hue derived from its name.
frappe.ui.baron.APP_HUES = {
	accounting: 222, accounts: 222, "financial reports": 222, invoicing: 222,
	selling: 152, sales: 152, "point of sale": 152, pos: 152,
	buying: 28, purchasing: 28,
	stock: 268, inventory: 268,
	hr: 338, hrms: 338, "human resources": 338, payroll: 338, people: 338,
	crm: 192, support: 170, helpdesk: 170,
	projects: 44, manufacturing: 4, quality: 4,
	assets: 204, website: 212, "e commerce": 212,
	settings: 230, system: 230, users: 230, "user management": 230,
	build: 250, data: 186, printing: 300, email: 14, automation: 96,
	integrations: 282, performance: 128, tools: 60, home: 222,
	"frappe crm": 192, "frappe hr": 338, insights: 262, lms: 32, wiki: 172, drive: 206,
};
frappe.ui.baron.icon_hue = (label) => {
	const key = String(label || "").toLowerCase().replace(/[_-]+/g, " ").trim();
	if (key in frappe.ui.baron.APP_HUES) return frappe.ui.baron.APP_HUES[key];
	let hash = 0;
	for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
	return (hash % 24) * 15; // 24 well-separated hues
};

// Inner markup for a .baron-tile: a gradient tile in the app's hue with a white
// glyph. Frappe's own desktop SVGs carry a gray square behind the glyph, so we
// use them as a CSS mask (glyph only) instead of showing them as images.
frappe.ui.baron.icon_visual = (icon) => {
	const label = frappe.utils.escape_html(icon.label || "");
	if (icon.icon_type === "Folder" || (icon.children && icon.children.length && icon.icon_type === "App")) {
		const minis = (icon.children || [])
			.slice(0, 4)
			.map((child) => `<span class="baron-folder-mini">${frappe.ui.baron.icon_visual(child)}</span>`)
			.join("");
		return `<span class="baron-folder">${minis}</span>`;
	}

	// a custom uploaded logo is shown as-is
	const custom = icon.logo_url || icon.icon_image;
	if (custom) return `<img class="baron-app-img" src="${encodeURI(custom)}" alt="${label}" loading="lazy">`;

	const hue = frappe.ui.baron.icon_hue(icon.label);
	let glyph = "";
	// only the "subtle" SVGs work as a mask: their square is 19% opaque, the
	// "solid" ones are fully opaque and would mask the whole tile
	let svg_url = false;
	try {
		svg_url = frappe.utils.get_desktop_icon(icon.label, "subtle");
	} catch (e) {
		svg_url = false;
	}
	if (svg_url) {
		glyph = `<span class="baron-app-mask" style="--mask:url('${encodeURI(svg_url)}')"></span>`;
	} else if (icon.icon) {
		glyph = frappe.utils.icon(icon.icon, "md", "", "", "baron-app-icon");
	} else {
		glyph = `<span class="baron-app-letter">${frappe.utils.escape_html(
			__(icon.label || "?").trim().charAt(0).toUpperCase()
		)}</span>`;
	}
	return `<span class="baron-app${svg_url ? " is-masked" : ""}" style="--h:${hue}" role="img" aria-label="${label}">${glyph}</span>`;
};

// ---------------------------------------------------------------------------
// Dock
// ---------------------------------------------------------------------------
frappe.ui.baron.Dock = class BaronDock {
	constructor() {
		this.mode_key = `baron_dock_mode:${frappe.session.user}`;
		this.mode = frappe.ui.baron.storage.get(this.mode_key, "auto"); // "auto" | "pinned"
		this.last_scroll = 0;
		this.make();
		this.bind();
		this.render();
	}

	make() {
		this.$dock = $(`<nav class="baron-dock" role="toolbar" aria-label="${__("التطبيقات")}"></nav>`).appendTo(
			document.body
		);
		this.$hotzone = $(`<div class="baron-dock-hotzone" aria-hidden="true"></div>`).appendTo(
			document.body
		);
		this.launcher = new frappe.ui.baron.Launcher(this);
	}

	bind() {
		this.$dock.on("click", ".baron-dock-item", (e) => {
			const $item = $(e.currentTarget);
			if ($item.is("[data-all]")) {
				e.preventDefault();
				this.launcher.show();
				return;
			}
			const icon = this.icons_by_label[$item.attr("data-label")];
			if (!icon) return;
			e.preventDefault();
			this.open_icon(icon, e);
		});

		this.$hotzone.on("mouseenter", () => this.show());

		$(frappe.ui.baron.scroller()).on("scroll.baron_dock", () => {
			const y = frappe.ui.baron.scroll_top();
			if (this.mode === "auto" && !this.is_home) {
				if (y > this.last_scroll + 6 && y > 80) this.hide();
				else if (y < this.last_scroll - 6) this.show();
			}
			this.last_scroll = y;
		});

		let resize_timer;
		$(window).on("resize.baron_dock", () => {
			clearTimeout(resize_timer);
			resize_timer = setTimeout(() => this.render(), 150);
		});

		frappe.router.on("change", () => this.on_route_change());
		$(document).on("baron-tabs-change", () => this.update_running());
	}

	open_icon(icon, event) {
		if (icon.children && icon.children.length && icon.icon_type !== "Workspace") {
			this.launcher.show(icon);
			return;
		}
		const route = frappe.ui.baron.get_icon_route(icon);
		if (!route) {
			frappe.msgprint(__("Icon is not correctly configured please check the workspace sidebar to it"));
			return;
		}
		if (event && (event.ctrlKey || event.metaKey) && !route.startsWith("http")) {
			window.open(route, "_blank");
			return;
		}
		frappe.ui.baron.tabs?.set_opening_app(icon.label);
		frappe.ui.baron.go(route);
	}

	on_route_change() {
		this.is_home = frappe.ui.baron.is_home_route();
		this.$dock.toggleClass("compact", !this.is_home);
		document.body.classList.toggle("baron-dock-pinned", this.mode === "pinned" || this.is_home);
		this.show();
		this.update_running();
	}

	set_mode(mode) {
		this.mode = mode;
		frappe.ui.baron.storage.set(this.mode_key, mode);
		this.on_route_change();
	}

	capacity() {
		// how many app tiles fit; the rest live in the launcher
		if (window.matchMedia("(max-width: 767px)").matches) return 4;
		const tile = this.is_home ? 62 : 44;
		const available = Math.min(window.innerWidth - 96, 1100);
		return Math.max(3, Math.floor((available - 70) / tile));
	}

	render() {
		this.is_home = frappe.ui.baron.is_home_route(frappe.get_route ? frappe.get_route() || [] : []);
		const tree = frappe.ui.baron.get_icon_tree();
		this.icons_by_label = {};
		tree.forEach((icon) => {
			this.icons_by_label[icon.label] = icon;
			icon.children.forEach((child) => (this.icons_by_label[child.label] = child));
		});
		this.tree = tree;
		const shown = tree.slice(0, this.capacity());

		const items = shown
			.map((icon) => {
				const label = frappe.utils.escape_html(__(icon.label));
				return `<a class="baron-dock-item" href="#" data-label="${frappe.utils.escape_html(icon.label)}" aria-label="${label}">
					<span class="baron-tile">${frappe.ui.baron.icon_visual(icon)}</span>
					<span class="baron-dock-label">${label}</span>
					<span class="baron-dock-tip">${label}</span>
					<span class="baron-dock-run"></span>
				</a>`;
			})
			.join("");

		this.$dock.html(`${items}
			<span class="baron-dock-sep"></span>
			<a class="baron-dock-item" href="#" data-all aria-label="${__("كل التطبيقات")}">
				<span class="baron-tile baron-tile-all">${frappe.utils.icon("layout-grid", "md")}</span>
				<span class="baron-dock-label">${__("المزيد")}</span>
				<span class="baron-dock-tip">${__("كل التطبيقات")}</span>
			</a>`);
		this.$dock.toggleClass("compact", !this.is_home);
		this.update_running();
		this.launcher.refresh();
	}

	update_running() {
		const running = new Set((frappe.ui.baron.tabs?.tabs || []).map((t) => t.app).filter(Boolean));
		const current = frappe.ui.baron.tabs?.get_active()?.app;
		this.$dock.find(".baron-dock-item[data-label]").each(function () {
			const label = this.getAttribute("data-label");
			this.classList.toggle("running", running.has(label));
			this.classList.toggle("current", label === current);
		});
	}

	show() {
		this.$dock.removeClass("is-hidden");
	}

	hide() {
		this.$dock.addClass("is-hidden");
	}
};

// ---------------------------------------------------------------------------
// Launcher ("كل التطبيقات")
// ---------------------------------------------------------------------------
frappe.ui.baron.Launcher = class BaronLauncher {
	constructor(dock) {
		this.dock = dock;
		this.$overlay = $(`<div class="baron-launcher-overlay" hidden>
			<div class="baron-launcher" role="dialog" aria-modal="true">
				<div class="baron-launcher-search">
					${frappe.utils.icon("search", "md")}
					<input type="text" class="baron-launcher-input" autocomplete="off"
						placeholder="${__("ابحث في التطبيقات…")}">
					<button class="btn-reset baron-launcher-close" aria-label="${__("إغلاق")}">${frappe.utils.icon("x", "md")}</button>
				</div>
				<div class="baron-launcher-title" hidden></div>
				<div class="baron-launcher-grid"></div>
				<div class="baron-launcher-foot">
					<label class="baron-launcher-toggle">
						<input type="checkbox" class="baron-dock-pin">
						<span>${__("تثبيت الشريط السفلي دائمًا")}</span>
					</label>
					<span class="text-muted">${__("Enter لفتح أول نتيجة · Esc للإغلاق")}</span>
				</div>
			</div>
		</div>`).appendTo(document.body);
		this.$input = this.$overlay.find(".baron-launcher-input");
		this.$grid = this.$overlay.find(".baron-launcher-grid");
		this.$title = this.$overlay.find(".baron-launcher-title");
		this.bind();
	}

	bind() {
		this.$overlay.on("click", (e) => {
			if (e.target === this.$overlay.get(0)) this.hide();
		});
		this.$overlay.find(".baron-launcher-close").on("click", () => this.hide());
		this.$input.on("input", () => this.refresh());
		this.$input.on("keydown", (e) => {
			if (e.key === "Enter") {
				const first = this.$grid.find(".baron-launcher-app").get(0);
				if (first) first.click();
			} else if (e.key === "Escape") {
				this.hide();
			}
		});
		this.$grid.on("click", ".baron-launcher-app", (e) => {
			e.preventDefault();
			const icon = this.dock.icons_by_label[e.currentTarget.getAttribute("data-label")];
			if (!icon) return;
			if (icon.children && icon.children.length && icon.icon_type !== "Workspace") {
				this.show(icon);
				return;
			}
			this.hide();
			this.dock.open_icon(icon, e);
		});
		this.$overlay.find(".baron-dock-pin").on("change", (e) => {
			this.dock.set_mode(e.target.checked ? "pinned" : "auto");
		});
		$(document).on("keydown.baron_launcher", (e) => {
			if (e.key === "Escape" && !this.$overlay.prop("hidden")) this.hide();
		});
	}

	show(folder) {
		this.folder = folder || null;
		this.$input.val("");
		this.$overlay.find(".baron-dock-pin").prop("checked", this.dock.mode === "pinned");
		this.refresh();
		this.$overlay.prop("hidden", false);
		setTimeout(() => this.$input.trigger("focus"), 20);
	}

	hide() {
		this.$overlay.prop("hidden", true);
	}

	refresh() {
		if (!this.dock.tree) return;
		const query = (this.$input.val() || "").trim().toLowerCase();
		let icons;
		if (query) {
			icons = [];
			this.dock.tree.forEach((icon) => {
				if (icon.children.length) icons.push(...icon.children);
				if (!icon.children.length || icon.icon_type === "Workspace") icons.push(icon);
			});
			icons = icons.filter(
				(icon) =>
					icon.label.toLowerCase().includes(query) || __(icon.label).toLowerCase().includes(query)
			);
		} else {
			icons = this.folder ? this.folder.children : this.dock.tree;
		}
		this.$title
			.prop("hidden", !this.folder || !!query)
			.text(this.folder ? __(this.folder.label) : "");

		if (!icons.length) {
			this.$grid.html(
				`<p class="baron-launcher-empty">${__("لا يوجد تطبيق بهذا الاسم. جرّب كلمة أخرى.")}</p>`
			);
			return;
		}
		this.$grid.html(
			icons
				.map((icon) => {
					const label = frappe.utils.escape_html(__(icon.label));
					return `<a href="#" class="baron-launcher-app" data-label="${frappe.utils.escape_html(icon.label)}">
						<span class="baron-tile">${frappe.ui.baron.icon_visual(icon)}</span>
						<span class="baron-launcher-label">${label}</span>
					</a>`;
				})
				.join("")
		);
	}
};
