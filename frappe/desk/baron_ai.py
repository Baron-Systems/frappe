# Copyright (c) 2026, Frappe Technologies and contributors
# For license information, please see license.txt

"""Baron AI assistant — the chat on the home screen.

Settings live in Desktop Settings (provider, model, key, access level). A turn
runs in a background job (it can take a while: the model may look things up
several times), and the browser is told about progress over realtime.

The assistant always acts as the user who is chatting: every lookup goes
through frappe.get_list / Document permission checks, so it never sees more
than that user may. With the "create drafts" level it only *proposes* a draft;
the record is inserted (never submitted) when the user presses confirm.
"""

import json
from urllib.parse import quote

import frappe
from frappe import _
from frappe.model import no_value_fields, table_fields
from frappe.utils import cint, get_datetime, now_datetime, time_diff_in_seconds

ACCESS_CHAT = "Chat only"
ACCESS_READ = "Read data"
ACCESS_CREATE = "Read data and create drafts"

DEFAULT_MODELS = {"Anthropic": "claude-opus-5-5"}
OLLAMA_URL = "http://localhost:11434/v1"
# Claude models that accept the server-side refusal fallback
FALLBACK_MODELS = {
	"claude-fable-5-2",
	"claude-fable-5-1",
	"claude-opus-5-5",
	"claude-opus-5",
	"claude-sonnet-5-5",
}

MAX_STEPS = 12  # model calls per turn
MAX_TOOL_RESULT = 15000  # characters
# The history sent to the provider is append-only (Claude ties its thinking to
# the exact conversation it saw). Only when it grows very large are the oldest
# turns dropped, down to half, so that happens rarely.
MAX_HISTORY_CHARS = 600_000
STALE_AFTER = 15 * 60  # seconds a "Running" turn may take before it counts as failed
STANDARD_FIELDS = ("name", "creation", "modified", "owner", "docstatus")
PROTECTED_VALUES = {
	"name",
	"owner",
	"creation",
	"modified",
	"modified_by",
	"docstatus",
	"idx",
	"doctype",
	"amended_from",
}


# ---------------------------------------------------------------------------
# settings
# ---------------------------------------------------------------------------


def get_settings():
	return frappe.get_cached_doc("Desktop Settings")


def is_desk_user():
	return frappe.session.user != "Guest" and (
		frappe.get_cached_value("User", frappe.session.user, "user_type") == "System User"
	)


def get_status():
	"""What the home screen needs to know (no secrets)."""
	settings = get_settings()
	return {
		"enabled": bool(settings.ai_enabled) and is_desk_user(),
		"access_level": settings.ai_access_level or ACCESS_READ,
		"can_configure": frappe.has_permission("Desktop Settings", "write"),
	}


def check_enabled():
	if not get_settings().ai_enabled:
		frappe.throw(_("The AI assistant is turned off."))
	if not is_desk_user():
		frappe.throw(_("Not permitted"), frappe.PermissionError)


# ---------------------------------------------------------------------------
# conversations (each user sees only their own)
# ---------------------------------------------------------------------------


def loads(value, default):
	if not value:
		return default
	if isinstance(value, str):
		try:
			return json.loads(value)
		except ValueError:
			return default
	return value


def dumps(value):
	return json.dumps(value, ensure_ascii=False, default=str)


def get_own_conversation(name):
	conv = frappe.get_doc("AI Conversation", name)
	if conv.user != frappe.session.user:
		frappe.throw(_("Not permitted"), frappe.PermissionError)
	return conv


def conversation_state(conv):
	status = conv.status
	error = conv.error
	# a job that died (worker restarted, no worker running) never reports back
	if status == "Running" and time_diff_in_seconds(now_datetime(), get_datetime(conv.modified)) > STALE_AFTER:
		status, error = "Error", _("The assistant did not answer in time. Try again.")
	return {
		"name": conv.name,
		"title": conv.title,
		"status": status,
		"error": error,
		"messages": loads(conv.messages, []),
	}


