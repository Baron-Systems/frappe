import Widget from "./base_widget.js";

frappe.provide("frappe.utils");

export default class ShortcutWidget extends Widget {
	constructor(opts) {
		opts.shadow = true;
		super(opts);
	}

	get_config() {
		return {
			name: this.name,
			icon: this.icon,
			label: this.label,
			format: this.format,
			link_to: this.link_to,
			doc_view: this.doc_view,
			color: this.color,
			restrict_to_domain: this.restrict_to_domain,
			stats_filter: this.stats_filter,
			type: this.type,
			url: this.url,
			kanban_board: this.kanban_board,
		};
	}

	// Baron themes: a coloured icon tile before the label (colour from the
	// shortcut's Color field, automatic when Grey/empty), no arrow
	is_baron() {
		return Boolean(frappe.ui.baron?.is_enabled?.());
	}

	baron_icon() {
		if (this.icon) return this.icon;
		if (this.type === "DocType" && this.doc_view === "New") return "plus";
		return (
			{
				DocType: "file-text",
				Report: "chart-column",
				Page: "layout-panel-left",
				Dashboard: "layout-dashboard",
				URL: "external-link",
			}[this.type] || "file-text"
		);
	}

	set_title(max_chars) {
		super.set_title(max_chars);
		if (!this.is_baron()) return;
		const hue = frappe.ui.baron.color_hue(this.color, this.label || this.link_to);
		this.widget[0].style.setProperty("--h", hue);
		this.widget.addClass("baron-colored");
		this.title_field.prepend(frappe.ui.baron.widget_tile(this.baron_icon()));
	}

	setup_events() {
		this.widget.click((e) => {
			if (this.in_customize_mode) return;

			if (this.type == "DocType" && this.doc_view == "New") {
				frappe.ui.form.make_quick_entry(
					this.link_to,
					// Callback to ensure no redirection after insert
					() => {}
				);
				return;
			}

			let route = frappe.utils.generate_route({
				route: this.route,
				name: this.link_to,
				type: this.type,
				is_query_report: this.is_query_report,
				doctype: this.ref_doctype,
				doc_view: this.doc_view,
				kanban_board: this.kanban_board,
				report_ref_doctype: this.report_ref_doctype,
			});

			let filters = frappe.utils.get_filter_from_json(this.stats_filter);
			if (this.type == "DocType" && filters) {
				frappe.route_options = filters;
			}

			if (e.ctrlKey || e.metaKey) {
				frappe.open_in_new_tab = true;
			}

			if (this.type == "URL") {
				window.open(this.url, "_blank");
				return;
			}

			frappe.set_route(route);
		});
	}

	set_actions() {
		if (this.in_customize_mode) return;
		if (!this.is_baron()) {
			let icon_to_append = frappe.utils.icon("es-line-arrow-up-right", "xs", "", "", "ml-2");
			if (frappe.utils.is_rtl(frappe.boot.lang)) {
				icon_to_append = frappe.utils.icon("es-line-arrow-up-left", "xs", "", "", "ml-2");
			}
			$(icon_to_append).appendTo(this.action_area);
		}

		this.widget.addClass("shortcut-widget-box");

		// Make it tabbable
		this.widget.attr({
			role: "link",
			tabindex: 0,
			"aria-label": this.label,
		});

		let filters = frappe.utils.process_filter_expression(this.stats_filter);

		if (
			this.type == "DocType" &&
			this.doc_view != "New" &&
			!frappe.boot.single_types.includes(this.link_to)
		) {
			frappe.db
				.count(this.link_to, {
					filters: filters || [],
				})
				.then((count) => this.set_count(count));
		}
	}

	set_count(count) {
		const get_label = () => {
			if (this.format) {
				return __(this.format).replace(/{}/g, count);
			}
			return count;
		};

		this.action_area.empty();
		const label = get_label();
		if (this.is_baron()) {
			// count badge in the shortcut's own colour
			$(`<div class="baron-count ellipsis">${__(label)}</div>`).appendTo(this.action_area);
			return;
		}
		let color = this.color && count ? this.color.toLowerCase() : "gray";
		$(
			`<div class="indicator-pill no-indicator-dot ellipsis ${color}">${__(label)}</div>`
		).appendTo(this.action_area);

		$(frappe.utils.icon("es-line-arrow-up-right", "xs", "", "", "ml-2")).appendTo(
			this.action_area
		);
	}
}
