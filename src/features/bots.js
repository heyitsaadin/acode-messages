// Bots: make a bot, copy its token, add it to a group. A bot is an account that runs a program;
// the server side lives in acode-messages-server (api/me.js serves /api/bots, see BOTS.md there).
export class BotsMethods {
	/* ---------- helpers ---------- */

	// Opened from the plugin's settings page: bring up the messages page, then the list.
	async openBots() {
		await this.launch();
		if (!this.$page || !this.state.user?.id) return;
		this.openedAt = 0;
		this.botsList();
	}

	// Signs the browser in to this account: the server makes a device session (the same thing account switching uses),
	// and the website page takes its secret from the part of the link after "#", which is never sent to any server.
	async botWeb() {
		this.flash("Opening the website…");
		try {
			const { refresh } = await this.api("session", { method: "POST", body: JSON.stringify({ label: "Bots website" }) });
			if (!refresh) throw new Error("The server didn't return a sign-in link");
			window.open(`${this.base}/bots.html#r=${refresh}`, "_system");
		} catch (e) {
			this.flash(/HTTP 404/.test(e?.message || "") ? "This server doesn't have the website yet. Update acode-messages-server first." : e?.message || "Couldn't open the website");
		}
	}

	botErr(e) {
		const m = e?.message || "Something went wrong";
		if (/migration 024/i.test(m)) return "Greetings need the server's latest database update (migration 024) first.";
		if (/HTTP 501|migration 02\d/i.test(m)) return "Bots aren't switched on on this server yet.";
		if (/HTTP 404/.test(m)) return "This server doesn't support bots yet. Update acode-messages-server first.";
		return m;
	}

	botPost(body) {
		return this.api("bots", { method: "POST", body: JSON.stringify(body) });
	}

	// One bot as a row: picture, name with the BOT tag, a line of small text. fn gets the small text element
	// so the caller can write progress into it ("Adding…", "Added ✓").
	botRow(b, sub, fn) {
		const $sub = this.el("small", { text: sub });
		const $row = this.el("div", { class: "am-dm", onclick: () => fn?.($sub) }, this.avatar(b, 42), this.el("div", { class: "bd" }, this.el("b", {}, b.name, ...this.badges({ ...b, is_bot: true })), $sub));
		return $row;
	}

	botInfo(text) {
		return this.el("div", { class: "am-sub", style: "margin:0 14px 8px", text });
	}

	/* ---------- my bots ---------- */

	botsList() {
		const el = this.el.bind(this);
		const $list = el("div", {}, this.sk("100%", 56, 12));
		const $e = el("div", { class: "am-ferr" });
		this.sheet(
			"My bots",
			this.botInfo("A bot is an account that runs a program. Make one, copy its token, then add it to a group you manage. Each person can have up to 5."),
			$list,
			$e,
			this.item("plus", "Create a bot", () => this.botForm(null)),
			this.item("globe", "Manage on the website", () => this.botWeb(), "", "Edit your bots and greetings in a browser"),
			this.item("close", "Close", () => this.closeSheet()),
		);
		this.api("bots", { cache: "no-store" })
			.then(({ bots }) => {
				this.botCache = bots || [];
				if (!this.botCache.length) return this.put($list, el("div", { class: "am-note", text: "You haven't made any bots yet." }));
				this.put(
					$list,
					...this.botCache.map((b) => {
						const n = Number(b.servers) || 0;
						return this.botRow(b, `${n} group${n === 1 ? "" : "s"} · ${b.public ? "Public" : "Private"}`, () => this.botDetail(b));
					}),
				);
			})
			.catch((e) => {
				$e.textContent = this.botErr(e);
				this.put($list);
			});
	}

	/* ---------- create / edit ---------- */