@frappe.whitelist()
def list_conversations():
	check_enabled()
	return frappe.get_all(
		"AI Conversation",
		filters={"user": frappe.session.user},
		fields=["name", "title", "modified"],
		order_by="modified desc",
		limit=30,
	)


@frappe.whitelist()
def get_conversation(name):
	check_enabled()
	return conversation_state(get_own_conversation(name))


@frappe.whitelist(methods=["POST"])
def delete_conversation(name):
	check_enabled()
	conv = get_own_conversation(name)
	frappe.delete_doc("AI Conversation", conv.name, ignore_permissions=True)
	return True


@frappe.whitelist(methods=["POST"])
def send_message(message, conversation=None):
	check_enabled()
	message = (message or "").strip()
	if not message:
		frappe.throw(_("Write a message first."))
	message = message[:8000]

	if conversation:
		conv = get_own_conversation(conversation)
		if conversation_state(conv)["status"] == "Running":
			frappe.throw(_("Wait for the assistant to finish answering."))
	else:
		conv = frappe.new_doc("AI Conversation")
		conv.user = frappe.session.user
		conv.title = message.splitlines()[0][:80]
		conv.messages = "[]"
		conv.history = "[]"

	settings = get_settings()
	messages = loads(conv.messages, [])
	history = loads(conv.history, [])
	# a conversation started with another provider: carry over the text only
	if conv.provider and conv.provider != settings.ai_provider:
		history = [
			{"role": m["role"], "content": m.get("text") or "…"}
			for m in messages
			if m.get("role") in ("user", "assistant")
		]
	conv.provider = settings.ai_provider

	messages.append({"role": "user", "text": message, "ts": str(now_datetime())})
	history.append({"role": "user", "content": f"[{frappe.utils.today()}]\n{message}"})
	conv.messages = dumps(messages)
	conv.history = dumps(history)
	conv.status = "Running"
	conv.error = None
	conv.save(ignore_permissions=True)

	frappe.enqueue(
		"frappe.desk.baron_ai.run_turn",
		queue="long",
		timeout=STALE_AFTER,
		enqueue_after_commit=True,
		conversation=conv.name,
	)
	return conversation_state(conv)


@frappe.whitelist(methods=["POST"])
def confirm_action(conversation, action_id, confirm=True):
	"""The user pressed confirm / cancel on a proposed draft."""
	check_enabled()
	conv = get_own_conversation(conversation)
	confirm = cint(confirm) if not isinstance(confirm, bool) else confirm
	messages = loads(conv.messages, [])
	history = loads(conv.history, [])

	action = None
	for m in messages:
		if (m.get("action") or {}).get("id") == action_id:
			action = m["action"]
	if not action or action.get("status") != "pending":
		frappe.throw(_("This draft was already handled."))

	if not confirm:
		action["status"] = "cancelled"
		note = f"(System note: the user cancelled the proposed {action['doctype']} draft.)"
	else:
		if (get_settings().ai_access_level or ACCESS_READ) != ACCESS_CREATE:
			frappe.throw(_("The assistant is not allowed to create records."))
		values = {k: v for k, v in (action.get("values") or {}).items() if k not in PROTECTED_VALUES}
		for key, rows in values.items():
			if isinstance(rows, list):  # child table rows: same protection
				values[key] = [
					{k: v for k, v in row.items() if k not in PROTECTED_VALUES | {"parent", "parenttype", "parentfield"}}
					for row in rows
					if isinstance(row, dict)
				]
		doc = frappe.get_doc({**values, "doctype": action["doctype"]})
		doc.docstatus = 0
		doc.insert()  # with the user's own permissions
		action["status"] = "done"
		action["name"] = doc.name
		action["url"] = record_url(doc.doctype, doc.name)
		note = (
			f"(System note: the user confirmed; draft {doc.doctype} {doc.name} was created "
			f"and is not submitted. Link: {action['url']})"
		)

	history.append({"role": "user", "content": note})
	conv.messages = dumps(messages)
	conv.history = dumps(history)
	conv.save(ignore_permissions=True)
	return conversation_state(conv)


