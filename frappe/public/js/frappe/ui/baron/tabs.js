// Baron UI — browser-style tabs for open desk pages.
//
// Every distinct route (list, form, report, workspace…) gets one tab; visiting a
// route that already has a tab focuses it. Frappe keeps each page's DOM and form
// state in memory, so switching tabs is just a route change — unsaved edits and
// scroll position survive. Tabs persist per user in localStorage.

frappe.provide("frappe.ui.baron");

frappe.ui.baron.Tabs = class BaronTabs {
	constructor() {
		this.max_tabs = 10;
		this.storage_key = `baron_tabs:${frappe.session.user}`;
		const saved = frappe.ui.baron.storage.get(this.storage_key, null);
		this.tabs = Array.isArray(saved?.tabs) ? saved.tabs.filter((t) => t && t.key) : [];
		this.recent_key = `baron_recent:${frappe.session.user}`;
		const recent = frappe.ui.baron.storage.get(this.recent_key, []);
		this.recent = Array.isArray(recent) ? recent : [];
		this.active_key = null;
		this.opening_app = null;
		this.restoring = null;
		// new records: their values when the form opened (see is_dirty)
		this.new_snapshots = {};
		this.make();
		this.bind();
		this.on_route_change();
		this.sync_timer = setInterval(() => this.sync_state(), 1000);
	}

	// ----- setup ------------------------------------------------------------

	make() {
		this.$bar = $(`<div class="baron-tabs" role="tablist" aria-label="${__("الصفحات المفتوحة")}">
			<a class="baron-tab baron-tab-home" href="/desk/desktop" data-key="home" role="tab" title="${__("الرئيسية")}">
				${frappe.utils.icon("house", "sm")}
			</a>
			<div class="baron-tabs-list"></div>
			<button class="btn-reset baron-tab-new" title="${__("فتح تطبيق")}" aria-label="${__("فتح تطبيق")}">
				${frappe.utils.icon("plus", "sm")}
			</button>
		</div>`);
		const $main = $(".main-section");
		if ($main.length) $main.prepend(this.$bar);
		else this.$bar.prependTo(document.body);
		this.$list = this.$bar.find(".baron-tabs-list");
		document.body.classList.add("baron-tabs-on");
	}

	bind() {
		frappe.router.on("change", () => this.on_route_change());

		// leaving a page: remember where we were scrolled
		$(document).on("page-change", () => {
			const tab = this.get_active();
			if (tab) tab.scroll = this.last_scroll_y || 0;
		});
		$(frappe.ui.baron.scroller()).on("scroll.baron_tabs", () => {
			this.last_scroll_y = frappe.ui.baron.scroll_top();
		});

		this.$bar.on("click", ".baron-tab", (e) => {
			if (e.ctrlKey || e.metaKey || e.shiftKey) return; // let the browser open it
			// handled here — keep frappe's global <a> router from navigating a second time
			e.preventDefault();
			e.stopPropagation();
			if ($(e.target).closest(".baron-tab-close").length) return;
			this.activate(e.currentTarget.getAttribute("data-key"));
		});
		this.$bar.on("click", ".baron-tab-close", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.close($(e.currentTarget).closest(".baron-tab").attr("data-key"));
		});
		this.$bar.on("auxclick", ".baron-tab", (e) => {
			if (e.button !== 1) return;
			e.preventDefault();
			this.close(e.currentTarget.getAttribute("data-key"));
		});
		this.$bar.on("click", ".baron-tab-new", () => frappe.ui.baron.dock?.launcher.show());

		// drag to reorder
		this.$list.on("dragstart", ".baron-tab", (e) => {
			this.drag_key = e.currentTarget.getAttribute("data-key");
			e.originalEvent.dataTransfer.effectAllowed = "move";
			e.originalEvent.dataTransfer.setData("text/plain", this.drag_key);
		});
		this.$list.on("dragover", ".baron-tab", (e) => {
			if (!this.drag_key) return;
			e.preventDefault();
			this.$list.find(".drag-over").removeClass("drag-over");
			e.currentTarget.classList.add("drag-over");
		});
		this.$list.on("drop", ".baron-tab", (e) => {
			e.preventDefault();
			const target = e.currentTarget.getAttribute("data-key");
			if (this.drag_key && target !== this.drag_key) {
				const moving = this.tabs.find((t) => t.key === this.drag_key);
				this.tabs = this.tabs.filter((t) => t !== moving);
				const index = this.tabs.findIndex((t) => t.key === target);
				this.tabs.splice(index, 0, moving);
				this.save();
				this.render();
			}
			this.drag_key = null;
		});
		this.$list.on("dragend", ".baron-tab", () => {
			this.drag_key = null;
			this.$list.find(".drag-over").removeClass("drag-over");
		});

		// a new document got its real name after the first save
		$(document).on("rename", (e, doctype, old_name, new_name) => {
			this.recent = this.recent.filter((r) => !(r.doctype === doctype && r.docname === old_name));
			const tab = this.tabs.find((t) => t.doctype === doctype && t.docname === old_name);
			if (!tab) return;
			const old_key = tab.key;
			tab.docname = new_name;
			tab.key = tab.key.slice(0, tab.key.lastIndexOf("/") + 1) + new_name;
			this.tabs.forEach((t) => {
				if (t.opener === old_key) t.opener = tab.key;
			});
			if (this.active_key && this.active_key.endsWith("/" + old_name)) this.active_key = tab.key;
			this.save();
		});

		$(document).on("form-refresh", (e, frm) => {
			const tab = this.tabs.find((t) => t.doctype === frm.doctype && t.docname === frm.docname);
			if (tab) this.refresh_title(tab);
			// Frappe marks every new record "not saved" from the start; remember
			// how it looked once the form settled (defaults, onload scripts) so
			// an untouched one can be closed without a prompt
			const doc = frm.doc;
			const key = `${frm.doctype}/${frm.docname}`;
			if (doc && doc.__islocal && !(key in this.new_snapshots)) {
				this.new_snapshots[key] = null;
				setTimeout(() => {
					const current = locals[frm.doctype]?.[frm.docname];
					if (current) this.new_snapshots[key] = this.snapshot(current);
				}, 1000);
			}
		});

		frappe.ui.keys?.add_shortcut({
			shortcut: "alt+w",
			action: (e) => {
				e.preventDefault();
				if (this.active_key && this.active_key !== "home") this.close(this.active_key);
			},
			description: __("إغلاق التبويب الحالي"),
			ignore_inputs: false,
		});
	}

	// ----- route tracking ---------------------------------------------------

	key_for_current_route() {
		const route = frappe.get_route() || [];
		if (frappe.ui.baron.is_home_route(route)) return "home";
		let key = frappe.router.get_sub_path() || "";
		key = key.replace(/\/view\/list$/, "");
		return key || "home";
	}

	set_opening_app(label) {
		this.opening_app = label;
	}

	on_route_change() {
		const key = this.key_for_current_route();
		const route = (frappe.get_route() || []).slice();
		const url = window.location.pathname + window.location.search;
		const previous = this.get_active();

		if (key !== "home") {
			let tab = this.tabs.find((t) => t.key === key);
			// Frappe turns ".../new" into ".../new-doctype-1" by replacing the
			// address: that is the same tab, not a second one (a leftover "new"
			// tab would create yet another record when it got focus)
			if (
				!tab &&
				previous &&
				route[0] === "Form" &&
				previous.doctype === route[1] &&
				String(route[2] || "").startsWith("new-") &&
				this.is_new_placeholder(previous)
			) {
				tab = previous;
				tab.key = key;
			}
			if (!tab) {
				// remember who opened it: closing it goes back there (e.g. a new
				// record created from a link field returns to that form)
				tab = { key, url, opener: previous?.key || null };
				const after = previous ? this.tabs.indexOf(previous) : this.tabs.length - 1;
				this.tabs.splice(after + 1, 0, tab);
			}
			tab.url = url;
			tab.route = route;
			if (route[0] === "Form") {
				tab.doctype = route[1];
				tab.docname = route.slice(2).join("/");
			}
			const sidebar = new URLSearchParams(window.location.search).get("sidebar");
			tab.app = this.opening_app || sidebar || tab.app || previous?.app || null;
			tab.last_used = Date.now();
			this.refresh_title(tab);
			if (tab.doctype) this.add_recent(tab);
		}
		this.opening_app = null;
		this.active_key = key;
		this.enforce_limit();
		this.save();
		this.render();

		if (this.restoring && this.restoring.key === key) {
			const y = this.restoring.scroll || 0;
			this.restoring = null;
			requestAnimationFrame(() => setTimeout(() => frappe.ui.baron.scroll_to(y), 200));
		}
		setTimeout(() => {
			const tab = this.get_active();
			if (tab) {
				this.refresh_title(tab);
				if (tab.doctype) this.add_recent(tab);
				this.render();
			}
		}, 700);
	}

	// "آخر ما فتحته" on the home screen — documents only, newest first
	add_recent(tab) {
		if (!tab.docname || tab.docname.startsWith("new-")) return;
		this.recent = this.recent.filter(
			(r) => !(r.doctype === tab.doctype && r.docname === tab.docname)
		);
		this.recent.unshift({
			doctype: tab.doctype,
			docname: tab.docname,
			title: tab.title,
			url: tab.url,
			app: tab.app,
			opened: Date.now(),
		});
		this.recent = this.recent.slice(0, 20);
		frappe.ui.baron.storage.set(this.recent_key, this.recent);
	}

	refresh_title(tab) {
		const route = tab.route || [];
		let title = tab.title;
		const view = route[0];
		if (view === "Form") {
			const doc = locals[tab.doctype]?.[tab.docname];
			if (doc && doc.__islocal) title = __("New {0}", [__(tab.doctype)]);
			else if (doc) title = frappe.model.get_doc_title(doc) || tab.docname;
			else title = tab.docname;
			tab.subtitle = __(tab.doctype);
		} else if (frappe.router.list_views.includes((view || "").toLowerCase()) && route[1]) {
			title = __(route[1]);
			tab.subtitle = view === "List" ? "" : __(view);
		} else if (view === "Workspaces") {
			title = __(route[route.length - 1]);
		} else if (view === "query-report" && route[1]) {
			title = __(route[1]);
		} else {
			const page_title = $(frappe.container?.page).find(".page-head .title-text").first().text().trim();
			title = page_title || __(frappe.utils.to_title_case((view || "").replace(/-/g, " ")));
		}
		tab.title = title || tab.key;
	}

	// ----- actions ----------------------------------------------------------

	get_active() {
		return this.tabs.find((t) => t.key === this.active_key) || null;
	}

	activate(key, { replace = false } = {}) {
		if (key === "home") {
			frappe.ui.baron.go("/desk/desktop", { replace });
			return;
		}
		const tab = this.tabs.find((t) => t.key === key);
		if (!tab) return;
		if (key === this.active_key) return;
		this.restoring = { key, scroll: tab.scroll || 0 };
		frappe.ui.baron.go(tab.url, { replace });
	}

	// a tab whose address would create a fresh record if opened again
	is_new_placeholder(tab) {
		if (!tab || !tab.doctype || !tab.docname) return false;
		if (tab.docname === "new") return true;
		return tab.docname.startsWith("new-") && !locals[tab.doctype]?.[tab.docname];
	}

	// a record's values, without Frappe's internal "__" keys
	snapshot(doc) {
		try {
			return JSON.stringify(doc, (key, value) => (key.startsWith("__") ? undefined : value));
		} catch (e) {
			return null;
		}
	}

	is_dirty(tab) {
		if (!tab || !tab.doctype) return false;
		const doc = locals[tab.doctype]?.[tab.docname];
		if (!doc || !doc.__unsaved) return false;
		if (doc.__islocal) {
			const before = this.new_snapshots[`${tab.doctype}/${tab.docname}`];
			// not settled yet, or could not compare: treat as untouched
			if (!before) return false;
			return this.snapshot(doc) !== before;
		}
		return true;
	}

	close(key, force) {
		const tab = this.tabs.find((t) => t.key === key);
		if (!tab) return;
		if (!force && this.is_dirty(tab)) {
			frappe.confirm(
				__("«{0}» فيه تغييرات غير محفوظة. إغلاق التبويب وتجاهل التغييرات؟", [
					frappe.utils.escape_html(tab.title),
				]),
				() => {
					const doc = locals[tab.doctype]?.[tab.docname];
					if (doc) frappe.model.remove_from_locals(tab.doctype, tab.docname);
					this.close(key, true);
				}
			);
			return;
		}
		const index = this.tabs.indexOf(tab);
		this.tabs.splice(index, 1);
		// an unsaved new record: drop it and the "created from a link field"
		// hand-off, so nothing reopens it afterwards
		if (tab.docname && tab.docname.startsWith("new-")) {
			const doc = locals[tab.doctype]?.[tab.docname];
			if (doc && doc.__islocal) frappe.model.remove_from_locals(tab.doctype, tab.docname);
			frappe._from_link = null;
			frappe.route_options = null;
		}
		this.save();
		if (key === this.active_key) {
			// never land on a tab that would just create another new record
			this.tabs = this.tabs.filter((t) => !this.is_new_placeholder(t));
			const opener = tab.opener && this.tabs.find((t) => t.key === tab.opener);
			const next =
				opener || this.tabs[Math.min(index, this.tabs.length - 1)] || null;
			if (next) this.activate(next.key, { replace: true });
			else frappe.ui.baron.go("/desk/desktop", { replace: true });
		} else {
			this.render();
		}
	}

	enforce_limit() {
		while (this.tabs.length > this.max_tabs) {
			const candidates = this.tabs
				.filter((t) => t.key !== this.active_key && !this.is_dirty(t))
				.sort((a, b) => (a.last_used || 0) - (b.last_used || 0));
			if (!candidates.length) break;
			this.tabs = this.tabs.filter((t) => t !== candidates[0]);
		}
	}

	sync_state() {
		// keep dirty dots and titles in step with forms (cheap: ≤ 10 tabs)
		let changed = false;
		this.tabs.forEach((tab) => {
			const dirty = this.is_dirty(tab);
			if (dirty !== Boolean(tab.dirty)) {
				tab.dirty = dirty;
				changed = true;
			}
		});
		if (changed) this.render();
	}

	save() {
		frappe.ui.baron.storage.set(this.storage_key, {
			tabs: this.tabs.map(({ key, url, title, subtitle, app, doctype, docname, route, opener }) => ({
				key,
				opener,
				url,
				title,
				subtitle,
				app,
				doctype,
				docname,
				route,
			})),
		});
		$(document).trigger("baron-tabs-change");
	}

	// ----- rendering --------------------------------------------------------

	tab_icon(tab) {
		const icon = tab.app && frappe.ui.baron.dock?.icons_by_label?.[tab.app];
		// no app known: a coloured letter tile for the doctype / page
		let source = icon || { label: tab.doctype || tab.title || "?" };
		// folders render as a 2×2 grid, unreadable at tab size — use a plain tile
		if (source.children && source.children.length) source = { label: source.label };
		return `<span class="baron-tile baron-tab-icon">${frappe.ui.baron.icon_visual(source)}</span>`;
	}

	render() {
		this.$bar.find(".baron-tab-home").toggleClass("active", this.active_key === "home");
		this.$list.html(
			this.tabs
				.map((tab) => {
					const title = frappe.utils.escape_html(tab.title || tab.key);
					const tooltip = frappe.utils.escape_html(
						tab.subtitle ? `${tab.title} — ${tab.subtitle}` : tab.title || tab.key
					);
					const classes = [
						"baron-tab",
						tab.key === this.active_key ? "active" : "",
						tab.dirty ? "dirty" : "",
					].join(" ");
					// tab.url is already percent-encoded (location.pathname)
					return `<a class="${classes}" href="${frappe.utils.escape_html(tab.url || "#")}" data-key="${frappe.utils.escape_html(tab.key)}"
						role="tab" aria-selected="${tab.key === this.active_key}" draggable="true" title="${tooltip}">
						${this.tab_icon(tab)}
						<span class="baron-tab-title">${title}</span>
						<span class="baron-tab-close" role="button" aria-label="${__("إغلاق التبويب")}">
							${frappe.utils.icon("x", "xs")}<span class="baron-tab-dot"></span>
						</span>
					</a>`;
				})
				.join("")
		);
		const active = this.$list.find(".baron-tab.active").get(0);
		if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
	}
};
