import { ls, normUser } from "../util.js";

const KEY = "am-accounts"; // accounts seen on this device (name, picture, email)
const SESS = "am-sessions"; // { [accountId]: refresh secret } -> lets the server hand out chat tokens for that account
const ACTIVE = "am-active"; // { id, acodeUid }: the chat is acting as this account instead of the one Acode is signed in as
const PENDING = "am-switch-to";
const MAX = 8;
const FIELDS = ["name", "avatar_url", "email", "verified", "acode_pro", "is_admin"];

// The chat token is a JWT; read the account id out of it so a token is never reused for another account.
export const jwtUid = (t) => {
	try {
		const p = JSON.parse(atob(String(t).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
		return Number(p.id ?? p.sub) || null;
	} catch {
		return null;
	}
};

export class AccountsMethods {
	/* ---------- how switching works ----------
	   Acode Messages has no logins of its own: the first time an account opens the chat, Acode vouches for it.
	   At that moment the server also hands this device a long-lived session secret for that account
	   (stored only here; the server keeps just a hash). From then on the chat can ask the server for a fresh
	   short-lived token for any account it has a session for, so switching is instant and needs no Acode login.
	   The account Acode itself is signed in as never needs a session: switching back to it just uses Acode. */

	accList() {
		const l = ls.get(KEY, []);
		return Array.isArray(l) ? l : [];
	}

	acodeId() {
		return ls.get("cached-logged-in-user")?.id ?? null;
	}

	accSessions() {
		const s = ls.get(SESS, {});
		return s && typeof s === "object" ? s : {};
	}

	accSession(id) {
		return this.accSessions()[String(id)] || null;
	}

	accSetSession(id, refresh) {
		const s = this.accSessions();
		if (refresh) s[String(id)] = refresh;
		else delete s[String(id)];
		ls.set(SESS, s);
	}

	// Set while the chat acts as a different account than Acode's. Cleared when it no longer makes sense.
	accActive() {
		const a = ls.get(ACTIVE);
		if (!a?.id) return null;
		const acode = this.acodeId();
		// Acode was signed in to someone else since: that choice wins.
		if (acode && a.acodeUid && String(acode) !== String(a.acodeUid)) return ls.set(ACTIVE, null);
		// Without its session there is nothing to sign in with (unless this server doesn't use chat tokens at all).
		if (!a.local && !this.accSession(a.id)) return ls.set(ACTIVE, null);
		return a;
	}

	// True when Acode gave no chat token the last time we asked (the chat then runs on account details alone).
	accTokenless() {
		return ls.get("am-tokenless") === true;
	}

	// Same, but asks Acode first if we have never found out.
	async accNoTokens() {
		if (ls.get("am-tokenless") == null && !this.accActive()) await this.getToken().catch(() => null);
		return this.accTokenless();
	}

	// The account the chat is acting as right now.
	accIdentity() {
		return this.accActive()?.id ?? this.acodeId();
	}

	// An account as the chat shows it, built from what was saved about it.
	accUser(id) {
		const a = this.accList().find((x) => String(x.id) === String(id));
		return a ? normUser({ id: a.id, name: a.name, avatar_url: a.avatar_url, verified: a.verified, acode_pro: a.acode_pro, is_admin: a.is_admin }) : null;
	}

	// Called every time a signed-in user is read. Adds or refreshes that account in the list.
	accRemember(u) {
		if (!u?.id) return u;
		this.accSync();
		const cu = ls.get("cached-logged-in-user");
		const list = this.accList();
		const i = list.findIndex((a) => String(a.id) === String(u.id));
		const entry = {
			id: u.id,
			name: u.name || list[i]?.name || "user",
			avatar_url: u.avatar_url || list[i]?.avatar_url || null,
			email: u.email || (cu && String(cu.id) === String(u.id) ? cu.email : null) || list[i]?.email || null,
			verified: !!u.verified,
			acode_pro: !!u.acode_pro,
			is_admin: !!u.is_admin,
		};
		if (i < 0) list.push(entry);
		else if (FIELDS.every((k) => list[i][k] === entry[k])) return u;
		else list[i] = entry;
		ls.set(KEY, list.slice(-MAX));
		return u;
	}

	// Forget an account here, and sign its session out on the server too.
	accRemove(a) {
		const refresh = this.accSession(a.id);
		if (refresh) fetch(`${this.base}/api/session`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh }) }).catch(() => {});
		this.accSetSession(a.id, null);
		ls.set(KEY, this.accList().filter((x) => String(x.id) !== String(a.id)));
		if (String(ls.get(ACTIVE)?.id) === String(a.id)) ls.set(ACTIVE, null);
		this.pfsOpen("accounts", "back");
	}

	// Drops the chat token if it belongs to a different account than the one the chat is acting as.
	accSync(id = this.accIdentity()) {
		if (!id) return;
		const t = ls.get("am-token");
		const owner = t?.uid ?? jwtUid(t?.t);
		if (owner && String(owner) !== String(id)) {
			this.token = null;
			this.tokenAt = 0;
			ls.set("am-token", null);
		}
	}

	// Everything held in memory for the previous account.
	accReset() {
		// Anything still on its way for the old account (a token request, the home list) has to be ignored when it
		// comes back. Before this, such a late answer could put the old account's data or token into the new chat,
		// and the new chat's own home request would just reuse the old one: the screen kept showing the old account
		// until you switched tabs.
		this.accGen = (this.accGen || 0) + 1;
		this.homeEpoch = (this.homeEpoch || 0) + 1;
		this.homeBusy = null;
		this.token = null;
		this.tokenAt = 0;
		this.tokenP = null;
		// A text that was typed as the old account but hasn't gone out yet must not be sent as the new one.
		for (const j of this.outbox || []) if (!j.started) j.done = true;
		this.outbox = [];
		this.state = { user: null, home: { groups: [], dms: [], friends: [], requests: [] }, tab: "dm", channel: null };
		this.members = {};
		this.gdata = {};
		this.lastId = 0;
		this.homeSig = null;
		// Cached messages are per channel, not per account.
		try {
			for (let i = localStorage.length - 1; i >= 0; i--) {
				const k = localStorage.key(i);
				if (k?.startsWith("am-msgs:")) localStorage.removeItem(k);
			}
		} catch {}
	}

	// Close the chat, forget the old account and open it again as the current one.
	// `fresh` is a chat token already fetched for the new account.
	async accReload(fresh = null) {
		if (this.accReloading) return;
		this.accReloading = true;
		try {
			this.closeSheet();
			// Acode takes a tab down asynchronously. Opening the new tab straight away raced with that: Acode could
			// finish removing the old one after the new one was up and leave you on the wrong screen. So wait for it.
			const tab = this.tab;
			let gone = null;
			if (tab) {
				gone = new Promise((resolve) => {
					try {
						tab.on("close", () => resolve());
					} catch {
						resolve();
					}
					setTimeout(resolve, 1500); // never wait forever
				});
			}
			this.close();
			if (gone) await gone;
			this.accReset();
			if (fresh) {
				this.token = fresh;
				this.tokenAt = Date.now();
			}
			await new Promise((resolve) => setTimeout(resolve, 120)); // let Acode settle on whichever tab it moves to
			const opened = this.open();
			try {
				this.tab?.makeActive?.(); // the new tab must be the one in front
			} catch {}
			await opened;
		} finally {
			this.accReloading = false;
		}
	}

	/* ---------- server sessions ---------- */

	// Right after Acode has vouched for an account: ask the server to remember this device for it.
	// Returns true when the account is (now) saved on this device. linkErr says why not.
	async accLink(token, force = false) {
		const uid = jwtUid(token);
		if (!uid) {
			this.linkErr = "couldn't read the account from the chat token";
			return false;
		}
		if (this.accSession(uid)) return true;
		if (!force && Date.now() - (this.linkAt || 0) < 120000) return false; // don't hammer an older server that doesn't know sessions
		this.linkAt = Date.now();
		this.linkErr = "";
		try {
			const r = await fetch(`${this.base}/api/session`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
				body: JSON.stringify({ label: "Acode Messages" }),
			});
			if (!r.ok) {
				let m = "";
				try {
					m = (await r.json()).error || "";
				} catch {}
				this.linkErr = r.status === 404 ? "the server doesn't have the sessions update yet" : m || `server said ${r.status}`;
				return false;
			}
			const { refresh } = await r.json();
			if (!refresh) {
				this.linkErr = "the server didn't return a session";
				return false;
			}
			this.accSetSession(uid, refresh);
			this.accRefreshUi();
			return true;
		} catch (e) {
			this.linkErr = e?.message || "network error";
			return false;
		}
	}

	// "Save this account" button: try again right now and say what happened.
	async accSaveNow() {
		const t = await this.getToken().catch(() => null);
		if (!t) return this.flash(`Acode gave no chat token${this.loginError ? ` (${this.loginError})` : ""}. You don't need one: switching works without it`);
		const ok = await this.accLink(t, true);
		if (ok) this.flash("Saved. You can switch to this account from anywhere now");
		else this.flash(`Not saved: ${this.linkErr}`);
		this.accRefreshUi();
	}

	// Redraw whichever account screen is open: the account manager sheet or the Settings page.
	accRefreshUi() {
		if (!this.$page) return;
		if (this.accMgrOpen()) this.accManager();
		else if (String(this.pfsPage) === "accounts") this.pfsOpen("accounts", "back");
	}

	// A fresh chat token for an account this device has a session for.
	async accExchange(id) {
		const refresh = this.accSession(id);
		if (!refresh) return { status: 401 };
		try {
			const r = await fetch(`${this.base}/api/session`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh }) });
			if (r.ok) return await r.json();
			return { status: r.status };
		} catch {
			return { status: 0 };
		}
	}

	// The server no longer accepts this account's session (signed out, expired): back to what Acode says.
	accLost(id) {
		const a = this.accList().find((x) => String(x.id) === String(id));
		this.accSetSession(id, null);
		if (String(ls.get(ACTIVE)?.id) === String(id)) ls.set(ACTIVE, null);
		if (!this.$page) return;
		this.flash(`${a?.name || "That account"} was signed out. Sign in to it once more to use it`);
		setTimeout(() => this.accReload(), 600);
	}

	/* ---------- switching ---------- */

	async accSwitchNow(a) {
		if (this.accSwitching) return; // a double tap must not start two switches
		this.accSwitching = true;
		try {
			await this.accSwitchRun(a);
		} finally {
			this.accSwitching = false;
		}
	}

	async accSwitchRun(a) {
		const from = this.me?.id || null;
		const acode = this.acodeId();
		let fresh = null;
		if (String(a.id) === String(acode)) {
			ls.set(ACTIVE, null); // back to the account Acode is signed in as
		} else if (!this.accSession(a.id) && (await this.accNoTokens())) {
			// No chat tokens on this server: the chat identifies you by the saved account details, so just switch.
			ls.set(ACTIVE, { id: a.id, acodeUid: acode, local: true });
			ls.set("am-token", null);
		} else {
			if (!this.accSession(a.id)) return this.accSwitchSheet(a);
			const r = await this.accExchange(a.id);
			if (!r.token) {
				if (r.status === 401 || r.status === 404) {
					this.accSetSession(a.id, null);
					return this.accSwitchSheet(a);
				}
				return this.flash(r.status === 501 ? "The server doesn't support this yet. Update acode-messages-server first." : "Couldn't reach the server. Check your connection and try again");
			}
			fresh = r.token;
			ls.set(ACTIVE, { id: a.id, acodeUid: acode });
			ls.set("am-token", { t: fresh, at: Date.now(), uid: a.id });
		}
		ls.set(PENDING, { id: a.id, known: from, at: Date.now() });
		await this.accReload(fresh);
	}

	// When the chat tab comes back to the front, check whether Acode was switched to another account meanwhile.
	accWatch() {
		const id = this.accIdentity();
		const cur = this.state?.user?.id;
		if (!id || !cur || String(id) === String(cur)) return;
		setTimeout(() => this.accReload(), 0);
	}

	// After a switch: confirm it once the chat has opened as the new account.
	accArrived() {
		const u = this.state.user;
		if (u?.id) this.accRemember(u);
		if (this.token) this.accLink(this.token); // an account that was already signed in before sessions existed
		const p = ls.get(PENDING);
		if (!p) return;
		if (Date.now() - (p.at || 0) > 3600000) return ls.set(PENDING, null);
		if (!u?.id) return;
		// Still the same account as before the switch: keep waiting, the person hasn't switched yet.
		if (p.id ? String(p.id) !== String(u.id) : String(p.known || "") === String(u.id)) return;
		this.flash(`Switched to ${u.name}`);
		ls.set(PENDING, null);
	}

	/* ---------- account manager: hold the profile bar ---------- */

	// Hold the profile bar on the home screen to pull up the account manager.
	accBindBar($b) {
		if (!$b) return;
		$b.style.webkitTouchCallout = "none";
		$b.style.webkitUserSelect = "none";
		$b.style.userSelect = "none";
		let timer = null;
		let fired = false;
		let sx = 0;
		let sy = 0;
		const cancel = () => {
			clearTimeout(timer);
			timer = null;
		};
		$b.addEventListener(
			"touchstart",
			(e) => {
				fired = false;
				if (e.touches.length !== 1 || e.target.closest?.(".am-bell")) return; // the bell has its own tap
				sx = e.touches[0].clientX;
				sy = e.touches[0].clientY;
				clearTimeout(timer);
				timer = setTimeout(() => {
					fired = true;
					timer = null;
					this.accHeld = Date.now();
					try {
						navigator.vibrate?.(12);
					} catch {}
					this.accManager();
				}, 420);
			},
			{ passive: true },
		);
		$b.addEventListener(
			"touchmove",
			(e) => {
				const t = e.touches[0];
				if (timer && (Math.abs(t.clientX - sx) > 9 || Math.abs(t.clientY - sy) > 9)) cancel();
			},
			{ passive: true },
		);
		$b.addEventListener("touchend", (e) => {
			cancel();
			// A long press is not a tap: don't let it go on to open your profile.
			if (fired) {
				e.preventDefault();
				fired = false;
			}
		});
		$b.addEventListener(
			"touchcancel",
			() => {
				cancel();
				fired = false;
			},
			{ passive: true },
		);
		// Some webviews still send a click after a long press: swallow it so the profile doesn't open under the manager.
		$b.addEventListener(
			"click",
			(e) => {
				if (Date.now() - (this.accHeld || 0) < 700) {
					e.stopImmediatePropagation();
					e.preventDefault();
				}
			},
			true,
		);
		// Desktop / emulator: right click does the same.
		$b.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			if (Date.now() - (this.accHeld || 0) < 800) return; // the long press already opened it
			this.accHeld = Date.now();
			this.accManager();
		});
	}

	// True while the account manager is the sheet on screen.
	accMgrOpen() {
		return !!this.$page && !!this.$sheet?.classList.contains("open") && this.accMgrSeq === this.sheetSeq;
	}

	// The short way to switch: a sheet with every saved account. Tap one to switch.
	accManager() {
		if (!this.$sheet || !this.$page || !this.state.user) return;
		const el = this.el.bind(this);
		const cur = this.accIdentity();
		const acode = this.acodeId();
		const tokenless = this.accTokenless();
		// First time: find out whether Acode gives chat tokens, then redraw with the right states.
		if (ls.get("am-tokenless") == null && !this.accActive()) {
			this.getToken()
				.catch(() => null)
				.then(() => {
					if (ls.get("am-tokenless") != null && this.accMgrOpen()) this.accManager();
				});
		}
		const curSaved = !!this.accSession(cur) || !!this.accActive() || tokenless;
		const rows = this.accList().map((a) => {
			const here = String(a.id) === String(cur);
			const ready = String(a.id) === String(acode) || tokenless || !!this.accSession(a.id);
			const sub = here ? (curSaved ? "Signed in now" : "Signed in now · not saved yet") : ready ? "Tap to switch" : "Sign in once to switch instantly";
			return el(
				"div",
				{ class: "am-it", onclick: () => (here ? this.closeSheet() : ready ? this.accSwitchNow(a) : this.accSwitchSheet(a)) },
				this.avw(a, 40),
				el("div", {}, el("span", { text: a.name }), el("small", { text: sub })),
				this.ico(here ? "check" : ready ? "chev" : "lock", 22),
			);
		});
		const more = [];
		// The account you're on must be saved before you sign in to another one in Acode, or it will need signing in again.
		if (cur && !curSaved) more.push(this.item("shield", "Save this account for switching", () => this.accSaveNow(), "", this.linkErr ? `Not saved: ${this.linkErr}` : "Do this before you sign in to another account in Acode"));
		more.push(this.item("userplus", "Add another account", () => this.accSwitchSheet(null), "", "Sign in to it once in Acode"));
		more.push(this.item("gear", "Manage accounts", () => this.pfsOpen("accounts"), "", "Remove saved accounts"));
		const before = this.sheetSeq;
		this.sheet("Switch account", el("div", { class: "am-mg" }, ...rows), el("div", { class: "am-mg" }, ...more));
		if (this.sheetSeq !== before) this.accMgrSeq = this.sheetSeq;
	}

	/* ---------- screens ---------- */

	pfsAccounts() {
		const el = this.el.bind(this);
		const cur = this.accIdentity();
		const acode = this.acodeId();
		const list = this.accList();
		// Every row ends in the same fixed-width slot, so the check, arrow and lock line up on one edge.
		const slot = (node) => el("span", { style: "flex:none;width:28px;display:flex;align-items:center;justify-content:center" }, node);
		const tokenless = this.accTokenless();
		// First visit: find out whether Acode gives chat tokens, then redraw with the right states.
		if (ls.get("am-tokenless") == null && !this.accActive()) {
			this.getToken().catch(() => null).then(() => {
				if (ls.get("am-tokenless") != null && this.$page && this.pfsPage === "accounts") this.pfsOpen("accounts", "back");
			});
		}
		const curSaved = !!this.accSession(cur) || !!this.accActive() || tokenless;
		const rows = list.map((a) => {
			const here = String(a.id) === String(cur);
			const isAcode = String(a.id) === String(acode);
			const ready = isAcode || tokenless || !!this.accSession(a.id);
			const sub = here ? (curSaved ? "Signed in now" : "Signed in now · not saved yet") : ready ? "Tap to switch" : "Sign in once to switch instantly";
			const del = !here && !isAcode
				? el("button", { class: "am-btn", "aria-label": "Remove", style: "flex:none;width:36px;height:36px;padding:0;margin:0;display:flex;align-items:center;justify-content:center", onclick: (e) => { e.stopPropagation(); this.accRemove(a); } }, this.ico("trash", 20))
				: null;
			return el(
				"div",
				{ class: `am-sr${here ? "" : " tap"}`, style: "min-height:64px;align-items:center", ...(here ? {} : { onclick: () => (ready ? this.accSwitchNow(a) : this.accSwitchSheet(a)) }) },
				this.avatar(a, 40),
				el("div", { class: "tx" }, el("b", { text: a.name }), el("small", { text: sub })),
				del,
				slot(here ? this.ico("check", 22) : ready ? this.ico("chev", 22) : this.ico("lock", 22)),
			);
		});
		// One list with the "add" row at the bottom, so there is no odd gap between two boxes.
		rows.push(
			el(
				"div",
				{ class: "am-sr tap", style: "min-height:64px;align-items:center", onclick: () => this.accSwitchSheet(null) },
				el("span", { class: "ic", style: "width:40px;height:40px;display:flex;align-items:center;justify-content:center;flex:none" }, this.ico("userplus", 22)),
				el("div", { class: "tx" }, el("b", { text: "Add another account" }), el("small", { text: "Sign in to it once in Acode" })),
				slot(this.ico("chev", 22)),
			),
		);
		const out = [this.pfsLabel("Your accounts"), this.pfsGroup(...rows)];
		// The account you're on must be saved before you sign in to another one in Acode, or it will need signing in again.
		if (cur && !curSaved) {
			out.push(
				el("div", { style: "margin-top:14px" }, this.pfsGroup(this.pfsRow({ icon: "shield", title: "Save this account for switching", sub: this.linkErr ? `Not saved: ${this.linkErr}` : "Do this before you sign in to another account in Acode", onclick: () => this.accSaveNow() }))),
			);
		}
		out.push(this.pfsNote("Each account needs to be signed in once in Acode, with the chat opened once, and saved here. After that you can switch between your accounts instantly, with no login. Your device keeps a private session for each one, and removing an account signs it out on the server too."));
		return out;
	}

	// Shown for an account that hasn't been signed in on this device yet (or whose session ended).
	accSwitchSheet(target) {
		const name = target ? target.name : "the account";
		const nodes = [
			this.el("div", { class: "am-sub", style: "margin:0 18px 12px", text: `To add ${name}: open Acode's Profile, log out, log in to it, then open the chat once. This is the only time you need to; after that it switches instantly from here. Your other accounts stay saved.` }),
			this.item("leave", "Go to Acode to sign in", () => this.accGo(target), "", "Closes the chat so you can use Profile → Login"),
		];
		this.sheet(target ? `Add ${target.name}` : "Add another account", ...nodes);
	}

	async accGo(target) {
		// Leaving without saving this account would mean signing in to it again later, so save it first.
		const cur = this.accIdentity();
		if (cur && !this.accSession(cur) && !this.accActive() && !(await this.accNoTokens())) {
			const t = await this.getToken().catch(() => null);
			if (!t || !(await this.accLink(t, true))) {
				return this.flash(`Couldn't save ${this.me?.name || "this account"} first (${this.linkErr || "no chat token"}). Without that, switching won't be instant`);
			}
		}
		ls.set(PENDING, { id: target?.id || null, known: this.me?.id || null, at: Date.now() });
		this.closeSheet();
		this.close();
	}
}