# ---------------------------------------------------------------------------
# a turn (background job)
# ---------------------------------------------------------------------------


def publish(conv_name, event, data=None):
	frappe.publish_realtime(
		event,
		{"conversation": conv_name, **(data or {})},
		user=frappe.session.user,
	)


def run_turn(conversation):
	conv = frappe.get_doc("AI Conversation", conversation)
	if conv.user != frappe.session.user:
		return
	settings = get_settings()
	messages = loads(conv.messages, [])
	history = loads(conv.history, [])
	turn = Turn(conv.name, settings)

	try:
		provider = get_provider(settings)
		history = trim_history(history, provider)
		text, history = provider.run(turn.system_prompt(), history, turn)
		messages.append(
			{
				"role": "assistant",
				"text": text,
				"steps": turn.steps,
				**({"action": turn.action} if turn.action else {}),
				"ts": str(now_datetime()),
			}
		)
		conv.status = "Idle"
		conv.error = None
	except Exception as e:
		frappe.db.rollback()
		conv.reload()
		history = loads(conv.history, [])
		# drop the unanswered question so the next try starts clean
		if history and history[-1].get("role") == "user":
			history.pop()
		conv.status = "Error"
		conv.error = friendly_error(e)
		frappe.log_error("Baron AI assistant")

	conv.messages = dumps(messages)
	conv.history = dumps(history)
	conv.save(ignore_permissions=True)
	frappe.db.commit()
	publish(conv.name, "baron_ai_done")


def trim_history(history, provider):
	"""Drop the oldest turns when the history is very large (always start at a user turn)."""
	if len(dumps(history)) <= MAX_HISTORY_CHARS:
		return history
	starts = [i for i, m in enumerate(history) if provider.is_turn_start(m)]
	for start in starts[1:]:
		if len(dumps(history[start:])) <= MAX_HISTORY_CHARS // 2:
			history = history[start:]
			break
	else:
		history = history[starts[-1] :] if starts else history
	return provider.after_trim(history)


def friendly_error(e):
	name = type(e).__name__
	message = str(e) or name
	if "Authentication" in name or "401" in message:
		return _("The AI provider refused the API key. Check it in Desktop Settings.")
	if "RateLimit" in name or "429" in message:
		return _("The AI provider is busy (rate limit). Try again in a minute.")
	if "Connection" in name or "Timeout" in name:
		return _("Could not reach the AI provider. Check the server's internet connection or the Server URL.")
	if "NotFound" in name or "404" in message:
		return _("The AI provider does not know this model. Check the model name in Desktop Settings.")
	if isinstance(e, frappe.ValidationError):
		return message
	return _("The assistant ran into an error: {0}").format(message[:300])


