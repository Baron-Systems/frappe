# Copyright (c) 2026, Frappe Technologies and contributors
# For license information, please see license.txt

# Chats with the Baron AI assistant (home screen). Each user reaches only their
# own conversations, through frappe.desk.baron_ai; this DocType itself is open
# to System Managers only.

from frappe.model.document import Document


class AIConversation(Document):
	# begin: auto-generated types
	# This code is auto-generated. Do not modify anything in this block.

	from typing import TYPE_CHECKING

	if TYPE_CHECKING:
		from frappe.types import DF

		error: DF.SmallText | None
		history: DF.LongText | None
		messages: DF.LongText | None
		provider: DF.Data | None
		status: DF.Literal["Idle", "Running", "Error"]
		title: DF.Data | None
		user: DF.Link | None
	# end: auto-generated types

	pass
