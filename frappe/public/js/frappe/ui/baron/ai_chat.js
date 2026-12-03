// Baron UI — the AI assistant chat on the home screen (frappe/desk/baron_ai.py).
//
// A message starts a background turn on the server; progress ("searching sales
// invoices…") arrives over realtime, and the finished answer is read back from
// the conversation (with a slow poll in case realtime is not connected).

frappe.provide("frappe.ui.baron");

const AI_API = "frappe.desk.baron_ai.";

frappe.ui.baron.AIChat = class BaronAIChat {
	constructor($parent, status) {
		this.status = status || {};
		this.conversation = null;
		this.messages = [];
		this.busy = false;
		this.make($parent);
		this.bind_realtime();
		const last = this.storage("get");
		if (last) this.open(last, { quiet: true });
		else this.render();
	}

	// -- helpers ---------------------------------------------------------------

	storage(action, value) {
		const key = `baron_ai_conversation:${frappe.session.user}`;
		try {
			if (action === "get") return localStorage.getItem(key);
			if (value) localStorage.setItem(key, value);
			else localStorage.removeItem(key);
		} catch (e) {
			return null;
		}
	}

	icon(name, size = "sm") {
		return frappe.utils.icon(name, size);
	}

	// model text → safe HTML: escape first (no raw HTML from the model), then
	// Markdown, then keep only links that stay on http(s) or inside the desk
	render_markdown(text) {
		const html = frappe.markdown(frappe.utils.escape_html(text || ""));
		const $tmp = $("<div>").html(html);
		$tmp.find("img, script, iframe, object, embed").remove();
		$tmp.find("a").each((_i, a) => {
			const href = a.getAttribute("href") || "";
			if (/^\/(?!\/)/.test(href)) return; // inside the system
			if (/^https?:\/\//i.test(href)) {
				a.setAttribute("target", "_blank");
				a.setAttribute("rel", "noopener noreferrer");
				return;
			}
			$(a).replaceWith(document.createTextNode(a.textContent));
		});
		$tmp.find("table").wrap('<div class="baron-ai-table"></div>');
		return $tmp.html();
	}

	// -- layout ----------------------------------------------------------------

	make($parent) {
		const settings_btn = this.status.can_configure
			? `<button type="button" class="btn-reset baron-ai-btn" data-action="settings"
					title="${__("إعدادات المساعد")}">${this.icon("settings")}</button>`
			: "";
		this.$wrapper = $(`<div class="baron-home-panel baron-ai">
			<div class="baron-home-panel-head baron-ai-head">
				<h2><span class="baron-ai-mark">${this.icon("sparkles")}</span>${__("المساعد الذكي")}</h2>
				<div class="baron-ai-actions">
					<button type="button" class="btn-reset baron-ai-btn" data-action="history"
						title="${__("المحادثات السابقة")}">${this.icon("history")}</button>
					<button type="button" class="btn-reset baron-ai-btn" data-action="new"
						title="${__("محادثة جديدة")}">${this.icon("plus")}</button>
					<button type="button" class="btn-reset baron-ai-btn" data-action="expand"
						title="${__("تكبير")}">${this.icon("maximize-2")}</button>
					${settings_btn}
				</div>
			</div>
			<div class="baron-ai-history" hidden></div>
			<div class="baron-ai-body" aria-live="polite"></div>
			<form class="baron-ai-composer">
				<textarea rows="1" maxlength="8000"
					placeholder="${__("اسألني عن أي شيء في نظامك…")}"
					aria-label="${__("رسالتك")}"></textarea>
				<button type="submit" class="btn-reset baron-ai-send" title="${__("إرسال")}">
					${this.icon("arrow-up", "md")}
				</button>
			</form>
		</div>`).appendTo($parent);

		this.$body = this.$wrapper.find(".baron-ai-body");
		this.$history = this.$wrapper.find(".baron-ai-history");
		this.$input = this.$wrapper.find("textarea");

		this.$wrapper.on("click", "[data-action]", (e) => {
			const action = e.currentTarget.getAttribute("data-action");
			if (action === "settings") frappe.set_route("Form", "Desktop Settings");
			if (action === "new") this.new_chat();
			if (action === "expand") this.toggle_expand();
			if (action === "history") this.toggle_history();
		});
		this.$wrapper.on("submit", ".baron-ai-composer", (e) => {
			e.preventDefault();
			this.send(this.$input.val());
		});
		this.$input.on("keydown", (e) => {
			if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				this.send(this.$input.val());
			}
		});
		this.$input.on("input", () => this.autosize());
		this.$body.on("click", ".baron-ai-suggestion", (e) => {
			this.send(e.currentTarget.textContent);
		});
		this.$body.on("click", "[data-confirm]", (e) => {
			const $btn = $(e.currentTarget);
			this.confirm_action($btn.attr("data-id"), $btn.attr("data-confirm") === "1");
		});
		this.$history.on("click", "[data-open]", (e) => {
			this.open(e.currentTarget.getAttribute("data-open"));
			this.toggle_history(false);
		});
		this.$history.on("click", "[data-delete]", (e) => {
			e.stopPropagation();
			this.delete_conversation(e.currentTarget.getAttribute("data-delete"));
		});
		this.esc_handler = (e) => {
			if (e.key === "Escape" && this.$wrapper.hasClass("expanded")) this.toggle_expand(false);
		};
		$(document).on("keydown", this.esc_handler);
		// leaving the home screen closes the full-screen chat (one listener for
		// all instances: the router's off() cannot unbind a single handler)
		frappe.ui.baron.AIChat.current = this;
		if (!frappe.ui.baron.AIChat.route_bound) {
			frappe.ui.baron.AIChat.route_bound = true;
			frappe.router.on("change", () => {
				const chat = frappe.ui.baron.AIChat.current;
				if (chat?.$wrapper.hasClass("expanded")) chat.toggle_expand(false);
			});
		}
	}

	autosize() {
		const el = this.$input.get(0);
		el.style.height = "auto";
		el.style.height = Math.min(el.scrollHeight, 160) + "px";
	}

	toggle_expand(force) {
		const on = force ?? !this.$wrapper.hasClass("expanded");
		if (on === this.$wrapper.hasClass("expanded")) return;
		// full screen: lift the panel to <body> (no parent can clip or confine it),
		// and put it back in its place on the home screen afterwards
		if (on) {
			this.placeholder = document.createComment("baron-ai");
			this.$wrapper.before(this.placeholder);
			this.$wrapper.appendTo(document.body);
		} else if (this.placeholder?.parentNode) {
			this.placeholder.replaceWith(this.$wrapper.get(0));
			this.placeholder = null;
		}
		this.$wrapper.toggleClass("expanded", on);
		$("body").toggleClass("baron-ai-expanded", on);
		this.$wrapper
			.find('[data-action="expand"]')
			.html(this.icon(on ? "minimize-2" : "maximize-2"))
			.attr("title", on ? __("تصغير") : __("تكبير"));
		this.scroll_down();
		this.$input.trigger("focus");
	}

	toggle_history(force) {
		const show = force ?? this.$history.prop("hidden");
		this.$history.prop("hidden", !show);
		if (!show) return;
		this.$history.html(`<div class="baron-ai-muted">${__("جاري التحميل…")}</div>`);
		frappe
			.xcall(AI_API + "list_conversations")
			.then((rows) => {
				const esc = frappe.utils.escape_html;
				this.$history.html(
					rows.length
						? rows
								.map(
									(r) => `<div class="baron-ai-history-row ${
										r.name === this.conversation ? "active" : ""
									}">
									<button type="button" class="btn-reset" data-open="${esc(r.name)}">
										<span class="baron-ai-history-title">${esc(r.title || __("محادثة"))}</span>
										<span class="baron-ai-muted">${esc(frappe.datetime.prettyDate(r.modified))}</span>
									</button>
									<button type="button" class="btn-reset baron-ai-btn" data-delete="${esc(r.name)}"
										title="${__("حذف")}">${this.icon("trash-2")}</button>
								</div>`
								)
								.join("")
						: `<div class="baron-ai-muted">${__("لا توجد محادثات سابقة.")}</div>`
				);
			})
			.catch(() => this.$history.prop("hidden", true));
	}

	// -- rendering -------------------------------------------------------------

	suggestions() {
		if (this.status.access_level === "Chat only") {
			return [
				__("كيف أنشئ فاتورة مبيعات؟"),
				__("اشرح لي دورة المشتريات في النظام"),
				__("ما الفرق بين المسودة والمعتمد؟"),
			];
		}
		return [
			__("كم فاتورة مبيعات صدرت هذا الشهر وما مجموعها؟"),
			__("من أكثر 5 عملاء شراءً هذه السنة؟"),
			__("ما الفواتير المستحقة غير المدفوعة؟"),
		];
	}

	render() {
		if (!this.messages.length) {
			this.$body.html(`<div class="baron-ai-welcome">
				<span class="baron-ai-welcome-mark">${this.icon("sparkles", "lg")}</span>
				<strong>${__("أهلاً {0}، كيف أقدر أساعدك؟", [
					frappe.utils.escape_html(
						(frappe.user_info(frappe.session.user).fullname || "").split(" ")[0]
					),
				])}</strong>
				<p>${
					this.status.access_level === "Chat only"
						? __("اسألني عن استخدام النظام وأي سؤال عام.")
						: __("أقرأ بيانات النظام بصلاحياتك أنت فقط، وأجاوبك بالأرقام.")
				}</p>
				<div class="baron-ai-suggestions">${this.suggestions()
					.map((s) => `<button type="button" class="btn-reset baron-ai-suggestion">${s}</button>`)
					.join("")}</div>
			</div>`);
		} else {
			this.$body.html(this.messages.map((m) => this.message_html(m)).join(""));
		}
		if (this.busy) this.$body.append(this.typing_html(this.step));
		if (this.error) {
			this.$body.append(`<div class="baron-ai-error">${frappe.utils.escape_html(this.error)}</div>`);
		}
		this.$wrapper.toggleClass("busy", !!this.busy);
		this.scroll_down();
	}

	message_html(m) {
		const esc = frappe.utils.escape_html;
		if (m.role === "user") {
			return `<div class="baron-ai-msg user"><div class="baron-ai-bubble">${esc(m.text)}</div></div>`;
		}
		const steps = (m.steps || []).length
			? `<details class="baron-ai-steps"><summary>${__("{0} خطوات بحث", [
					m.steps.length,
			  ])}</summary><ul>${m.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>`
			: "";
		return `<div class="baron-ai-msg assistant">
			<span class="baron-ai-avatar">${this.icon("sparkles")}</span>
			<div class="baron-ai-bubble">
				${steps}
				<div class="baron-ai-text">${this.render_markdown(m.text)}</div>
				${m.action ? this.action_html(m.action) : ""}
			</div>
		</div>`;
	}

	action_html(a) {
		const esc = frappe.utils.escape_html;
		const rows = Object.entries(a.values || {})
			.filter(([, v]) => !Array.isArray(v) && v !== null && v !== "")
			.slice(0, 10)
			.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v))}</td></tr>`)
			.join("");
		const tables = Object.entries(a.values || {})
			.filter(([, v]) => Array.isArray(v))
			.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${__("{0} سطر", [v.length])}</td></tr>`)
			.join("");
		let footer = "";
		if (a.status === "pending") {
			footer = `<div class="baron-ai-action-buttons">
				<button type="button" class="btn btn-primary btn-sm" data-confirm="1" data-id="${esc(a.id)}">
					${__("تأكيد إنشاء المسودة")}</button>
				<button type="button" class="btn btn-default btn-sm" data-confirm="0" data-id="${esc(a.id)}">
					${__("إلغاء")}</button>
			</div>`;
		} else if (a.status === "done") {
			footer = `<a class="baron-ai-action-done" href="${esc(a.url || "#")}">
				${this.icon("check")} ${__("تم إنشاء المسودة {0} — فتح", [esc(a.name || "")])}</a>`;
		} else {
			footer = `<div class="baron-ai-muted">${__("أُلغيت")}</div>`;
		}
		return `<div class="baron-ai-action ${esc(a.status)}">
			<div class="baron-ai-action-head">${this.icon("file-text")}
				<span>${__("مسودة {0}", [esc(a.label || a.doctype)])}</span></div>
			${a.summary ? `<p>${esc(a.summary)}</p>` : ""}
			<table>${rows}${tables}</table>
			${footer}
		</div>`;
	}

	typing_html(step) {
		return `<div class="baron-ai-msg assistant pending">
			<span class="baron-ai-avatar">${this.icon("sparkles")}</span>
			<div class="baron-ai-bubble">
				<span class="baron-ai-dots"><i></i><i></i><i></i></span>
				<span class="baron-ai-step">${frappe.utils.escape_html(step || __("يفكر…"))}</span>
			</div>
		</div>`;
	}

	scroll_down() {
		const el = this.$body.get(0);
		if (el) el.scrollTop = el.scrollHeight;
	}

	// -- state -----------------------------------------------------------------

	apply(state) {
		this.conversation = state.name;
		this.messages = state.messages || [];
		this.busy = state.status === "Running";
		this.error = state.status === "Error" ? state.error : null;
		if (!this.busy) this.step = null;
		this.storage("set", state.name);
		this.render();
		this.watch();
	}

	open(name, { quiet, refresh } = {}) {
		return frappe
			.xcall(AI_API + "get_conversation", { name })
			.then((state) => {
				this.refresh_failures = 0;
				this.apply(state);
			})
			.catch(() => {
				// a refresh of the open chat that failed (network blip): keep it and
				// try again; give up after a few failures (e.g. deleted in another tab)
				if (refresh && (this.refresh_failures = (this.refresh_failures || 0) + 1) < 4) {
					return this.watch();
				}
				this.refresh_failures = 0;
				// deleted or not ours any more: start fresh
				this.storage("set", null);
				this.new_chat();
				if (!quiet) frappe.show_alert({ message: __("تعذّر فتح المحادثة"), indicator: "red" });
			});
	}

	new_chat() {
		this.conversation = null;
		this.messages = [];
		this.busy = false;
		this.error = null;
		this.step = null;
		this.storage("set", null);
		this.render();
		this.$input.trigger("focus");
	}

	send(text) {
		text = (text || "").trim();
		if (!text || this.busy) return;
		this.$input.val("");
		this.autosize();
		this.messages.push({ role: "user", text });
		this.busy = true;
		this.error = null;
		this.step = null;
		this.render();
		frappe
			.xcall(AI_API + "send_message", { message: text, conversation: this.conversation })
			.then((state) => this.apply(state))
			.catch(() => {
				this.messages.pop();
				this.busy = false;
				this.$input.val(text);
				this.render();
			});
	}

	confirm_action(id, confirm) {
		this.$body.find(`[data-id="${CSS.escape(id)}"]`).prop("disabled", true);
		frappe
			.xcall(AI_API + "confirm_action", {
				conversation: this.conversation,
				action_id: id,
				confirm: confirm ? 1 : 0,
			})
			.then((state) => {
				this.apply(state);
				if (confirm) frappe.show_alert({ message: __("تم إنشاء المسودة"), indicator: "green" });
			})
			.catch(() => this.$body.find(`[data-id="${CSS.escape(id)}"]`).prop("disabled", false));
	}

	delete_conversation(name) {
		frappe.confirm(__("حذف هذه المحادثة؟"), () => {
			frappe.xcall(AI_API + "delete_conversation", { name }).then(() => {
				if (name === this.conversation) this.new_chat();
				this.toggle_history(true);
			});
		});
	}

	// -- waiting for the answer ------------------------------------------------

	bind_realtime() {
		this.on_update = (data) => {
			if (!data || data.conversation !== this.conversation || !this.busy) return;
			this.step = data.step;
			this.$body.find(".baron-ai-msg.pending .baron-ai-step").text(data.step || "");
		};
		this.on_done = (data) => {
			if (data && data.conversation === this.conversation) {
				this.open(this.conversation, { quiet: true, refresh: true });
			}
		};
		frappe.realtime.on("baron_ai_update", this.on_update);
		frappe.realtime.on("baron_ai_done", this.on_done);
	}

	// fallback when realtime is not connected: a slow poll while a turn runs
	watch() {
		clearTimeout(this.poll);
		if (!this.busy || !this.conversation) return;
		this.poll = setTimeout(() => {
			if (!document.body.contains(this.$wrapper.get(0))) return this.destroy();
			this.open(this.conversation, { quiet: true, refresh: true });
		}, 4000);
	}

	destroy() {
		clearTimeout(this.poll);
		if (this.$wrapper.hasClass("expanded")) this.$wrapper.remove();
		frappe.realtime.off("baron_ai_update", this.on_update);
		frappe.realtime.off("baron_ai_done", this.on_done);
		$(document).off("keydown", this.esc_handler);
		if (frappe.ui.baron.AIChat.current === this) frappe.ui.baron.AIChat.current = null;
		$("body").removeClass("baron-ai-expanded");
	}
};