class Turn:
	"""What the model may do in one turn, and what it did."""

	def __init__(self, conv_name, settings):
		self.conv_name = conv_name
		self.settings = settings
		self.access = settings.ai_access_level or ACCESS_READ
		self.steps = []
		self.action = None

	# -- prompt ---------------------------------------------------------------

	def system_prompt(self):
		user = frappe.get_cached_doc("User", frappe.session.user)
		company = frappe.defaults.get_user_default("Company") or frappe.defaults.get_global_default(
			"company"
		)
		lines = [
			"You are the AI assistant inside Baron Systems (أنظمة البارون), a business management "
			"system (ERP) built on Frappe. You help the person chatting with their work in the system.",
			"Reply in the language the user writes in (usually Arabic). Be brief and practical; use "
			"Markdown (short lists, tables for figures). Never invent numbers, names or records: if "
			"you did not read it from the system, say you do not know.",
			f"User: {user.full_name or user.name}."
			+ (f" Default company: {company}." if company else "")
			+ " Each user message starts with today's date in [brackets].",
		]
		if self.access == ACCESS_CHAT:
			lines.append(
				"You cannot read the company's data in this setup. Answer general questions and "
				"explain how to use the system; if asked for figures, say that data access is "
				"turned off by the administrator."
			)
		else:
			lines += [
				"You can read the system's data with your tools, with exactly the permissions of "
				"this user. Work like this: find_doctypes to find the right document type, "
				"describe_doctype to learn its field names, then query_records / aggregate / "
				"get_record. Use the field names exactly as describe_doctype returns them.",
				"Submitted documents have docstatus 1, drafts 0, cancelled 2: for totals of real "
				"transactions filter on docstatus = 1 unless the user asks otherwise.",
				"When you mention a record, link it: [NAME](/desk/<doctype-in-lowercase-with-dashes>/NAME).",
				"If a tool says something is not permitted, tell the user they do not have access to it.",
			]
		if self.access == ACCESS_CREATE:
			lines.append(
				"You may propose ONE new draft record per answer with propose_draft (look up the "
				"doctype's fields first, and use real linked names you have checked). The user sees "
				"a confirmation card and creates it with one click — do not create it any other way, "
				"and never claim it is created before the user confirms. Drafts are never submitted."
			)
		if self.settings.ai_instructions:
			lines.append("Instructions from the company's administrator:\n" + self.settings.ai_instructions)
		return "\n\n".join(lines)

	# -- tools ----------------------------------------------------------------

	def tools(self):
		"""Tool definitions: name, description, JSON schema."""
		if self.access == ACCESS_CHAT:
			return []
		filters_schema = {
			"type": "array",
			"description": 'Filters as [fieldname, operator, value] lists, e.g. [["status", "=", "Paid"], '
			'["posting_date", ">=", "2026-01-01"]]. Operators: =, !=, >, <, >=, <=, like, '
			"not like, in, not in, between, is (value 'set' or 'not set').",
			"items": {"type": "array"},
		}
		tools = [
			(
				"find_doctypes",
				"Find document types (tables) by name, in English or Arabic, e.g. 'invoice', "
				"'فاتورة', 'customer'. Returns only types the user may read.",
				{
					"type": "object",
					"properties": {"query": {"type": "string"}},
					"required": ["query"],
				},
			),
			(
				"describe_doctype",
				"Fields of a document type (fieldname, label, type, linked type / options) that the "
				"user may read. Call before querying a type you have not described yet.",
				{
					"type": "object",
					"properties": {"doctype": {"type": "string"}},
					"required": ["doctype"],
				},
			),
			(
				"query_records",
				"List records of a document type: chosen fields, filters, order, limit (max 50).",
				{
					"type": "object",
					"properties": {
						"doctype": {"type": "string"},
						"fields": {"type": "array", "items": {"type": "string"}},
						"filters": filters_schema,
						"order_by": {
							"type": "string",
							"description": "e.g. 'posting_date desc'",
						},
						"limit": {"type": "integer"},
					},
					"required": ["doctype"],
				},
			),
			(
				"aggregate",
				"COUNT, SUM, AVG, MAX or MIN of a field, optionally grouped by another field "
				"(top 25 groups, largest first). Use for totals, counts, rankings.",
				{
					"type": "object",
					"properties": {
						"doctype": {"type": "string"},
						"function": {
							"type": "string",
							"enum": ["COUNT", "SUM", "AVG", "MAX", "MIN"],
						},
						"field": {
							"type": "string",
							"description": "Field to aggregate ('name' for COUNT).",
						},
						"group_by": {"type": "string"},
						"filters": filters_schema,
					},
					"required": ["doctype", "function"],
				},
			),
			(
				"get_record",
				"One full record (with its child tables) by doctype and name.",
				{
					"type": "object",
					"properties": {
						"doctype": {"type": "string"},
						"name": {"type": "string"},
					},
					"required": ["doctype", "name"],
				},
			),
		]
		if self.access == ACCESS_CREATE:
			tools.append(
				(
					"propose_draft",
					"Propose a new DRAFT record. The user sees a card with the values and creates it "
					"by pressing confirm. Child tables go as lists of row objects under their "
					"table fieldname.",
					{
						"type": "object",
						"properties": {
							"doctype": {"type": "string"},
							"values": {
								"type": "object",
								"description": "fieldname: value",
							},
							"summary": {
								"type": "string",
								"description": "One line describing the draft, in the user's language.",
							},
						},
						"required": ["doctype", "values", "summary"],
					},
				)
			)
		return tools

	def run_tool(self, name, args):
		"""Run a tool; returns (text, is_error)."""
		args = args if isinstance(args, dict) else {}
		label = self.step_label(name, args)
		self.steps.append(label)
		publish(self.conv_name, "baron_ai_update", {"step": label})
		try:
			handler = getattr(self, f"tool_{name}", None)
			if not handler or name not in {t[0] for t in self.tools()}:
				raise frappe.ValidationError(f"Unknown tool: {name}")
			result = handler(**args)
			text = dumps(result)
			if len(text) > MAX_TOOL_RESULT:
				text = text[:MAX_TOOL_RESULT] + " …(truncated: ask for fewer rows or fields)"
			return text, False
		except frappe.PermissionError:
			frappe.clear_messages()
			return "Not permitted: this user has no access to that.", True
		except Exception as e:
			frappe.clear_messages()
			return f"Error: {str(e)[:500] or type(e).__name__}", True

	def step_label(self, name, args):
		doctype = args.get("doctype")
		dt = _(doctype) if doctype else ""
		return {
			"find_doctypes": _("Looking for: {0}").format(args.get("query", "")),
			"describe_doctype": _("Reading the fields of {0}").format(dt),
			"query_records": _("Searching {0}").format(dt),
			"aggregate": _("Calculating in {0}").format(dt),
			"get_record": _("Opening {0} {1}").format(dt, args.get("name", "")),
			"propose_draft": _("Preparing a draft {0}").format(dt),
		}.get(name, name)

	# -- tool implementations ---------------------------------------------------

	def readable_meta(self, doctype):
		if not doctype or not frappe.db.exists("DocType", doctype):
			raise frappe.ValidationError(f"No document type named {doctype!r}. Use find_doctypes.")
		meta = frappe.get_meta(doctype)
		if meta.istable:
			raise frappe.ValidationError(
				f"{doctype} is a child table; read it through its parent with get_record."
			)
		if not frappe.has_permission(doctype, "read"):
			raise frappe.PermissionError
		return meta

	def permitted_fields(self, meta):
		fields = set(meta.get_permitted_fieldnames(user=frappe.session.user))
		fields -= {df.fieldname for df in meta.fields if df.fieldtype == "Password"}
		return fields | set(STANDARD_FIELDS)

	def check_fields(self, fields, allowed, what="field"):
		for f in fields:
			if f not in allowed:
				raise frappe.ValidationError(
					f"Unknown or not permitted {what}: {f!r}. Use describe_doctype for field names."
				)

	def clean_filters(self, filters, allowed):
		if not filters:
			return []
		if isinstance(filters, dict):
			filters = [[k, "=", v] for k, v in filters.items()]
		out = []
		for f in filters:
			if not isinstance(f, list | tuple) or len(f) < 2:
				raise frappe.ValidationError(f"Bad filter: {f!r}")
			f = list(f)
			if len(f) == 4:  # [doctype, field, op, value]
				f = f[1:]
			if len(f) == 2:
				f = [f[0], "=", f[1]]
			self.check_fields([f[0]], allowed, "filter field")
			out.append(f)
		return out

	def tool_find_doctypes(self, query=""):
		q = (query or "").strip().lower()
		if not q:
			return []
		found = []
		for d in frappe.get_all(
			"DocType", filters={"istable": 0, "issingle": 0}, fields=["name", "module"], order_by="name"
		):
			label = _(d.name)
			if q in d.name.lower() or q in label.lower():
				if frappe.has_permission(d.name, "read"):
					found.append({"doctype": d.name, "label": label, "module": d.module})
			if len(found) >= 20:
				break
		return found or f"Nothing matches {query!r}. Try another word (English names work best)."

	def tool_describe_doctype(self, doctype):
		if doctype and frappe.db.exists("DocType", doctype) and frappe.get_meta(doctype).istable:
			# a child table: its structure only (rows are read through the parent)
			meta = frappe.get_meta(doctype)
			allowed = {df.fieldname for df in meta.fields if not df.permlevel}
		else:
			meta = self.readable_meta(doctype)
			allowed = self.permitted_fields(meta)
			# child tables of the fields the user may read (permlevel 0)
			allowed |= {df.fieldname for df in meta.fields if df.fieldtype in table_fields and not df.permlevel}
		fields = []
		for df in meta.fields:
			if df.fieldname not in allowed or df.fieldtype == "Password":
				continue
			if df.fieldtype in no_value_fields and df.fieldtype not in table_fields:
				continue
			field = {"fieldname": df.fieldname, "label": _(df.label or ""), "type": df.fieldtype}
			if df.fieldtype in ("Link", "Dynamic Link", "Table", "Table MultiSelect", "Select") and df.options:
				field["options"] = df.options[:200]
			if df.reqd:
				field["required"] = 1
			fields.append(field)
		return {
			"doctype": doctype,
			"label": _(doctype),
			"is_child_table": bool(meta.istable),
			"is_submittable": bool(meta.is_submittable),
			"title_field": meta.title_field,
			"fields": fields,
		}

	def tool_query_records(self, doctype, fields=None, filters=None, order_by=None, limit=20):
		meta = self.readable_meta(doctype)
		allowed = self.permitted_fields(meta)
		fields = [f for f in (fields or []) if f] or ["name", *([meta.title_field] if meta.title_field else [])]
		self.check_fields(fields, allowed)
		if order_by:
			parts = order_by.split()
			self.check_fields([parts[0]], allowed, "order field")
			if len(parts) > 2 or (len(parts) == 2 and parts[1].lower() not in ("asc", "desc")):
				raise frappe.ValidationError("order_by must look like 'fieldname desc'")
		rows = frappe.get_list(
			doctype,
			fields=list(dict.fromkeys(fields)),
			filters=self.clean_filters(filters, allowed),
			order_by=order_by or "creation desc",
			limit_page_length=max(1, min(cint(limit) or 20, 50)),
		)
		return {"count": len(rows), "rows": rows}

	def tool_aggregate(self, doctype, function, field="name", group_by=None, filters=None):
		meta = self.readable_meta(doctype)
		allowed = self.permitted_fields(meta)
		function = (function or "").upper()
		if function not in ("COUNT", "SUM", "AVG", "MAX", "MIN"):
			raise frappe.ValidationError("function must be COUNT, SUM, AVG, MAX or MIN")
		field = field or "name"
		self.check_fields([field] + ([group_by] if group_by else []), allowed)
		fields = [{function: field, "as": "value"}]
		if not group_by:
			rows = frappe.get_list(doctype, fields=fields, filters=self.clean_filters(filters, allowed))
			return rows[0] if rows else {"value": None}
		rows = frappe.get_list(
			doctype,
			fields=[group_by, *fields],
			filters=self.clean_filters(filters, allowed),
			group_by=group_by,
			limit_page_length=1000,
		)
		rows.sort(key=lambda r: r.get("value") or 0, reverse=True)
		return {"groups": len(rows), "top": rows[:25]}

	def tool_get_record(self, doctype, name):
		self.readable_meta(doctype)
		doc = frappe.get_doc(doctype, name)
		doc.check_permission("read")
		doc.apply_fieldlevel_read_permissions()
		data = doc.as_dict(no_nulls=True)
		for key, value in list(data.items()):
			if isinstance(value, list):
				data[key] = [
					{k: v for k, v in row.items() if k not in ("parent", "parenttype", "doctype", "owner",
					"creation", "modified", "modified_by")}
					for row in value[:40]
				]
		for df in doc.meta.fields:
			if df.fieldtype == "Password":
				data.pop(df.fieldname, None)
		data["url"] = record_url(doctype, doc.name)
		return data

	def tool_propose_draft(self, doctype, values=None, summary=""):
		meta = self.readable_meta(doctype)
		if meta.issingle:
			raise frappe.ValidationError("Settings pages cannot be created.")
		if not frappe.has_permission(doctype, "create"):
			raise frappe.PermissionError
		if self.action:
			raise frappe.ValidationError("Only one draft per answer.")
		values = {k: v for k, v in (values or {}).items() if k not in PROTECTED_VALUES}
		valid = {df.fieldname for df in meta.fields}
		self.check_fields(values.keys(), valid)
		self.action = {
			"id": frappe.generate_hash(length=10),
			"doctype": doctype,
			"label": _(doctype),
			"values": values,
			"summary": summary,
			"status": "pending",
		}
		return (
			"The draft is shown to the user with a confirm button. It is NOT created yet: tell "
			"the user briefly what it contains and to press confirm if it is right."
		)


