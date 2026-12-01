// Baron UI — home screen backgrounds ("الخلفية").
//
// The chosen wallpaper is set as html[data-baron-wallpaper]; baron_ui.scss draws
// it behind the home screen (CSS only, light and dark versions). The choice is
// a user default on the server (same on every device) and cached in
// localStorage so the page never flashes the wrong one.

frappe.provide("frappe.ui.baron");

frappe.ui.baron.wallpapers = [
	{ name: "water", label: __("مائي"), info: __("تموّجات ماء هادئة") },
	{ name: "silk", label: __("حرير"), info: __("كحلي وذهبي ناعم") },
	{ name: "marble", label: __("رخام"), info: __("رخام عاجي بعروق ذهبية") },
	{ name: "aurora", label: __("شفق"), info: __("ألوان الشفق القطبي") },
	{ name: "sky", label: __("سماء"), info: __("فجر هادئ، وسماء نجوم في الوضع الداكن") },
];
frappe.ui.baron.default_wallpaper = "sky";

// frappe.session is filled in after the bundles run; boot already has the user
frappe.ui.baron.wallpaper_cache_key = () =>
	`baron_wallpaper_choice:${frappe.session?.user || frappe.boot?.user?.name || ""}`;

frappe.ui.baron.get_wallpaper = () => {
	const known = (name) => frappe.ui.baron.wallpapers.some((w) => w.name === name);
	const saved = frappe.boot?.user?.defaults?.baron_wallpaper;
	if (known(saved)) return saved;
	let cached = null;
	try {
		cached = localStorage.getItem(frappe.ui.baron.wallpaper_cache_key());
	} catch (e) {
		cached = null;
	}
	return known(cached) ? cached : frappe.ui.baron.default_wallpaper;
};

frappe.ui.baron.apply_wallpaper = (name) => {
	document.documentElement.setAttribute("data-baron-wallpaper", name);
};

// a choice the user made (only that is cached — so a changed default still
// reaches everyone who never picked one)
frappe.ui.baron.set_wallpaper = (name) => {
	frappe.ui.baron.apply_wallpaper(name);
	try {
		localStorage.setItem(frappe.ui.baron.wallpaper_cache_key(), name);
	} catch (e) {
		// storage blocked — the server copy still applies on the next load
	}
	if (frappe.boot?.user?.defaults) frappe.boot.user.defaults.baron_wallpaper = name;
	return frappe.xcall("frappe.core.doctype.user.user.set_baron_wallpaper", { wallpaper: name });
};

frappe.ui.baron.WallpaperPicker = class BaronWallpaperPicker {
	constructor() {
		this.dialog = new frappe.ui.Dialog({ title: __("خلفية الصفحة الرئيسية") });
		this.dialog.$wrapper.addClass("baron-wallpaper-dialog");
		this.$grid = $(`<div class="baron-wallpaper-grid" role="radiogroup"
			aria-label="${__("خلفية الصفحة الرئيسية")}"></div>`).appendTo(this.dialog.$body);
		this.render();
		this.$grid.on("click", ".baron-wallpaper-option", (e) => {
			this.choose(e.currentTarget.getAttribute("data-name"));
		});
	}

	render() {
		const current = frappe.ui.baron.get_wallpaper();
		const esc = frappe.utils.escape_html;
		this.$grid.html(
			frappe.ui.baron.wallpapers
				.map(
					(w) => `<button type="button" class="btn-reset baron-wallpaper-option ${
						w.name === current ? "selected" : ""
					}" data-name="${esc(w.name)}" role="radio" aria-checked="${w.name === current}" title="${esc(
						w.info
					)}">
						<span class="baron-wallpaper-swatch" data-baron-wallpaper="${esc(w.name)}">
							<span class="baron-wallpaper-check">${frappe.utils.icon("check", "sm")}</span>
						</span>
						<span class="baron-wallpaper-label">${esc(w.label)}</span>
					</button>`
				)
				.join("")
		);
	}

	choose(name) {
		if (!name || name === frappe.ui.baron.get_wallpaper()) return;
		frappe.ui.baron
			.set_wallpaper(name)
			.then(() => frappe.show_alert({ message: __("تم تغيير الخلفية"), indicator: "green" }, 2))
			.catch(() => frappe.show_alert({ message: __("تعذّر حفظ الخلفية"), indicator: "red" }));
		this.render();
	}

	show() {
		this.dialog.show();
	}
};

// set it as early as possible (boot is inlined in the page before the bundles)
try {
	frappe.ui.baron.apply_wallpaper(frappe.ui.baron.get_wallpaper());
} catch (e) {
	// boot not ready: init.js applies it on app_ready
}
