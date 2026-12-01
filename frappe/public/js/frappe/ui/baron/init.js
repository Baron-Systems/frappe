// Baron UI bootstrap: mounts the bottom dock and the tabs bar once the desk is ready.
// Both are always mounted; CSS shows them only under the Baron themes
// (html[data-brand="baron"]), so switching theme turns them on/off instantly.

frappe.provide("frappe.ui.baron");

$(document).on("app_ready", () => {
	if (!frappe.boot || !frappe.boot.setup_complete || frappe.boot.home_page === "setup-wizard") return;
	if (frappe.ui.baron.dock) return;
	frappe.ui.baron.apply_wallpaper?.(frappe.ui.baron.get_wallpaper());
	try {
		frappe.ui.baron.dock = new frappe.ui.baron.Dock();
		frappe.ui.baron.tabs = new frappe.ui.baron.Tabs();
		// menu, notifications and account buttons go into the tabs bar
		frappe.ui.baron.topbar = new frappe.ui.baron.Topbar();
		frappe.ui.baron.dock.on_route_change();
	} catch (e) {
		console.error("Baron UI failed to start", e);
	}
});