def record_url(doctype, name):
	return f"/desk/{frappe.scrub(doctype).replace('_', '-')}/{quote(str(name), safe='')}"


# ---------------------------------------------------------------------------
# providers
# ---------------------------------------------------------------------------


def get_provider(settings):
	provider = settings.ai_provider or "Anthropic"
	model = (settings.ai_model or "").strip() or DEFAULT_MODELS.get(provider)
	if not model:
		frappe.throw(_("Set the model name in Desktop Settings."))
	key = settings.get_password("ai_api_key", raise_exception=False)
	base_url = (settings.ai_base_url or "").strip() or None
	if provider == "Anthropic":
		return AnthropicProvider(model, key, base_url)
	if provider == "Ollama":
		return OpenAIProvider(model, key or "ollama", base_url or OLLAMA_URL)
	return OpenAIProvider(model, key, base_url)


def strip_thinking(history):
	"""Remove thinking blocks from Claude's turns (text and tool calls stay)."""
	out = []
	for m in history:
		if m.get("role") == "assistant" and isinstance(m.get("content"), list):
			blocks = [b for b in m["content"] if b.get("type") not in ("thinking", "redacted_thinking")]
			m = {**m, "content": blocks or [{"type": "text", "text": "…"}]}
		out.append(m)
	return out


