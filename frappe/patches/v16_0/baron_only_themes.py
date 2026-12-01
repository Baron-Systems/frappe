import frappe


def execute():
	"""Only the Baron themes are offered now: move users off the removed ones."""
	user = frappe.qb.DocType("User")
	# no choice / dark / automatic → Baron Night (the default); light ones → Baron
	frappe.qb.update(user).set(user.desk_theme, "Baron Dark").where(
		user.desk_theme.isnull() | user.desk_theme.isin(["", "Dark", "Automatic"])
	).run()
	frappe.qb.update(user).set(user.desk_theme, "Baron").where(
		user.desk_theme.notin(["Baron", "Baron Dark"])
	).run()