	botForm(bot) {
		const el = this.el.bind(this);
		const isNew = !bot;
		let pub = !!bot?.public;
		const $name = el("input", { class: "am-inp", placeholder: "Bot name", maxlength: "32", autocapitalize: "off", value: bot?.name || "" });
		const $desc = el("textarea", { class: "am-inp", rows: "3", placeholder: "What does this bot do?", maxlength: "190" });
		$desc.value = bot?.description || "";
		const $pic = el("input", { class: "am-inp", placeholder: "Picture link, https://… (optional)", inputmode: "url", autocapitalize: "off", maxlength: "480", value: bot?.avatar_url || "" });
		const $sw = el("div", { class: `am-sw${pub ? " on" : ""}` });
		const $pub = el(
			"div",
			{
				class: "am-it",
				onclick: () => {
					pub = !pub;
					$sw.classList.toggle("on", pub);
				},
			},
			this.ico("globe", 22),
			el("div", {}, el("span", { text: "Public bot" }), el("small", { text: "Anyone can add it to a group they manage by using its bot ID. Only you ever see the token." })),
			$sw,
		);
		const $e = el("div", { class: "am-ferr" });
		const $go = el("button", { class: "am-go", text: isNew ? "Create bot" : "Save changes" });
		$go.onclick = async () => {
			const name = $name.value.trim().replace(/\s+/g, " ");
			const picture = $pic.value.trim();
			if (name.length < 2) {
				$e.textContent = "A bot name needs at least 2 characters.";
				return;
			}
			if (name.includes("@")) {
				$e.textContent = "A bot name can't contain @, it would break mentions.";
				return;
			}
			if (picture && !/^https:\/\/\S{4,480}$/.test(picture)) {
				$e.textContent = "The picture must be an https link.";
				return;
			}
			$go.disabled = true;
			$e.textContent = "";
			try {
				const description = $desc.value.trim();
				if (isNew) {
					const r = await this.botPost({ action: "create", name, description, public: pub });
					if (picture) {
						try {
							await this.botPost({ action: "update", bot_id: r.bot.id, avatar: picture });
							r.bot.avatar_url = picture;
						} catch {
							this.flash("Bot made, but the picture link was refused");
						}
					}
					this.refreshHome();
					this.botToken(r.bot, r.token, true);
				} else {
					const r = await this.botPost({ action: "update", bot_id: bot.id, name, description, public: pub, avatar: picture || null });
					this.refreshHome();
					this.botDetail({ ...bot, ...r.bot });
				}
			} catch (e) {
				$e.textContent = this.botErr(e);
				$go.disabled = false;
			}
		};
		this.sheet(
			isNew ? "Create a bot" : "Edit bot",
			el("div", { class: "am-fl", text: "Name" }),
			$name,
			el("div", { class: "am-fl", text: "Description" }),
			$desc,
			el("div", { class: "am-fl", text: "Picture" }),
			$pic,
			$pub,
			$e,
			$go,
			this.item("close", "Cancel", () => (isNew ? this.botsList() : this.botDetail(bot))),
		);
		if (isNew) setTimeout(() => $name.focus(), 250);
	}

	/* ---------- the token (shown once) ---------- */

	botToken(bot, token, fresh) {
		const el = this.el.bind(this);
		const $copy = this.item(
			"copy",
			"Copy token",
			async () => {
				await this.copy(token);
				$copy.querySelector("span").textContent = "Copied ✓";
			},
			"",
			"Keep it secret. It works like a password.",
		);
		this.sheet(
			fresh ? `${bot.name} is ready` : "New token",
			this.botInfo("This is the only time the token is shown. Copy it now. If you lose it, reset the token to get a new one (the old one stops working)."),
			el("div", { class: "am-tok", text: token }),
			$copy,
			this.item("check", "Done", () => this.botDetail(bot)),
		);
	}

	/* ---------- one bot ---------- */

	botDetail(bot) {
		const el = this.el.bind(this);
		const n = Number(bot.servers) || 0;
		const head = el(
			"div",
			{ class: "am-it", style: "pointer-events:none" },
			this.avw(bot, 46),
			el("div", {}, el("b", {}, bot.name, ...this.badges({ ...bot, is_bot: true })), el("small", { text: `${bot.public ? "Public" : "Private"} · in ${n} group${n === 1 ? "" : "s"}` })),
		);
		this.sheet(
			bot.name,
			head,
			bot.description ? el("div", { class: "am-abt", text: bot.description }) : null,
			this.item("userplus", "Add to a group", () => this.botPickGroup(bot), "", "Groups where you can manage the group"),
			this.item("users", "New member greeting", () => this.botGreeting(bot), "", bot.greeting ? "On · says hello when someone joins" : "Off · tap to set a welcome message"),
			this.item(
				"idcard",
				"Copy bot ID",
				async () => {
					await this.copy(String(bot.id));
					this.flash("Bot ID copied");
				},
				"",
				bot.public ? `ID ${bot.id} · others can add it with this` : `ID ${bot.id} · make the bot public so others can add it`,
			),
			this.item("edit", "Edit bot", () => this.botForm(bot)),
			this.item(
				"link",
				"Reset token",
				() =>
					this.confirm(
						`Reset ${bot.name}'s token?`,
						"The old token stops working right away. Anything running with it needs the new one.",
						"Yes, reset token",
						async () => {
							const r = await this.botPost({ action: "reset_token", bot_id: bot.id });
							this.botToken(bot, r.token, false);
						},
						() => this.botDetail(bot),
						"link",
					),
				"",
				"Make a new token and kill the old one",
			),
			this.item(
				"trash",
				"Delete bot",
				() =>
					this.confirm(
						`Delete ${bot.name}?`,
						"It leaves every group it is in and its token stops working. Its old messages stay in the chat history.",
						"Yes, delete bot",
						async () => {
							await this.botPost({ action: "delete", bot_id: bot.id });
							this.refreshHome();
							this.botsList();
						},
						() => this.botDetail(bot),
					),
				"danger",
			),
			this.item("back", "Back", () => this.botsList()),
		);
	}

	/* ---------- new member greeting ---------- */