def missing_package(name):
	return frappe.ValidationError(
		_("The Python package {0} is not installed on the server. Run: bench pip install {0}").format(name)
	)


class AnthropicProvider:
	"""Claude, through the official anthropic SDK (manual tool loop)."""

	def __init__(self, model, key, base_url):
		try:
			import anthropic
		except ImportError:
			raise missing_package("anthropic") from None
		self.anthropic = anthropic
		self.model = model
		# a long answer (up to max_tokens, with thinking) can take a few minutes
		self.client = anthropic.Anthropic(api_key=key, base_url=base_url, timeout=300.0)

	@staticmethod
	def is_turn_start(m):
		return m.get("role") == "user" and isinstance(m.get("content"), str)

	@staticmethod
	def after_trim(history):
		# earlier turns are gone, so the thinking blocks no longer match: drop them
		return strip_thinking(history)

	def create(self, system, history, tools):
		try:
			return self._create(system, history, tools)
		except self.anthropic.BadRequestError as e:
			# the conversation changed under its thinking blocks (settings or
			# instructions edited): the documented recovery is to strip them, once
			if "signature" not in str(e) and "thinking" not in str(e):
				raise
			history[:] = strip_thinking(history)
			return self._create(system, history, tools)

	def _create(self, system, history, tools):
		params = {
			"model": self.model,
			"max_tokens": 16000,
			# tools + system are the same on every call: cache them
			"system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
			"messages": history,
		}
		if tools:
			params["tools"] = [
				{"name": name, "description": description, "input_schema": schema}
				for name, description, schema in tools
			]
		if self.model in FALLBACK_MODELS:
			# a declined request is re-run on a fallback model inside the same call
			# (sent as a raw body field, so an older SDK version does not reject it)
			return self.client.beta.messages.create(
				betas=["server-side-fallback-2026-07-01"], extra_body={"fallbacks": "default"}, **params
			)
		return self.client.messages.create(**params)

	def run(self, system, history, turn):
		tools = turn.tools()
		for _step in range(MAX_STEPS):
			response = self.create(system, history, tools)
			# keep every block as returned (thinking, fallback…): the API needs them back unchanged
			history.append({"role": "assistant", "content": response.to_dict()["content"]})
			text = "\n\n".join(b.text for b in response.content if b.type == "text" and b.text).strip()

			if response.stop_reason == "pause_turn":
				continue
			if response.stop_reason == "refusal":
				return text or _("Sorry, I can't help with that request."), history
			if response.stop_reason == "tool_use":
				results = []
				for block in response.content:
					if block.type == "tool_use":
						output, is_error = turn.run_tool(block.name, block.input)
						result = {"type": "tool_result", "tool_use_id": block.id, "content": output}
						if is_error:
							result["is_error"] = True
						results.append(result)
				history.append({"role": "user", "content": results})
				continue
			if response.stop_reason == "max_tokens":
				text += "\n\n" + _("(The answer was cut off because it was too long.)")
			return text or "…", history

		return _("I needed too many steps for this question. Try asking more precisely."), history


