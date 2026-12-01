# Copyright (c) 2025, Frappe Technologies and contributors
# For license information, please see license.txt

import frappe
from frappe.model.document import Document


class DesktopSettings(Document):
	# begin: auto-generated types
	# This code is auto-generated. Do not modify anything in this block.

	from typing import TYPE_CHECKING

	if TYPE_CHECKING:
		from frappe.desk.doctype.desktop_quick_create.desktop_quick_create import DesktopQuickCreate
		from frappe.desk.doctype.number_card_link.number_card_link import NumberCardLink
		from frappe.types import DF

		home_number_cards: DF.Table[NumberCardLink]
		home_quick_create: DF.Table[DesktopQuickCreate]
		home_recent_limit: DF.Int
		home_show_cards: DF.Check
		home_show_quick_create: DF.Check
		home_show_recent: DF.Check
		icon_style: DF.Literal["Subtle", "Solid"]
	# end: auto-generated types

	pass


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

	quick_create = []
	if settings.home_show_quick_create:
		for row in settings.home_quick_create:
			if row.document_type and frappe.has_permission(row.document_type, "create"):
				quick_create.append(
					{
						"document_type": row.document_type,
						"label": row.label,
					}
				)

	return {
		"show_cards": bool(settings.home_show_cards),
		"cards": cards,
		"show_recent": bool(settings.home_show_recent),
		"recent_limit": settings.home_recent_limit or 5,
		"show_quick_create": bool(settings.home_show_quick_create),
		"quick_create": quick_create,
		"can_configure": frappe.has_permission("Desktop Settings", "write"),
	}
