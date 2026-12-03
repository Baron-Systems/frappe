# Copyright (c) 2025, Frappe Technologies and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document


class DesktopSettings(Document):
	# begin: auto-generated types
	# This code is auto-generated. Do not modify anything in this block.

	from typing import TYPE_CHECKING

	if TYPE_CHECKING:
		from frappe.desk.doctype.number_card_link.number_card_link import NumberCardLink
		from frappe.types import DF

		ai_access_level: DF.Literal["Chat only", "Read data", "Read data and create drafts"]
		ai_api_key: DF.Password | None
		ai_base_url: DF.Data | None
		ai_enabled: DF.Check
		ai_instructions: DF.SmallText | None
		ai_model: DF.Data | None
		ai_provider: DF.Literal["Anthropic", "OpenAI", "Ollama"]
		home_number_cards: DF.Table[NumberCardLink]
		home_recent_limit: DF.Int
		home_show_cards: DF.Check
		home_show_recent: DF.Check
		icon_style: DF.Literal["Subtle", "Solid"]
	# end: auto-generated types

	def validate(self):
		if self.ai_enabled and self.ai_provider != "Ollama" and not self.get_password(
			"ai_api_key", raise_exception=False
		):
			frappe.throw(_("Enter the API key of the AI provider, or turn the assistant off."))


@frappe.whitelist()
def get_home_settings():
	"""Home screen configuration for the current user (Baron home).

	Desktop Settings is readable by System Managers only, so the values are read
	here and filtered by what the current user may actually see.
	"""
	settings = frappe.get_cached_doc("Desktop Settings")

	cards = []
	if settings.home_show_cards:
		for row in settings.home_number_cards:
			if not row.card or not frappe.db.exists("Number Card", row.card):
				continue
			card = frappe.get_cached_doc("Number Card", row.card)
			if card.has_permission("read"):
				cards.append({"name": card.name, "label": card.label})

	from frappe.desk.baron_ai import get_status as get_ai_status

	return {
		"show_cards": bool(settings.home_show_cards),
		"cards": cards,
		"show_recent": bool(settings.home_show_recent),
		"recent_limit": settings.home_recent_limit or 5,
		"ai": get_ai_status(),
		"can_configure": frappe.has_permission("Desktop Settings", "write"),
	}