	// The bot posts this when someone joins a group it is in. {name} and {group} are filled in by the server.
	botGreeting(bot) {
		const el = this.el.bind(this);
		const $msg = el("textarea", { class: "am-inp", rows: "4", placeholder: "Welcome {name} to {group}! 👋", maxlength: "300" });
		$msg.value = bot.greeting || "";
		const $ch = el("input", { class: "am-inp", placeholder: "Channel name, empty = first channel", maxlength: "32", autocapitalize: "off", value: bot.greeting_channel || "" });
		const $e = el("div", { class: "am-ferr" });
		const $go = el("button", { class: "am-go", text: "Save greeting" });
		const save = async (greeting, done) => {
			$go.disabled = true;
			$e.textContent = "";
			try {
				const channel = greeting ? $ch.value.trim().replace(/^#/, "") || null : null;
				const r = await this.botPost({ action: "update", bot_id: bot.id, greeting, greeting_channel: channel });
				this.botDetail({ ...bot, ...r.bot });
				this.flash(done);
			} catch (e) {
				$e.textContent = this.botErr(e);
				$go.disabled = false;
			}
		};
		$go.onclick = () => {
			const text = $msg.value.trim();
			if (!text) {
				$e.textContent = "Write a greeting first, or tap Turn off.";
				return;
			}
			save(text, "Greeting saved");
		};
		this.sheet(
			"New member greeting",
			this.botInfo(`When someone joins a group ${bot.name} is in, it posts this message. Use {name} for the person and {group} for the group name.`),
			el("div", { class: "am-fl", text: "Message" }),
			$msg,
			el("div", { class: "am-fl", text: "Channel" }),
			$ch,
			$e,
			$go,
			bot.greeting ? this.item("close", "Turn off greeting", () => save(null, "Greeting turned off")) : null,
			this.item("back", "Back", () => this.botDetail(bot)),
		);
	}

	/* ---------- bot -> group ---------- */

	// Groups you may add bots to: you manage the group, and it isn't a project (those are end-to-end encrypted).
	botGroups() {
		return (this.state.home.groups || []).filter((g) => g.kind !== "project" && this.can(g, "manage_group"));
	}

	async botAdd(bot, g, $sub) {
		if ($sub.dataset.done) return;
		const was = $sub.textContent;
		$sub.textContent = "Adding…";
		try {
			await this.botPost({ action: "add", bot_id: Number(bot.id), group_id: g.id });
			$sub.dataset.done = "1";
			$sub.textContent = "Added ✓";
			this.refreshHome();
			this.loadGroup(g).catch(() => {});
		} catch (e) {
			$sub.textContent = was;
			this.flash(this.botErr(e));
		}
	}

	// From a bot: choose the group.
	botPickGroup(bot) {
		const groups = this.botGroups();
		this.sheet(
			`Add ${bot.name} to…`,
			groups.length ? null : this.el("div", { class: "am-note", text: "You don't manage any groups yet. Only owners and admins can add bots." }),
			...groups.map((g) => {
				const $it = this.item("users", g.name, () => this.botAdd(bot, g, $it.querySelector("small")), "", `${g.member_count} member${g.member_count === 1 ? "" : "s"} · tap to add`);
				return $it;
			}),
			this.item("close", "Back", () => this.botDetail(bot)),
		);
	}

	// From a group (the "Add bot" row in the group menu): choose one of your bots, or look up a public one by its ID.
	addBotSheet(g) {
		g = this.fresh(g);
		const el = this.el.bind(this);
		const $mine = el("div", {}, this.sk("100%", 56, 12));
		const $found = el("div");
		const $e = el("div", { class: "am-ferr" });
		const $id = el("input", { class: "am-inp", placeholder: "Bot ID", inputmode: "numeric", autocapitalize: "off", maxlength: "20" });
		const $find = el("button", { class: "am-go", text: "Find public bot" });
		$find.onclick = async () => {
			const id = $id.value.replace(/\D/g, "");
			if (!id) return;
			$find.disabled = true;
			$e.textContent = "";
			this.put($found);
			try {
				const { bot } = await this.api(`bots?id=${id}`, { cache: "no-store" });
				this.put($found, this.botRow(bot, `${bot.owner?.name ? `by ${bot.owner.name} · ` : ""}Tap to add`, ($s) => this.botAdd(bot, g, $s)));
			} catch (e) {
				$e.textContent = /no such bot/i.test(e.message) ? "No bot with that ID is public, or it isn't yours." : this.botErr(e);
			}
			$find.disabled = false;
		};
		this.sheet(
			`Add a bot to ${g.name}`,
			el("div", { class: "am-fl", text: "Your bots" }),
			$mine,
			el("div", { class: "am-fl", text: "A public bot" }),
			$id,
			$find,
			$found,
			$e,
			this.item("close", "Back", () => this.groupMenu(g)),
		);
		this.api("bots", { cache: "no-store" })
			.then(({ bots }) => {
				if (!bots?.length) return this.put($mine, el("div", { class: "am-note", text: "You haven't made any bots yet. Settings → My bots." }));
				this.put($mine, ...bots.map((b) => this.botRow(b, "Tap to add", ($s) => this.botAdd(b, g, $s))));
			})
			.catch((e) => {
				$e.textContent = this.botErr(e);
				this.put($mine);
			});
	}
}
