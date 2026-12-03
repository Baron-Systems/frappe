// Copyright (c) 2025, Frappe Technologies and contributors
// For license information, please see license.txt

frappe.ui.form.on("Desktop Settings", {
	refresh(frm) {
		frm.add_custom_button(__("Visit Desktop"), () => frappe.set_route("desktop"));
	},
	ai_provider(frm) {
		// sensible starting values for the chosen AI provider
		if (frm.doc.ai_provider === "Ollama" && !frm.doc.ai_base_url) {
			frm.set_value("ai_base_url", "http://localhost:11434/v1");
		}
		if (frm.doc.ai_provider !== "Ollama" && frm.doc.ai_base_url === "http://localhost:11434/v1") {
			frm.set_value("ai_base_url", "");
		}
	},
});