class OpenAIProvider:
	"""OpenAI, or any OpenAI-compatible server (Ollama), through the openai SDK."""

	def __init__(self, model, key, base_url):
		try:
			import openai
		except ImportError:
			raise missing_package("openai") from None
		if not key:
			frappe.throw(_("Enter the API key in Desktop Settings."))
		self.model = model
		self.client = openai.OpenAI(api_key=key, base_url=base_url, timeout=180.0)

	@staticmethod
	def is_turn_start(m):
		return m.get("role") == "user"

	@staticmethod
	def after_trim(history):
		return history

	def run(self, system, history, turn):
		tools = [
			{
				"type": "function",
				"function": {"name": name, "description": description, "parameters": schema},
			}
			for name, description, schema in turn.tools()
		]
		for _step in range(MAX_STEPS):
			params = {
				"model": self.model,
				"messages": [{"role": "system", "content": system}, *history],
			}
			if tools:
				params["tools"] = tools
			response = self.client.chat.completions.create(**params)
			choice = response.choices[0]
			message = choice.message
			calls = message.tool_calls or []
			entry = {"role": "assistant", "content": message.content or ""}
			if calls:
				entry["tool_calls"] = [
					{
						"id": c.id,
						"type": "function",
						"function": {"name": c.function.name, "arguments": c.function.arguments or "{}"},
					}
					for c in calls
				]
			history.append(entry)

			if not calls:
				text = (message.content or "").strip()
				if choice.finish_reason == "length":
					text += "\n\n" + _("(The answer was cut off because it was too long.)")
				return text or "…", history

			for c in calls:
				try:
					args = json.loads(c.function.arguments or "{}")
				except ValueError:
					args = None
				if isinstance(args, dict):
					output, _error = turn.run_tool(c.function.name, args)
				else:
					output = "Error: the arguments were not valid JSON."
				history.append({"role": "tool", "tool_call_id": c.id, "content": output})

		return _("I needed too many steps for this question. Try asking more precisely."), history
